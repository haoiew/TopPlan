<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { ExternalLink, Eye, EyeOff, FolderOpen, Pipette, RefreshCw, Settings, Sparkles, Trash2, X } from '@lucide/svelte';
  import type { AppSettings, LanguageMode, ThemeMode } from '../types';
  import {
    clampColorChannel,
    clampHue,
    colorToHsv,
    colorToRgbValue,
    hsvToColor,
    normalizeColor,
    rgbValueToColor,
  } from './colorUtils';
  import { getAiUsage, openExternalUrl, testAiConnection, type AiUsageSummary } from './tauriClient';

  type SettingsTab = 'general' | 'quickNotes';

  export let settings: AppSettings;
  export let text: Record<string, string>;
  export let onClose: () => void;
  export let onUpdate: (next: Partial<AppSettings>) => void;
  export let chooseWorkspace: () => void;
  export let toggleDailyFile: () => void;
  export let toggleAutostart: () => void;
  export let setMiniOpacity: (value: string) => void;
  export let setMiniBackgroundColor: (color: string) => void;
  export let chooseQuickNotesFolder: () => void;
  export let revealScrollbars: () => void = () => {};

  const MINI_BACKGROUND_PRESETS = ['#ffffff', '#f7fbff', '#f4fbf2', '#fff8ec', '#fff6fa', '#f6f3ff'];
  const MINI_COLOR_CHANNELS: Array<{ key: 'r' | 'g' | 'b'; label: string }> = [
    { key: 'r', label: 'R' },
    { key: 'g', label: 'G' },
    { key: 'b', label: 'B' },
  ];
  const OFFICIAL_USAGE_URL = 'https://platform.xiaomimimo.com/#/console/usage';

  let activeTab: SettingsTab = 'general';
  let miniColorPickerOpen = false;
  let showApiKey = false;
  let capturingHotkey = false;
  let hotkeyDraft = settings.quickNotes.hotkey;
  let testing = false;
  let testResult: { ok: boolean; latencyMs?: number; models?: string[]; error?: string } | null = null;
  let usage: AiUsageSummary | null = null;
  let usageError = false;
  let scrollVisible = false;
  let scrollTimer: ReturnType<typeof setTimeout> | null = null;

  $: miniBackgroundHsv = colorToHsv(settings.miniNote.backgroundColor);
  $: miniBackgroundChannels = colorToRgbValue(settings.miniNote.backgroundColor);
  $: miniBackgroundHueColor = hsvToColor({ h: miniBackgroundHsv.h, s: 1, v: 1 });
  $: customMiniBackgroundSelected = !MINI_BACKGROUND_PRESETS.includes(settings.miniNote.backgroundColor);
  $: miniColorEyeDropperAvailable = typeof window !== 'undefined' && 'EyeDropper' in window;
  $: if (!capturingHotkey) {
    hotkeyDraft = settings.quickNotes.hotkey;
  }

  $: quickNotesFolderLabel = settings.quickNotes.folderPath ?? text.quickNotesFolderDefaultHint;
  $: quickNotesRoot = settings.quickNotes.folderPath ?? (settings.workspaceRoot ? settings.workspaceRoot + '/QuickNotes' : null);

  function updateQuickNotes(next: Partial<AppSettings['quickNotes']>): void {
    onUpdate({ quickNotes: { ...settings.quickNotes, ...next } });
  }

  function updateAi(next: Partial<AppSettings['quickNotes']['ai']>): void {
    onUpdate({ quickNotes: { ...settings.quickNotes, ai: { ...settings.quickNotes.ai, ...next } } });
  }

  async function loadUsage(): Promise<void> {
    usageError = false;
    try {
      usage = await getAiUsage();
    } catch {
      usageError = true;
    }
  }

  function revealSettingsScrollbars(): void {
    scrollVisible = true;
    if (scrollTimer) {
      clearTimeout(scrollTimer);
    }
    scrollTimer = setTimeout(() => {
      scrollVisible = false;
      scrollTimer = null;
    }, 3000);
    revealScrollbars();
  }

  async function runTestConnection(): Promise<void> {
    testing = true;
    testResult = null;
    try {
      testResult = await testAiConnection(
        settings.quickNotes.ai.baseUrl,
        settings.quickNotes.ai.apiKey,
        settings.quickNotes.ai.model,
      );
    } catch (error) {
      testResult = { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      testing = false;
    }
  }

  function startHotkeyCapture(): void {
    capturingHotkey = true;
  }

  function handleHotkeyKeydown(event: KeyboardEvent): void {
    if (!capturingHotkey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const parts: string[] = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Super');
    const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
    if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta' || key === ' ' || key === 'Tab') {
      return;
    }
    if (parts.length === 0) {
      return;
    }
    const combo = [...parts, key].join('+');
    hotkeyDraft = combo;
    capturingHotkey = false;
    updateQuickNotes({ hotkey: combo });
  }

  function handleMiniBackgroundSv(event: PointerEvent): void {
    if (event.type === 'pointermove' && event.buttons !== 1) {
      return;
    }
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture?.(event.pointerId);
    const box = target.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    const hsv = colorToHsv(settings.miniNote.backgroundColor);
    setMiniBackgroundColor(hsvToColor({ h: hsv.h, s: x, v: 1 - y }));
  }

  function handleMiniBackgroundChannel(channel: 'r' | 'g' | 'b', value: string): void {
    setMiniBackgroundColor(
      rgbValueToColor({
        ...miniBackgroundChannels,
        [channel]: clampColorChannel(value),
      }),
    );
  }

  async function pickMiniBackgroundFromScreen(): Promise<void> {
    const EyeDropperCtor = (window as Window & { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!EyeDropperCtor) {
      return;
    }
    try {
      const result = await new EyeDropperCtor().open();
      setMiniBackgroundColor(result.sRGBHex);
    } catch {
      // The user can cancel screen picking.
    }
  }

  function setMiniBackgroundHue(value: string): void {
    setMiniBackgroundColor(
      hsvToColor({
        ...colorToHsv(settings.miniNote.backgroundColor),
        h: clampHue(value),
      }),
    );
  }

  onMount(() => {
    void loadUsage();
  });

  onDestroy(() => {
    if (scrollTimer) {
      clearTimeout(scrollTimer);
    }
  });
</script>

<aside
  class:scroll-visible={scrollVisible}
  class="settings-page settings-extension"
  style={'--mini-slider-opacity: ' + settings.miniNote.opacity}
  aria-label={text.settings}
>
  <header class="settings-page-head" data-tauri-drag-region>
    <span class="settings-page-title" title={text.settings} role="img" aria-label={text.settings}>
      <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
    </span>
    <div class="settings-tabs" role="tablist" aria-label={text.settings}>
      <button role="tab" aria-selected={activeTab === 'general'} class:active={activeTab === 'general'} onclick={() => (activeTab = 'general')}>
        {text.tabGeneral}
      </button>
      <button role="tab" aria-selected={activeTab === 'quickNotes'} class:active={activeTab === 'quickNotes'} onclick={() => (activeTab = 'quickNotes')}>
        {text.tabQuickNotes}
      </button>
    </div>
    <div class="settings-page-actions">
      <button class="icon-button settings-page-close" title={text.closeSettings} aria-label={text.closeSettings} onclick={onClose}>
        <X size={14} />
      </button>
    </div>
  </header>

  <div class="settings-page-body" onscroll={revealSettingsScrollbars}>
    <div class="settings-content">
      {#if activeTab === 'general'}
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsDataSection}</h3>
          </div>
          <button class="setting-command" onclick={chooseWorkspace}>
            <FolderOpen size={16} />
            <span>{text.chooseAnotherFolder}</span>
          </button>
          <label class="setting-row setting-row-toggle">
            <span>{text.autostart}</span>
            <input type="checkbox" checked={settings.autoStart} onchange={toggleAutostart} />
          </label>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsAppearanceSection}</h3>
          </div>
          <div class="setting-choice">
            <div class="setting-label">{text.language}</div>
            <div class="segmented-row language-row">
              <button class:active={settings.language === 'zh'} onclick={() => onUpdate({ language: 'zh' as LanguageMode })}>中文</button>
              <button class:active={settings.language === 'en'} onclick={() => onUpdate({ language: 'en' as LanguageMode })}>English</button>
            </div>
          </div>
          <div class="setting-choice">
            <div class="setting-label">{text.theme}</div>
            <div class="segmented-row theme-row">
              <button class:active={settings.theme === 'system'} onclick={() => onUpdate({ theme: 'system' as ThemeMode })}>{text.system}</button>
              <button class:active={settings.theme === 'light'} onclick={() => onUpdate({ theme: 'light' as ThemeMode })}>{text.light}</button>
              <button class:active={settings.theme === 'dark'} onclick={() => onUpdate({ theme: 'dark' as ThemeMode })}>{text.dark}</button>
            </div>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsBehaviorSection}</h3>
          </div>
          <label class="setting-row setting-row-control">
            <span>{text.hotkey}</span>
            <input class="setting-text setting-readonly" value={settings.hotkey} readonly />
          </label>
          <label class="setting-row setting-row-toggle">
            <span>{text.dailyFile}</span>
            <input type="checkbox" checked={settings.dailyFile.enabled} onchange={toggleDailyFile} />
          </label>
        </section>

        <section class="settings-section settings-mini-section">
          <div class="settings-section-heading">
            <h3>{text.settingsMiniSection}</h3>
          </div>
          <div class="setting-row setting-row-toggle mini-opacity-row">
            <span>{text.miniOpacity}</span>
            <strong>{Math.round(settings.miniNote.opacity * 100)}%</strong>
          </div>
          <input
            class="setting-slider"
            type="range"
            min="35"
            max="100"
            step="5"
            value={Math.round(settings.miniNote.opacity * 100)}
            aria-label={text.miniOpacity}
            oninput={(event) => setMiniOpacity(event.currentTarget.value)}
          />
          <div class="setting-label mini-background-heading">{text.miniBackground}</div>
          <div class="mini-color-presets" aria-label={text.miniBackground}>
            {#each MINI_BACKGROUND_PRESETS as color}
              <button
                class:active={settings.miniNote.backgroundColor === color}
                class="mini-color-preset"
                style={'--preset-color: ' + color}
                title={color}
                aria-label={text.miniBackground + ' ' + color}
                onclick={() => {
                  miniColorPickerOpen = false;
                  setMiniBackgroundColor(color);
                }}
              ></button>
            {/each}
            <button
              class:active={customMiniBackgroundSelected}
              class="mini-color-custom"
              title={text.miniCustomColor}
              aria-label={text.miniCustomColor}
              aria-expanded={miniColorPickerOpen}
              onclick={() => (miniColorPickerOpen = !miniColorPickerOpen)}
            ></button>
          </div>
          {#if miniColorPickerOpen}
            <div class="mini-color-popover" role="dialog" aria-label={text.miniCustomColor}>
              <button
                class="mini-color-field"
                style={'--picker-hue-color: ' + miniBackgroundHueColor + '; --picker-cursor-x: ' + miniBackgroundHsv.s * 100 + '%; --picker-cursor-y: ' + (1 - miniBackgroundHsv.v) * 100 + '%'}
                aria-label={text.miniCustomColor}
                onpointerdown={handleMiniBackgroundSv}
                onpointermove={handleMiniBackgroundSv}
              >
                <span class="mini-color-field-cursor"></span>
              </button>
              <div class="mini-color-controls">
                <button
                  class="mini-color-eyedropper"
                  title={text.miniCustomColor}
                  aria-label={text.miniCustomColor}
                  disabled={!miniColorEyeDropperAvailable}
                  onclick={pickMiniBackgroundFromScreen}
                >
                  <Pipette size={15} />
                </button>
                <span class="mini-color-preview" style={'--custom-color: ' + settings.miniNote.backgroundColor}></span>
                <input
                  class="mini-color-hue"
                  type="range"
                  min="0"
                  max="359"
                  step="1"
                  value={miniBackgroundHsv.h}
                  aria-label={text.miniCustomColor + ' hue'}
                  oninput={(event) => setMiniBackgroundHue(event.currentTarget.value)}
                />
              </div>
              <div class="mini-color-rgb-row">
                {#each MINI_COLOR_CHANNELS as channel}
                  <label class="mini-color-channel">
                    <input
                      type="number"
                      min="0"
                      max="255"
                      value={miniBackgroundChannels[channel.key]}
                      aria-label={text.miniCustomColor + ' ' + channel.label}
                      oninput={(event) => handleMiniBackgroundChannel(channel.key, event.currentTarget.value)}
                    />
                    <span>{channel.label}</span>
                  </label>
                {/each}
              </div>
            </div>
          {/if}
        </section>
      {:else}
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsQuickNotesSection}</h3>
          </div>
          <div class="setting-field">
            <div class="setting-label">{text.quickNotesFolder}</div>
            <div class="setting-path-row">
              <span class="setting-path" title={quickNotesFolderLabel}>{quickNotesFolderLabel}</span>
              <button class="icon-button text-button" title={text.chooseQuickNotesFolder} onclick={chooseQuickNotesFolder}>
                <FolderOpen size={14} />
              </button>
            </div>
          </div>
          <div class="setting-field">
            <div class="setting-label">{text.quickNotesHotkey}</div>
            <input
              class="hotkey-capture"
              value={hotkeyDraft}
              readonly
              placeholder={text.hotkeyCaptureHint}
              aria-label={text.quickNotesHotkey}
              onfocus={startHotkeyCapture}
              onkeydown={handleHotkeyKeydown}
              onblur={() => (capturingHotkey = false)}
            />
          </div>
          <label class="setting-row setting-row-toggle">
            <span>{text.sendImagesToAi}</span>
            <input
              type="checkbox"
              checked={settings.quickNotes.ai.sendImages}
              onchange={(event) => updateAi({ sendImages: event.currentTarget.checked })}
            />
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.maxImageBytes}</span>
            <input
              class="setting-number"
              type="number"
              min="1"
              max="50"
              value={Math.round(settings.quickNotes.ai.maxImageBytes / (1024 * 1024))}
              oninput={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isFinite(parsed) && parsed > 0) {
                  updateAi({ maxImageBytes: Math.round(parsed * 1024 * 1024) });
                }
              }}
            />
          </label>
          <p class="setting-note">{text.maxImageBytesHint}</p>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsAiSection}</h3>
          </div>
          <label class="setting-row setting-row-control">
            <span>{text.aiBaseUrl}</span>
            <input
              class="setting-text"
              type="text"
              value={settings.quickNotes.ai.baseUrl}
              spellcheck="false"
              oninput={(event) => updateAi({ baseUrl: event.currentTarget.value })}
            />
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.aiApiKey}</span>
            <span class="setting-key-row">
              <input
                class="setting-text"
                type={showApiKey ? 'text' : 'password'}
                value={settings.quickNotes.ai.apiKey}
                spellcheck="false"
                autocomplete="off"
                oninput={(event) => updateAi({ apiKey: event.currentTarget.value })}
              />
              <button class="icon-button" title={showApiKey ? text.hideKey : text.showKey} onclick={() => (showApiKey = !showApiKey)}>
                {#if showApiKey}
                  <EyeOff size={13} />
                {:else}
                  <Eye size={13} />
                {/if}
              </button>
              <button class="icon-button" title={text.clearKey} onclick={() => updateAi({ apiKey: '' })}>
                <Trash2 size={13} />
              </button>
            </span>
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.aiModel}</span>
            <input
              class="setting-text"
              type="text"
              value={settings.quickNotes.ai.model}
              spellcheck="false"
              oninput={(event) => updateAi({ model: event.currentTarget.value })}
            />
          </label>
          <div class="setting-actions-row">
            <button class="setting-command setting-command-inline" onclick={runTestConnection} disabled={testing}>
              {#if testing}
                <RefreshCw size={14} class="spin" />
              {:else}
                <Sparkles size={14} />
              {/if}
              <span>{testing ? text.testingConnection : text.testConnection}</span>
            </button>
            <button class="setting-command setting-command-inline" onclick={() => void openExternalUrl(OFFICIAL_USAGE_URL)}>
              <ExternalLink size={14} />
              <span>{text.openOfficialUsage}</span>
            </button>
          </div>
          {#if testResult}
            <p class:test-ok={testResult.ok} class:test-fail={!testResult.ok} class="setting-result">
              {testResult.ok ? text.testOk + ' · ' + text.testLatency + ' ' + (testResult.latencyMs ?? '-') + 'ms' : text.testFail + ': ' + (testResult.error ?? '-')}
            </p>
          {/if}
          <div class="setting-field usage-field">
            <div class="usage-heading">
              <div class="setting-label">{text.monthlyUsage}</div>
              <button class="icon-button text-button usage-refresh" title={text.refreshUsage} onclick={loadUsage}>
                <RefreshCw size={13} />
                <span>{text.refreshUsage}</span>
              </button>
            </div>
            {#if usageError}
              <p class="setting-note">{text.usageUnavailable}</p>
            {:else if usage}
              <div class="usage-grid">
                <span>{text.usageCalls}</span><strong>{usage.calls}</strong>
                <span>{text.usageInputTokens}</span><strong>{usage.promptTokens}</strong>
                <span>{text.usageOutputTokens}</span><strong>{usage.completionTokens}</strong>
                <span>{text.usageEstimatedCost}</span><strong>{usage.estimatedCost.toFixed(4)}</strong>
              </div>
            {:else}
              <p class="setting-note">…</p>
            {/if}
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsPromptSection}</h3>
          </div>
          <div class="setting-field">
            <div class="setting-label">{text.polishPrompt}</div>
            <textarea
              class="prompt-editor"
              rows="6"
              value={settings.quickNotes.ai.polishPrompt}
              spellcheck="false"
              oninput={(event) => updateAi({ polishPrompt: event.currentTarget.value })}
            ></textarea>
          </div>
          <div class="setting-field">
            <div class="setting-label">{text.summaryPrompt}</div>
            <textarea
              class="prompt-editor"
              rows="6"
              value={settings.quickNotes.ai.summaryPrompt}
              spellcheck="false"
              oninput={(event) => updateAi({ summaryPrompt: event.currentTarget.value })}
            ></textarea>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsPricingSection}</h3>
            <span class="settings-section-unit">{text.priceUnit}</span>
          </div>
          <label class="setting-row setting-row-control">
            <span>{text.priceCacheHit}</span>
            <input
              class="setting-number"
              type="number"
              min="0"
              step="0.001"
              value={settings.quickNotes.ai.priceCacheHit}
              oninput={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  updateAi({ priceCacheHit: parsed });
                }
              }}
            />
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.priceCacheMiss}</span>
            <input
              class="setting-number"
              type="number"
              min="0"
              step="0.01"
              value={settings.quickNotes.ai.priceCacheMiss}
              oninput={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  updateAi({ priceCacheMiss: parsed });
                }
              }}
            />
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.priceOutput}</span>
            <input
              class="setting-number"
              type="number"
              min="0"
              step="0.01"
              value={settings.quickNotes.ai.priceOutput}
              oninput={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  updateAi({ priceOutput: parsed });
                }
              }}
            />
          </label>
        </section>
      {/if}
    </div>
  </div>
</aside>
