import { entryAnchor, splitEntries } from './quickNotes';

type SourceDay = { fileName: string; markdown: string };
type BriefSource = {
  id: string;
  fileName: string;
  time: string | null;
  anchor: string;
  content: string;
};

export const QUICK_NOTES_BRIEF_MARKER = '<!-- topplan-ai-brief:v1 -->';

export const QUICK_NOTES_BRIEF_FORMAT = [
  '只返回一个有效 JSON 对象。points 按重要性排序，提不出有效要点时用空数组。',
  '{"title":"短标题","points":[{"type":"update","text":"进展或决定","sources":["N1","N2"]},{"type":"action","text":"仍需执行的动作及前置条件","sources":["N2"]},{"type":"question","text":"独立且仍缺证据的问题","sources":["N3"]}],"keywords":["具体关键词"]}',
  '每个要点只选一种 type。update 是新结果、变化或决定，action 是已明确且目前仍要做的动作，question 是无法并入前两种的未决问题。',
  '应用会把排名第一的进展提到标题下。不要另写总览。不要重复同一事实，包括换说法或换类别再写一次。阻塞属于某项行动时，和行动写成一条。只有进展和行动各自带来独立信息时才按两条处理。',
  'text 是一行短 Markdown，可保留行内代码、原有外链和必要的原图引用。每条选择能直接支持结论的最少来源，通常一到两个。来源只填输入里的真实编号，应用会生成链接。不要输出编号以外的原记路径或锚点。',
  '标题尽量在 15 字内。keywords 至多 6 个，少于 3 个时留空。',
].join('\n');

export function quickNotesBriefSources(days: SourceDay[]): BriefSource[] {
  const sources: BriefSource[] = [];
  for (const day of days) {
    const entries = splitEntries(day.markdown);
    const timeCounts = new Map<string, number>();
    for (const entry of entries) {
      if (entry.time) timeCounts.set(entry.time, (timeCounts.get(entry.time) ?? 0) + 1);
    }
    entries.forEach((entry, index) => {
      const content = entry.lines.join('\n').trim();
      if (!content) return;
      sources.push({
        id: 'N' + (sources.length + 1),
        fileName: day.fileName,
        time: entry.time,
        anchor: entry.time && timeCounts.get(entry.time) === 1 ? entryAnchor(entry) : 'entry-' + index,
        content,
      });
    });
  }
  return sources;
}

export function quickNotesBriefContext(sources: BriefSource[]): string {
  return JSON.stringify(sources.map(({ id, fileName, time, content }) => ({
    id, date: fileName.slice(0, -3), time, content,
  })));
}

type BriefRow = { text: string; sources: BriefSource[] };
type BriefLabels = {
  updates: string;
  actions: string;
  questions: string;
  noFindings: string;
};

function singleLine(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.trim();
  return line && !/[\r\n]/.test(line) ? line : null;
}

function briefRow(value: unknown, sources: Map<string, BriefSource>): BriefRow | null {
  if (!value || typeof value !== 'object' || !('text' in value) || !('sources' in value)) return null;
  const text = singleLine(value.text);
  if (!text || /\]\(\s*<?(?:\.\/)?QuickNotes\/\d{4}-\d{2}-\d{2}\.md/i.test(text)
    || !Array.isArray(value.sources) || value.sources.length === 0) return null;
  const referenced = new Set<BriefSource>();
  for (const id of value.sources) {
    const source = typeof id === 'string' ? sources.get(id) : undefined;
    if (!source) return null;
    referenced.add(source);
  }
  return { text, sources: [...referenced] };
}

/** Validate the provider's response and persist ordinary Markdown with app-generated source links. */
export function renderQuickNotesBrief(
  output: string,
  context: BriefSource[],
  labels: BriefLabels,
): { title: string; body: string } | null {
  let data: unknown;
  try {
    data = JSON.parse(output.trim().replace(/^\x60{3}(?:json)?\s*\n([\s\S]+?)\n\x60{3}$/i, '$1'));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || !('title' in data) || !('points' in data) || !('keywords' in data)) return null;
  const title = singleLine(data.title);
  if (!title || !Array.isArray(data.points) || !Array.isArray(data.keywords)) return null;

  const sources = new Map(context.map((source) => [source.id, source]));
  const multiDay = new Set(context.map((source) => source.fileName)).size > 1;
  const formatRow = (row: BriefRow): string => {
    const links = row.sources.map((source) => {
      const date = source.fileName.slice(0, -3);
      const label = source.time ? (multiDay ? date.slice(5) + ' ' : '') + source.time : date;
      return '[' + label + '](QuickNotes/' + source.fileName + '#' + source.anchor + ')';
    });
    return row.text + ' ' + links.join(' ');
  };
  const sections = { update: [] as string[], action: [] as string[], question: [] as string[] };
  const seen = new Set<string>();
  for (const point of data.points as unknown[]) {
    if (!point || typeof point !== 'object' || !('type' in point)) return null;
    const { type } = point;
    if (type !== 'update' && type !== 'action' && type !== 'question') return null;
    const row = briefRow(point, sources);
    if (!row) return null;
    if (seen.has(row.text)) continue;
    seen.add(row.text);
    sections[type].push(formatRow(row));
  }
  const blocks: string[] = [];
  const mainUpdate = sections.update.shift();
  if (mainUpdate) blocks.push('> ' + mainUpdate);
  const groups = [
    { title: labels.updates, rows: sections.update, marker: '- ' },
    { title: labels.actions, rows: sections.action, marker: '- [ ] ' },
    { title: labels.questions, rows: sections.question, marker: '- ' },
  ];
  for (const { title, rows, marker } of groups) {
    if (rows.length) blocks.push('## ' + title + '\n' + rows.map((row) => marker + row).join('\n'));
  }
  const keywords = [...new Set(data.keywords.map(singleLine).filter(Boolean))].slice(0, 6);
  if (!blocks.length) blocks.push(labels.noFindings);
  else if (keywords.length >= 3) blocks.push('关键词：' + keywords.join('、'));
  return { title, body: [QUICK_NOTES_BRIEF_MARKER, ...blocks].join('\n\n') };
}
