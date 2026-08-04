<script lang="ts">
  import { normalizeEscapedInlineMarkdown, toggleTaskCheckboxAtLine, topplanVisualIndentLines } from './markdownView';

  type MiniLine =
    | { kind: 'heading'; key: string; lineIndex: number; text: string; level: number; visualIndent: number }
    | { kind: 'task'; key: string; lineIndex: number; text: string; checked: boolean; visualIndent: number }
    | { kind: 'quote'; key: string; lineIndex: number; text: string; depth: number; visualIndent: number }
    | { kind: 'text'; key: string; lineIndex: number; text: string; visualIndent: number }
    | { kind: 'space'; key: string; lineIndex: number; visualIndent: number };

  export let value = '';
  export let editable = false;
  export let onChange: (value: string) => void = () => {};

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
        return { kind: 'heading', key, lineIndex, level: heading[1].length, text: stripInline(heading[2]), visualIndent };
      }

      const task = line.match(/^(\s*[-*+]\s+\[)( |x|X)(\]\s*)(.*)$/);
      if (task) {
        return { kind: 'task', key, lineIndex, checked: task[2].toLowerCase() === 'x', text: stripInline(task[4]), visualIndent };
      }

      const quote = line.match(/^\s*(>+)(?:\s?(.*))$/);
      if (quote) {
        return { kind: 'quote', key, lineIndex, text: stripInline(quote[2] ?? ''), depth: quote[1].length, visualIndent };
      }

      const text = stripInline(line.replace(/^\s*[-*+]\s+/, ''));
      return text ? { kind: 'text', key, lineIndex, text, visualIndent } : { kind: 'space', key, lineIndex, visualIndent };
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

  function replaceLineText(markdown: string, lineIndex: number, nextText: string): string {
    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return markdown;
    }

    const line = lines[lineIndex];
    const prefix = line.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+\[[ xX]\]\s*|>+\s?|[-*+]\s+)?)/)?.[1] ?? '';
    const currentContent = line.slice(prefix.length);
    const visibleText = stripInline(currentContent);
    if (visibleText && currentContent.includes(visibleText)) {
      lines[lineIndex] = `${prefix}${currentContent.replace(visibleText, nextText)}`;
    } else {
      lines[lineIndex] = `${prefix}${nextText}`;
    }
    return lines.join('\n');
  }

  function updateLineText(lineIndex: number, event: Event): void {
    const target = event.currentTarget as HTMLElement;
    const next = replaceLineText(value, lineIndex, target.textContent ?? '');
    if (next !== value) {
      onChange(next);
    }
  }

  function preventLineBreak(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
    }
  }

  $: lines = parseLines(value);
</script>

<div class:editable class="mini-note-content" aria-label="TopPlan mini note">
  {#each lines as line}
    {#if line.kind === 'heading'}
      <div class:level-one={line.level <= 2} class="mini-heading" style={`margin-left: ${line.visualIndent}em`}>
        <span
          class="mini-line-text"
          contenteditable={editable}
          role={editable ? 'textbox' : undefined}
          aria-label={editable ? '编辑便签文字' : undefined}
          oninput={(event) => updateLineText(line.lineIndex, event)}
          onkeydown={preventLineBreak}
        >{line.text || ' '}</span>
      </div>
    {:else if line.kind === 'task'}
      <div class:done={line.checked} class="mini-task" style={`margin-left: ${line.visualIndent}em`}>
        <input type="checkbox" checked={line.checked} onchange={() => toggleTask(line.lineIndex)} />
        <span
          class="mini-line-text"
          contenteditable={editable}
          role={editable ? 'textbox' : undefined}
          aria-label={editable ? '编辑便签文字' : undefined}
          oninput={(event) => updateLineText(line.lineIndex, event)}
          onkeydown={preventLineBreak}
        >{line.text || ' '}</span>
      </div>
    {:else if line.kind === 'quote'}
      <div class="mini-quote" style={`margin-left: ${line.visualIndent + (line.depth - 1) * 0.85}em`}>
        <span
          class="mini-line-text"
          contenteditable={editable}
          role={editable ? 'textbox' : undefined}
          aria-label={editable ? '编辑便签文字' : undefined}
          oninput={(event) => updateLineText(line.lineIndex, event)}
          onkeydown={preventLineBreak}
        >{line.text || ' '}</span>
      </div>
    {:else if line.kind === 'text'}
      <div class="mini-text" style={`margin-left: ${line.visualIndent}em`}>
        <span
          class="mini-line-text"
          contenteditable={editable}
          role={editable ? 'textbox' : undefined}
          aria-label={editable ? '编辑便签文字' : undefined}
          oninput={(event) => updateLineText(line.lineIndex, event)}
          onkeydown={preventLineBreak}
        >{line.text || ' '}</span>
      </div>
    {:else}
      <div class="mini-space"></div>
    {/if}
  {/each}
</div>
