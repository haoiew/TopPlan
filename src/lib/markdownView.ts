import { markdownLanguage } from '@codemirror/lang-markdown';
import { Text } from '@codemirror/state';
import type { JSONContent } from '@tiptap/core';

export type SourceLineAnchor = {
  line: number;
  kind: 'block' | 'code';
};

export type RichSourceLineAnchor = SourceLineAnchor & {
  blank: boolean;
};

export type TopplanVisualIndentLine = {
  text: string;
  sourceLineIndex: number;
  visualIndent: number;
};

const TASK_MARKER_AT_LINE_START = /^(\s*)[-*+]\s+\[[ xX]\](?:\s+|$)/;
const EMPTY_TASK_ENTITY_LINE = /^(\s*[-*+]\s+\[[ xX]\]\s*)&nbsp;\s*$/i;
const BLANK_ENTITY_LINE = /^\s*(?:&nbsp;|\u00a0)\s*$/i;
const ACCIDENTAL_ORDERED_LIST_MARKER = /^(\s*\d+)([.)])(\s+)/;
const ACCIDENTAL_BULLET_LIST_MARKER = /^(\s*)([-*+])(\s+)/;
const TOPPLAN_INDENT_COMMENT = /^\s*<!--\s*topplan-indent:(\d+)\s*-->\s*$/i;
const TASK_LINE = /^(\s*[-*+]\s+\[)([ xX])(\](?:\s+|$))/;

export type MarkdownImageDestination = {
  path: string;
  width: number | null;
};

const IMAGE_WIDTH_SUFFIX = /\|([1-9]\d*)$/;

/** Parse the optional `|width` suffix used by rich image editing. */
export function parseMarkdownImageDestination(destination: string): MarkdownImageDestination {
  const trimmed = destination.trim();
  const match = trimmed.match(IMAGE_WIDTH_SUFFIX);
  if (!match || match.index === undefined) {
    return { path: trimmed, width: null };
  }

  const path = trimmed.slice(0, match.index).trim();
  const width = Number(match[1]);
  if (!path || !Number.isSafeInteger(width) || width <= 0) {
    return { path: trimmed, width: null };
  }
  return { path, width };
}

export function serializeMarkdownImageDestination(path: string, width: number | null | undefined): string {
  const trimmed = path.trim();
  return Number.isSafeInteger(width) && Number(width) > 0 ? `${trimmed}|${Math.round(Number(width))}` : trimmed;
}

type HierarchicalTaskLine = {
  sourceLineIndex: number;
  indent: number;
  checked: boolean;
  childIndexes: number[];
};

export function isTopplanIndentComment(line: string): boolean {
  return TOPPLAN_INDENT_COMMENT.test(line);
}

type FencedCode = {
  language: string | null;
  text: string;
};

function nodeText(node: JSONContent): string {
  if (typeof node.text === 'string') {
    return node.text;
  }
  return node.content?.map(nodeText).join('') ?? '';
}

function leadingSpaces(line: string): number {
  return line.length - line.trimStart().length;
}

function unwrapFencedCode(text: string): FencedCode | null {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  let first = 0;
  let last = rawLines.length - 1;

  while (first <= last && rawLines[first].trim() === '') {
    first += 1;
  }
  while (last >= first && rawLines[last].trim() === '') {
    last -= 1;
  }
  if (last - first < 1) {
    return null;
  }

  const lines = rawLines.slice(first, last + 1);
  const indents = lines.filter((line) => line.trim() !== '').map(leadingSpaces);
  const commonIndent = indents.length > 0 ? Math.min(...indents) : 0;
  const outdented = lines.map((line) => (line.trim() === '' ? '' : line.slice(Math.min(leadingSpaces(line), commonIndent))));
  const opening = outdented[0].match(/^(`{3,}|~{3,})(\S*)?\s*$/);

  if (!opening) {
    return null;
  }

  const fence = opening[1];
  const closing = outdented[outdented.length - 1].trim();
  const closingPattern = new RegExp(`^\\${fence[0]}{${fence.length},}\\s*$`);

  if (!closingPattern.test(closing)) {
    return null;
  }

  return {
    language: opening[2] || null,
    text: outdented.slice(1, -1).join('\n'),
  };
}

function isEmptyParagraph(node: JSONContent): boolean {
  return node.type === 'paragraph' && nodeText(node).trim() === '';
}

function withoutCodeAdjacentEmptyParagraphs(content: JSONContent[]): JSONContent[] {
  return content.filter((node, index, nodes) => {
    if (!isEmptyParagraph(node)) {
      return true;
    }
    return nodes[index - 1]?.type !== 'codeBlock' && nodes[index + 1]?.type !== 'codeBlock';
  });
}

function normalizeNode(node: JSONContent, preserveLiteralCode: boolean): JSONContent {
  const normalized: JSONContent = {
    ...node,
    attrs: node.attrs ? { ...node.attrs } : node.attrs,
    marks: node.marks ? [...node.marks] : node.marks,
    content: node.content?.map((child) => normalizeNode(child, preserveLiteralCode)),
  };

  if (normalized.type === 'codeBlock' && !preserveLiteralCode) {
    const fenced = unwrapFencedCode(nodeText(normalized));
    if (fenced) {
      normalized.attrs = {
        ...(normalized.attrs ?? {}),
        language: normalized.attrs?.language ?? fenced.language,
      };
      normalized.content = fenced.text ? [{ type: 'text', text: fenced.text }] : [];
    }
  }

  if (normalized.content) {
    normalized.content = withoutCodeAdjacentEmptyParagraphs(normalized.content);
  }

  return normalized;
}

export function normalizeMarkdownDocumentForRichEditor(doc: JSONContent, preserveLiteralCode = false): JSONContent {
  return normalizeNode(doc, preserveLiteralCode);
}

function normalizeEscapedInlineMarkdownSegment(text: string): string {
  return text
    .replace(/\\\*\\\*((?=\S)(?:[\s\S]*?\S))\\\*\\\*/g, '**$1**')
    .replace(/\\_\\_((?=\S)(?:[\s\S]*?\S))\\_\\_/g, '__$1__');
}

function normalizeEscapedInlineMarkdownLine(line: string): string {
  let output = '';
  let cursor = 0;

  while (cursor < line.length) {
    const opening = line.slice(cursor).match(/`+/);
    if (!opening || opening.index === undefined) {
      output += normalizeEscapedInlineMarkdownSegment(line.slice(cursor));
      break;
    }

    const openingStart = cursor + opening.index;
    const marker = opening[0];
    output += normalizeEscapedInlineMarkdownSegment(line.slice(cursor, openingStart));

    const closingStart = line.indexOf(marker, openingStart + marker.length);
    if (closingStart === -1) {
      output += line.slice(openingStart);
      break;
    }

    const codeEnd = closingStart + marker.length;
    output += line.slice(openingStart, codeEnd);
    cursor = codeEnd;
  }

  return output;
}

export function normalizeEscapedInlineMarkdown(markdown: string, preserveLiteralCode = false): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  if (preserveLiteralCode) {
    const code = fencedCodeLines(lines, true);
    return lines.map((line, index) => code.has(index) ? line : normalizeEscapedInlineMarkdownLine(line)).join('\n');
  }
  let activeFence: string | null = null;

  return lines
    .map((line) => {
      if (activeFence) {
        const closingFence = fenceMarker(line);
        if (closingFence?.startsWith(activeFence)) {
          activeFence = null;
        }
        return line;
      }

      const openingFence = fenceMarker(line);
      if (openingFence) {
        activeFence = openingFence;
        return line;
      }

      return normalizeEscapedInlineMarkdownLine(line);
    })
    .join('\n');
}

export function topplanVisualIndentLines(markdown: string): TopplanVisualIndentLine[] {
  const output: TopplanVisualIndentLine[] = [];
  let pendingIndent: number | null = null;

  markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((text, sourceLineIndex) => {
      const marker = text.match(TOPPLAN_INDENT_COMMENT);
      if (marker) {
        pendingIndent = Math.max(0, Number(marker[1]) || 0);
        return;
      }

      let visualIndent = 0;
      if (pendingIndent !== null && text.trim() !== '') {
        visualIndent = pendingIndent;
        pendingIndent = null;
      }
      output.push({ text, sourceLineIndex, visualIndent });
    });

  return output;
}

export function stripTopplanIndentComments(markdown: string): { markdown: string; indents: Map<number, number> } {
  const lines = topplanVisualIndentLines(markdown);
  const indents = new Map<number, number>();

  lines.forEach((line, index) => {
    if (line.visualIndent > 0) {
      indents.set(index + 1, line.visualIndent);
    }
  });

  return {
    markdown: lines.map((line) => line.text).join('\n'),
    indents,
  };
}

/** Index the source lines occupied by literal code, including fences nested in lists. */
export function fencedCodeLines(lines: string[], includeIndented = false): Set<number> {
  const code = new Set<number>();
  if (lines.length === 0) return code;
  const doc = Text.of(lines);
  markdownLanguage.parser.parse(doc.toString()).iterate({ enter({name, from, to}) {
    if (name !== 'FencedCode' && !(includeIndented && name === 'CodeBlock')) return;
    const end = doc.lineAt(to).number;
    for (let line = doc.lineAt(from).number; line <= end; line += 1) code.add(line - 1);
    return false;
  } });
  return code;
}

type QuickNoteTaskMarker = { from: number; to: number; checked: boolean; rank: string };

export function quickNoteTaskMarkers(markdown: string, includeEscaped = true): QuickNoteTaskMarker[] {
  const tasks: QuickNoteTaskMarker[] = [];
  markdownLanguage.parser.parse(markdown).iterate({ enter(node) {
    if (node.name !== 'ListMark') return;
    const lineEnd = markdown.indexOf('\n', node.to);
    const firstLine = markdown.slice(node.to, lineEnd < 0 ? markdown.length : lineEnd);
    const marker = firstLine.match(/^([ \t]+)(?:\[([ xX])\]|\\\[([ xX])\\\])(?=[ \t]|$)/);
    if (!marker || (!includeEscaped && marker[3] !== undefined)) return;
    const from = node.to + marker[1].length;
    const firstBlock = node.node.nextSibling;
    if (firstBlock?.from !== from || (firstBlock.name !== 'Task' && firstBlock.name !== 'Paragraph')) return;
    const listMark = markdown.slice(node.from, node.to);
    tasks.push({
      from,
      to: node.to + marker[0].length,
      checked: (marker[2] ?? marker[3]) !== ' ',
      rank: /^\d/.test(listMark) ? `${listMark} ` : '',
    });
  } });
  return tasks;
}

export function parseQuickNoteMarkdown(
  markdown: string,
  parse: (source: string) => JSONContent,
  tasks = quickNoteTaskMarkers(markdown),
): JSONContent {
  // Let the ordinary list parser keep each item's continuation blocks and mixed siblings.
  // Substitute the checkbox markers just for parsing, then restore them as task nodes.
  let placeholder = '\uE000';
  while (markdown.includes(placeholder)) placeholder += '\uE000';
  let source = '';
  let offset = 0;
  tasks.forEach((task, index) => {
    source += `${markdown.slice(offset, task.from)}${placeholder}${index}${placeholder}`;
    offset = task.to;
  });
  source += markdown.slice(offset);
  // Tiptap's task tokenizer also matches indented literal code. Shield that syntax
  // for the parse and restore it in the resulting text nodes.
  const literalBracket = `${placeholder}[${placeholder}`;
  const lines = source.split('\n');
  if (/[-+*][ \t]+\[[ xX]\](?:[ \t]|$)/m.test(source)) {
    const code = fencedCodeLines(lines, true);
    source = lines.map((line, index) => code.has(index)
      ? line.replace(/([-+*][ \t]+)\[(?=[ xX]\](?:[ \t]|$))/g, `$1${literalBracket}`)
      : line).join('\n');
  }

  const taskPrefix = new RegExp(`^${placeholder}(\\d+)${placeholder}[ \\t]*`);
  function restore(node: JSONContent): JSONContent[] {
    if (node.text?.includes(literalBracket)) node.text = node.text.replaceAll(literalBracket, '[');
    if (!node.content) return [node];
    node.content = node.content.flatMap(restore);
    if (node.type !== 'bulletList' && node.type !== 'orderedList') return [node];

    const lists: JSONContent[] = [];
    let items: JSONContent[] = [];
    node.content.forEach((item, index) => {
      const paragraph = item.content?.[0];
      const first = paragraph?.content?.[0];
      // The schema requires a leading paragraph even when Markdown starts the item with a block.
      if (paragraph?.type !== 'paragraph') {
        item.content = [{ type: 'paragraph' }, ...(item.content ?? [])];
      }
      let type = node.type;
      if (paragraph?.type === 'paragraph' && first?.text) {
        const prefix = first.text.match(taskPrefix);
        const task = prefix ? tasks[Number(prefix[1])] : undefined;
        if (task && prefix) {
          const text = task.rank + first.text.slice(prefix[0].length);
          if (text) first.text = text;
          else paragraph.content?.shift();
          type = 'taskList';
          item = { ...item, type: 'taskItem', attrs: { checked: task.checked } };
        }
      }
      if (lists.at(-1)?.type !== type) {
        items = [];
        const list = type === 'taskList' ? { type, content: items } : { ...node, content: items };
        if (type === 'orderedList') {
          list.attrs = { ...node.attrs, start: Number(node.attrs?.start ?? 1) + index };
        }
        lists.push(list);
      }
      items.push(item);
    });
    return lists;
  }

  return restore(parse(source))[0];
}

function hierarchicalTaskLines(markdown: string): HierarchicalTaskLine[] {
  const tasks: HierarchicalTaskLine[] = [];
  const ancestors: number[] = [];

  const fenced = fencedCodeLines(markdown.replace(/\r\n?/g, '\n').split('\n'), true);
  for (const line of topplanVisualIndentLines(markdown)) {
    if (fenced.has(line.sourceLineIndex)) {
      ancestors.length = 0;
      continue;
    }
    const task = line.text.match(/^(\s*)[-*+]\s+\[([ xX])\](?:\s+|$)/);
    if (!task) {
      continue;
    }

    const indent = line.visualIndent > 0 ? line.visualIndent : task[1].length;
    while (ancestors.length > 0 && tasks[ancestors[ancestors.length - 1]].indent >= indent) {
      ancestors.pop();
    }

    const parentIndex = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;
    const taskIndex = tasks.length;
    tasks.push({
      sourceLineIndex: line.sourceLineIndex,
      indent,
      checked: task[2].toLowerCase() === 'x',
      childIndexes: [],
    });
    if (parentIndex !== null) {
      tasks[parentIndex].childIndexes.push(taskIndex);
    }
    ancestors.push(taskIndex);
  }

  return tasks;
}

function writeTaskChecked(lines: string[], task: HierarchicalTaskLine, checked: boolean): void {
  lines[task.sourceLineIndex] = lines[task.sourceLineIndex].replace(TASK_LINE, `$1${checked ? 'x' : ' '}$3`);
  task.checked = checked;
}

function setTaskDescendantsChecked(lines: string[], tasks: HierarchicalTaskLine[], taskIndex: number, checked: boolean): void {
  for (const childIndex of tasks[taskIndex].childIndexes) {
    writeTaskChecked(lines, tasks[childIndex], checked);
    setTaskDescendantsChecked(lines, tasks, childIndex, checked);
  }
}

export function toggleTaskCheckboxAtLine(markdown: string, sourceLineIndex: number): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  if (sourceLineIndex < 0 || sourceLineIndex >= lines.length || !TASK_LINE.test(lines[sourceLineIndex])) {
    return markdown;
  }
  TASK_LINE.lastIndex = 0;
  const tasks = hierarchicalTaskLines(markdown);
  const index = tasks.findIndex(task => task.sourceLineIndex === sourceLineIndex);
  if (index < 0) return markdown;
  const task = tasks[index];
  writeTaskChecked(lines, task, !task.checked);
  setTaskDescendantsChecked(lines, tasks, index, task.checked);
  let child = index;
  for (let ancestor = index - 1; ancestor >= 0; ancestor -= 1) {
    const candidate = tasks[ancestor];
    if (candidate.childIndexes.includes(child)) {
      writeTaskChecked(lines, candidate, candidate.childIndexes.every(item => tasks[item].checked));
      child = ancestor;
    }
  }
  return lines.join(markdown.includes('\r\n') && !/(^|[^\r])\n/.test(markdown) ? '\r\n' : '\n');
}

export function isBlankishMarkdownLine(line: string): boolean {
  return line.trim() === '' || BLANK_ENTITY_LINE.test(line);
}

function escapeAccidentalListMarker(line: string): string {
  if (ACCIDENTAL_ORDERED_LIST_MARKER.test(line)) {
    return line.replace(ACCIDENTAL_ORDERED_LIST_MARKER, '$1\\$2$3');
  }
  if (ACCIDENTAL_BULLET_LIST_MARKER.test(line)) {
    return line.replace(ACCIDENTAL_BULLET_LIST_MARKER, '$1\\$2$3');
  }
  return line;
}

export function toggleTaskMarkerOnLine(
  markdown: string,
  lineNumber: number,
): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const index = Math.min(Math.max(1, lineNumber), Math.max(lines.length, 1)) - 1;
  const line = lines[index] ?? '';

  const taskMarker = line.match(TASK_MARKER_AT_LINE_START);
  if (taskMarker) {
    const remainingText = line.slice(taskMarker[0].length);
    lines[index] = escapeAccidentalListMarker(`${taskMarker[1]}${remainingText}`);
    return lines.join('\n');
  }

  lines[index] = line.replace(/^(\s*)/, '$1- [ ] ');
  return lines.join('\n');
}

export function normalizeSerializedTaskMarkers(markdown: string, preserveLiteralCode = false): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const code = preserveLiteralCode ? fencedCodeLines(lines, true) : undefined;
  return lines.map((line, index) => code?.has(index) ? line : line.replace(EMPTY_TASK_ENTITY_LINE, '$1')).join('\n');
}

function fenceMarker(line: string): string | null {
  return line.trimStart().match(/^(`{3,}|~{3,})/)?.[1] ?? null;
}

function isFenceLine(line: string): boolean {
  return fenceMarker(line) !== null;
}

function isBlockStartLine(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    /^(#{1,6})\s+/.test(trimmed) ||
    /^[-*+]\s+/.test(trimmed) ||
    /^\d+[.)]\s+/.test(trimmed) ||
    /^>\s?/.test(trimmed) ||
    isFenceLine(line)
  );
}

export function sourceLineAnchorsForRichBlocks(markdown: string): RichSourceLineAnchor[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const anchors: RichSourceLineAnchor[] = [];
  let inParagraph = false;
  let activeFence: string | null = null;

  lines.forEach((line, index) => {
    if (activeFence) {
      const closingFence = fenceMarker(line);
      if (closingFence?.startsWith(activeFence)) {
        activeFence = null;
      }
      return;
    }

    const openingFence = fenceMarker(line);
    if (openingFence) {
      anchors.push({ line: index + 1, kind: 'code', blank: false });
      activeFence = openingFence;
      inParagraph = false;
      return;
    }

    if (isBlankishMarkdownLine(line)) {
      anchors.push({ line: index + 1, kind: 'block', blank: true });
      inParagraph = false;
      return;
    }

    if (!inParagraph || isBlockStartLine(line)) {
      anchors.push({ line: index + 1, kind: 'block', blank: false });
    }
    inParagraph = !isBlockStartLine(line);
  });

  return anchors;
}

export function sourceLineAnchors(markdown: string): SourceLineAnchor[] {
  return sourceLineAnchorsForRichBlocks(markdown)
    .filter((anchor) => !anchor.blank)
    .map(({ line, kind }) => ({ line, kind }));
}
