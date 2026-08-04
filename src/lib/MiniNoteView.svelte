<script lang="ts">
  import { tick } from 'svelte';
  import { normalizeEscapedInlineMarkdown, toggleTaskCheckboxAtLine, topplanVisualIndentLines } from './markdownView';

  type MiniLine =
    | { kind: 'heading'; key: string; text: string; level: number; visualIndent: number }
    | { kind: 'task'; key: string; text: string; checked: boolean; lineIndex: number; visualIndent: number }
    | { kind: 'quote'; key: string; text: string; depth: number; visualIndent: number }
    | { kind: 'text'; key: string; text: string; visualIndent: number }
    | { kind: 'space'; key: string; visualIndent: number };

  export let value = '';
  export let editable = false;
  export let onChange: (value: string) => void = () => {};
  let editor: HTMLTextAreaElement | null = null;
  let editorWasVisible = false;

  function stripInline(markdown: string): string {
    return normalizeEscapedInlineMarkdown(markdown)
      .replace(/<span\s+[^>]*data-topplan-time=["'][^"']*["'][^>]*>.*?<\/span>/gi, '')
      .replace(/<input\s+[^>]*data-topplan-task[^>]*checked[^>]*>/gi, '[x]')
      .replace(/<input\s+[^>]*data-topplan-task[^>]*>/gi, '[ ]')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
  }

  function parseLines(markdown: string): MiniLine[] {
    const parsed = topplanVisualIndentLines(markdown).map<MiniLine>(({ text: line, sourceLineIndex: lineIndex, visualIndent }) => {
      const key = `${lineIndex}-${line}`;
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        return { kind: 'heading', key, level: heading[1].length, text: stripInline(heading[2]), visualIndent };
      }

      const task = line.match(/^(\s*[-*+]\s+\[)( |x|X)(\]\s*)(.*)$/);
      if (task) {
        return { kind: 'task', key, checked: task[2].toLowerCase() === 'x', text: stripInline(task[4]), lineIndex, visualIndent };
      }

      const quote = line.match(/^\s*(>+)(?:\s?(.*))$/);
      if (quote) {
        return { kind: 'quote', key, text: stripInline(quote[2] ?? ''), depth: quote[1].length, visualIndent };
      }

      const text = stripInline(line.replace(/^\s*[-*+]\s+/, ''));
      return text ? { kind: 'text', key, text, visualIndent } : { kind: 'space', key, visualIndent };
    });
    while (parsed[0]?.kind === 'space') {
      parsed.shift();
    }
    while (parsed[parsed.length - 1]?.kind === 'space') {
      parsed.pop();
    }
    return parsed;
  }

  function toggleTask(lineIndex: number): void {
    onChange(toggleTaskCheckboxAtLine(value, lineIndex));
  }

  $: lines = parseLines(value);
  $: if (editable && !editorWasVisible) {
    editorWasVisible = true;
    void tick().then(() => editor?.focus());
  } else if (!editable) {
    editorWasVisible = false;
  }
</script>

<div class="mini-note-content" aria-label="TopPlan mini note">
  {#if editable}
    <textarea
      class="mini-note-editor"
      aria-label="Edit TopPlan mini note Markdown"
      value={value}
      bind:this={editor}
      spellcheck="false"
      oninput={(event) => onChange((event.currentTarget as HTMLTextAreaElement).value)}
    ></textarea>
  {:else}
    {#each lines as line}
      {#if line.kind === 'heading'}
        <div class:level-one={line.level <= 2} class="mini-heading" style={`margin-left: ${line.visualIndent}em`}>{line.text}</div>
      {:else if line.kind === 'task'}
        <div class:done={line.checked} class="mini-task" style={`margin-left: ${line.visualIndent}em`}>
          <input type="checkbox" checked={line.checked} onchange={() => toggleTask(line.lineIndex)} />
          <span>{line.text || ' '}</span>
        </div>
      {:else if line.kind === 'quote'}
        <div class="mini-quote" style={`margin-left: ${line.visualIndent + (line.depth - 1) * 0.85}em`}>{line.text || ' '}</div>
      {:else if line.kind === 'text'}
        <div class="mini-text" style={`margin-left: ${line.visualIndent}em`}>{line.text}</div>
      {:else}
        <div class="mini-space"></div>
      {/if}
    {/each}
  {/if}
</div>
