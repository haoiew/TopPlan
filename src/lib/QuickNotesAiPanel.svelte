<script lang="ts">
  import { ArrowDown, ChevronDown, ChevronRight, FileDown, LoaderCircle, RotateCw, Sparkles, Trash2, X } from '@lucide/svelte';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
  import { QUICK_NOTES_BRIEF_MARKER } from './quickNotesAi';
  import { extractAiKeywords } from './quickNotes';

  export let text: Record<string, string>;
  export let kind: 'polish' | 'summary';
  export let phase: 'streaming' | 'ready' | 'error';
  export let title: string;
  export let body: string;
  export let error: string | null;
  export let progress: {
    inputTokens: number;
    outputTokens: number;
    inputEstimated: boolean;
    outputEstimated: boolean;
  } | null;
  export let thinking: string;
  export let saving = false;
  export let imageData: Record<string, string>;
  export let activeFilePath: string | null;
  export let onCancel: () => void;
  export let onRetry: () => void;
  export let onHide: () => void;
  export let onDelete: () => void;
  export let onExport: () => void;
  export let onShowOriginals: () => void;
  let resultHeight = 0;
  let contentHeight = 0;
  let fullResult = false;

  $: kindLabel = kind === 'polish' ? text.quickNotesAiPolish : text.quickNotesAiSummary;
  $: regenerateLabel = kind === 'polish' ? text.regeneratePolish : text.regenerateSummary;
  $: streamingStatus = saving ? text.saving
    : thinking.trim() && !body.trim() ? text.quickNotesAiThinking : text.aiGenerating;
  $: isBrief = body.startsWith(QUICK_NOTES_BRIEF_MARKER);
  $: resultMarkdown = isBrief ? extractAiKeywords(body.slice(QUICK_NOTES_BRIEF_MARKER.length)).body : body;

  function formatTokens(count: number, estimated: boolean): string {
    return `${estimated ? '≈' : ''}${count.toLocaleString()}`;
  }
</script>

<section class="ai-card" class:ai-card-ready={phase === 'ready'} aria-label={kindLabel}>
  <header class="card-header">
    <h3 class="kind-label"><Sparkles size={14} aria-hidden="true" />{kindLabel}</h3>
    <div class="actions">
      {#if phase === 'streaming'}
        <button type="button" class="label-button" aria-label={text.cancelGeneration} onclick={onCancel} disabled={saving}>
          {text.cancel}
        </button>
      {:else}
        {#if phase === 'ready'}
          <button type="button" class="action-icon" title={regenerateLabel} aria-label={regenerateLabel} onclick={onRetry}>
            <RotateCw size={15} aria-hidden="true" />
          </button>
          {#if kind === 'summary'}
            <button type="button" class="action-icon" title={text.exportSummary} aria-label={text.exportSummary} onclick={onExport}>
              <FileDown size={15} aria-hidden="true" />
            </button>
          {/if}
          <button type="button" class="action-icon delete-button" title={text.deleteAiVersion} aria-label={text.deleteAiVersion} onclick={onDelete}>
            <Trash2 size={15} aria-hidden="true" />
          </button>
        {:else}
          <button type="button" class="label-button accent-button" onclick={onRetry}>{text.retry}</button>
        {/if}
        <button type="button" class="action-icon" title={text.close} aria-label={text.close} onclick={onHide}>
          <X size={16} aria-hidden="true" />
        </button>
      {/if}
    </div>
  </header>

  {#if phase === 'ready'}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can focus and scroll long results.) -->
    <div class="result" class:full-result={fullResult} class:brief={isBrief} role="region" aria-label={title || kindLabel} tabindex="0" bind:clientHeight={resultHeight}>
      <div bind:offsetHeight={contentHeight}>
        {#if title}
          <h4 class="result-title">{title}</h4>
        {/if}
        {#if resultMarkdown.trim()}
          <RichMarkdownEditor value={resultMarkdown} {imageData} {activeFilePath} compact quickNoteTasks editable={false} />
        {/if}
      </div>
    </div>
  {:else if phase === 'streaming'}
    <p class="status" role="status">
      <LoaderCircle class="spinner" size={14} aria-hidden="true" />
      {streamingStatus}
    </p>
  {:else}
    <div class="failure" role="alert">
      <p>{text.aiGenerationFailed}</p>
      {#if error}
        <p class="failure-detail">{error}</p>
      {/if}
    </div>
  {/if}

  {#if phase === 'ready' || progress}
    <footer class="card-footer">
      {#if progress}
        <details class="usage">
          <summary><ChevronRight size={12} aria-hidden="true" />{text.quickNotesAiUsage}</summary>
          <dl>
            <dt>{text.usageInputTokens}</dt>
            <dd>{formatTokens(progress.inputTokens, progress.inputEstimated)}</dd>
            <dt>{text.usageOutputTokens}</dt>
            <dd>{formatTokens(progress.outputTokens, progress.outputEstimated)}</dd>
          </dl>
        </details>
      {/if}
      {#if phase === 'ready'}
        {#if fullResult || contentHeight > resultHeight}
          <button type="button" class="label-button result-toggle" aria-expanded={fullResult} onclick={() => (fullResult = !fullResult)}>
            {fullResult ? text.quickNotesAiCollapse : text.quickNotesAiExpand}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        {/if}
        <button type="button" class="label-button accent-button originals" onclick={onShowOriginals}>
          {text.quickNotesAiShowOriginals}
          <ArrowDown size={12} aria-hidden="true" />
        </button>
      {/if}
    </footer>
  {/if}
</section>

<style>
  .ai-card {
    --card-muted: var(--workbench-label, color-mix(in srgb, var(--muted) 68%, var(--ink)));
    --card-action: var(--workbench-action, color-mix(in srgb, var(--accent-strong) 68%, var(--ink)));
    --card-edge: color-mix(in srgb, var(--muted) 12%, var(--surface));
    --card-wash: color-mix(in srgb, var(--accent-strong) 8%, var(--surface));
    --card-gutter: clamp(1rem, 4.8vw, 1.375rem);
    min-inline-size: 0;
    border: 1px solid var(--card-edge);
    border-radius: 0.875rem;
    background: var(--surface);
    box-shadow: var(--note-shadow);
    color: var(--ink);
    font-family: var(--workbench-body, inherit);
    overflow-wrap: anywhere;
  }

  .card-header,
  .card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.375rem 0.625rem;
  }

  .card-header { padding: 0.5rem var(--card-gutter); }

  .kind-label {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    margin: 0;
    color: var(--card-action);
    font-size: 0.75rem;
    font-weight: 650;
    line-height: 1.4;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem;
    margin-inline-start: auto;
  }

  .ai-card-ready .card-header { padding-block: 0.75rem 0.45rem; }

  .action-icon,
  .label-button {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    min-block-size: 1.75rem;
    padding: 0 0.4375rem;
    border: 0;
    border-radius: 0.3125rem;
    background: transparent;
    color: var(--card-muted);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  .action-icon {
    inline-size: 1.75rem;
    padding: 0;
  }

  .accent-button {
    color: var(--card-action);
    font-weight: 600;
  }

  button:hover {
    background: var(--accent-soft);
  }

  .delete-button:hover {
    background: color-mix(in srgb, var(--danger) 10%, var(--surface));
    color: color-mix(in srgb, var(--danger) 75%, var(--ink));
  }

  .label-button:disabled { opacity: .5; cursor: default; }

  button:focus-visible,
  summary:focus-visible,
  .result:focus-visible {
    outline: 2px solid var(--card-action);
    outline-offset: -2px;
  }

  .result {
    --result-indent: 1.42rem;
    max-block-size: min(44vh, 17.5rem);
    overflow: auto;
    scrollbar-width: thin;
    padding-inline: var(--card-gutter);
  }

  .result.brief { max-block-size: min(56vh, 22rem); }
  .result.full-result { max-block-size: none; overflow: visible; }
  .result > div { padding-block: 0.22rem 0.9rem; }

  .result-title {
    margin: 0 0 0.72rem;
    font-size: 1.12rem;
    font-weight: 700;
    line-height: 1.35;
    text-wrap: balance;
  }

  .result :global(.rich-editor-host.rich-editor-compact .ProseMirror) {
    min-block-size: 0;
    padding: 0;
    font: inherit;
    font-size: 0.875rem;
    line-height: 1.68;
  }

  .result :global(.ProseMirror > :is(h2, h3, h4)) {
    margin-block: 1.08em 0.35em;
    color: var(--card-action);
    font-size: 0.94em;
    font-weight: 650;
    line-height: 1.5;
  }
  .brief :global(.rich-editor-compact .ProseMirror > blockquote:first-child) {
    padding: 0.65rem 0.72rem;
    margin: 0 0 0.68rem;
    border: 0;
    border-radius: 0.45rem;
    background: var(--card-wash);
    color: var(--ink);
    font-style: normal;
  }
  .brief :global(.ProseMirror > blockquote:first-child > p) { margin: 0; }
  .result :global(.ProseMirror hr) {
    height: 1px;
    margin-block: 0.65em;
    border: 0;
    background: var(--card-edge);
  }
  .result :global(.ProseMirror > :first-child) { margin-block-start: 0; }
  .result :global(.ProseMirror > :last-child) { margin-block-end: 0; }
  .result :global(.ProseMirror > p:last-child:has(> br.ProseMirror-trailingBreak:only-child)) { display: none; }

  .result :global(.rich-editor-compact .ProseMirror :is(ul, ol)) {
    margin-block: 0.28em 0.52em;
    padding-inline: 0;
  }
  .result :global(.rich-editor-compact .ProseMirror ol) {
    list-style-position: outside;
    padding-inline-start: var(--result-indent);
  }
  .result :global(.ProseMirror ol > li) { padding-inline-start: 0; }
  .result :global(.ProseMirror ul > li:not([data-checked])) {
    position: relative;
    list-style-type: none;
    padding-inline-start: var(--result-indent);
  }
  .result :global(.ProseMirror ul > li:not([data-checked])::before) {
    position: absolute;
    inset-inline-start: 0.3rem;
    inset-block-start: 0.78em;
    inline-size: 0.28rem;
    block-size: 0.28rem;
    border-radius: 50%;
    background: var(--card-muted);
    content: '';
  }
  .result :global(.ProseMirror ul > li[data-checked]) {
    gap: 0;
    padding-inline-start: 0;
    margin-block: 0.38em;
    opacity: 1;
  }
  .result :global(.ProseMirror li[data-checked] > label) {
    flex-basis: var(--result-indent);
    justify-content: flex-start;
  }
  .result :global(.ProseMirror li[data-checked] input[type='checkbox']) {
    inline-size: 0.87rem;
    block-size: 0.87rem;
    box-shadow: none;
  }
  .result :global(.ProseMirror li > p) { margin-block: 0; }
  .result :global(.ProseMirror a) { color: var(--card-action); text-decoration: underline; }
  .result :global(.ProseMirror a[href^='QuickNotes/' i]) {
    display: inline-flex;
    align-items: center;
    vertical-align: 0.06em;
    gap: 0.23rem;
    margin-inline: 0.18rem 0.06rem;
    padding: 0.12em 0.45em;
    border-radius: 0.3rem;
    background: var(--card-wash);
    font-size: 0.79em;
    line-height: 1.44;
    font-variant-numeric: tabular-nums;
    text-decoration: none;
    white-space: nowrap;
  }
  .result :global(.ProseMirror a[href^='QuickNotes/' i]::before) { content: '↗' / ''; }
  .result :global(.ProseMirror a[href^='QuickNotes/' i]:hover) {
    background: var(--accent-soft);
    text-decoration: underline;
  }

  .status,
  .failure {
    margin: 0;
    padding: 0.1875rem var(--card-gutter) 0.75rem;
    font-size: 0.8125rem;
    line-height: 1.5;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--card-muted);
  }

  .status :global(.spinner) {
    flex: none;
    color: var(--card-action);
    animation: spin 1.2s linear infinite;
  }

  .failure > p { margin: 0; }
  .failure > p:first-child { color: color-mix(in srgb, var(--danger) 70%, var(--ink)); font-weight: 600; }
  .failure .failure-detail { margin-block-start: 0.25rem; color: var(--card-muted); }

  .card-footer {
    align-items: flex-start;
    margin-inline: var(--card-gutter);
    padding-block: 0 0.7rem;
  }

  .originals {
    margin-inline-start: auto;
    min-block-size: 1.875rem;
    padding-inline: 0.65rem;
    gap: 0.36rem;
    border-radius: 0.45rem;
    background: var(--card-wash);
    font-size: 0.79rem;
  }
  .result-toggle { min-block-size: 1.875rem; }
  .result-toggle[aria-expanded="true"] :global(svg) { transform: rotate(180deg); }

  .usage {
    min-inline-size: 0;
    color: var(--card-muted);
    font-size: 0.75rem;
    line-height: 1.5;
  }

  .usage summary {
    display: inline-flex;
    align-items: center;
    gap: 0.325rem;
    min-block-size: 1.875rem;
    border-radius: 0.3125rem;
    list-style: none;
    cursor: pointer;
  }
  .usage summary::-webkit-details-marker { display: none; }
  .usage[open] summary :global(svg) { transform: rotate(90deg); }

  .usage dl {
    display: grid;
    grid-template-columns: auto auto;
    gap: 0.125rem 0.625rem;
    margin: 0.2rem 0 0;
  }

  .usage dd {
    margin: 0;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  @keyframes spin {
    to { transform: rotate(1turn); }
  }

  @media (prefers-reduced-motion: reduce) {
    .status :global(.spinner) { animation: none; }
  }
</style>
