<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    Check,
    Clock3,
    Code2,
    Columns2,
    FilePlus,
    FileText,
    FolderOpen,
    Image,
    Maximize2,
    Minus,
    MousePointerClick,
    NotepadText,
    PanelLeftClose,
    PanelLeftOpen,
    Pencil,
    Pin,
    PinOff,
    RefreshCw,
    Settings,
    SquareChevronDown,
    SquarePlus,
    TriangleAlert,
    X,
  } from '@lucide/svelte';
  import CodeMirrorEditor from './lib/CodeMirrorEditor.svelte';
  import MiniNoteView from './lib/MiniNoteView.svelte';
  import QuickNotesView from './lib/QuickNotesView.svelte';
  import QuickCaptureView from './lib/QuickCaptureView.svelte';
  import RichMarkdownEditor from './lib/RichMarkdownEditor.svelte';
  import SettingsPage from './lib/SettingsPage.svelte';
  import { AUTOSAVE_DELAY_MS, DEFAULT_FILE_NAME, DEFAULT_MARKDOWN, DEFAULT_SETTINGS } from './lib/defaults';
  import {
    createDailyMarkdown as buildDailyMarkdown,
    dailyFileName,
    isOfficialChineseWorkday,
    latestDailyFileBefore,
  } from './lib/dailyFile';
  import { synchronizeTaskHierarchy, toggleTaskMarkerOnLine } from './lib/markdownView';
  import {
    configureAutostart,
    configureGlobalHotkey,
    currentWindowLabel,
    broadcastMiniNoteContent,
    broadcastMiniNoteSettings,
    cleanupStaleDeletedImages,
    closeWindow,
    createMarkdownFile,
    getMiniNoteClickThroughState,
    getSettings,
    hideWindow,
    isTauriRuntime,
    listMarkdownFiles,
    minimizeWindow,
    onMiniNoteContentChanged,
    onMiniNoteClickThroughChanged,
    onMiniNoteSettingsChanged,
    onOpenFileInMain,
    onSettingsChanged,
    openFileInMain,
    openMiniNotePair,
    openMiniNoteWindow,
    openQuickCaptureWindow,
    readMarkdownFile,
    readLocalImageDataUrl,
    reconcilePictureAssets,
    renameMarkdownFile,
    savePastedImage,
    saveSettings,
    scanImageReferences,
    selectWorkspaceDir,
    setAlwaysOnTop,
    setMainSettingsOpen,
    unregisterGlobalHotkey,
    setMainSplitOpen,
    setMiniNoteClickThrough,
    setWindowShadow,
    setWindowSizeLimits,
    startWindowDrag,
    startWindowResize,
    toggleAppWindows,
    toggleMaximizeWindow,
    writeMarkdownFile,
  } from './lib/tauriClient';
  import { colorToRgb, normalizeColor } from './lib/colorUtils';
  import { TEXT } from './lib/i18n';
  import {
    appendEntry as qnAppendEntry,
    extractAiKeywords as qnExtractAiKeywords,
    extractAiTitle as qnExtractAiTitle,
    extractQuickNoteTitle as qnExtractQuickNoteTitle,
    joinEntries as qnJoinEntries,
    polishFileName as qnPolishFileName,
    quickNoteDateRange as qnQuickNoteDateRange,
    rangeKey as qnRangeKey,
    removeEntryAt as qnRemoveEntryAt,
    replaceEntryAt as qnReplaceEntryAt,
    quickNotePreviewTitle as qnQuickNotePreviewTitle,
    setQuickNoteTitle as qnSetQuickNoteTitle,
    splitEntries as qnSplitEntries,
    summaryFileName as qnSummaryFileName,
  } from './lib/quickNotes';
  import type { AppSettings, ImageReference, LanguageMode, PlanFile, ThemeMode } from './types';

  type TransitionMode = 'main' | 'to-mini' | 'mini' | 'to-main';
  type PaneSide = 'left' | 'right';
  type QuickNotesTestMock = {
    files: Map<string, string>;
    aiFiles: Map<string, string>;
    aiChunks: string[] | null;
    aiThinkingChunks?: string[];
    aiDoneContent?: string;
    aiStreamDelayMs?: number;
    refreshDelayMs?: number;
    polishReadDelayMs?: number;
    aiRequests?: unknown[];
    writeFile: (path: string, content: string) => void;
    deleteFile: (path: string) => void;
    exists: (path: string) => boolean;
  };

  type TopPlanTestApi = {
    setDocument: (markdown: string) => Promise<void>;
    setSplitDocuments: (leftMarkdown: string, rightMarkdown: string) => Promise<void>;
    getContent: () => string;
    getLeftContent: () => string;
    createDailyMarkdown: (previousMarkdown: string | null, date: string) => string;
    isOfficialChineseWorkday: (date: string) => boolean;
    getMiniNotePaths: () => string[];
    getRichDebugSnapshot: () => unknown;
    quickNotesMock?: QuickNotesTestMock;
    setQuickNotesDocument: (date: string, markdown: string, workspaceRoot?: string) => Promise<void>;
    setQuickCaptureDocument: (date: string, markdown: string) => Promise<void>;
    getQuickCaptureState: () => unknown;
    setQuickNotesAiFile: (relativePath: string, content: string) => void;
    setAiStreamMock: (chunks: string[], delayMs?: number, thinkingChunks?: string[], doneContent?: string) => void;
    setQuickNotesRefreshDelay: (delayMs: number) => void;
    setQuickNotesPolishReadDelay: (delayMs: number) => void;
    getQuickNotesState: () => unknown;
    quickNotesHelpers: {
      splitEntries: (markdown: string) => unknown;
      appendEntry: (markdown: string, entryText: string, now: string) => string;
      replaceEntryAt: (markdown: string, index: number, newEntry: string) => string;
      removeEntryAt: (markdown: string, index: number) => string;
      joinEntries: (entries: unknown) => string;
      extractAiTitle: (output: string) => { title: string | null; body: string };
      extractAiKeywords: (output: string) => { keywords: string[] | null; body: string };
      extractQuickNoteTitle: (markdown: string) => string | null;
      quickNotePreviewTitle: (markdown: string) => string | null;
      setQuickNoteTitle: (markdown: string, title: string) => string;
      quickNoteDateRange: (range: 'day' | 'week' | 'month', ref: string) => { start: string; end: string };
      rangeKey: (range: 'day' | 'week' | 'month', ref: string) => string;
      polishFileName: (title: string, dayKey: string) => string;
      summaryFileName: (title: string, rangeKeyValue: string) => string;
    };
  };

  type SourceEditorHandle = {
    insertText: (text: string) => void;
    toggleTaskMarkerAtLineStart: () => void;
    getTopLine: () => number;
    scrollToLine: (line: number) => boolean;
    getCursorAnchor: () => CursorAnchor | null;
    setCursorAnchor: (anchor: CursorAnchor) => boolean;
  };

  type RichEditorHandle = {
    insertMarkdown: (text: string) => void;
    insertTimestamp: (value: string) => void;
    getSelectedSourceLine: () => number;
    getTaskToggleTarget: (markdown: string) => { editorLine: number; documentLine: number };
    getSourceLineAnchor: (line: number) => CursorAnchor;
    getDebugSnapshot: () => unknown;
    insertImage: (path: string) => void;
    getTopLine: () => number;
    scrollToLine: (line: number) => boolean;
    getCursorAnchor: () => CursorAnchor | null;
    setCursorAnchor: (anchor: CursorAnchor) => boolean;
  };

  const MINI_TRANSITION_MS = 150;
  const MAIN_ENTER_SETTLE_MS = 24;
  const SPLIT_RESIZE_SETTLE_MS = 60;
  const REDUCED_TRANSITION_MS = 1;

  let settings: AppSettings = structuredClone(DEFAULT_SETTINGS);
  let files: PlanFile[] = [];
  let images: ImageReference[] = [];
  let content = '';
  let leftContent = '';
  let loading = true;
  let saving = false;
  let leftSaving = false;
  let dirty = false;
  let leftDirty = false;
  let sidebarOpen = false;
  let sourceMode = false;
  let miniMode = false;
  let miniEditing = false;
  let transitionMode: TransitionMode = 'main';
  let showSettings = false;
  let settingsLayoutBusy = false;
  let mainView: 'editor' | 'quickNotes' = 'editor';
  let quickNotesSidebarOpen = false;
  let quickNotesHeaderTitle = '';
  let desktopPreview = false;
  let errorMessage = '';
  let newFileName = '';
  let scrollVisible = false;
  let zoomVisible = false;
  let zoom = 1;
  let renamingTitle = false;
  let committingTitleRename = false;
  let titleDraft = '';
  let titleInput: HTMLInputElement | null = null;
  let lastHotkeyToggleAt = 0;
  let lastZoomWheelAt = 0;
  let applyingRemoteContent = false;
  let activePane: PaneSide = 'right';
  let miniClickThrough = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let leftSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let dailyTimer: ReturnType<typeof setInterval> | null = null;
  let lastDailyCheckDate = '';
  let scrollTimer: ReturnType<typeof setTimeout> | null = null;
  let zoomTimer: ReturnType<typeof setTimeout> | null = null;
  type CursorAnchor = {
    line: number;
    yOffset: number;
  };
  const CURSOR_ANCHOR_VIEWPORT_TOLERANCE = 24;
  type NavigationAnchor = { kind: 'cursor'; anchor: CursorAnchor } | { kind: 'top'; line: number };
  let sourceEditor: SourceEditorHandle | null = null;
  let richEditor: RichEditorHandle | null = null;
  let leftSourceEditor: SourceEditorHandle | null = null;
  let leftRichEditor: RichEditorHandle | null = null;
  let pendingNavigationAnchor: NavigationAnchor | null = null;
  const ZOOM_STEPS = [0.78, 0.85, 0.9, 0.95, 1, 1.1, 1.2, 1.3, 1.4, 1.5];
  const launchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const isMiniWindow = launchParams.get('topplanMode') === 'mini';
  const isMiniControlWindow = launchParams.get('topplanMode') === 'mini-control';
  const isQuickCaptureWindow = launchParams.get('topplanMode') === 'quick-capture';
  const launchedMiniFilePath = decodeMiniFilePath(launchParams.get('file'));
  const launchedMiniParentLabel = decodeMiniFilePath(launchParams.get('parent'));

  $: activeFile = files.find((file) => file.path === settings.activeFilePath) ?? null;
  $: leftFile = files.find((file) => file.path === settings.splitView.leftFilePath) ?? null;
  $: splitOpen = Boolean(settings.splitView.leftFilePath && leftFile);
  $: missingImages = images.filter((item) => item.status === 'missing');
  $: externalImages = images.filter((item) => item.status === 'external');
  $: text = TEXT[settings.language] ?? TEXT.zh;
  $: wordCount = (activePane === 'left' && splitOpen ? leftContent : content).replace(/\s+/g, '').length;
  $: miniSurfaceOpacity = miniClickThrough ? 0.3 : settings.miniNote.opacity;
  $: miniBackgroundRgb = colorToRgb(settings.miniNote.backgroundColor);

  function cloneSettings(next: Partial<AppSettings>): AppSettings {
    return {
      ...settings,
      ...next,
      window: { ...settings.window, ...(next.window ?? {}) },
      dailyFile: { ...settings.dailyFile, ...(next.dailyFile ?? {}) },
      splitView: { ...settings.splitView, ...(next.splitView ?? {}) },
      miniNote: { ...settings.miniNote, ...(next.miniNote ?? {}) },
      quickNotes: {
        ...settings.quickNotes,
        ...(next.quickNotes ?? {}),
        ai: { ...settings.quickNotes.ai, ...(next.quickNotes?.ai ?? {}) },
      },
    };
  }

  function applyTheme(theme: ThemeMode): void {
    document.documentElement.dataset.theme = theme;
  }

  function setError(error: unknown): void {
    errorMessage = error instanceof Error ? error.message : String(error);
  }

  function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function transitionDuration(): number {
    return prefersReducedMotion() ? REDUCED_TRANSITION_MS : MINI_TRANSITION_MS;
  }

  function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function decodeMiniFilePath(value: string | null): string | null {
    if (!value) {
      return null;
    }

    try {
      const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return null;
    }
  }

  let registeredQuickNotesHotkey = '';
  let quickNotesView: QuickNotesView | null = null;

  async function ensureQuickNotesHotkey(hotkey: string): Promise<void> {
    if (hotkey === registeredQuickNotesHotkey || !isTauriRuntime) {
      return;
    }
    if (registeredQuickNotesHotkey) {
      try {
        await unregisterGlobalHotkey(registeredQuickNotesHotkey);
      } catch {
        // 快捷键可能已被系统回收
      }
    }
    await configureGlobalHotkey(hotkey, (event) => {
      if (event.state !== 'Pressed') {
        return;
      }
      void openQuickCaptureWindow().catch(setError);
    });
    registeredQuickNotesHotkey = hotkey;
  }

  async function persistSettings(next = settings): Promise<void> {
    settings = next;
    applyTheme(settings.theme);
    if (isTauriRuntime) {
      await saveSettings(settings);
      if (!isQuickCaptureWindow) {
        void ensureQuickNotesHotkey(settings.quickNotes.hotkey);
      }
    }
  }

  function scheduleSave(): void {
    dirty = true;
    if (saveTimer) {
      clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
      void flushSave();
    }, AUTOSAVE_DELAY_MS);
  }

  function scheduleLeftSave(): void {
    leftDirty = true;
    if (leftSaveTimer) {
      clearTimeout(leftSaveTimer);
    }
    leftSaveTimer = setTimeout(() => {
      void flushLeftSave();
    }, AUTOSAVE_DELAY_MS);
  }

  async function flushSave(): Promise<boolean> {
    if (!settings.activeFilePath || !dirty) {
      return true;
    }
    if (!isTauriRuntime) {
      dirty = false;
      return true;
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saving = true;
    try {
      await writeMarkdownFile(settings.activeFilePath, content);
      await reconcilePictureAssets(settings.activeFilePath, content);
      dirty = false;
      await refreshFiles();
      await refreshImages();
      return true;
    } catch (error) {
      setError(error);
      return false;
    } finally {
      saving = false;
    }
  }

  async function flushLeftSave(): Promise<boolean> {
    const path = settings.splitView.leftFilePath;
    if (!path || !leftDirty) {
      return true;
    }
    if (!isTauriRuntime) {
      leftDirty = false;
      return true;
    }
    if (leftSaveTimer) {
      clearTimeout(leftSaveTimer);
      leftSaveTimer = null;
    }
    leftSaving = true;
    try {
      await writeMarkdownFile(path, leftContent);
      await reconcilePictureAssets(path, leftContent);
      leftDirty = false;
      await refreshFiles();
      await refreshImages();
      return true;
    } catch (error) {
      setError(error);
      return false;
    } finally {
      leftSaving = false;
    }
  }

  async function flushAllSaves(): Promise<boolean> {
    const results = await Promise.all([flushSave(), flushLeftSave()]);
    return results.every(Boolean);
  }

  async function refreshFiles(): Promise<void> {
    if (!settings.workspaceRoot) {
      files = [];
      return;
    }
    if (!isTauriRuntime && settings.workspaceRoot === '__topplan_test__') {
      return;
    }
    files = await listMarkdownFiles(settings.workspaceRoot, settings.activeFilePath);
  }

  async function refreshImages(): Promise<void> {
    if (!settings.workspaceRoot) {
      images = [];
      return;
    }
    if (!isTauriRuntime && settings.workspaceRoot === '__topplan_test__') {
      return;
    }
    const references = await scanImageReferences(settings.workspaceRoot);
    images = await Promise.all(
      references.map(async (reference) => {
        if (!reference.resolvedPath || reference.status === 'missing') {
          return reference;
        }
        try {
          return {
            ...reference,
            dataUrl: await readLocalImageDataUrl(reference.resolvedPath),
          };
        } catch {
          return reference;
        }
      }),
    );
  }

  async function ensureDailyFile(root: string, date: Date, currentFiles: PlanFile[]): Promise<string | null> {
    if (!isOfficialChineseWorkday(date)) {
      return null;
    }
    const name = dailyFileName(date);
    const existing = currentFiles.find((file) => file.name === name);
    if (existing) {
      return existing.path;
    }
    const previous = latestDailyFileBefore(currentFiles, date);
    const previousMarkdown = previous ? await readMarkdownFile(previous.path) : null;
    const markdown = buildDailyMarkdown(previousMarkdown, date);
    return (await createMarkdownFile(root, name, markdown)).path;
  }

  async function ensureActiveFile(root: string): Promise<string> {
    const currentFiles = await listMarkdownFiles(root, settings.activeFilePath);

    if (settings.dailyFile.enabled) {
      const dailyPath = await ensureDailyFile(root, new Date(), currentFiles);
      if (dailyPath) {
        lastDailyCheckDate = dailyFileName(new Date());
        return dailyPath;
      }
    }

    if (settings.activeFilePath && currentFiles.some((file) => file.path === settings.activeFilePath)) {
      return settings.activeFilePath;
    }

    if (currentFiles.length > 0) {
      return currentFiles[0].path;
    }

    return (await createMarkdownFile(root, DEFAULT_FILE_NAME, DEFAULT_MARKDOWN)).path;
  }

  async function openWorkspace(root: string): Promise<void> {
    loading = true;
    errorMessage = '';
    try {
      await cleanupStaleDeletedImages(root, 24);
      const activePath = await ensureActiveFile(root);
      const nextContent = await readMarkdownFile(activePath);
      const currentFiles = await listMarkdownFiles(root, activePath);
      const configuredLeftPath = settings.splitView.leftFilePath;
      const leftPath =
        configuredLeftPath && configuredLeftPath !== activePath && currentFiles.some((file) => file.path === configuredLeftPath)
          ? configuredLeftPath
          : null;
      const nextLeftContent = leftPath ? await readMarkdownFile(leftPath) : '';
      settings = cloneSettings({ workspaceRoot: root, activeFilePath: activePath, splitView: { leftFilePath: leftPath } });
      content = nextContent;
      leftContent = nextLeftContent;
      dirty = false;
      leftDirty = false;
      activePane = 'right';
      await refreshFiles();
      await refreshImages();
      await persistSettings(settings);
      if (leftPath) {
        await ensureSplitWindowSize();
      }
    } catch (error) {
      setError(error);
    } finally {
      loading = false;
    }
  }

  async function chooseWorkspace(): Promise<void> {
    try {
      if (!(await flushAllSaves())) {
        return;
      }
      const selected = await selectWorkspaceDir();
      if (selected) {
        await openWorkspace(selected);
      }
    } catch (error) {
      setError(error);
    }
  }

  async function chooseQuickNotesFolder(): Promise<void> {
    try {
      const selected = await selectWorkspaceDir();
      if (selected) {
        await persistSettings(cloneSettings({ quickNotes: { ...settings.quickNotes, folderPath: selected } }));
      }
    } catch (error) {
      setError(error);
    }
  }

  function openSettings(): void {
    void setSettingsOpen(!showSettings);
  }

  async function setSettingsOpen(open: boolean): Promise<void> {
    if (settingsLayoutBusy || showSettings === open) {
      return;
    }
    settingsLayoutBusy = true;
    const previous = showSettings;
    try {
      // Hide before shrinking and reveal only after the native frame has
      // expanded, so the editor never renders in the wrong width.
      if (!open) {
        showSettings = false;
        await tick();
      }
      if (isTauriRuntime && !isMiniWindow && !isMiniControlWindow) {
        await setMainSettingsOpen(open);
      }
      showSettings = open;
      await tick();
    } catch (error) {
      showSettings = previous;
      setError(error);
    } finally {
      settingsLayoutBusy = false;
    }
  }

  function toggleSidebarFromHeader(): void {
    if (mainView === 'quickNotes') {
      quickNotesView?.toggleSidebar();
      return;
    }
    sidebarOpen = !sidebarOpen;
  }

  async function switchFile(path: string): Promise<void> {
    if (path === settings.activeFilePath) {
      return;
    }
    if (path === settings.splitView.leftFilePath) {
      await closeSplitPane('right');
      return;
    }
    if (!(await flushSave())) {
      return;
    }
    try {
      const nextContent = await readMarkdownFile(path);
      const settingsSave = persistSettings(cloneSettings({ activeFilePath: path }));
      content = nextContent;
      dirty = false;
      activePane = 'right';
      await settingsSave;
      await refreshFiles();
      await refreshImages();
    } catch (error) {
      setError(error);
    }
  }

  async function openFileInMainView(path: string): Promise<void> {
    if (path === settings.splitView.leftFilePath) {
      await closeSplitPane('right');
      sidebarOpen = false;
      await setSettingsOpen(false);
      return;
    }
    if (!(await flushSave())) {
      return;
    }
    try {
      const nextContent = await readMarkdownFile(path);
      const settingsSave = persistSettings(cloneSettings({ activeFilePath: path }));
      content = nextContent;
      dirty = false;
      activePane = 'right';
      await settingsSave;
      await refreshFiles();
      await refreshImages();
      sidebarOpen = false;
      await setSettingsOpen(false);
    } catch (error) {
      setError(error);
    }
  }

  async function toggleSplitFile(path: string, event?: MouseEvent): Promise<void> {
    event?.stopPropagation();
    if (path === settings.splitView.leftFilePath) {
      await closeSplitPane('left');
      return;
    }
    if (path === settings.activeFilePath) {
      return;
    }
    if (!(await flushLeftSave())) {
      return;
    }
    try {
      const nextLeftContent = await readMarkdownFile(path);
      leftContent = nextLeftContent;
      leftDirty = false;
      activePane = 'left';
      await persistSettings(cloneSettings({ splitView: { leftFilePath: path } }));
      await ensureSplitWindowSize();
      await refreshFiles();
    } catch (error) {
      setError(error);
    }
  }

  async function closeSplitPane(side: PaneSide): Promise<void> {
    const leftPath = settings.splitView.leftFilePath;
    if (!leftPath) {
      return;
    }
    if (side === 'left') {
      if (!(await flushLeftSave())) {
        return;
      }
      leftContent = '';
      leftDirty = false;
      activePane = 'right';
      await persistSettings(cloneSettings({ splitView: { leftFilePath: null } }));
      await releaseSplitWindowSize();
      await refreshFiles();
      return;
    }

    if (!(await flushAllSaves())) {
      return;
    }
    content = leftContent;
    dirty = false;
    leftContent = '';
    leftDirty = false;
    activePane = 'right';
    await persistSettings(cloneSettings({ activeFilePath: leftPath, splitView: { leftFilePath: null } }));
    await releaseSplitWindowSize();
    await refreshFiles();
    await refreshImages();
  }

  async function ensureSplitWindowSize(): Promise<void> {
    if (!isTauriRuntime || isMiniWindow || isMiniControlWindow) {
      return;
    }
    try {
      await setMainSplitOpen(true);
    } catch (error) {
      setError(error);
    }
  }

  async function releaseSplitWindowSize(): Promise<void> {
    if (!isTauriRuntime || isMiniWindow || isMiniControlWindow) {
      return;
    }
    try {
      await tick();
      await delay(SPLIT_RESIZE_SETTLE_MS);
      await setMainSplitOpen(false);
    } catch (error) {
      setError(error);
    }
  }

  async function createFile(): Promise<void> {
    if (!settings.workspaceRoot) {
      return;
    }
    const trimmed = newFileName.trim();
    const name = trimmed ? (trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`) : dailyFileName(new Date());
    if (!(await flushSave())) {
      return;
    }
    try {
      const created = await createMarkdownFile(settings.workspaceRoot, name, DEFAULT_MARKDOWN);
      newFileName = '';
      const nextContent = await readMarkdownFile(created.path);
      const settingsSave = persistSettings(cloneSettings({ activeFilePath: created.path }));
      content = nextContent;
      dirty = false;
      await settingsSave;
      await refreshFiles();
      await refreshImages();
      sidebarOpen = true;
    } catch (error) {
      setError(error);
    }
  }

  function editableFileName(name: string): string {
    return name.replace(/\.md$/i, '');
  }

  function normalizedMarkdownName(name: string): string {
    const trimmed = name.trim();
    return trimmed.toLowerCase().endsWith('.md') ? trimmed : `${trimmed}.md`;
  }

  async function startTitleRename(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    if (!activeFile) {
      return;
    }
    titleDraft = editableFileName(activeFile.name);
    renamingTitle = true;
    await tick();
    titleInput?.focus();
    titleInput?.select();
  }

  function cancelTitleRename(): void {
    renamingTitle = false;
    titleDraft = '';
  }

  async function commitTitleRename(): Promise<void> {
    if (committingTitleRename) {
      return;
    }
    if (!activeFile) {
      cancelTitleRename();
      return;
    }
    const nextName = normalizedMarkdownName(titleDraft);
    if (!titleDraft.trim() || nextName === activeFile.name) {
      cancelTitleRename();
      return;
    }
    committingTitleRename = true;
    try {
      if (!(await flushSave())) {
        return;
      }
      const renamed = await renameMarkdownFile(activeFile.path, nextName);
      await persistSettings(cloneSettings({ activeFilePath: renamed.path }));
      await refreshFiles();
      await refreshImages();
      cancelTitleRename();
    } catch (error) {
      setError(error);
      await tick();
      titleInput?.focus();
      titleInput?.select();
    } finally {
      committingTitleRename = false;
    }
  }

  function handleTitleRenameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitTitleRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelTitleRename();
    }
  }

  async function setTheme(theme: ThemeMode): Promise<void> {
    await persistSettings(cloneSettings({ theme }));
  }

  async function setLanguage(language: LanguageMode): Promise<void> {
    await persistSettings(cloneSettings({ language }));
  }

  async function setMiniOpacity(value: string): Promise<void> {
    const parsed = Number(value);
    const opacity = Math.min(1, Math.max(0.35, Number.isFinite(parsed) ? parsed / 100 : 1));
    const miniNote = { ...settings.miniNote, opacity };
    const nextSettings = cloneSettings({ miniNote });
    settings = nextSettings;
    applyTheme(settings.theme);
    if (isTauriRuntime) {
      void saveSettings(nextSettings).catch(setError);
    }
    if (isTauriRuntime && !isMiniWindow) {
      await broadcastMiniNoteSettings(miniNote);
    }
  }

  async function setMiniBackgroundColor(color: string): Promise<void> {
    const miniNote = { ...settings.miniNote, backgroundColor: normalizeColor(color) };
    const nextSettings = cloneSettings({ miniNote });
    settings = nextSettings;
    applyTheme(settings.theme);
    if (isTauriRuntime) {
      void saveSettings(nextSettings).catch(setError);
    }
    if (isTauriRuntime && !isMiniWindow) {
      await broadcastMiniNoteSettings(miniNote);
    }
  }

  async function toggleDailyFile(): Promise<void> {
    if (!(await flushAllSaves())) {
      return;
    }
    lastDailyCheckDate = '';
    await persistSettings(cloneSettings({ dailyFile: { ...settings.dailyFile, enabled: !settings.dailyFile.enabled } }));
    if (settings.workspaceRoot) {
      await openWorkspace(settings.workspaceRoot);
    }
  }

  async function toggleTopmost(): Promise<void> {
    const next = !settings.window.alwaysOnTop;
    try {
      await setAlwaysOnTop(next);
      await persistSettings(cloneSettings({ window: { ...settings.window, alwaysOnTop: next } }));
    } catch (error) {
      setError(error);
    }
  }

  async function enterMiniMode(): Promise<void> {
    if (showSettings) {
      await setSettingsOpen(false);
    }
    if (isTauriRuntime) {
      const paths = currentMiniNotePaths();
      if (paths.length === 0) {
        return;
      }
      if (!(await flushAllSaves())) {
        return;
      }
      try {
        if (paths.length === 2) {
          await openMiniNotePair(paths as [string, string]);
        } else {
          await openMiniNoteWindow(paths[0]);
        }
      } catch (error) {
        setError(error);
      }
      return;
    }

    if (transitionMode !== 'main') {
      return;
    }
    if (!(await flushAllSaves())) {
      return;
    }
    sourceMode = false;
    sidebarOpen = false;
    transitionMode = 'to-mini';
    await tick();

    await delay(transitionDuration());
    miniMode = true;
    transitionMode = 'mini';
  }

  function currentMiniNotePaths(): string[] {
    if (splitOpen && settings.splitView.leftFilePath && settings.activeFilePath) {
      return [settings.splitView.leftFilePath, settings.activeFilePath];
    }
    return settings.activeFilePath ? [settings.activeFilePath] : [];
  }

  async function openFileAsMiniNote(path: string, event?: MouseEvent): Promise<void> {
    event?.stopPropagation();
    if (!(await flushAllSaves())) {
      return;
    }
    try {
      if (isTauriRuntime) {
        await openMiniNoteWindow(path);
        return;
      }
      await switchFile(path);
      await enterMiniMode();
    } catch (error) {
      setError(error);
    }
  }

  async function openCurrentFileInMain(): Promise<void> {
    if (!settings.activeFilePath) {
      return;
    }
    if (!(await flushSave())) {
      return;
    }
    if (isTauriRuntime && isMiniWindow) {
      try {
        await openFileInMain(settings.activeFilePath);
      } catch (error) {
        setError(error);
      }
      return;
    }
    await exitMiniMode();
  }

  async function closeCurrentMiniNote(): Promise<void> {
    if (!(await flushSave())) {
      return;
    }
    if (isTauriRuntime && isMiniWindow) {
      try {
        await closeWindow();
      } catch (error) {
        setError(error);
      }
      return;
    }
    await exitMiniMode();
  }

  async function toggleMiniClickThrough(): Promise<void> {
    if (!isTauriRuntime || !isMiniWindow) {
      return;
    }
    const next = !miniClickThrough;
    try {
      await setMiniNoteClickThrough(currentWindowLabel(), next);
      miniClickThrough = next;
    } catch (error) {
      setError(error);
    }
  }

  function toggleMiniEditing(): void {
    if (miniClickThrough) {
      return;
    }
    miniEditing = !miniEditing;
    if (miniEditing) {
      void tick().then(() => document.querySelector<HTMLElement>('.mini-note-content.editable .mini-line-text')?.focus());
    }
  }

  async function disableMiniClickThroughFromControl(): Promise<void> {
    if (!isTauriRuntime || !isMiniControlWindow || !launchedMiniParentLabel) {
      return;
    }
    try {
      await setMiniNoteClickThrough(launchedMiniParentLabel, false);
    } catch (error) {
      setError(error);
    }
  }

  async function exitMiniMode(): Promise<void> {
    if (transitionMode !== 'mini') {
      return;
    }
    transitionMode = 'to-main';
    await tick();

    await delay(transitionDuration());
    miniMode = false;
    miniEditing = false;
    await tick();
    await delay(prefersReducedMotion() ? 0 : MAIN_ENTER_SETTLE_MS);
    transitionMode = 'main';
  }

  async function toggleAutostart(): Promise<void> {
    try {
      const enabled = await configureAutostart(!settings.autoStart);
      await persistSettings(cloneSettings({ autoStart: enabled }));
    } catch (error) {
      setError(error);
    }
  }

  function updateContent(next: string): void {
    const normalized = synchronizeTaskHierarchy(content, next);
    content = normalized;
    scheduleSave();
    if (!applyingRemoteContent && isTauriRuntime && settings.activeFilePath) {
      void broadcastMiniNoteContent(settings.activeFilePath, normalized);
    }
    if (settings.splitView.leftFilePath === settings.activeFilePath) {
      leftContent = normalized;
    }
  }

  function updateLeftContent(next: string): void {
    const normalized = synchronizeTaskHierarchy(leftContent, next);
    leftContent = normalized;
    scheduleLeftSave();
    if (!applyingRemoteContent && isTauriRuntime && settings.splitView.leftFilePath) {
      void broadcastMiniNoteContent(settings.splitView.leftFilePath, normalized);
    }
  }

  function activeSourceEditor(): SourceEditorHandle | null {
    return activePane === 'left' && splitOpen ? leftSourceEditor : sourceEditor;
  }

  function activeRichEditor(): RichEditorHandle | null {
    return activePane === 'left' && splitOpen ? leftRichEditor : richEditor;
  }

  function activePaneContent(): string {
    return activePane === 'left' && splitOpen ? leftContent : content;
  }

  function updateActivePaneContent(next: string): void {
    if (activePane === 'left' && splitOpen) {
      updateLeftContent(next);
    } else {
      updateContent(next);
    }
  }

  function insertMarkdown(markdown: string): void {
    const text = `\n\n${markdown}\n`;
    const source = activeSourceEditor();
    const rich = activeRichEditor();
    if (sourceMode && source) {
      source.insertText(text);
    } else if (rich) {
      rich.insertMarkdown(markdown);
    } else {
      updateActivePaneContent(`${activePaneContent().trimEnd()}${text}`);
    }
  }

  async function insertTaskCheckbox(): Promise<void> {
    const source = activeSourceEditor();
    const rich = activeRichEditor();
    const paneContent = activePaneContent();
    if (sourceMode && source) {
      source.toggleTaskMarkerAtLineStart();
    } else if (rich) {
      const target = rich.getTaskToggleTarget(paneContent);
      pendingNavigationAnchor = { kind: 'cursor', anchor: rich.getSourceLineAnchor(target.editorLine) };
      updateActivePaneContent(toggleTaskMarkerOnLine(paneContent, target.documentLine, { preserveEmptyParagraph: true }));
      await tick();
      restorePendingNavigation();
    } else {
      updateActivePaneContent(toggleTaskMarkerOnLine(paneContent, 1));
    }
  }

  function currentTimestampLabel(): string {
    const now = new Date();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${now.getHours()}:${minutes}`;
  }

  function insertCurrentTime(): void {
    const timestamp = currentTimestampLabel();
    const markdown = `<span data-topplan-time="${timestamp}">${timestamp}</span>`;
    const source = activeSourceEditor();
    const rich = activeRichEditor();
    const paneContent = activePaneContent();
    if (sourceMode && source) {
      source.insertText(` ${markdown} `);
    } else if (rich) {
      rich.insertTimestamp(timestamp);
    } else {
      const separator = paneContent && !paneContent.endsWith('\n') && !paneContent.endsWith(' ') ? ' ' : '';
      updateActivePaneContent(`${paneContent}${separator}${markdown} `);
    }
  }

  function extensionFromMime(type: string): string {
    if (type.includes('jpeg')) return 'jpg';
    if (type.includes('gif')) return 'gif';
    if (type.includes('webp')) return 'webp';
    return 'png';
  }

  async function handlePaste(event: ClipboardEvent): Promise<boolean> {
    const activePath = activePane === 'left' && splitOpen ? settings.splitView.leftFilePath : settings.activeFilePath;
    if (event.defaultPrevented || !activePath || !event.clipboardData) {
      return false;
    }
    const imageItem = Array.from(event.clipboardData.items).find((item) => item.type.startsWith('image/'));
    if (!imageItem) {
      return false;
    }

    event.preventDefault();
    try {
      const file = imageItem.getAsFile();
      if (!file) {
        return false;
      }
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      const relativePath = await savePastedImage(activePath, bytes, extensionFromMime(file.type));
      const source = activeSourceEditor();
      const rich = activeRichEditor();
      if (sourceMode && source) {
        source.insertText(`\n\n![](${relativePath})\n`);
      } else if (rich) {
        rich.insertImage(relativePath);
      } else {
        insertMarkdown(`![](${relativePath})`);
      }
      await tick();
      if (activePane === 'left' && splitOpen) {
        if (!(await flushLeftSave())) {
          return true;
        }
      } else {
        if (!(await flushSave())) {
          return true;
        }
      }
      await refreshImages();
      return true;
    } catch (error) {
      setError(error);
    }
    return true;
  }

  function currentNavigationAnchor(): NavigationAnchor {
    const source = activeSourceEditor();
    const rich = activeRichEditor();
    if (sourceMode) {
      const cursor = source?.getCursorAnchor();
      return cursor && cursor.yOffset >= -CURSOR_ANCHOR_VIEWPORT_TOLERANCE && cursor.yOffset <= window.innerHeight
        ? { kind: 'cursor', anchor: cursor }
        : { kind: 'top', line: source?.getTopLine() ?? 1 };
    }
    const cursor = rich?.getCursorAnchor();
    return cursor && cursor.yOffset >= -CURSOR_ANCHOR_VIEWPORT_TOLERANCE && cursor.yOffset <= window.innerHeight
      ? { kind: 'cursor', anchor: cursor }
      : { kind: 'top', line: rich?.getTopLine() ?? 1 };
  }

  function restoreNavigationAnchor(anchor: NavigationAnchor): boolean {
    const source = activeSourceEditor();
    const rich = activeRichEditor();
    try {
      return (
        anchor.kind === 'cursor'
          ? sourceMode
            ? (source?.setCursorAnchor(anchor.anchor) ?? false)
            : (rich?.setCursorAnchor(anchor.anchor) ?? false)
          : sourceMode
            ? (source?.scrollToLine(anchor.line) ?? false)
            : (rich?.scrollToLine(anchor.line) ?? false)
      );
    } catch (error) {
      return false;
    }
  }

  function restorePendingNavigation(): void {
    if (!pendingNavigationAnchor) {
      return;
    }
    if (restoreNavigationAnchor(pendingNavigationAnchor)) {
      pendingNavigationAnchor = null;
    }
  }

  async function toggleSourceMode(): Promise<void> {
    const anchor = currentNavigationAnchor();
    pendingNavigationAnchor = anchor;
    sourceMode = !sourceMode;
    await tick();
    restorePendingNavigation();
  }

  async function handleTitlePointerDown(event: PointerEvent): Promise<void> {
    if (event.button !== 0 || !isTauriRuntime) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, .document-title')) {
      return;
    }
    try {
      await startWindowDrag();
    } catch {
      // The native data-tauri-drag-region attribute remains as fallback.
    }
  }

  function revealScrollbars(): void {
    scrollVisible = true;
    if (scrollTimer) {
      clearTimeout(scrollTimer);
    }
    scrollTimer = setTimeout(() => {
      scrollVisible = false;
    }, 3000);
  }

  function closeTransientPanels(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    if (target.closest('.file-sidebar, .qn-sidebar, .settings-popover, .sidebar-toggle, .qn-sidebar-toggle, .qn-range-label, .qn-today-button, .settings-toggle, .app-menu-toggle, .settings-page')) {
      return;
    }
    if (sidebarOpen) {
      sidebarOpen = false;
    }
    if (showSettings) {
      void setSettingsOpen(false);
    }
  }

  function handleWheel(event: WheelEvent): void {
    revealScrollbars();
    if (!event.ctrlKey || miniMode) {
      return;
    }
    event.preventDefault();
    const now = Date.now();
    if (now - lastZoomWheelAt < 80) {
      return;
    }
    lastZoomWheelAt = now;
    const direction = event.deltaY < 0 ? 1 : -1;
    const nearestIndex = ZOOM_STEPS.reduce((bestIndex, step, index) => {
      return Math.abs(step - zoom) < Math.abs(ZOOM_STEPS[bestIndex] - zoom) ? index : bestIndex;
    }, 0);
    const nextIndex = Math.min(ZOOM_STEPS.length - 1, Math.max(0, nearestIndex + direction));
    zoom = ZOOM_STEPS[nextIndex];
    zoomVisible = true;
    if (zoomTimer) {
      clearTimeout(zoomTimer);
    }
    zoomTimer = setTimeout(() => {
      zoomVisible = false;
    }, 1200);
  }

  async function handleMiniPointerDown(event: PointerEvent, action: 'move' | 'resize', direction?: Parameters<typeof startWindowResize>[0]): Promise<void> {
    if (event.button !== 0 || !isTauriRuntime) {
      return;
    }
    try {
      if (action === 'move') {
        await startWindowDrag();
      } else if (direction) {
        await startWindowResize(direction);
      }
    } catch {
      // Native dragging can fail in browser preview; no fallback needed.
    }
  }

  function applyRemoteContent(path: string, nextContent: string): void {
    if (path !== settings.activeFilePath && path !== settings.splitView.leftFilePath) {
      return;
    }
    applyingRemoteContent = true;
    if (path === settings.activeFilePath && nextContent !== content) {
      content = nextContent;
      dirty = false;
    }
    if (path === settings.splitView.leftFilePath && nextContent !== leftContent) {
      leftContent = nextContent;
      leftDirty = false;
    }
    applyingRemoteContent = false;
  }

  async function ensureCurrentDailyDocument(): Promise<void> {
    if (!settings.dailyFile.enabled || !settings.workspaceRoot || isMiniWindow || isMiniControlWindow) {
      return;
    }
    const now = new Date();
    const dateKey = dailyFileName(now);
    if (dateKey === lastDailyCheckDate) {
      return;
    }
    lastDailyCheckDate = dateKey;
    try {
      if (!isOfficialChineseWorkday(now)) {
        return;
      }
      if (!(await flushAllSaves())) {
        return;
      }
      const currentFiles = await listMarkdownFiles(settings.workspaceRoot, settings.activeFilePath);
      const dailyPath = await ensureDailyFile(settings.workspaceRoot, now, currentFiles);
      if (!dailyPath || dailyPath === settings.activeFilePath) {
        await refreshFiles();
        return;
      }
      content = await readMarkdownFile(dailyPath);
      dirty = false;
      activePane = 'right';
      await persistSettings(cloneSettings({ activeFilePath: dailyPath }));
      await refreshFiles();
      await refreshImages();
    } catch (error) {
      setError(error);
    }
  }

  async function loadApp(): Promise<void> {
    applyTheme(settings.theme);

    if (!isTauriRuntime) {
      loading = false;
      desktopPreview = true;
      return;
    }

    try {
      if (isMiniControlWindow) {
        loading = false;
        return;
      }
      settings = await getSettings();
      applyTheme(settings.theme);
      if (isQuickCaptureWindow) {
        loading = false;
        await setAlwaysOnTop(settings.quickNotes.captureAlwaysOnTop);
        return;
      }
      if (isMiniWindow) {
        if (!launchedMiniFilePath) {
          throw new Error('Mini note file path is missing.');
        }
        settings = cloneSettings({ activeFilePath: launchedMiniFilePath });
        content = await readMarkdownFile(launchedMiniFilePath);
        dirty = false;
        sourceMode = false;
        sidebarOpen = false;
        showSettings = false;
        miniMode = true;
        transitionMode = 'mini';
        await setAlwaysOnTop(true);
        await setWindowShadow(false);
        await setWindowSizeLimits(210, 180, 390, 560);
        return;
      }
      await setAlwaysOnTop(settings.window.alwaysOnTop);
      await configureGlobalHotkey(settings.hotkey, (event) => {
        if (event.state !== 'Pressed') {
          return;
        }
        const now = Date.now();
        if (now - lastHotkeyToggleAt < 700) {
          return;
        }
        lastHotkeyToggleAt = now;
        void toggleAppWindows();
      });
      await ensureQuickNotesHotkey(settings.quickNotes.hotkey);
      if (settings.workspaceRoot) {
        await openWorkspace(settings.workspaceRoot);
      }
      if (settings.dailyFile.enabled) {
        lastDailyCheckDate = dailyFileName(new Date());
      }
    } catch (error) {
      setError(error);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    if (isQuickCaptureWindow) {
      document.documentElement.classList.add('quick-capture-window');
    }

    if (import.meta.env.DEV) {
      const testWindow = window as Window & { __TOPPLAN_TEST__?: TopPlanTestApi };
      testWindow.__TOPPLAN_TEST__ = {
        async setDocument(markdown: string) {
          const path = '__topplan_test__/test.md';
          settings = cloneSettings({ workspaceRoot: '__topplan_test__', activeFilePath: path, splitView: { leftFilePath: null } });
          files = [{ name: 'test.md', path, modifiedAt: new Date(0).toISOString(), size: markdown.length, isActive: true }];
          images = [];
          content = markdown;
          leftContent = '';
          dirty = false;
          loading = false;
          desktopPreview = false;
          sourceMode = false;
          await tick();
        },
        async setSplitDocuments(leftMarkdown: string, rightMarkdown: string) {
          const leftPath = '__topplan_test__/left.md';
          const rightPath = '__topplan_test__/right.md';
          settings = cloneSettings({
            workspaceRoot: '__topplan_test__',
            activeFilePath: rightPath,
            splitView: { leftFilePath: leftPath },
          });
          files = [
            { name: 'left.md', path: leftPath, modifiedAt: new Date(0).toISOString(), size: leftMarkdown.length, isActive: false },
            { name: 'right.md', path: rightPath, modifiedAt: new Date(0).toISOString(), size: rightMarkdown.length, isActive: true },
          ];
          images = [];
          leftContent = leftMarkdown;
          content = rightMarkdown;
          leftDirty = false;
          dirty = false;
          activePane = 'right';
          loading = false;
          desktopPreview = false;
          sourceMode = false;
          await tick();
        },
        getContent() {
          return content;
        },
        getLeftContent() {
          return leftContent;
        },
        createDailyMarkdown(previousMarkdown: string | null, date: string) {
          const [year, month, day] = date.split('-').map(Number);
          return buildDailyMarkdown(previousMarkdown, new Date(year, month - 1, day));
        },
        isOfficialChineseWorkday(date: string) {
          const [year, month, day] = date.split('-').map(Number);
          return isOfficialChineseWorkday(new Date(year, month - 1, day));
        },
        getMiniNotePaths() {
          return currentMiniNotePaths();
        },
        getRichDebugSnapshot() {
          return richEditor?.getDebugSnapshot() ?? null;
        },
        quickNotesMock: undefined,
        async setQuickNotesDocument(date: string, markdown: string, testWorkspaceRoot = '__topplan_test__') {
          const mock: QuickNotesTestMock =
            testWindow.__TOPPLAN_TEST__?.quickNotesMock ??
            {
              files: new Map(),
              aiFiles: new Map(),
              aiChunks: null,
              aiRequests: [],
              writeFile(path: string, content: string) {
                this.files.set(path, content);
              },
              deleteFile(path: string) {
                this.files.delete(path);
                this.aiFiles.delete(path);
              },
              exists(path: string) {
                return this.files.has(path) || this.aiFiles.has(path);
              },
            };
          if (!testWindow.__TOPPLAN_TEST__) {
            throw new Error('Test API not initialized.');
          }
          if (!testWindow.__TOPPLAN_TEST__.quickNotesMock) {
            testWindow.__TOPPLAN_TEST__.quickNotesMock = mock;
          }
          mock.files.set(date + '.md', markdown);
          settings = cloneSettings({ workspaceRoot: testWorkspaceRoot });
          files = [];
          images = [];
          desktopPreview = false;
          mainView = 'editor';
          await tick();
          mainView = 'quickNotes';
          await tick();
        },
        async setQuickCaptureDocument(date: string, markdown: string) {
          const mock: QuickNotesTestMock =
            testWindow.__TOPPLAN_TEST__?.quickNotesMock ??
            {
              files: new Map(),
              aiFiles: new Map(),
              aiChunks: null,
              aiRequests: [],
              writeFile(path: string, content: string) {
                this.files.set(path, content);
              },
              deleteFile(path: string) {
                this.files.delete(path);
                this.aiFiles.delete(path);
              },
              exists(path: string) {
                return this.files.has(path) || this.aiFiles.has(path);
              },
            };
          if (!testWindow.__TOPPLAN_TEST__) {
            throw new Error('Test API not initialized.');
          }
          testWindow.__TOPPLAN_TEST__.quickNotesMock = mock;
          mock.files.set(date + '.md', markdown);
          settings = cloneSettings({ workspaceRoot: '__topplan_test__' });
          desktopPreview = false;
          await tick();
        },
        getQuickCaptureState() {
          return {
            draft: settings.quickNotes.captureDraft,
            files: Array.from(testWindow.__TOPPLAN_TEST__?.quickNotesMock?.files.entries() ?? []),
          };
        },
        setQuickNotesAiFile(relativePath: string, content: string) {
          const mock = testWindow.__TOPPLAN_TEST__?.quickNotesMock;
          if (mock) {
            mock.aiFiles.set(relativePath, content);
          }
        },
        setAiStreamMock(chunks: string[], delayMs?: number, thinkingChunks: string[] = [], doneContent?: string) {
          const mock = testWindow.__TOPPLAN_TEST__?.quickNotesMock;
          if (mock) {
            mock.aiChunks = chunks;
            mock.aiStreamDelayMs = delayMs;
            mock.aiThinkingChunks = thinkingChunks;
            mock.aiDoneContent = doneContent;
          }
        },
        setQuickNotesRefreshDelay(delayMs: number) {
          const mock = testWindow.__TOPPLAN_TEST__?.quickNotesMock;
          if (mock) {
            mock.refreshDelayMs = delayMs;
          }
        },
        setQuickNotesPolishReadDelay(delayMs: number) {
          const mock = testWindow.__TOPPLAN_TEST__?.quickNotesMock;
          if (mock) {
            mock.polishReadDelayMs = delayMs;
          }
        },
        getQuickNotesState() {
          return quickNotesView?.getTestState() ?? null;
        },
        quickNotesHelpers: {
          splitEntries: qnSplitEntries,
          appendEntry: (markdown, entryText, now) => qnAppendEntry(markdown, entryText, new Date(now)),
          replaceEntryAt: qnReplaceEntryAt,
          removeEntryAt: qnRemoveEntryAt,
          joinEntries: qnJoinEntries as (entries: unknown) => string,
          extractAiTitle: qnExtractAiTitle,
          extractAiKeywords: qnExtractAiKeywords,
          extractQuickNoteTitle: qnExtractQuickNoteTitle,
          quickNotePreviewTitle: qnQuickNotePreviewTitle,
          setQuickNoteTitle: qnSetQuickNoteTitle,
          quickNoteDateRange: (range, ref) => {
            const result = qnQuickNoteDateRange(range, new Date(ref));
            return { start: result.start.toISOString(), end: result.end.toISOString() };
          },
          rangeKey: (range, ref) => qnRangeKey(range, new Date(ref)),
          polishFileName: qnPolishFileName,
          summaryFileName: qnSummaryFileName,
        },
      };
    }

    void loadApp();
    let unlistenSettings: (() => void) | null = null;
    if (isTauriRuntime && !isMiniWindow && !isMiniControlWindow && !isQuickCaptureWindow) {
      void (async () => {
        unlistenSettings = await onSettingsChanged(async () => {
        try {
          const next = await getSettings();
          const rootChanged = next.workspaceRoot !== settings.workspaceRoot;
          settings = next;
          applyTheme(next.theme);
          void ensureQuickNotesHotkey(next.quickNotes.hotkey);
          if (rootChanged && next.workspaceRoot) {
            await openWorkspace(next.workspaceRoot);
          }
        } catch (error) {
          setError(error);
        }
      });
      })();
    }
    let unlistenOpenFile: (() => void) | null = null;
    let unlistenMiniSettings: (() => void) | null = null;
    let unlistenMiniContent: (() => void) | null = null;
    let unlistenMiniClickThrough: (() => void) | null = null;
    if (isTauriRuntime && !isMiniWindow && !isMiniControlWindow && !isQuickCaptureWindow) {
      void onOpenFileInMain(async (path) => {
        await openFileInMainView(path);
      }).then((unlisten) => {
        unlistenOpenFile = unlisten;
      });
    }
    if (isTauriRuntime && isMiniWindow) {
      void onMiniNoteSettingsChanged((miniNote) => {
        settings = cloneSettings({ miniNote });
      }).then((unlisten) => {
        unlistenMiniSettings = unlisten;
      });
      void onMiniNoteClickThroughChanged((enabled) => {
        miniClickThrough = enabled;
      }).then((unlisten) => {
        unlistenMiniClickThrough = unlisten;
        void getMiniNoteClickThroughState()
          .then((enabled) => {
            miniClickThrough = enabled;
          })
          .catch(setError);
      });
    }
    if (isTauriRuntime && !isMiniControlWindow && !isQuickCaptureWindow) {
      void onMiniNoteContentChanged((payload) => {
        applyRemoteContent(payload.path, payload.content);
      }).then((unlisten) => {
        unlistenMiniContent = unlisten;
      });
    }

    const beforeUnload = () => {
      void flushAllSaves();
    };
    const pasteListener = (event: ClipboardEvent) => {
      void handlePaste(event);
    };
    const wheelListener = (event: WheelEvent) => {
      handleWheel(event);
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('paste', pasteListener);
    window.addEventListener('wheel', wheelListener, { capture: true, passive: false });
    if (isTauriRuntime && !isMiniWindow && !isMiniControlWindow && !isQuickCaptureWindow) {
      dailyTimer = setInterval(() => {
        void ensureCurrentDailyDocument();
      }, 60_000);
    }
    return () => {
      if (isQuickCaptureWindow) {
        document.documentElement.classList.remove('quick-capture-window');
      }
      if (import.meta.env.DEV) {
        const testWindow = window as Window & { __TOPPLAN_TEST__?: TopPlanTestApi };
        delete testWindow.__TOPPLAN_TEST__;
      }
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('paste', pasteListener);
      window.removeEventListener('wheel', wheelListener, { capture: true });
      unlistenSettings?.();
      unlistenOpenFile?.();
      unlistenMiniSettings?.();
      unlistenMiniContent?.();
      unlistenMiniClickThrough?.();
      if (saveTimer) {
        clearTimeout(saveTimer);
      }
      if (leftSaveTimer) {
        clearTimeout(leftSaveTimer);
      }
      if (dailyTimer) {
        clearInterval(dailyTimer);
      }
      if (scrollTimer) {
        clearTimeout(scrollTimer);
      }
      if (zoomTimer) {
        clearTimeout(zoomTimer);
      }
    };
  });
</script>

{#if isQuickCaptureWindow}
  <QuickCaptureView {settings} {text} />
{:else}
<main
  class:mini-mode={miniMode}
  class:mini-control-mode={isMiniControlWindow}
  class:scroll-visible={scrollVisible}
  class:to-mini={transitionMode === 'to-mini'}
  class:to-main={transitionMode === 'to-main'}
  class="app-shell"
  style={`--mini-opacity: ${miniSurfaceOpacity}; --mini-slider-opacity: ${settings.miniNote.opacity}; --mini-bg-rgb: ${miniBackgroundRgb}`}
  onpointerdown={closeTransientPanels}
  onmousemove={revealScrollbars}
>
  {#if isMiniControlWindow}
    <button
      class="mini-through-control"
      title={text.disableClickThrough}
      aria-label={text.disableClickThrough}
      onclick={disableMiniClickThroughFromControl}
    >
      <MousePointerClick size={12} strokeWidth={1.7} aria-hidden="true" />
    </button>
  {:else if miniMode}
    <div class="mini-note-shell" role="group" aria-label="TopPlan mini note mode">
      <button
        class:active={miniEditing}
        class="mini-edit"
        title={miniEditing ? text.finishMiniNoteEdit : text.editMiniNote}
        aria-label={miniEditing ? text.finishMiniNoteEdit : text.editMiniNote}
        aria-pressed={miniEditing}
        onclick={toggleMiniEditing}
      >
        {#if miniEditing}
          <Check size={12} />
        {:else}
          <Pencil size={12} />
        {/if}
      </button>
      {#if isMiniWindow}
        <button
          class:active={miniClickThrough}
          class="mini-click-through"
          title={miniClickThrough ? text.disableClickThrough : text.enableClickThrough}
          aria-pressed={miniClickThrough}
          onclick={toggleMiniClickThrough}
        >
          <MousePointerClick size={12} strokeWidth={1.7} aria-hidden="true" />
        </button>
      {/if}
      <button class="mini-exit" title={isMiniWindow ? text.openInMain : text.exitMiniMode} onclick={openCurrentFileInMain}>
        <Maximize2 size={11} />
      </button>
      {#if isMiniWindow}
        <button class="mini-close" title={text.closeMiniNote} onclick={closeCurrentMiniNote}>
          <X size={12} />
        </button>
      {/if}
      <button
        class="mini-move-zone"
        title={text.moveMiniMode}
        onpointerdown={(event) => handleMiniPointerDown(event, 'move')}
      ></button>
      <button class="mini-resize-zone mini-resize-n" aria-label="Resize north" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'North')}></button>
      <button class="mini-resize-zone mini-resize-e" aria-label="Resize east" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'East')}></button>
      <button class="mini-resize-zone mini-resize-s" aria-label="Resize south" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'South')}></button>
      <button class="mini-resize-zone mini-resize-w" aria-label="Resize west" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'West')}></button>
      <button class="mini-resize-corner mini-resize-ne" aria-label="Resize north east" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'NorthEast')}></button>
      <button class="mini-resize-corner mini-resize-se" aria-label="Resize south east" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'SouthEast')}></button>
      <button class="mini-resize-corner mini-resize-sw" aria-label="Resize south west" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'SouthWest')}></button>
      <button class="mini-resize-corner mini-resize-nw" aria-label="Resize north west" onpointerdown={(event) => handleMiniPointerDown(event, 'resize', 'NorthWest')}></button>
      <MiniNoteView value={content} editable={miniEditing} onChange={updateContent} />
    </div>
  {:else}
  <div class:settings-open={showSettings} class="app-content">
    <div class="primary-surface">
  <header class="titlebar" role="toolbar" aria-label="TopPlan window controls" tabindex="-1" data-tauri-drag-region onpointerdown={handleTitlePointerDown}>
    <div class="identity" data-tauri-drag-region>
      <button
        class:active={mainView === 'quickNotes' ? quickNotesSidebarOpen : sidebarOpen}
        class="mark app-menu-toggle"
        title={mainView === 'quickNotes' ? (quickNotesSidebarOpen ? text.hideQuickNotesSidebar : text.showQuickNotesSidebar) : (sidebarOpen ? text.hideSidebar : text.showSidebar)}
        aria-label={mainView === 'quickNotes' ? (quickNotesSidebarOpen ? text.hideQuickNotesSidebar : text.showQuickNotesSidebar) : (sidebarOpen ? text.hideSidebar : text.showSidebar)}
        onclick={toggleSidebarFromHeader}
      >
        <img src="/topplan-icon-title.png" alt="" />
      </button>
      <div class="identity-copy" data-tauri-drag-region>
        <h1 data-tauri-drag-region>TopPlan</h1>
        {#if renamingTitle}
          <input
            bind:this={titleInput}
            bind:value={titleDraft}
            class="title-rename-input document-title"
            aria-label={text.renameFile}
            onblur={commitTitleRename}
            onkeydown={handleTitleRenameKeydown}
          />
        {:else if mainView === 'quickNotes'}
          <span class="document-title qn-header-title" title={quickNotesHeaderTitle}>{quickNotesHeaderTitle}</span>
        {:else}
          <button class="document-title" title={text.renameFileHint} ondblclick={startTitleRename}>
            {activeFile?.name ?? text.subtitle}
          </button>
        {/if}
      </div>
    </div>

    <div class="view-switch" role="tablist" aria-label="TopPlan views">
      <button
        role="tab"
        class:active={mainView === 'editor'}
        aria-selected={mainView === 'editor'}
        title={text.editorView}
        onclick={() => (mainView = 'editor')}
      >{text.editorView}</button>
      <span class="view-sep" aria-hidden="true">|</span>
      <button
        role="tab"
        class:active={mainView === 'quickNotes'}
        aria-selected={mainView === 'quickNotes'}
        title={text.quickNotesView}
        onclick={() => (mainView = 'quickNotes')}
      >{text.quickNotesView}</button>
    </div>

    <div class="window-actions">
      <button class="icon-button" title={text.enterMiniMode} onclick={enterMiniMode}>
        <NotepadText size={14} />
      </button>
      <button
        class:active={showSettings}
        class="icon-button settings-toggle"
        title={text.settings}
        aria-label={text.settings}
        aria-pressed={showSettings}
        onclick={openSettings}
      >
        <Settings size={14} />
      </button>
      <button class="icon-button" title={settings.window.alwaysOnTop ? text.disableTopmost : text.enableTopmost} onclick={toggleTopmost}>
        {#if settings.window.alwaysOnTop}
          <Pin size={14} />
        {:else}
          <PinOff size={14} />
        {/if}
      </button>
      <button class="icon-button" title={text.minimizeWindow} onclick={minimizeWindow}>
        <Minus size={14} />
      </button>
      <button class="icon-button" title={text.maximizeWindow} aria-label={text.maximizeWindow} onclick={toggleMaximizeWindow}>
        <Maximize2 size={14} />
      </button>
      <button class="icon-button" title={text.hideWindow} onclick={hideWindow}>
        <SquareChevronDown size={14} />
      </button>
    </div>
  </header>

      {#if errorMessage || desktopPreview}
        <section class="notice">
          <TriangleAlert size={15} />
          <span>{errorMessage || text.desktopOnly}</span>
        </section>
      {/if}

      {#if loading}
        <section class="empty-state">
          <RefreshCw size={22} />
          <h2>{text.loadingWorkspace}</h2>
        </section>
      {:else if !settings.workspaceRoot}
        <section class="empty-state">
          <FolderOpen size={30} />
          <h2>{text.selectDataFolder}</h2>
          <p>{text.selectDataFolderHint}</p>
          <button class="primary-button" onclick={chooseWorkspace}>
            <FolderOpen size={16} />
            {text.selectFolder}
          </button>
        </section>
      {:else if mainView === 'quickNotes'}
        <QuickNotesView
          bind:this={quickNotesView}
          bind:sidebarOpen={quickNotesSidebarOpen}
          bind:headerTitle={quickNotesHeaderTitle}
          workspaceRoot={settings.workspaceRoot}
          {settings}
          {text}
          onOpenSettings={() => void setSettingsOpen(true)}
        />
      {:else}
        <section class:sidebar-open={sidebarOpen} class:split-open={splitOpen} class="workspace-main">
      {#if sidebarOpen}
        <aside class="file-sidebar">
          <div class="file-create">
            <input bind:value={newFileName} placeholder={text.newFile} aria-label={text.newFileAria} />
            <button class="icon-button" title={text.createFile} onclick={createFile}>
              <FilePlus size={15} />
            </button>
          </div>
          <div class="file-list">
            {#each files as file}
              <div
                class:active={file.path === settings.activeFilePath}
                class:split-active={file.path === settings.splitView.leftFilePath}
                class="file-list-item"
                title={file.path}
              >
                <button class="file-item-main" onclick={() => switchFile(file.path)}>
                  <FileText size={14} />
                  <span>{file.name}</span>
                </button>
                <button
                  class:active={file.path === settings.splitView.leftFilePath}
                  class="file-split-button"
                  disabled={file.path === settings.activeFilePath}
                  title={file.path === settings.splitView.leftFilePath ? text.closeSplitView : text.openSplitLeft}
                  onclick={(event) => toggleSplitFile(file.path, event)}
                >
                  <Columns2 size={13} />
                </button>
                <button class="file-mini-button" title={text.openMiniNote} onclick={(event) => openFileAsMiniNote(file.path, event)}>
                  <NotepadText size={13} />
                </button>
              </div>
            {/each}
          </div>
        </aside>
      {/if}

      <div class:split-open={splitOpen} class="document-layout">
        {#if splitOpen}
          <section
            class:active-pane={activePane === 'left'}
            class="document-surface document-pane left-pane"
            aria-label={leftFile?.name ?? 'Left Markdown pane'}
            onpointerdown={() => (activePane = 'left')}
            onscroll={revealScrollbars}
          >
            <button class="pane-close-button" title={text.closeSplitView} onclick={() => closeSplitPane('left')}>
              <X size={12} />
            </button>
            {#if sourceMode}
              <CodeMirrorEditor
                bind:this={leftSourceEditor}
                value={leftContent}
                activeFilePath={settings.splitView.leftFilePath}
                {zoom}
                onChange={updateLeftContent}
                onReady={restorePendingNavigation}
              />
            {:else}
              <RichMarkdownEditor
                bind:this={leftRichEditor}
                value={leftContent}
                {images}
                activeFilePath={settings.splitView.leftFilePath}
                {zoom}
                onChange={updateLeftContent}
                onPasteImage={handlePaste}
                onReady={restorePendingNavigation}
              />
            {/if}
          </section>
        {/if}

        <section
          class:active-pane={activePane === 'right'}
          class="document-surface document-pane right-pane"
          aria-label={activeFile?.name ?? 'Right Markdown pane'}
          onpointerdown={() => (activePane = 'right')}
          onscroll={revealScrollbars}
        >
          {#if splitOpen}
            <button class="pane-close-button" title={text.closeSplitView} onclick={() => closeSplitPane('right')}>
              <X size={12} />
            </button>
          {/if}
          {#if sourceMode}
            <CodeMirrorEditor
              bind:this={sourceEditor}
              value={content}
              activeFilePath={settings.activeFilePath}
              {zoom}
              onChange={updateContent}
              onReady={restorePendingNavigation}
            />
          {:else}
            <RichMarkdownEditor
              bind:this={richEditor}
              value={content}
              {images}
              activeFilePath={settings.activeFilePath}
              {zoom}
              onChange={updateContent}
              onPasteImage={handlePaste}
              onReady={restorePendingNavigation}
            />
          {/if}
        </section>
      </div>
        </section>

        <footer class="bottom-bar">
          <div class="bottom-left">
            <button class:active={sidebarOpen} class="bottom-icon sidebar-toggle" title={sidebarOpen ? text.hideSidebar : text.showSidebar} onclick={() => (sidebarOpen = !sidebarOpen)}>
              {#if sidebarOpen}
                <PanelLeftClose size={15} />
              {:else}
                <PanelLeftOpen size={15} />
              {/if}
            </button>
            <button class:active={sourceMode} class="bottom-icon" title={sourceMode ? text.readingMode : text.sourceMode} onclick={toggleSourceMode}>
              <Code2 size={15} />
            </button>
            <button class="bottom-icon" title={text.insertTask} onclick={insertTaskCheckbox}>
              <SquarePlus size={15} />
            </button>
            <button class="bottom-icon" title={text.insertCurrentTime} onclick={insertCurrentTime}>
              <Clock3 size={15} />
            </button>
            <button class="bottom-icon" title={text.refreshImageIndex} onclick={refreshImages}>
              <RefreshCw size={15} />
            </button>
          </div>

          <div class="bottom-status">
            <span class:dirty={dirty || leftDirty}>{saving || leftSaving ? text.saving : dirty || leftDirty ? text.unsaved : text.saved}</span>
            <span><Image size={13} /> {images.length}</span>
            {#if missingImages.length > 0}
              <span class="warn"><TriangleAlert size={13} /> {missingImages.length}</span>
            {/if}
            {#if externalImages.length > 0}
              <span>{externalImages.length} {text.external}</span>
            {/if}
            <span>{wordCount} {text.words}</span>
          </div>
        </footer>
      {/if}

      {#if zoomVisible}
        <div class="zoom-popover">{Math.round(zoom * 100)}%</div>
      {/if}
    </div>

    {#if showSettings}
      <SettingsPage
        {settings}
        {text}
        onClose={() => void setSettingsOpen(false)}
        onUpdate={(next) => void persistSettings(cloneSettings(next))}
        {chooseWorkspace}
        {toggleDailyFile}
        {toggleAutostart}
        setMiniOpacity={(value) => void setMiniOpacity(value)}
        setMiniBackgroundColor={(color) => void setMiniBackgroundColor(color)}
        chooseQuickNotesFolder={chooseQuickNotesFolder}
        {revealScrollbars}
      />
    {/if}
  </div>
  {/if}
</main>
{/if}
