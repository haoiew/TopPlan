import { readMarkdownFileIfExists, tryWriteMarkdownFile } from './tauriClient';
import { fencedCodeLines, quickNoteTaskMarkers } from './markdownView';
// 随手记数据模型与解析工具。
// 与 markdownView.ts 风格一致，独立实现，不依赖主编辑器逻辑。
//
// 文件布局（相对工作区根）：
//   QuickNotes/YYYY-MM-DD.md            每日文件（条目结构见下）
//   QuickNotes/images/topplan-<ms>.<ext> 图片平铺
//   QuickNotes/ai/<AI 文件名>.md          AI 生成文件（润色版/总结版）
//
// 每日文件条目结构：
//   ## HH:MM
//   内容…
//
//   ---            ← 条目分隔符（单独成行的 ---）
//   ## HH:MM
//   内容…
//
// 正文中用户写的单独成行的 --- 保存时转义为 `- - -`，避免误切。

export interface QuickNoteEntry {
  /** 条目时间标题 "HH:MM"，来自第一行 `## HH:MM`；缺失时为 null */
  time: string | null;
  /** 除时间标题外的内容行 */
  lines: string[];
  /** 条目完整原文（含时间标题行） */
  raw: string;
}

export type QuickNoteRange = 'day' | 'week' | 'month';

export const QUICK_NOTES_DIR = 'QuickNotes';
export const QUICK_NOTES_IMAGES_DIR = 'QuickNotes/images';
export const QUICK_NOTES_AI_DIR = 'QuickNotes/ai';

export const AI_POLISH_PREFIX = 'ai提炼的精炼版：';
export const AI_SUMMARY_PREFIX = 'ai提炼的精炼总结版：';

const ENTRY_SEPARATOR_RE = /^\s*---\s*$/;
const TIME_HEADING_RE = /^#{1,6}\s+(\d{1,2}):(\d{2})\s*$/;
const DOCUMENT_TITLE_RE = /^#(?!#)\s+(.+?)\s*$/;
const IMAGE_LINE_RE = /^!\[[^\]]*\]\([^)]*\)$/;
const LINK_LINE_RE = /^\[[^\]]+\]\([^)]*\)$/;
const CODE_FENCE_RE = /^(?:```|~~~)/;
const DATE_FILE_RE = /^(\d{4})-(\d{2})-(\d{2})\.md$/;
const DATE_KEY_RE = /^(\d{4})(\d{2})(\d{2})$/;
const AI_FILE_SUFFIX_RE = / - (\d{8}(?:_\d{8})?)\.md$/;

function isValidTime(hour: number, minute: number): boolean {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function documentParts(markdown: string): { title: string | null; body: string } {
  const lines = markdown.split(/\r?\n/);
  const firstContentIndex = lines.findIndex((line) => line.trim() !== '');
  if (firstContentIndex < 0) {
    return { title: null, body: markdown };
  }

  const match = lines[firstContentIndex].match(DOCUMENT_TITLE_RE);
  const title = match?.[1]?.trim() ?? '';
  if (!title) {
    return { title: null, body: markdown };
  }

  const bodyLines = [...lines.slice(0, firstContentIndex), ...lines.slice(firstContentIndex + 1)];
  if (bodyLines[firstContentIndex]?.trim() === '') {
    bodyLines.splice(firstContentIndex, 1);
  }
  return { title, body: bodyLines.join('\n') };
}

function withDocumentTitle(body: string, title: string | null): string {
  const cleanTitle = title?.trim() ?? '';
  if (!cleanTitle) {
    return body.trim() ? `${body.trim()}\n` : '';
  }
  const cleanBody = body.trim();
  return cleanBody ? `# ${cleanTitle}\n\n${cleanBody}\n` : `# ${cleanTitle}\n`;
}

/** 读取每日文件首部可选的手动标题（仅识别首个非空行的一级标题）。 */
export function extractQuickNoteTitle(markdown: string): string | null {
  return documentParts(markdown).title;
}

/** 设置每日文件首部的手动标题；传入空标题会移除该元信息行。 */
export function setQuickNoteTitle(markdown: string, title: string): string {
  return withDocumentTitle(documentParts(markdown).body, title);
}

function cleanPreviewLine(line: string): string | null {
  let value = line.trim();
  if (!value || ENTRY_SEPARATOR_RE.test(value) || /^(?:-\s*){3,}$/.test(value)) {
    return null;
  }
  if (/^\[[ xX-]\]\s*$/.test(value)) {
    return null;
  }
  if (TIME_HEADING_RE.test(value) || /^!\[[^\]]*\]\([^)]*\)$/.test(value)) {
    return null;
  }
  value = value
    .replace(/^>+\s*/, '')
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/^\[[ xX-]\]\s+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[\*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return value || null;
}

/** 从正文中提取适合列表显示的首个可读行。 */
export function quickNotePreviewTitle(markdown: string): string | null {
  const body = documentParts(markdown).body;
  let hasImage = false;
  let hasCode = false;
  for (const line of body.split(/\r?\n/)) {
    const value = line.trim();
    if (IMAGE_LINE_RE.test(value)) {
      hasImage = true;
      continue;
    }
    if (CODE_FENCE_RE.test(value)) {
      hasCode = true;
      continue;
    }
    if (LINK_LINE_RE.test(value)) {
      const linkText = value.match(/^\[([^\]]+)\]\([^)]*\)$/)?.[1]?.trim();
      if (linkText) {
        return linkText;
      }
    }
    const preview = cleanPreviewLine(line);
    if (preview) {
      return preview;
    }
  }
  if (hasImage) {
    return '[图片]';
  }
  if (hasCode) {
    return '[代码]';
  }
  return null;
}

/** 将一段用户输入切分为条目（以单独成行的 --- 为分隔符）。 */
export function splitEntries(markdown: string): QuickNoteEntry[] {
  const entries: QuickNoteEntry[] = [];
  const lines = documentParts(markdown).body.split(/\r?\n/);
  let block: string[] = [];

  const flush = () => {
    let blockText = block.join('\n').trim();
    block = [];
    if (!blockText) {
      return;
    }
    const blockLines = blockText.split('\n');
    const first = blockLines[0];
    const headingMatch = first.match(TIME_HEADING_RE);
    let time: string | null = null;
    let contentLines: string[] = blockLines;
    if (headingMatch) {
      const hour = Number(headingMatch[1]);
      const minute = Number(headingMatch[2]);
      if (isValidTime(hour, minute)) {
        time = `${headingMatch[1].padStart(2, '0')}:${headingMatch[2].padStart(2, '0')}`;
        contentLines = blockLines.slice(1);
      }
    }
    entries.push({
      time,
      lines: contentLines,
      raw: blockText,
    });
  };

  const fenced = fencedCodeLines(lines);
  for (const [index, line] of lines.entries()) {
    if (!fenced.has(index) && ENTRY_SEPARATOR_RE.test(line)) {
      flush();
    } else {
      block.push(line);
    }
  }
  flush();

  return entries;
}

export function quickNoteTaskProgress(lines: string[]) {
  const tasks = quickNoteTaskMarkers(lines.join('\n'));
  return { total: tasks.length, checked: tasks.filter((task) => task.checked).length };
}

/** 将条目序列重组为每日文件内容（条目间以空行 + --- 分隔）。 */
export function joinEntries(entries: QuickNoteEntry[]): string {
  return entries
    .map((entry) => entry.raw.trim())
    .filter(Boolean)
    .join('\n\n---\n\n');
}

/** 正文中单独成行的 --- 转义为 - - -（防止与条目分隔符冲突）。 */
export function escapeSeparatorLine(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const fenced = fencedCodeLines(lines);
  return lines.map((line, index) => (!fenced.has(index) && ENTRY_SEPARATOR_RE.test(line) ? line.replace(/---/, '- - -') : line)).join('\n');
}

/** 追加一条新条目到每日文件内容。 */
export function appendEntry(markdown: string, entryText: string, now: Date): string {
  const time = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
  const safeText = escapeSeparatorLine(entryText.trim());
  const newEntry = [`## ${time}`, ...safeText.split(/\r?\n/)].join('\n').trimEnd();
  const { title, body } = documentParts(markdown);
  const base = body.trimEnd();
  const next = base ? `${base}\n\n---\n\n${newEntry}\n` : `${newEntry}\n`;
  return title ? withDocumentTitle(next, title) : next;
}

/** Rebase an append on the latest file contents if another window wrote first. */
export async function appendQuickNoteFile(path: string, text: string, now: Date): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = (await readMarkdownFileIfExists(path)) ?? '';
    const next = appendEntry(current, text, now);
    if (await tryWriteMarkdownFile(path, next, current)) return next;
  }
  throw new Error('Markdown file kept changing during capture: ' + path);
}

/** 替换第 index 条条目的正文，同时保留系统维护的时间标题。 */
export function replaceEntryAt(markdown: string, index: number, newEntryText: string): string {
  const entries = splitEntries(markdown);
  if (index < 0 || index >= entries.length) {
    return markdown;
  }
  const safeBody = escapeSeparatorLine(newEntryText.trim());
  const lines = safeBody ? safeBody.split(/\r?\n/) : [];
  const raw = entries[index].time ? [`## ${entries[index].time}`, ...lines].join('\n') : safeBody;
  entries[index] = { time: entries[index].time, lines, raw };
  return withDocumentTitle(joinEntries(entries), extractQuickNoteTitle(markdown));
}

/** 删除第 index 条条目。 */
export function removeEntryAt(markdown: string, index: number): string {
  const entries = splitEntries(markdown);
  if (index < 0 || index >= entries.length) {
    return markdown;
  }
  entries.splice(index, 1);
  return withDocumentTitle(joinEntries(entries), extractQuickNoteTitle(markdown));
}

/** 条目时间标题对应的 markdown 锚点（"14:30" → "14-30"）。 */
export function entryAnchor(entry: QuickNoteEntry): string {
  return entry.time ? entry.time.replace(':', '-') : '';
}

/** 是否为每日文件（YYYY-MM-DD.md）。 */
export function isQuickNoteDateFile(name: string): boolean {
  return DATE_FILE_RE.test(name);
}

/** 每日文件名的日期（2025-01-13.md → Date）。 */
export function quickNoteDateFromFileName(name: string): Date | null {
  const match = name.match(DATE_FILE_RE);
  if (!match) {
    return null;
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 日期 → "20250113" 键。 */
export function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}${month}${day}`;
}

/** "20250113" 键 → Date。 */
export function dateFromKey(key: string): Date | null {
  const match = key.match(DATE_KEY_RE);
  if (!match) {
    return null;
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "20250106_0112" 范围键 → { start, end }。 */
export function rangeFromKey(key: string): { start: Date; end: Date } | null {
  const [startKey, endKey] = key.split('_');
  const start = startKey ? dateFromKey(startKey) : null;
  const end = endKey ? dateFromKey(endKey) : null;
  if (!start || !end) {
    return null;
  }
  return { start, end };
}

/** 日期 → "2025-01-13"（每日文件名）。 */
export function dateFileName(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}.md`;
}

/**
 * 范围 → { start, end }，end 为区间最后一天的 23:59:59.999。
 * 周 = 自然周（周一起），月 = 自然月。
 */
export function quickNoteDateRange(range: QuickNoteRange, ref: Date): { start: Date; end: Date } {
  const start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  if (range === 'week') {
    const weekday = start.getDay(); // 0 = 周日
    const offset = (weekday + 6) % 7; // 周一 = 0
    start.setDate(start.getDate() - offset);
  } else if (range === 'month') {
    start.setDate(1);
  }

  const end = new Date(start);
  if (range === 'day') {
    end.setDate(end.getDate() + 1);
  } else if (range === 'week') {
    end.setDate(end.getDate() + 7);
  } else {
    end.setMonth(end.getMonth() + 1);
  }
  end.setMilliseconds(-1);

  return { start, end };
}

/** 范围键："20250113"（单日）或 "20250106_0112"（多日）。 */
export function rangeKey(range: QuickNoteRange, ref: Date): string {
  const { start, end } = quickNoteDateRange(range, ref);
  if (range === 'day') {
    return dateKey(start);
  }
  return `${dateKey(start)}_${dateKey(end)}`;
}

/** 清洗文件名片段中的非法字符（替换为全角等价字符）。 */
export function sanitizeFileNamePart(text: string): string {
  return text
    .trim()
    .replace(/\\/g, '＼')
    .replace(/\//g, '／')
    .replace(/:/g, '：')
    .replace(/\*/g, '＊')
    .replace(/\?/g, '？')
    .replace(/"/g, '＂')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/\|/g, '｜')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 润色版文件名（不含 .md）。 */
export function polishFileName(title: string, dayKeyValue: string): string {
  return `${AI_POLISH_PREFIX}${sanitizeFileNamePart(title)} - ${dayKeyValue}`;
}

/** 总结版文件名（不含 .md）。 */
export function summaryFileName(title: string, rangeKeyValue: string): string {
  return `${AI_SUMMARY_PREFIX}${sanitizeFileNamePart(title)} - ${rangeKeyValue}`;
}

/** 从 AI 文件名提取日期/范围键（" - 20250113" / " - 20250106_0112"）。 */
export function aiFileRangeKey(fileName: string): string | null {
  const match = fileName.match(AI_FILE_SUFFIX_RE);
  return match ? match[1] : null;
}

/** 从 AI 文件名提取标题。 */
export function aiFileTitle(fileName: string): string | null {
  const key = aiFileRangeKey(fileName);
  if (!key) {
    return null;
  }
  const withoutSuffix = fileName.slice(0, -(key.length + 6)); // 去掉 " - key.md"（3 + 3 字符）
  for (const prefix of [AI_POLISH_PREFIX, AI_SUMMARY_PREFIX]) {
    if (withoutSuffix.startsWith(prefix)) {
      const title = withoutSuffix.slice(prefix.length).trim();
      return title || null;
    }
  }
  return null;
}

/** 润色版文件名 → 关联的原版每日文件名（"20250113" → "2025-01-13.md"）。 */
export function polishDateFileName(aiFileName: string): string | null {
  const key = aiFileRangeKey(aiFileName);
  if (!key || key.includes('_')) {
    return null;
  }
  const date = dateFromKey(key);
  return date ? dateFileName(date) : null;
}

/** 从 AI 输出文本中解析标题行（第一行 `# 标题`，≤15 字）。 */
export function extractAiTitle(output: string): { title: string | null; body: string } {
  const lines = output.split(/\r?\n/);
  const first = lines[0] ?? '';
  const match = first.match(/^#\s+(.+?)\s*$/);
  if (!match) {
    return { title: null, body: output.trim() };
  }
  const title = match[1].trim();
  const body = lines.slice(1).join('\n').trim();
  return { title: title || null, body };
}

/** 解析 AI 文末独立的关键词段，兼容旧版前置分隔线。 */
export function extractAiKeywords(output: string): { keywords: string[] | null; body: string } {
  const contents = output.trim();
  const match = contents.match(/(?:\r?\n[ \t]*---\s*\r?\n|\r?\n[ \t]*\r?\n)关键词[:：][ \t]*(.+)$/);
  if (!match || match.index === undefined) {
    return { keywords: null, body: output.trim() };
  }
  const keywords = match[1]
    .split(/[,，、;；]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
  return { keywords: keywords.length ? keywords : null, body: contents.slice(0, match.index).trim() };
}
