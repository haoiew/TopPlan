<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Check, ChevronDown, ChevronUp, Database, ExternalLink, Eye, EyeOff, FolderOpen, Minus, NotebookPen, PanelsTopLeft, Pencil, Pin, Pipette, RefreshCw, Settings, Sparkles, Square, SquareCheck, Trash2, X } from '@lucide/svelte';
  import type { AiProvider, AppSettings, LanguageMode, SettingsPatch, ThemeMode } from '../types';
  import {
    clampColorChannel,
    clampHue,
    colorToHsv,
    colorToRgbValue,
    hsvToColor,
    normalizeColor,
    rgbValueToColor,
  } from './colorUtils';
  import { getAiUsage, isTauriRuntime, listOpenCodeGoModels, openExternalUrl, testAiConnection, type AiUsageSummary, type OpenCodeGoModel } from './tauriClient';

  const tabs = [
    { id: 'general', label: 'settingsGeneralTab', icon: Database },
    { id: 'appearance', label: 'settingsAppearanceTab', icon: PanelsTopLeft },
    { id: 'quickNotes', label: 'tabQuickNotes', icon: NotebookPen },
    { id: 'ai', label: 'settingsAiTab', icon: Sparkles },
  ] as const;
  type SettingsTab = typeof tabs[number]['id'];

  export let settings: AppSettings;
  export let text: Record<string, string>;
  export let onClose: () => void;
  export let onMinimize: () => void;
  export let onUpdate: (next: SettingsPatch) => void;
  export let error = '';
  export let ready = true;
  export let workspacePending = false;
  export let chooseWorkspace: () => void;
  export let applyWorkspace: (path: string) => void;
  export let toggleDailyFile: () => void;
  export let toggleAutostart: () => void;
  export let setMiniOpacity: (value: string) => void;
  export let setMiniBackgroundColor: (color: string) => void;
  export let chooseQuickNotesFolder: () => void;

  const MINI_BACKGROUND_PRESETS = ['#ffffff', '#f7fbff', '#f4fbf2', '#fff8ec', '#fff6fa', '#f6f3ff', '#edf8f8'];
  const MINI_COLOR_CHANNELS: Array<{ key: 'r' | 'g' | 'b'; label: string }> = [
    { key: 'r', label: 'R' },
    { key: 'g', label: 'G' },
    { key: 'b', label: 'B' },
  ];
  const OFFICIAL_USAGE_URL = 'https://platform.xiaomimimo.com/#/console/usage';
  const OPENCODE_GO_USAGE_URL = 'https://opencode.ai/console/go';

  let activeTab: SettingsTab = 'general';
  let workspaceDraft = settings.workspaceRoot ?? '';
  let expandedPrompt: 'polishPrompt' | 'summaryPrompt' | null = null;
  let miniColorPickerOpen = false;
  let showApiKey = false;
  let capturingHotkey = false;
  let hotkeyDraft = settings.quickNotes.hotkey;
  let testing = false;
  let goModels: OpenCodeGoModel[] | null = null;
  let modelLoadId = 0;
  let testResult: { ok: boolean; latencyMs?: number; models?: string[]; error?: string } | null = null;
  let usage: AiUsageSummary | null = null;
  let usageError = false;
  let scrollVisible = false;
  let settingsBody: HTMLDivElement;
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
  $: workspaceRoot = settings.workspaceRoot;
  $: workspaceDraft = workspaceRoot ?? '';
  $: useGo = settings.quickNotes.ai.provider === 'opencode-go';
  $: freeGoModels = goModels?.filter(model => model.free) ?? [];
  $: paidGoModels = goModels?.filter(model => !model.free) ?? [];
  $: selectedGoModel = settings.quickNotes.ai.goModel
    ? goModels?.find(model => model.id === settings.quickNotes.ai.goModel)
    : freeGoModels[0];

  function updateQuickNotes(next: Partial<AppSettings['quickNotes']>): void {
    onUpdate({ quickNotes: next });
  }

  function updateAi(next: Partial<AppSettings['quickNotes']['ai']>): void {
    onUpdate({ quickNotes: { ai: next } });
  }

  function activateTab(tab: SettingsTab): void {
    activeTab = tab;
    if (settingsBody) settingsBody.scrollTop = 0;
    if (isTauriRuntime && tab === 'ai' && useGo && goModels === null && !testing) void loadGoModels();
  }

  function changeProvider(provider: AiProvider): void {
    modelLoadId += 1;
    showApiKey = false;
    testing = false;
    testResult = null;
    updateAi({ provider });
    if (isTauriRuntime && provider === 'opencode-go' && goModels === null) void loadGoModels();
  }

  function changeApiKey(value: string): void {
    if (useGo) {
      modelLoadId += 1;
      testing = false;
      testResult = null;
      goModels = null;
      updateAi({ goApiKey: value });
    } else {
      updateAi({ apiKey: value });
    }
  }

  async function loadGoModels(): Promise<void> {
    const requestId = ++modelLoadId;
    testing = true;
    testResult = null;
    const started = performance.now();
    try {
      const models = await listOpenCodeGoModels(settings.quickNotes.ai.goApiKey);
      if (requestId !== modelLoadId) return;
      goModels = models;
      testResult = { ok: true, latencyMs: Math.round(performance.now() - started) };
    } catch (reason) {
      if (requestId !== modelLoadId) return;
      goModels = null;
      testResult = { ok: false, error: reason instanceof Error ? reason.message : String(reason) };
    } finally {
      if (requestId === modelLoadId) testing = false;
    }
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

<main class="settings-window" aria-label={text.settings} style={'--mini-slider-opacity: ' + settings.miniNote.opacity}>
  <header class="settings-window-head" data-tauri-drag-region>
    <h1 data-tauri-drag-region><Settings size={17} aria-hidden="true" />{text.settings}</h1>
    <div class="settings-page-actions">
      <button class="icon-button" title={text.minimizeWindow} aria-label={text.minimizeWindow} onclick={onMinimize}><Minus size={15} /></button>
      <button class="icon-button" title={text.closeSettings} aria-label={text.closeSettings} onclick={onClose}><X size={15} /></button>
    </div>
  </header>
  {#if error}<p class="settings-window-error" role="alert">{error}</p>{/if}
  {#if ready}
    <div class="settings-window-layout">
      <nav class="settings-categories" aria-label={text.settings}>
        {#each tabs as tab}
          <button class:active={activeTab === tab.id}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            onclick={() => activateTab(tab.id)}>
            <tab.icon size={16} aria-hidden="true" />
            <span>{text[tab.label]}</span>
          </button>
        {/each}
      </nav>
      <div bind:this={settingsBody} class="settings-page-body" class:scroll-visible={scrollVisible} onscroll={revealSettingsScrollbars}>
      {#key activeTab}
      <div class="settings-content" class:settings-compact={activeTab === 'general' || activeTab === 'quickNotes'}>
        <h2>{text[tabs.find(tab => tab.id === activeTab)!.label]}</h2>
      {#if activeTab === 'general'}
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsDataSection}</h3>
          </div>
          <form class="settings-workspace-field" onsubmit={(event) => { event.preventDefault(); applyWorkspace(workspaceDraft); }}>
            <label for="settings-workspace-path" class="setting-label">{text.workspaceDirectory}</label>
            <div class="settings-workspace-controls">
              <div class="setting-path-row settings-workspace-path">
                <input id="settings-workspace-path" class="setting-text" bind:value={workspaceDraft}
                  spellcheck="false" autocomplete="off" placeholder={text.workspaceDirectoryHint} disabled={workspacePending} />
                <button type="button" class="icon-button" title={text.chooseAnotherFolder} aria-label={text.chooseAnotherFolder}
                  disabled={workspacePending} onclick={chooseWorkspace}><FolderOpen size={16} /></button>
              </div>
              <button type="submit" class="setting-command" disabled={workspacePending || !workspaceDraft.trim() || workspaceDraft === (workspaceRoot ?? '')}>
                {workspacePending ? text.workspaceSwitching : text.planApply}
              </button>
            </div>
          </form>
          <label class="setting-row setting-row-toggle">
            <span>{text.autostart}</span>
            <input type="checkbox" checked={settings.autoStart} onchange={toggleAutostart} />
          </label>
          <label class="setting-row setting-row-toggle">
            <span>{text.workspaceTopmost}</span>
            <input type="checkbox" checked={settings.window.alwaysOnTop}
              onchange={(event) => onUpdate({ window: { alwaysOnTop: event.currentTarget.checked } })} />
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.startupView}</span>
            <select aria-label={text.startupView} value={settings.startupView}
              onchange={(event) => onUpdate({ startupView: event.currentTarget.value === 'quickNotes' ? 'quickNotes' : 'plan' })}>
              <option value="plan">{text.startupPlan}</option>
              <option value="quickNotes">{text.tabQuickNotes}</option>
            </select>
          </label>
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

      {:else if activeTab === 'appearance'}
        <div class="settings-appearance-layout">
          <div class="settings-appearance-controls">
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsAppearanceSection}</h3>
          </div>
          <div class="setting-choice">
            <div class="setting-label">{text.language}</div>
            <div class="segmented-row language-row">
              <button class:active={settings.language === 'zh'} aria-pressed={settings.language === 'zh'} onclick={() => onUpdate({ language: 'zh' as LanguageMode })}>中文</button>
              <button class:active={settings.language === 'en'} aria-pressed={settings.language === 'en'} onclick={() => onUpdate({ language: 'en' as LanguageMode })}>English</button>
            </div>
          </div>
          <div class="setting-choice">
            <div class="setting-label">{text.theme}</div>
            <div class="segmented-row theme-row">
              <button class:active={settings.theme === 'system'} aria-pressed={settings.theme === 'system'} onclick={() => onUpdate({ theme: 'system' as ThemeMode })}>{text.system}</button>
              <button class:active={settings.theme === 'light'} aria-pressed={settings.theme === 'light'} onclick={() => onUpdate({ theme: 'light' as ThemeMode })}>{text.light}</button>
              <button class:active={settings.theme === 'dark'} aria-pressed={settings.theme === 'dark'} onclick={() => onUpdate({ theme: 'dark' as ThemeMode })}>{text.dark}</button>
            </div>
          </div>
        </section>

        <section class="settings-section settings-mini-section">
          <div class="settings-section-heading">
            <h3>{text.settingsMiniSection}</h3>
          </div>
          <div class="settings-mini-controls">
          <label class="setting-choice mini-opacity-row">
            <span class="setting-label">{text.miniOpacity}</span>
            <span class="settings-opacity-value">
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
              <strong>{Math.round(settings.miniNote.opacity * 100)}%</strong>
            </span>
          </label>
          <div class="setting-choice">
          <span class="setting-label">{text.miniBackground}</span>
          <div class="mini-color-presets" role="group" aria-label={text.miniBackground}>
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
          </div>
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
          </div>
          <div class="settings-mini-preview" role="img" aria-label={text.settingsMiniPreview}
            style:--mini-preview-color={settings.miniNote.backgroundColor}
            style:--mini-preview-opacity={settings.miniNote.opacity}>
            <div class="settings-preview-note" aria-hidden="true">
              <div class="settings-preview-note-head"><span></span><Pencil size={12}/><Pin size={12}/><X size={13}/></div>
              <div class="settings-preview-note-body">
                <strong>{text.settingsMiniPreview}</strong>
                <span><SquareCheck size={14}/>{text.previewCompletedTask}</span>
                <span><Square size={14}/>{text.previewPendingTask}</span>
              </div>
            </div>
          </div>
        </div>
      {:else if activeTab === 'quickNotes'}
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsQuickNotesSection}</h3>
          </div>
          <div class="setting-row setting-row-control">
            <span>{text.quickNotesFolder}</span>
            <div class="setting-path-row">
              <span class="setting-path" title={quickNotesFolderLabel}>{quickNotesFolderLabel}</span>
              <button class="icon-button text-button" title={text.chooseQuickNotesFolder} aria-label={text.chooseQuickNotesFolder} onclick={chooseQuickNotesFolder}>
                <FolderOpen size={14} />
              </button>
            </div>
          </div>
          <label class="setting-row setting-row-control">
            <span>{text.quickNotesHotkey}</span>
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
          </label>
        </section>

      {:else}
        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsAiSection}</h3>
          </div>
          <label class="setting-row setting-row-control">
            <span>{text.aiProvider}</span>
            <select aria-label={text.aiProvider} value={settings.quickNotes.ai.provider} onchange={(event) => changeProvider(event.currentTarget.value as AiProvider)}>
              <option value="opencode-go">OpenCode Go</option>
              <option value="compatible">{text.aiCompatible}</option>
            </select>
          </label>
          {#if !useGo}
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
          {/if}
          <label class="setting-row setting-row-control">
            <span>{text.aiApiKey}</span>
            <span class="setting-key-row">
              <input
                class="setting-text"
                type={showApiKey ? 'text' : 'password'}
                value={useGo ? settings.quickNotes.ai.goApiKey : settings.quickNotes.ai.apiKey}
                placeholder={useGo ? text.aiGoKeyPlaceholder : undefined}
                spellcheck="false"
                autocomplete="off"
                oninput={(event) => changeApiKey(event.currentTarget.value)}
              />
              <button class="icon-button" title={showApiKey ? text.hideKey : text.showKey} onclick={() => (showApiKey = !showApiKey)}>
                {#if showApiKey}
                  <EyeOff size={13} />
                {:else}
                  <Eye size={13} />
                {/if}
              </button>
              <button class="icon-button" title={text.clearKey} onclick={() => changeApiKey('')}>
                <Trash2 size={13} />
              </button>
            </span>
          </label>
          <label class="setting-row setting-row-control">
            <span>{text.aiModel}</span>
            {#if useGo}
            <select aria-label={text.aiModel} value={settings.quickNotes.ai.goModel} onchange={(event) => updateAi({ goModel: event.currentTarget.value })}>
              <option value="">{text.aiGoAutomatic}</option>
              {#if settings.quickNotes.ai.goModel && !goModels?.some(model => model.id === settings.quickNotes.ai.goModel)}
                <option value={settings.quickNotes.ai.goModel} disabled>{settings.quickNotes.ai.goModel}</option>
              {/if}
              {#if freeGoModels.length}
                <optgroup label={text.aiFreeModels}>
                  {#each freeGoModels as model (model.id)}<option value={model.id}>{model.name}</option>{/each}
                </optgroup>
              {/if}
              {#if paidGoModels.length}
                <optgroup label={text.aiPaidModels}>
                  {#each paidGoModels as model (model.id)}<option value={model.id}>{model.name}</option>{/each}
                </optgroup>
              {/if}
            </select>
            {:else}
            <input
              class="setting-text"
              type="text"
              value={settings.quickNotes.ai.model}
              spellcheck="false"
              oninput={(event) => updateAi({ model: event.currentTarget.value })}
            />
            {/if}
          </label>
          {#if useGo && selectedGoModel}
            <p class="setting-note">{selectedGoModel.name} · {selectedGoModel.reasoningEffort
              ? text.aiHighestReasoning + ' (' + selectedGoModel.reasoningEffort + ')'
              : text.aiDefaultReasoning}</p>
          {/if}
          <div class="settings-model-actions">
            <button class="setting-command setting-command-inline" onclick={useGo ? loadGoModels : runTestConnection} disabled={testing}>
              {#if testing}
                <RefreshCw size={14} class="spin" />
              {:else}
                <Sparkles size={14} />
              {/if}
              <span>{useGo ? (testing ? text.aiLoadingModels : text.aiFetchModels) : (testing ? text.testingConnection : text.testConnection)}</span>
            </button>
            {#if testResult}
              <p class:test-ok={testResult.ok} class:test-fail={!testResult.ok} class="setting-result" aria-live="polite">
                {#if testResult.ok}<Check size={13} aria-hidden="true" />{/if}
                {testResult.ok ? text.testOk + ' · ' + (testResult.latencyMs ?? '-') + ' ms' : testResult.error || text.testFail}
              </p>
            {/if}
          </div>
          {#if useGo && goModels !== null && freeGoModels.length === 0 && !settings.quickNotes.ai.goModel}
            <p class="setting-note">{text.aiNoFreeModels}</p>
          {/if}
        </section>

        <section class="settings-section">
          <div class="settings-section-heading usage-heading">
            <h3>{useGo ? text.aiLocalUsage : text.monthlyUsage}</h3>
            <div class="settings-usage-actions">
              <button class="icon-button text-button usage-refresh" title={text.refreshUsage} onclick={loadUsage}>
                <RefreshCw size={13} />
                <span>{text.refreshUsage}</span>
              </button>
              <button class="icon-button text-button settings-usage-link" title={text.openOfficialUsage}
                onclick={() => void openExternalUrl(useGo ? OPENCODE_GO_USAGE_URL : OFFICIAL_USAGE_URL)}>
                <ExternalLink size={13} />{text.aiOfficialUsage}
              </button>
            </div>
          </div>
          {#if usageError}
            <p class="setting-note">{text.usageUnavailable}</p>
          {:else if usage}
            <div class="settings-usage-grid">
              <div><span>{text.usageCalls}</span><strong>{usage.calls}</strong></div>
              <div><span>{text.usageInputTokens}</span><strong>{usage.promptTokens}</strong></div>
              <div><span>{text.usageOutputTokens}</span><strong>{usage.completionTokens}</strong></div>
              {#if !useGo}
                <div><span>{text.usageEstimatedCost}</span><strong>{usage.estimatedCost.toFixed(4)}</strong></div>
              {/if}
            </div>
          {:else}
            <p class="setting-note">…</p>
          {/if}
        </section>

        <section class="settings-section">
          <div class="settings-section-heading"><h3>{text.aiImageSettings}</h3></div>
          <label class="setting-row setting-row-toggle">
            <span>{text.sendImagesToAi}</span>
            <input
              type="checkbox"
              checked={settings.quickNotes.ai.sendImages}
              onchange={(event) => updateAi({ sendImages: event.currentTarget.checked })}
            />
          </label>
          <label class="setting-row setting-row-control settings-image-limit">
            <span>{text.maxImageBytes}</span>
            <input
              class="setting-number"
              type="number"
              min="1"
              max="50"
              value={Math.round(settings.quickNotes.ai.maxImageBytes / (1024 * 1024))}
              oninput={(event) => {
                const parsed = Number(event.currentTarget.value);
                if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
                  updateAi({ maxImageBytes: Math.round(parsed * 1024 * 1024) });
                }
              }}
            />
          </label>
          <p class="setting-note">{text.maxImageBytesHint}</p>
        </section>

        <section class="settings-section">
          <div class="settings-section-heading">
            <h3>{text.settingsPromptSection}</h3>
          </div>
          <p class="setting-note">{text.quickNotesAiPromptFormatHint}</p>
          {#each (['polishPrompt', 'summaryPrompt'] as const) as prompt}
            <div class="setting-field settings-prompt-field">
              <div class="settings-prompt-heading">
                <label class="setting-label" for={'settings-' + prompt}>{text[prompt]}</label>
                <button type="button" class="settings-prompt-toggle" aria-expanded={expandedPrompt === prompt}
                  aria-controls={'settings-' + prompt} onclick={() => (expandedPrompt = expandedPrompt === prompt ? null : prompt)}>
                  {#if expandedPrompt === prompt}<ChevronUp size={14} />{:else}<ChevronDown size={14} />{/if}
                  {expandedPrompt === prompt ? text.collapsePrompt : text.expandPrompt}
                </button>
              </div>
              <textarea id={'settings-' + prompt} class="prompt-editor" class:expanded={expandedPrompt === prompt}
                rows="5" value={settings.quickNotes.ai[prompt]} spellcheck="false"
                oninput={(event) => updateAi({ [prompt]: event.currentTarget.value })}></textarea>
            </div>
          {/each}
        </section>

        {#if !useGo}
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
      {/if}
      </div>
      {/key}
      </div>
    </div>
  {/if}
</main>
