<script module lang="ts">
  export type QuickNoteFormat = 'tag' | 'bullet' | 'number' | 'task' | 'bold' | 'italic' | 'strike' | 'code';
</script>

<script lang="ts">
  import { Bold, Code, Hash, Italic, List, ListOrdered, SquareCheck, Strikethrough } from '@lucide/svelte';
  export let text: Record<string, string>;
  export let expanded = false;
  export let imageBusy = false;
  export let groupId: string;
  export let onImage: () => void;
  export let onFormat: (format: QuickNoteFormat) => void;

  const formats = [
    ['tag', 'noteFormatTag', Hash], ['bullet', 'noteFormatBullet', List], ['number', 'noteFormatNumber', ListOrdered],
    ['task', 'noteFormatTask', SquareCheck], ['bold', 'noteFormatBold', Bold], ['italic', 'noteFormatItalic', Italic],
    ['strike', 'noteFormatStrike', Strikethrough], ['code', 'noteFormatCode', Code],
  ] as const;
</script>

<button type="button" class="qn-composer-tool" title={text.noteAddImage} aria-label={text.noteAddImage} disabled={imageBusy} onclick={onImage}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <circle cx="8" cy="8" r="1.5" /><path d="m4 18 5-5 3 3 5-6 4 5" />
  </svg>
</button>
<button type="button" class:active={expanded} class="qn-composer-tool qn-composer-format-trigger"
  title={text.noteFormat} aria-label={text.noteFormat} aria-expanded={expanded} aria-controls={groupId}
  onclick={() => (expanded = !expanded)}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m3 18 5-13 5 13m-8-4h6m4-4h6m-3 0v8" />
  </svg>
</button>
<div id={groupId} class="qn-composer-formats" class:expanded inert={!expanded} aria-hidden={!expanded}>
  <div class="qn-composer-format-strip" role="group" aria-label={text.noteFormat}>
    {#each formats as [key, label, Icon]}
      <button type="button" class="qn-composer-tool" title={text[label]} aria-label={text[label]}
        onmousedown={(event) => event.preventDefault()} onclick={() => onFormat(key)}>
        <Icon size={15} aria-hidden="true" />
      </button>
    {/each}
  </div>
</div>
