<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { defaultKeymap, history, historyKeymap, isolateHistory, undo } from '@codemirror/commands';
  import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
  import { ensureSyntaxTree, foldGutter, syntaxTree } from '@codemirror/language';
  import { Compartment, EditorState, Transaction, type ChangeSpec } from '@codemirror/state';
  import { drawSelection, EditorView, keymap, lineNumbers, type ViewUpdate } from '@codemirror/view';
  import { Pencil, Plus, X } from '@lucide/svelte';
  import { isTopplanIndentComment, toggleTaskMarkerOnLine } from './markdownView';
  import {
    planBlock, planChapters, planFormatting, planListIndent, planListPrefix, planReadingSelection, planTaskNumberLines,
    restartPlanNumbering, type Chapter,
  } from './planMarkdown';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
  import type { ImageReference } from '../types';

  export let value = '';
  export let activeFilePath: string | null = null;
  export let zoom = 1;
  export let sourceMode = false;
  export let reading: 'paper' | 'list' = 'paper';
  export let outline = false;
  export let proof = false;
  export let images: ImageReference[] = [];
  export let text: Record<string, string>;
  export let onChange: (value: string) => void = () => {};
  export let onFocus: () => void = () => {};
  export let onLine: (line: number) => void = () => {};
  export let onCloseOutline: () => void = () => {};
  export let onCloseProof: () => void = () => {};
  export let onSource: () => void = () => {};

  let host: HTMLDivElement;
  let view: EditorView | undefined;
  let lastSourceMode = sourceMode;
  let lastReadingStyle = reading;
  let modeMotion: Animation | undefined;
  let insertionMotion: Animation | undefined;
  let documentPath = activeFilePath;
  let lineEnding = '\n';
  let byteOrderMark = '';
  let rawDocument = '';
  let currentLine = 1;
  let chapterDialog: HTMLDialogElement;
  let chapterDraft = '';
  let chapterLevel = 2;
  let placement: 'at' | 'before' | 'end' = 'before';
  let chapterForm: { chapter?: Chapter; line: number; before: number; body: string | null } | null = null;
  let numberMenu: { line: number; x: number; y: number; doc: EditorState['doc'] } | null = null;
  let numberMenuButton: HTMLButtonElement;
  let currentChapter: Chapter | undefined;
  let chapters: Chapter[] = [];
  let outlineDoc: EditorState['doc'] | undefined;
  let outlineTree: ReturnType<typeof syntaxTree> | undefined;
  let excerpt = { from: 1, to: 1, start: 1, source: '', lines: [] as string[] };
  const display = new Compartment();
  const imageBookmarks = new Set<{from: number; to: number}>();
  const states = new Map<string | null, EditorState>();
  const continueList = insertNewlineContinueMarkupCommand({ nonTightLists: false });

  function appearance(source: boolean, style: typeof reading, showProof: boolean, refs: ImageReference[], path: string | null) {
    return [
      source ? [lineNumbers(), foldGutter()] : [],
      source ? [] : planReadingSelection,
      planFormatting({ reading: source ? null : style, proof: showProof, images: refs, path }),
    ];
  }

  function stateFor(doc: string) {
    return EditorState.create({ doc, extensions: [
      markdown({ base: markdownLanguage, addKeymap: false }),
      history(), drawSelection(), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Markdown' }),
      keymap.of([
        { key: 'Enter', run(editor) {
          if (sourceMode) return false;
          const { state } = editor;
          const line = state.doc.lineAt(state.selection.main.head);
          if (!/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])(?:\s|$)/.test(line.text)) return false;
          const block = planBlock(state, state.selection.main.head);
          return block.name === 'ListItem' && (continueNumberedTask(editor) || continueList(editor));
        } },
        { key: 'Tab', run: () => indent(2) },
        { key: 'Shift-Tab', run: () => indent(-2) },
        { key: 'Backspace', run(editor) {
          if (sourceMode || !editor.state.selection.main.empty) return false;
          const line = editor.state.doc.lineAt(editor.state.selection.main.head);
          if (editor.state.selection.main.head !== line.from || line.number < 2) return false;
          const previous = editor.state.doc.line(line.number - 1);
          return isTopplanIndentComment(previous.text) && indent(-2);
        } },
        ...historyKeymap, ...defaultKeymap,
      ]),
      display.of(appearance(sourceMode, reading, proof, images, activeFilePath)),
      EditorView.domEventHandlers({ focus: () => { onFocus(); }, contextmenu: openNumberMenu }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) for (const bookmark of imageBookmarks) {
          const empty = bookmark.from === bookmark.to;
          bookmark.from = update.changes.mapPos(bookmark.from, 1);
          bookmark.to = empty ? bookmark.from : Math.max(bookmark.from, update.changes.mapPos(bookmark.to, -1));
        }
        if (update.docChanged && !update.transactions.some(tr => tr.annotation(Transaction.remote))) {
          rawDocument = editedSource(update);
          onChange(rawDocument);
          chapterForm = null;
        }
        if (update.docChanged || update.selectionSet || syntaxTree(update.startState) !== syntaxTree(update.state)) refreshTools(update.state);
      }),
      EditorView.theme({ '&': {height: '100%'}, '.cm-scroller': {overflow: 'auto'} }),
    ] });
  }

  function refreshTools(state: EditorState) {
    const {doc} = state;
    const selection = state.selection.main;
    currentLine = doc.lineAt(selection.head).number;
    onLine(currentLine);
    if (outline) {
      const tree = outlineDoc === doc && outlineTree?.length === doc.length
        ? outlineTree
        : ensureSyntaxTree(state, doc.length, 40) ?? syntaxTree(state);
      if (outlineDoc !== doc || outlineTree !== tree) {
        outlineDoc = doc;
        outlineTree = tree;
        chapters = planChapters(state, tree);
      }
      currentChapter = undefined;
      for (const chapter of chapters) {
        if (chapter.from > selection.head) break;
        currentChapter = chapter;
      }
    }
    if (proof) {
      const from = planBlock(state, selection.from).from;
      const to = planBlock(state, selection.empty ? selection.to : selection.to - 1).to;
      const first = doc.lineAt(from).number;
      const last = doc.lineAt(Math.max(from, to)).number;
      const start = Math.max(1, first - 1);
      const end = Math.min(doc.lines, last + 1);
      excerpt = { from: first, to: last, start, source: doc.sliceString(from, to), lines: Array.from({length: end - start + 1}, (_, i) => doc.line(start + i).text) };
    }
  }

  function sync(editor: EditorView, path: string | null, raw: string) {
    if (path !== documentPath) lineEnding = '\n';
    const doc = sourceDocument(raw);
    if (path !== documentPath) {
      states.set(documentPath, editor.state);
      imageBookmarks.clear();
      documentPath = path;
      const cached = states.get(path);
      editor.setState(cached?.doc.toString() === doc ? cached : stateFor(doc));
      editor.dispatch({ effects: display.reconfigure(appearance(sourceMode, reading, proof, images, path)) });
      chapterForm = null;
      refreshTools(editor.state);
    } else if (editor.state.doc.toString() !== doc) {
      imageBookmarks.clear();
      editor.setState(stateFor(doc));
      chapterForm = null;
      refreshTools(editor.state);
    }
  }

  function sourceDocument(raw: string) {
    rawDocument = raw;
    byteOrderMark = raw.startsWith('\ufeff') ? '\ufeff' : '';
    lineEnding = raw.match(/\r\n|\r|\n/)?.[0] ?? lineEnding;
    return raw.slice(byteOrderMark.length).replace(/\r\n?/g, '\n');
  }

  function editedSource(update: ViewUpdate): string {
    const endings = rawDocument.match(/\r\n|\r|\n/g);
    if (!endings?.some(ending => ending !== lineEnding)) {
      return byteOrderMark + update.state.doc.toString().replaceAll('\n', lineEnding);
    }

    const previous = update.startState.doc;
    const offsets = [byteOrderMark.length];
    for (const ending of endings) offsets.push(offsets[offsets.length - 1] + ending.length - 1);
    const rawAt = (position: number) => position + offsets[previous.lineAt(position).number - 1];
    let result = '';
    let last = 0;
    update.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      const start = rawAt(from);
      result += rawDocument.slice(last, start) + inserted.sliceString(0, inserted.length, lineEnding);
      last = rawAt(to);
    });
    return result + rawDocument.slice(last);
  }

  onMount(() => {
    const editor = new EditorView({parent: host, state: stateFor(sourceDocument(value))});
    view = editor;
    return () => {
      modeMotion?.cancel();
      insertionMotion?.cancel();
      imageBookmarks.clear();
      editor.destroy();
    };
  });

  $: if (view) sync(view, activeFilePath, value);
  $: if (view) {
    view.dispatch({effects: display.reconfigure(appearance(sourceMode, reading, proof, images, activeFilePath))});
    if (sourceMode !== lastSourceMode || reading !== lastReadingStyle) {
      modeMotion?.cancel();
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        modeMotion = view.contentDOM.animate([{ opacity: 0.78 }, { opacity: 1 }], { duration: 145, easing: 'ease-out' });
      }
      lastSourceMode = sourceMode;
      lastReadingStyle = reading;
    }
    if (!outline) chapterForm = null;
    refreshTools(view.state);
  }

  function edit(changes: ChangeSpec, anchor?: number) {
    if (!view) return;
    view.dispatch({
      changes, selection: anchor === undefined ? undefined : {anchor}, scrollIntoView: true,
      annotations: isolateHistory.of('full'), userEvent: 'input.command',
    });
    view.focus();
    if (anchor !== undefined && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const doc = view.state.doc;
      const lineFrom = doc.lineAt(anchor).from;
      view.requestMeasure({
        read(editor) {
          if (editor.state.doc !== doc || lineFrom < editor.viewport.from || lineFrom > editor.viewport.to) return null;
          const { node } = editor.domAtPos(lineFrom);
          return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.cm-line');
        },
        write(line) {
          if (!line) return;
          insertionMotion?.cancel();
          insertionMotion = line.animate([{ backgroundColor: 'var(--accent-soft)' }, {}], { duration: 180, easing: 'ease-out' });
        },
      });
    }
  }

  export function insertText(content: string) {
    if (!view) return;
    const {from, to} = view.state.selection.main;
    const insert = content.replace(/\r\n?/g, '\n');
    edit({from, to, insert}, from + insert.length);
  }

  export async function insertImage(load: () => Promise<string>) {
    if (!view) return;
    const {from, to} = view.state.selection.main;
    const bookmark = {from, to};
    imageBookmarks.add(bookmark);
    try {
      const path = await load();
      if (!imageBookmarks.has(bookmark)) return;
      const insert = '\n\n![](' + path + ')\n';
      edit({...bookmark, insert}, bookmark.from + insert.length);
    } finally {
      imageBookmarks.delete(bookmark);
    }
  }

  export function focus() { view?.focus(); }

  export function undoEdit() {
    if (view) { undo(view); view.focus(); }
  }

  export function toggleTaskMarkerAtLineStart() {
    if (!view) return;
    const {state} = view;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const next = toggleTaskMarkerOnLine(line.text, 1);
    if (next === line.text) return;
    const offset = Math.max(0, Math.min(next.length, head - line.from + next.length - line.length));
    edit({from: line.from, to: line.to, insert: next}, line.from + offset);
  }

  function openNumberMenu(event: MouseEvent, editor: EditorView) {
    if (sourceMode || editor.state.readOnly || !(event.target instanceof Element)) return false;
    const marker = event.target.closest<HTMLElement>('[data-plan-ordinal]');
    if (!marker) return false;
    const line = editor.state.doc.lineAt(editor.posAtDOM(marker)).number;
    if (!planListPrefix(editor.state.doc.line(line).text)?.number) return false;
    const anchor = marker.getBoundingClientRect();
    numberMenu = {
      line, doc: editor.state.doc,
      x: Math.max(8, Math.min(event.clientX || anchor.left, window.innerWidth - 170)),
      y: Math.max(8, Math.min(event.clientY || anchor.bottom, window.innerHeight - 48)),
    };
    void tick().then(() => numberMenuButton?.focus());
    return true;
  }

  function closeNumberMenu(event: PointerEvent) {
    if (numberMenu && event.target instanceof Node && !numberMenuButton?.contains(event.target)) numberMenu = null;
  }

  function restartSelectedNumbering() {
    const target = numberMenu;
    numberMenu = null;
    if (!view || !target || target.doc !== view.state.doc) return;
    const changes = restartPlanNumbering(view.state, target.line);
    if (changes.length) edit(changes);
  }

  function continueNumberedTask(editor: EditorView) {
    const {state} = editor;
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const prefix = planListPrefix(line.text);
    if (!prefix?.task || !prefix.number || /^\d/.test(prefix.marker) || head < line.from + prefix.contentFrom) return false;
    if (!line.text.slice(prefix.contentFrom).trim()) {
      edit({from: line.from, to: line.to}, line.from);
      return true;
    }
    const {number} = prefix;
    const insertedPrefix = line.text.slice(0, number.from).replace(/\[[xX]\]/, '[ ]');
    const insert = '\n' + insertedPrefix + (number.value + 1) + line.text.slice(number.to, prefix.contentFrom);
    const following = planTaskNumberLines(state, line.number).slice(1).map((item, index) => ({
      from: item.line.from + item.number.from,
      to: item.line.from + item.number.to,
      insert: String(number.value + index + 2),
    }));
    edit([{from: head, insert}, ...following], head + insert.length);
    return true;
  }

  function indent(amount: number) {
    if (!view) return false;
    const {state} = view;
    const line = state.doc.lineAt(state.selection.main.head);
    if (!sourceMode) {
      const listChanges = planListIndent(state, line.number, amount);
      if (listChanges) {
        if (listChanges.length) edit(listChanges, state.changes(listChanges).mapPos(state.selection.main.head, 1));
        return true;
      }
    }
    const prior = line.number > 1 ? state.doc.line(line.number - 1) : null;
    const metadata = !sourceMode && prior && isTopplanIndentComment(prior.text) ? prior : null;
    const block = planBlock(state, state.selection.main.head);
    if (!sourceMode && !['FencedCode', 'CodeBlock', 'Table', 'ListItem', 'Blockquote'].includes(block.name)
        && !/^\s*[-*+]\s+\[[ xX]\]/.test(line.text) && line.text.trim()) {
      const previous = metadata ? Number(metadata.text.match(/\d+/)?.[0] ?? 0) : 0;
      const next = Math.max(0, previous + amount);
      if (next === previous) return false;
      const from = metadata?.from ?? line.from;
      const insert = next ? '<!-- topplan-indent:' + next + ' -->\n' : '';
      edit({from, to: line.from, insert}, state.selection.main.head + insert.length - (line.from - from));
      return true;
    }
    const length = Math.min(2, line.text.match(/^ */)?.[0].length ?? 0);
    if (amount < 0 && !length) return false;
    const removed = amount < 0 ? length : 0;
    const insert = amount > 0 ? '  ' : '';
    edit({from: line.from, to: line.from + removed, insert}, Math.max(line.from, state.selection.main.head + insert.length - removed));
    return true;
  }

  function jump(line: number) {
    if (!view) return;
    const from = view.state.doc.line(line).from;
    view.dispatch({selection: {anchor: from}, effects: EditorView.scrollIntoView(from, {y:'start',yMargin:18})});
    view.focus();
  }

  function startChapter(chapter?: Chapter) {
    if (!view) return;
    const {state} = view;
    const line = state.doc.lineAt(state.selection.main.head);
    const block = planBlock(state, state.selection.main.head);
    const body = block.name === 'Paragraph' && block.from === line.from && block.to === line.to ? line.text.trim() : null;
    chapterDraft = chapter?.title ?? body ?? '';
    chapterLevel = chapter?.level ?? 2;
    placement = body !== null ? 'at' : 'before';
    chapterForm = {chapter, line: line.number, before: state.doc.lineAt(block.from).number, body};
    void tick().then(() => { if (chapterForm && !chapterDialog.open) chapterDialog.showModal(); });
  }

  function applyChapter(remove = false) {
    if (!view || !chapterForm) return;
    const {state} = view;
    const {doc} = state;
    const {chapter, line, before} = chapterForm;
    const title = chapterDraft.trim().replace(/\r?\n/g, ' ');
    if (!title) return;
    const heading = '#'.repeat(chapterLevel) + ' ' + title;
    chapterDialog.close();
    chapterForm = null;
    if (chapter) {
      const insert = remove ? title : chapter.setext && chapterLevel <= 2
        ? title + '\n' + (chapterLevel === 1 ? '=' : '-').repeat(3)
        : heading + chapter.closing;
      edit({from: chapter.from, to: chapter.to, insert}, chapter.from + insert.length);
      return;
    }
    if (placement === 'at') {
      const target = doc.line(line);
      edit({from: target.from, to: target.to, insert: heading}, target.from + heading.length);
    } else if (placement === 'end') {
      const gap = doc.length && !doc.toString().endsWith('\n\n') ? (doc.line(doc.lines).length ? '\n\n' : '\n') : '';
      edit({from: doc.length, insert: gap + heading}, doc.length + gap.length + heading.length);
    } else {
      const target = doc.line(before);
      edit({from: target.from, insert: heading + '\n\n'}, target.from + heading.length);
    }
  }

  export function getDebugSnapshot() {
    if (!view) return null;
    return {
      selectedSourceLine: currentLine,
      blocks: [...host.querySelectorAll('.cm-line')].map(el => {
        const pos = view!.posAtDOM(el);
        const line = view!.state.doc.lineAt(pos);
        const {top, bottom, left} = el.getBoundingClientRect();
        return {top, bottom, left, line: line.number, text: line.text, blank: line.length === 0};
      }),
    };
  }
</script>

<svelte:window onpointerdown={closeNumberMenu} />
<div class="plan-workbench" class:has-proof={proof} class:has-outline={outline} style:--editor-zoom={zoom}>
  {#if outline}
    <aside class="plan-outline" aria-label={text.planOutline}>
      <div class="plan-tool-heading"><strong>{text.planOutline}</strong><button class="bottom-icon" title={text.close} onclick={onCloseOutline}><X size={14}/></button></div>
      {#each chapters as chapter (chapter.from)}
        <div class="plan-chapter" class:current={chapter === currentChapter} style:--chapter-depth={chapter.level - 1}>
          <button title={chapter.title} aria-current={chapter === currentChapter ? 'location' : undefined} onclick={() => jump(chapter.line)}>{chapter.title}</button>
          <button class="bottom-icon" title={text.planEditChapter} aria-label={text.planEditChapter + ' ' + chapter.title} onclick={() => startChapter(chapter)}><Pencil size={13}/></button>
        </div>
      {/each}
      <button class="plan-add-chapter" onclick={() => startChapter()}><Plus size={14}/>{text.planAddChapter}</button>
    </aside>
  {/if}
  <div bind:this={host} class="editor-host plan-editor" class:plan-source={sourceMode} data-reading={reading}></div>
  {#if numberMenu}
    <button class="plan-number-menu" bind:this={numberMenuButton} style:left={numberMenu.x + 'px'} style:top={numberMenu.y + 'px'}
      onclick={restartSelectedNumbering} onkeydown={(event) => {
        if (event.key === 'Escape') { numberMenu = null; view?.focus(); }
      }}>{text.planRestartNumbering}</button>
  {/if}
  {#if proof}
    <aside class="plan-proof" aria-label={text.planProof}>
      <div class="plan-tool-heading">
        <strong>{sourceMode ? text.planBlockPreview : text.planBlockSource}</strong>
        <small>{text.planLine} {excerpt.from}{excerpt.to === excerpt.from ? '' : '–' + excerpt.to}</small>
        {#if !sourceMode}<button class="plan-proof-link" onclick={onSource}>{text.planSource} ↗</button>{/if}
        <button class="bottom-icon" title={text.close} onclick={onCloseProof}><X size={14}/></button>
      </div>
      {#if sourceMode}
        {#if excerpt.source.trim()}
          <RichMarkdownEditor value={excerpt.source} {images} {activeFilePath} editable={false} compact />
        {/if}
      {:else}
        <div class="plan-proof-lines">
          {#each excerpt.lines as line, i}
            <div class:current={excerpt.start + i >= excerpt.from && excerpt.start + i <= excerpt.to}>
              <small>{excerpt.start + i}</small><code>{line || ' '}</code>
            </div>
          {/each}
        </div>
      {/if}
    </aside>
  {/if}
  {#if chapterForm}
    <dialog bind:this={chapterDialog} class="plan-chapter-dialog"
      aria-label={chapterForm.chapter ? text.planEditChapter : text.planAddChapter}
      oncancel={() => {chapterForm = null;}}>
        <form class="plan-chapter-form" onsubmit={event => { event.preventDefault(); applyChapter(); }}>
          <header>
            <h2>{chapterForm.chapter ? text.planEditChapter : text.planAddChapter}</h2>
            <button type="button" class="bottom-icon" title={text.close} onclick={() => chapterForm = null}><X size={14}/></button>
          </header>
          <label>{text.planChapterTitle}<input required bind:value={chapterDraft} /></label>
          <label>{text.planChapterLevel}<select bind:value={chapterLevel}>
            {#each [1, 2, 3, 4, 5, 6] as level}<option value={level}>H{level}</option>{/each}
          </select></label>
          {#if !chapterForm.chapter}
            <label>{text.planChapterPosition}<select bind:value={placement}>
              {#if chapterForm.body !== null}<option value="at">{text.planUseCurrent} · {chapterForm.line}</option>{/if}
              <option value="before">{text.planInsertBefore} · {chapterForm.before}</option>
              <option value="end">{text.planAppendChapter}</option>
            </select></label>
          {/if}
          <div class="plan-form-actions">
            <button type="submit">{text.planApply}</button>
            {#if chapterForm.chapter}<button type="button" onclick={() => applyChapter(true)}>{text.planDemote}</button>{/if}
            <button type="button" onclick={() => chapterForm = null}>{text.cancel}</button>
          </div>
        </form>
    </dialog>
  {/if}
</div>
