<script lang="ts">
  import { onMount } from 'svelte';
  import { defaultKeymap, history, historyKeymap, indentLess, indentMore, isolateHistory } from '@codemirror/commands';
  import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
  import { defaultHighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
  import { EditorState } from '@codemirror/state';
  import { EditorView, keymap, placeholder as showPlaceholder } from '@codemirror/view';
  import { serializeMarkdownImageDestination } from './markdownView';

  export let value: string;
  export let placeholder: string;
  export let label: string;
  export let onChange: (value: string) => void;
  export let onKeydown: (event: KeyboardEvent) => boolean;
  export let onPasteImage: (event: ClipboardEvent, insert: (value: string) => void) => Promise<boolean>;

  let host: HTMLDivElement;
  let view: EditorView | undefined;
  const imagePositions = new Set<{ from: number; to: number }>();

  function makeState(doc: string) {
    return EditorState.create({ doc, extensions: [
      markdown({ base: markdownLanguage }), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      EditorView.lineWrapping, history(), indentUnit.of('  '), showPlaceholder(placeholder),
      EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
      keymap.of([{ key: 'Tab', run: indentMore, shift: indentLess }, ...historyKeymap, ...defaultKeymap]),
      EditorView.domEventHandlers({
        paste(event, editor) {
          if (!Array.from(event.clipboardData?.items ?? []).some(item => item.type.startsWith('image/'))) return false;
          const { from, to } = editor.state.selection.main;
          const position = { from, to };
          imagePositions.add(position);
          void onPasteImage(event, (source) => {
            if (imagePositions.has(position)) replace(position.from, position.to, source, source.length, false);
          }).finally(() => imagePositions.delete(position));
          return event.defaultPrevented;
        },
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        for (const position of imagePositions) {
          const empty = position.from === position.to;
          position.from = update.changes.mapPos(position.from, 1);
          position.to = empty ? position.from : Math.max(position.from, update.changes.mapPos(position.to, -1));
        }
        onChange(update.state.doc.toString());
      }),
    ] });
  }

  onMount(() => {
    const editor = new EditorView({ parent: host, state: makeState(value) });
    view = editor;
    const handleKeydown = (event: KeyboardEvent) => onKeydown(event);
    editor.contentDOM.addEventListener('keydown', handleKeydown, true);
    return () => {
      imagePositions.clear();
      editor.contentDOM.removeEventListener('keydown', handleKeydown, true);
      editor.destroy();
      view = undefined;
    };
  });

  $: if (view && value !== view.state.doc.toString()) {
    imagePositions.clear();
    view.setState(makeState(value));
  }

  function replace(from: number, to: number, insert: string, offset = insert.length, focusAfter = true) {
    view?.dispatch({ changes: { from, to, insert }, selection: { anchor: from + offset },
      annotations: isolateHistory.of('full'), userEvent: 'input' });
    if (focusAfter) focus();
  }

  export function focus() { view?.focus(); }

  export function insertText(text: string) {
    if (!view) return;
    replace(view.state.selection.main.from, view.state.selection.main.to, text);
  }

  export function insertImage(path: string) {
    insertText('![](' + serializeMarkdownImageDestination(path, null) + ')');
  }

  export function toggleInline(marker: string) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc;
    const selected = doc.sliceString(from, to);
    if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= marker.length * 2) {
      replace(from, to, selected.slice(marker.length, -marker.length));
    } else if (from >= marker.length && doc.sliceString(from - marker.length, from) === marker
        && doc.sliceString(to, to + marker.length) === marker) {
      replace(from - marker.length, to + marker.length, selected);
    } else {
      replace(from, to, marker + selected + marker, marker.length + selected.length);
    }
  }

  export function toggleList(kind: 'bullet' | 'number' | 'task') {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc;
    const first = doc.lineAt(from);
    const last = doc.lineAt(Math.max(from, to - 1));
    const items = doc.sliceString(first.from, last.to).split('\n').map((line) => {
      const [, indent, marker, task, body] = /^([ \t]*)(?:(\d+[.)]|[-+*])(?:[ \t]+|$)(?:\[([ xX])\](?:[ \t]+|$))?)?(.*)$/.exec(line)!;
      return { indent, marker, task, body, kind: task !== undefined ? 'task' : /^\d/.test(marker ?? '') ? 'number' : marker ? 'bullet' : null };
    });
    const remove = items.every((item) => item.kind === kind);
    const insert = items.map(({indent, task, body}, i) => {
      const marker = remove ? '' : kind === 'task' ? '- [' + (task ?? ' ') + '] ' : kind === 'number' ? (i + 1) + '. ' : '- ';
      return indent + marker + body;
    }).join('\n');
    replace(first.from, last.to, insert);
  }
</script>

<div bind:this={host} class="qn-source-editor"></div>
