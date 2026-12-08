import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { EditorState, type ChangeSpec, type Range } from '@codemirror/state';
import { Decoration, EditorView, layer, RectangleMarker, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { openExternalUrl } from './tauriClient';
import { parseMarkdownImageDestination, serializeMarkdownImageDestination, toggleTaskCheckboxAtLine, topplanVisualIndentLines } from './markdownView';
import type { ImageReference } from '../types';

const SOURCE_MARK = new Set(['HeaderMark', 'QuoteMark', 'ListMark', 'CodeMark', 'EmphasisMark', 'LinkMark', 'StrikethroughMark', 'TableDelimiter']);
const HEADING = /^(?:ATX|Setext)Heading([1-6])$/;
const VERBATIM = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock']);
const BLOCK = new Set(['Paragraph', 'ListItem', 'Blockquote', 'Table', 'HorizontalRule', ...VERBATIM]);

export function planBlock(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  let block = { from: line.from, to: line.to, name: '' };
  for (let node = syntaxTree(state).resolveInner(Math.min(pos + (pos === line.from && line.length ? 1 : 0), line.to), -1); node.parent; node = node.parent) {
    if (line.length === 0 && (node.from >= line.from || node.to <= line.to)) continue;
    if (VERBATIM.has(node.name) || node.name === 'Table' || node.name === 'ListItem' || node.name === 'Blockquote') {
      return { from: state.doc.lineAt(node.from).from, to: node.to, name: node.name };
    }
    if (!block.name && (BLOCK.has(node.name) || HEADING.test(node.name))) {
      block = { from: state.doc.lineAt(node.from).from, to: node.to, name: node.name };
    }
  }
  return block;
}

export type Chapter = {
  from: number;
  to: number;
  line: number;
  level: number;
  title: string;
  setext: boolean;
  closing: string;
};

export function planChapters(state: EditorState, tree: ReturnType<typeof syntaxTree>): Chapter[] {
  const chapters: Chapter[] = [];
  tree.iterate({ enter({ name, from, to, node }) {
    const match = HEADING.exec(name);
    if (!match || node.parent?.name !== 'Document') return;
    const setext = name.startsWith('Setext');
    const raw = state.doc.sliceString(from, to);
    const closing = setext ? '' : raw.match(/\s+#+\s*$/)?.[0] ?? '';
    const title = setext ? raw.replace(/\n[^\n]+$/, '').trim() : raw.slice(Number(match[1]), raw.length - closing.length).trim();
    chapters.push({ from, to, line: state.doc.lineAt(from).number, title, level: Number(match[1]), setext, closing });
  } });
  return chapters;
}

export function planListPrefix(text: string) {
  const match = /^([ \t]*)([-+*]|\d+[.)])([ \t]+|$)(?:\[([ xX])\](?:[ \t]+|$))?/.exec(text);
  if (!match) return null;
  const [, indent, marker, spacing, task] = match;
  const markdownNumber = /^(\d+)([.)])$/.exec(marker);
  const taskNumber = task !== undefined && !markdownNumber
    ? /^(\d+)([.、．)])[ \t]+/.exec(text.slice(match[0].length)) : null;
  const number = markdownNumber ?? taskNumber;
  const numberFrom = taskNumber ? match[0].length : indent.length;
  return {
    indent: indent.length, marker, markerEnd: indent.length + marker.length + Math.max(1, spacing.length),
    contentFrom: match[0].length + (taskNumber?.[0].length ?? 0),
    task: task !== undefined,
    number: number ? { value: Number(number[1]), from: numberFrom, to: numberFrom + number[1].length, delimiter: number[2] } : null,
  };
}

function planListItem(state: EditorState, line: ReturnType<EditorState['doc']['line']>) {
  const start = line.from + (line.text.match(/^\s*/)?.[0].length ?? 0);
  let node = syntaxTree(state).resolveInner(Math.min(start + 1, line.to), -1);
  while (node.parent && node.name !== 'ListItem') node = node.parent;
  return node.name === 'ListItem' && state.doc.lineAt(node.from).number === line.number ? node : null;
}

export function planListIndent(state: EditorState, lineNumber: number, direction: number): ChangeSpec[] | null {
  const { doc } = state;
  const line = doc.line(lineNumber);
  const current = planListPrefix(line.text);
  const item = planListItem(state, line);
  if (!current || !item) return null;
  let target = current.indent;
  for (let number = lineNumber - 1; number >= 1; number--) {
    const candidate = doc.line(number);
    const previous = planListPrefix(candidate.text);
    if (previous && planListItem(state, candidate)) {
      if (direction > 0) {
        if (previous.indent > current.indent) continue;
        if (previous.indent === current.indent) target = previous.markerEnd;
        break;
      }
      if (previous.indent < current.indent) {
        target = previous.indent;
        break;
      }
    } else if (direction > 0 && candidate.text.trim() && !/^[ \t]/.test(candidate.text)) {
      break;
    }
  }
  if (direction < 0 && target === current.indent) target = Math.max(0, current.indent - 2);
  const delta = target - current.indent;
  if (!delta) return [];
  const changes: ChangeSpec[] = [];
  for (let offset = lineNumber; offset <= doc.lineAt(item.to).number; offset++) {
    const row = doc.line(offset);
    if (!row.text.trim()) continue;
    changes.push(delta > 0
      ? {from: row.from, insert: ' '.repeat(delta)}
      : {from: row.from, to: row.from + Math.min(-delta, row.text.match(/^[ \t]*/)?.[0].length ?? 0)});
  }
  return changes;
}

/** Numbered task labels are literal Markdown text and can continue across commentary. */
export function planTaskNumberLines(state: EditorState, start: number) {
  const {doc} = state;
  const first = planListPrefix(doc.line(start).text);
  if (!first?.task || !first.number || /^\d/.test(first.marker)) return [];
  const rows = [];
  for (let index = start; index <= doc.lines; index++) {
    const line = doc.line(index);
    if (/^\s*#{1,6}(?:\s|$)/.test(line.text)) break;
    const item = planListPrefix(line.text);
    if (!item || !planListItem(state, line) || item.indent > first.indent) continue;
    if (item.indent < first.indent || !item.task || !item.number || /^\d/.test(item.marker)) break;
    if (index !== start && item.number.value === 1) break;
    rows.push({ line, item, number: item.number });
  }
  return rows;
}

export function restartPlanNumbering(state: EditorState, lineNumber: number): ChangeSpec[] {
  const line = state.doc.line(lineNumber);
  const prefix = planListPrefix(line.text);
  if (!prefix?.number) return [];
  if (!/^\d/.test(prefix.marker)) {
    return planTaskNumberLines(state, lineNumber).map(({line, number}, i) => ({
      from: line.from + number.from, to: line.from + number.to, insert: String(i + 1),
    }));
  }
  const node = planListItem(state, line);
  if (node?.parent?.name !== 'OrderedList') return [];
  // A different list delimiter opens a new CommonMark list inside an existing sequence.
  const delimiter = node.prevSibling ? (prefix.number.delimiter === '.' ? ')' : '.') : prefix.number.delimiter;
  const changes: ChangeSpec[] = [];
  let count = 1;
  for (let sibling: typeof node | null = node; sibling; sibling = sibling.nextSibling) {
    const row = state.doc.lineAt(sibling.from);
    const number = planListPrefix(row.text)?.number;
    if (!number) continue;
    changes.push({from: row.from + number.from, to: row.from + number.to + 1, insert: (count++) + delimiter});
  }
  return changes;
}

export const planReadingSelection = layer({
  above: false,
  class: 'plan-reading-selection',
  update: (update) => update.selectionSet || update.docChanged || update.geometryChanged || update.viewportChanged,
  markers(view) {
    const range = view.state.selection.main;
    if (range.empty) return [];
    const className = 'cm-selectionBackground';
    const original = RectangleMarker.forRange(view, className, range);
    const start = view.state.doc.lineAt(range.from);
    const end = view.state.doc.lineAt(range.to);
    const origin = view.scrollDOM.getBoundingClientRect();
    const baseLeft = origin.left - view.scrollDOM.scrollLeft * view.scaleX;
    const baseTop = origin.top - view.scrollDOM.scrollTop * view.scaleY;
    const bodyLeft = view.contentDOM.getBoundingClientRect().left - baseLeft;
    const crossesLines = start.number !== end.number;
    const startCoords = view.coordsAtPos(range.from, 1);
    let wrapLeft = bodyLeft;
    if (!crossesLines && startCoords && original.length > 1) {
      const { node } = view.domAtPos(range.from);
      const row = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line');
      if (row) wrapLeft = bodyLeft + (parseFloat(getComputedStyle(row).paddingLeft) || 0) * view.scaleX;
    }
    return original.map((rect) => {
      if (rect.width === null) return rect;
      const edge = crossesLines && Math.abs(rect.left - bodyLeft) < 1 ? bodyLeft - 3 * view.scaleX : rect.left;
      const continuation = !crossesLines && startCoords && rect.top > startCoords.top - baseTop + 1;
      const left = continuation ? Math.max(edge, wrapLeft - 2 * view.scaleX) : edge;
      return new RectangleMarker(className, left, rect.top, Math.max(0, rect.width + rect.left - left), rect.height);
    });
  },
});

class Rule extends WidgetType {
  toDOM() {
    const node = document.createElement('span');
    node.className = 'plan-rule';
    node.setAttribute('role', 'separator');
    return node;
  }
}

class ListBullet extends WidgetType {
  constructor(readonly depth: number) { super(); }
  eq(other: ListBullet) { return other.depth === this.depth; }
  toDOM() {
    const bullet = document.createElement('span');
    bullet.className = 'plan-list-marker';
    bullet.textContent = ['•', '◦', '–'][this.depth % 3];
    bullet.setAttribute('aria-hidden', 'true');
    return bullet;
  }
}

class TaskBox extends WidgetType {
  constructor(readonly at: number, readonly checked: boolean, readonly label: string) { super(); }
  eq(other: TaskBox) {
    return other.at === this.at && other.checked === this.checked && other.label === this.label;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('label');
    wrap.className = 'plan-task-control';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.label || 'Task');
    wrap.append(box);
    wrap.addEventListener('mousedown', event => event.preventDefault());
    box.addEventListener('change', () => {
      const { state } = view;
      if (state.readOnly) { box.checked = this.checked; return; }
      const line = state.doc.lineAt(this.at);
      const original = state.doc.toString();
      const next = toggleTaskCheckboxAtLine(original, line.number - 1);
      const changes: ChangeSpec[] = [];
      if (next !== original) {
        next.split('\n').forEach((text, index) => {
          const before = state.doc.line(index + 1);
          if (text !== before.text) {
            const at = before.text.search(/\[[ xX]\]/) + 1;
            changes.push({ from: before.from + at, to: before.from + at + 1, insert: text[at] });
          }
        });
      } else {
        // Quoted and ordered tasks have a syntax-tree marker but no legacy visual-indent family.
        changes.push({ from: this.at, to: this.at + 1, insert: box.checked ? 'x' : ' ' });
      }
      view.dispatch({ changes, userEvent: 'input.task', annotations: isolateHistory.of('full') });
    });
    return wrap;
  }
}

class PlanImage extends WidgetType {
  constructor(readonly from: number, readonly to: number, readonly urlFrom: number, readonly urlTo: number,
    readonly source: string, readonly alt: string, readonly src: string | undefined) { super(); }

  eq(other: PlanImage) {
    return other.from === this.from && other.to === this.to && other.source === this.source && other.alt === this.alt && other.src === this.src;
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement('span');
    wrapper.dataset.resizeContainer = '';
    wrapper.dataset.node = 'image';
    wrapper.className = 'plan-image';
    const image = document.createElement('img');
    const {width, path} = parseMarkdownImageDestination(this.source);
    image.alt = this.alt || path;
    if (this.src) image.src = this.src;
    if (width) image.style.width = width + 'px';
    image.onload = () => view.requestMeasure();
    const inner = document.createElement('span');
    inner.dataset.resizeWrapper = '';
    inner.append(image);
    wrapper.append(inner);
    if (view.state.readOnly) return wrapper;

    const resize = document.createElement('button');
    resize.type = 'button';
    resize.dataset.resizeHandle = 'bottom-right';
    resize.setAttribute('aria-label', 'Resize image');
    const setWidth = (next: number) => {
      if (view.state.doc.sliceString(this.urlFrom, this.urlTo) !== this.source) return;
      view.dispatch({ changes: { from: this.urlFrom, to: this.urlTo, insert: serializeMarkdownImageDestination(path, next) },
        annotations: isolateHistory.of('full'), userEvent: 'input.image' });
    };
    resize.onkeydown = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      setWidth(Math.max(48, Math.round(image.getBoundingClientRect().width) + (event.key === 'ArrowRight' ? 8 : -8)));
    };
    resize.onpointerdown = (event) => {
      event.preventDefault();
      const initialWidth = image.getBoundingClientRect().width;
      wrapper.dataset.resizeState = 'true';
      resize.setPointerCapture(event.pointerId);
      const pixels = (x: number) => Math.max(48, Math.round(initialWidth + x - event.clientX));
      resize.onpointermove = (move) => { image.style.width = pixels(move.clientX) + 'px'; view.requestMeasure(); };
      resize.onpointerup = (end) => { resize.onpointermove = null; delete wrapper.dataset.resizeState; setWidth(pixels(end.clientX)); };
      resize.onpointercancel = () => { resize.onpointermove = null; delete wrapper.dataset.resizeState; image.style.width = width ? width + 'px' : ''; };
    };
    wrapper.append(resize);
    const moveImage = (at: number, original: EditorState) => {
      if (view.state.doc !== original.doc || at >= this.from && at <= this.to) return;
      const line = original.doc.lineAt(at);
      const imageLine = original.doc.lineAt(this.from);
      const standalone = imageLine.text.trim() === original.doc.sliceString(this.from, this.to);
      const from = standalone ? imageLine.from : this.from;
      const to = standalone ? Math.min(imageLine.to + 1, original.doc.length) : this.to;
      const content = original.doc.sliceString(this.from, this.to);
      const insert = at === line.from ? content + '\n' : '\n' + content + (at === line.to ? '' : '\n');
      view.dispatch({ changes: [{from, to}, {from: at, insert}], annotations: isolateHistory.of('full'), userEvent: 'move.image' });
    };
    image.draggable = false;
    image.onpointerdown = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const original = view.state;
      const caret = document.createElement('span');
      caret.className = 'image-drop-caret';
      image.setPointerCapture(event.pointerId);

      function dropPosition(move: PointerEvent) {
        const position = view.posAtCoords({x: move.clientX, y: move.clientY}, false);
        if (position == null || position >= wrapperFrom && position <= wrapperTo) return null;
        const line = view.state.doc.lineAt(position);
        const start = view.coordsAtPos(line.from, 1);
        const end = view.coordsAtPos(line.to, -1);
        if (!start || !end) return null;
        const after = move.clientY >= (start.top + end.bottom) / 2;
        return { at: after ? line.to : line.from, top: after ? end.bottom : start.top, left: start.left };
      }

      const wrapperFrom = this.from;
      const wrapperTo = this.to;
      const clear = () => {
        delete wrapper.dataset.imageDragging;
        caret.remove();
        image.onpointermove = null;
      };
      image.onpointermove = (move) => {
        if (Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 8) return;
        wrapper.dataset.imageDragging = 'true';
        const target = dropPosition(move);
        if (!target) { caret.remove(); return; }
        const bounds = view.dom.getBoundingClientRect();
        caret.style.top = target.top - bounds.top + 'px';
        caret.style.left = target.left - bounds.left + 'px';
        if (!caret.isConnected) view.dom.append(caret);
      };
      image.onpointerup = (end) => {
        const target = wrapper.dataset.imageDragging ? dropPosition(end) : null;
        clear();
        if (target) moveImage(target.at, original);
      };
      image.onpointercancel = clear;
      image.onlostpointercapture = clear;
    };
    return wrapper;
  }
}

export type PlanDisplay = {
  reading: 'paper' | 'list' | null;
  proof: boolean;
  images: ImageReference[];
  path: string | null;
};

export function planFormatting(display: PlanDisplay) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    indentDoc: EditorState['doc'] | null = null;
    indents = new Map<number, number>();

    constructor(view: EditorView) { this.decorations = this.build(view); }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = this.build(update.view);
      }
    }

    build(view: EditorView): DecorationSet {
      const {state} = view;
      const {doc, selection} = state;
      const marks: Range<Decoration>[] = [];
      const tree = syntaxTree(state);
      const cursor = selection.main;
      const proof = display.proof ? planBlock(state, cursor.head) : null;
      const litFrom = proof && doc.lineAt(proof.from).number;
      const litTo = proof && doc.lineAt(proof.to).number;
      const addLine = (pos: number, name: string, attributes?: Record<string, string>) => {
        marks.push(Decoration.line({class: name, attributes}).range(pos));
      };
      const hide = (from: number, to: number, widget?: WidgetType) => {
        if (from < to) marks.push(Decoration.replace({widget}).range(from, to));
      };
      const reveal = (from: number, to: number) => cursor.empty && cursor.head > from && cursor.head < to;
      const style = (from: number, to: number, name: string, tagName?: string) => {
        if (from < to) marks.push(Decoration.mark({class: name, tagName}).range(from, to));
      };
      if (display.reading && this.indentDoc !== doc) {
        this.indentDoc = doc;
        this.indents = new Map(topplanVisualIndentLines(doc.toString())
          .filter(line => line.visualIndent > 0)
          .map(line => [line.sourceLineIndex + 1, line.visualIndent]));
      }
      for (const {from, to} of view.visibleRanges) {
        for (let number = doc.lineAt(from).number; number <= doc.lineAt(to).number; number += 1) {
          const line = doc.line(number);
          if (litFrom && litTo && number >= litFrom && number <= litTo) addLine(line.from, 'plan-proof-current');
          if (!display.reading) continue;
          const indent = this.indents.get(number);
          if (indent) addLine(line.from, 'plan-visually-indented', {style: '--visual-indent:' + indent * 0.55 + 'em'});
          if (line.length === 0) addLine(line.from, 'plan-gap');
        }
        if (!display.reading) {
          tree.iterate({ from, to, enter({from, to, name}) {
            if (HEADING.test(name)) style(from, to, 'plan-source-heading');
            else if (SOURCE_MARK.has(name) || name === 'URL') style(from, to, 'plan-source-mark');
            else if (name === 'TaskMarker') style(from, to, 'plan-source-task');
            else if (name === 'CodeText' || name === 'InlineCode') style(from, to, 'plan-source-code');
          } });
          continue;
        }
        tree.iterate({ from, to, enter({from, to, name, node}) {
          const line = doc.lineAt(from);
          const heading = HEADING.exec(name);
          const extract = () => doc.sliceString(from, to);
          if (heading) {
            addLine(line.from, 'plan-heading plan-h' + heading[1]);
            const marker = node.getChild('HeaderMark');
            const start = name.startsWith('ATX') ? marker?.to ?? from : from;
            const sequence = doc.sliceString(start, line.to).match(/^\s*[一二三四五六七八九十百〇\d]+[、.．]\s*/)?.[0];
            if (sequence) style(start, start + sequence.length, 'plan-chapter-number');
          } else if (name === 'HeaderMark' || name === 'QuoteMark') {
            if (name === 'HeaderMark' && node.parent?.name.startsWith('Setext') && !reveal(from, to)) addLine(line.from, 'plan-metadata');
            if (!reveal(from, to)) hide(from, to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0));
          } else if (name === 'Blockquote') {
            for (let number = line.number; number <= doc.lineAt(to).number; number += 1) addLine(doc.line(number).from, 'plan-quote');
          } else if (name === 'HorizontalRule' && !reveal(from, to)) {
            addLine(line.from, 'plan-rule-line');
            hide(from, to, new Rule());
          } else if (name === 'ListMark' && !node.parent?.getChild('Task') && !reveal(from, to)) {
            const ordered = node.parent?.parent?.name === 'OrderedList';
            let depth = 0;
            for (let list = node.parent?.parent?.parent; list; list = list.parent) {
              if (list.name === 'OrderedList' || list.name === 'BulletList') depth++;
            }
            const width = ordered ? to - from + 1 : 2;
            addLine(line.from, 'plan-list-item', {
              style: '--list-marker:' + width + 'ch;--list-indent:' + depth * 1.12 + 'em',
            });
            const end = to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0);
            const indentFrom = /^\s*$/.test(doc.sliceString(line.from, from)) ? line.from : from;
            hide(indentFrom, ordered ? from : end, ordered ? undefined : new ListBullet(depth));
            if (ordered) markOrdinal(from, end, 'plan-list-marker');
          } else if (name === 'Escape' && !reveal(from, to)) {
            // A Windows network path can start with two literal backslashes.
            // Keep that prefix, while still interpreting Markdown escapes in the share and filename.
            const uncPrefix = extract() === '\\\\' && /^\\\\[^\\\s]+\\+[^\\\s]/.test(doc.sliceString(from, line.to)) &&
              (from === line.from || /[\s(:：（]/.test(doc.sliceString(from - 1, from)));
            if (!uncPrefix) hide(from, from + 1);
          } else if (name === 'TaskMarker') {
            const start = node.parent?.parent?.getChild('ListMark')?.from ?? from;
            const end = to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0);
            if (!reveal(start, to)) {
              const checked = extract().toLowerCase() === '[x]';
              const label = doc.sliceString(end, line.to);
              const number = label.match(/^\d+[.、．)][ \t]+/)?.[0];
              const offset = start - line.from;
              addLine(line.from, 'plan-task' + (checked ? ' plan-done' : ''),
                {style: '--task-number:' + (number ? number.trimEnd().length + 0.7 : 0) + 'ch;--task-indent:' + offset * 0.45 + 'em'});
              if (number) markOrdinal(end, end + number.length, 'plan-task-number');
              hide(start, end, new TaskBox(from + 1, checked, label));
            }
          } else if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'Strikethrough') {
            style(from, to, '', name === 'StrongEmphasis' ? 'strong' : name === 'Emphasis' ? 'em' : 's');
          } else if (name === 'EmphasisMark' || name === 'StrikethroughMark' || name === 'CodeMark' && node.parent?.name === 'InlineCode') {
            if (!reveal(from, to)) hide(from, to);
          } else if (name === 'InlineCode') {
            style(from, to, 'plan-inline-code', 'code');
          } else if (name === 'CodeMark' && node.parent?.name === 'FencedCode') {
            const end = Math.max(to, node.parent.getChild('CodeInfo')?.to ?? to);
            if (doc.lineAt(end).number === line.number && !reveal(from, line.to)) {
              hide(from, line.to);
              addLine(line.from, 'plan-metadata');
            }
          } else if (name === 'FencedCode' || name === 'CodeBlock' || name === 'Table') {
            for (let number = line.number; number <= doc.lineAt(to).number; number += 1) {
              addLine(doc.line(number).from, name === 'Table' ? 'plan-table-line' : 'plan-code-line');
            }
          } else if (name === 'Image' && doc.lineAt(to).number === line.number) {
            const url = node.getChild('URL');
            if (!url) return;
            const source = doc.sliceString(url.from, url.to);
            const {path} = parseMarkdownImageDestination(source);
            const reference = display.images.find(image => image.sourceFile === display.path && image.rawPath === path);
            const src = reference?.dataUrl ?? (/^(https?:\/\/|data:image\/)/i.test(path) ? path : undefined);
            if (src) {
              hide(from, to, new PlanImage(from, to, url.from, url.to, source, extract().match(/^!\[([^\]]*)/)?.[1] ?? '', src));
              return false;
            }
          } else if (name === 'Link') {
            const url = node.getChild('URL');
            const marks = node.getChildren('LinkMark');
            if (!url || marks.length !== 4 || reveal(from, to)) return;
            const href = doc.sliceString(url.from, url.to);
            if (!/^https?:\/\//i.test(href)) return;
            hide(from, marks[0].to);
            style(marks[0].to, marks[1].from, 'plan-external-link');
            marksForLink(marks[0].to, marks[1].from, href);
            hide(marks[1].from, to);
          } else if (name === 'HTMLBlock' && /^\s*<!--\s*topplan-indent:\d+\s*-->\s*$/i.test(extract()) && !reveal(from, to)) {
            hide(from, Math.min(to, line.to));
            addLine(line.from, 'plan-metadata');
          } else if (name === 'HTMLTag') {
            const stamp = /^<span data-topplan-time="([\d/]+ \d+:\d{2})">$/.exec(extract())?.[1];
            if (stamp && doc.sliceString(to, to + stamp.length + 7) === stamp + '</span>' && !reveal(from, to + stamp.length + 7)) {
              hide(from, to);
              style(to, to + stamp.length, 'plan-timestamp');
              hide(to + stamp.length, to + stamp.length + 7);
            }
          }
        } });
      }
      function marksForLink(from: number, to: number, href: string) {
        if (from < to) marks.push(Decoration.mark({attributes: {'data-plan-href': href, title: href}}).range(from, to));
      }
      function markOrdinal(from: number, to: number, className: string) {
        marks.push(Decoration.mark({class: className, attributes: {'data-plan-ordinal': ''}}).range(from, to));
      }
      return Decoration.set(marks, true);
    }
  }, { decorations: plugin => plugin.decorations, eventHandlers: {
    click(event) {
      if (!(event.target instanceof Element) || !(event.ctrlKey || event.metaKey)) return false;
      const href = event.target.closest<HTMLElement>('[data-plan-href]')?.dataset.planHref;
      if (!href) return false;
      void openExternalUrl(href);
      return true;
    },
  } });
}

