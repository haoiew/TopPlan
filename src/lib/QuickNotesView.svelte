<script lang="ts">
  import { afterUpdate, onDestroy, onMount, tick } from 'svelte';
  import {
    Bold,
    CalendarDays,
    ChevronLeft,
    ChevronRight,
    Check,
    Clock3,
    Code,
    Hash,
    Italic,
    List,
    ListOrdered,
    LocateFixed,
    Pencil,
    Search,
    Send,
    Sparkles,
    SquareCheck,
    Strikethrough,
    Trash2,
    X,
  } from '@lucide/svelte';
  import type { AppSettings } from '../types';
  import {
    aiFileRangeKey,
    appendEntry,
    appendQuickNoteFile,
    aiFileTitle,
    dateFileName,
    dateKey,
    entryAnchor,
    extractAiTitle,
    extractQuickNoteTitle,
    isQuickNoteDateFile,
    polishFileName,
    quickNotePreviewTitle,
    quickNoteDateFromFileName,
    quickNoteDateRange,
    rangeKey,
    removeEntryAt,
    replaceEntryAt,
    sanitizeFileNamePart,
    setQuickNoteTitle,
    splitEntries,
    quickNoteTaskProgress,
    summaryFileName,
    type QuickNoteEntry,
    type QuickNoteRange,
  } from './quickNotes';
  import { parseMarkdownImageDestination } from './markdownView';
  import {
    QUICK_NOTES_BRIEF_FORMAT,
    quickNotesBriefContext,
    quickNotesBriefSources,
    renderQuickNotesBrief,
  } from './quickNotesAi';
  import { createPasteAwareCtrlEnterShortcut } from './quickNoteShortcuts';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
  import QuickNotesAiPanel from './QuickNotesAiPanel.svelte';
  import {
    callAiStream,
    cancelAiGeneration,
    deleteQuickNoteFile,
    deleteQuickNoteAiVersions,
    isTauriRuntime,
    listQuickNoteDays,
    onAiChunk,
    onAiDone,
    onAiError,
    onAiThinking,
    onQuickNotesChanged,
    openExternalUrl,
    readLocalImageDataUrl,
    readMarkdownFile,
    resolveLocalAsset,
    saveQuickNoteImage,
    selectImageFile,
    writeMarkdownFile,
    type AiGenerateRequest,
    type AiMessage,
    type QuickNoteDayInfo,
    type QuickNoteSummaryInfo,
    type QuickNotesChangedPayload,
  } from './tauriClient';

  export let workspaceRoot: string | null;
  export let settings: AppSettings;
  export let text: Record<string, string>;
  export let onOpenSettings: () => void;
  export let sidebarOpen = false;
  export let headerTitle = '';

  type QuickNotesTestMock = {
    files: Map<string, string>;
    aiFiles: Map<string, string>;
    aiChunks: string[] | null;
    aiThinkingChunks?: string[];
    aiDoneContent?: string;
    aiStreamDelayMs?: number;
    refreshDelayMs?: number;
    polishReadDelayMs?: number;
    aiRequests?: AiGenerateRequest[];
    writeFile: (path: string, content: string) => void;
    deleteFile: (path: string) => void;
    exists: (path: string) => boolean;
  };

  function getTestMock(): QuickNotesTestMock | null {
    const testWindow = window as Window & { __TOPPLAN_TEST__?: { quickNotesMock?: QuickNotesTestMock } };
    return testWindow.__TOPPLAN_TEST__?.quickNotesMock ?? null;
  }

  function normalizePath(path: string): string {
    return path.replace(/\\/g, '/');
  }

  function fileNameFromPath(path: string): string {
    return normalizePath(path).split('/').pop() ?? '';
  }

  function deleteMockAiFile(mock: QuickNotesTestMock, path: string): void {
    const normalizedPath = normalizePath(path);
    for (const candidate of mock.aiFiles.keys()) {
      if (normalizePath(candidate) === normalizedPath) {
        mock.aiFiles.delete(candidate);
      }
    }
  }

  function setDayContent(name: string, content: string): void {
    dayContents = new Map(dayContents).set(name, content);
  }

  function deleteDayContent(name: string): void {
    const next = new Map(dayContents);
    next.delete(name);
    dayContents = next;
  }

  function setPolishContent(path: string, content: string): void {
    polishContents = new Map(polishContents).set(normalizePath(path), content);
  }

  function deletePolishContent(path: string): void {
    const next = new Map(polishContents);
    next.delete(normalizePath(path));
    polishContents = next;
  }

  function hasPolishContent(path: string): boolean {
    return polishContents.has(normalizePath(path));
  }

  export function getTestState(): unknown {
    return {
      range,
      rangeKey: rangeKey(range, refDate),
      dayCount: daysInRange.length,
      cardCount: flatItems.filter((item) => item.kind === 'entry').length,
      entries: [...activeDayEntries].reverse().map((entry) => entry.raw),
      searchResults,
      viewAi,
      aiState,
      aiProgress,
      thinkingText,
      lastAiRequest: (() => {
        const request = getTestMock()?.aiRequests?.at(-1);
        return request ? { ...request, apiKey: '<REDACTED>' } : null;
      })(),
      snapshotDays: snapshot.days.map((day) => day.name),
      polishNames: snapshot.days.map((day) => day.polishName).filter(Boolean),
      summaries: snapshot.summaries.map((summary) => summary.name),
    };
  }

  type FlatItem =
    | { kind: 'group'; day: QuickNoteDayInfo }
    | { kind: 'entry'; day: QuickNoteDayInfo; entry: QuickNoteEntry; index: number; anchor: string };

  type SearchResult = {
    kind: 'entry' | 'summary';
    dayName: string | null;
    index?: number;
    summary?: QuickNoteSummaryInfo;
    snippet: string;
  };

  let range: QuickNoteRange = 'day';
  let refDate = new Date();
  let snapshot: { days: QuickNoteDayInfo[]; summaries: QuickNoteSummaryInfo[] } = { days: [], summaries: [] };
  let dayContents = new Map<string, string>();
  let polishContents = new Map<string, string>();
  let searchQuery = '';
  let newEntryText = '';
  let currentDraftKey = '';
  let rangeMenuOpen = false;
  let searchOpen = false;
  let searchInput: HTMLInputElement;
  let previewDraft = true;
  const dayDrafts = new Map<string, string>();
  $: restoreComposerDraft(range === 'day' ? dateKey(refDate) : '');

  function restoreComposerDraft(key: string): void {
    if (key === currentDraftKey) return;
    if (currentDraftKey && newEntryText) dayDrafts.set(currentDraftKey, newEntryText);
    else dayDrafts.delete(currentDraftKey);
    currentDraftKey = key;
    formatMenuOpen = false;
    previewDraft = true;
    newEntryText = dayDrafts.get(key) ?? '';
  }

  function clearSubmittedDraft(key: string, submitted: string): void {
    if (currentDraftKey === key) {
      if (newEntryText.trim() === submitted) {
        newEntryText = '';
        previewDraft = true;
        formatMenuOpen = false;
      }
    } else if (dayDrafts.get(key)?.trim() === submitted) {
      dayDrafts.delete(key);
    }
  }
  let searchResults: SearchResult[] | null = null;
  let searching = false;
  let formatMenuOpen = false;
  const formats = [
    { label: 'noteFormatTag', icon: Hash, apply: () => composerEditor?.insertText('#') },
    { label: 'noteFormatBullet', icon: List, apply: () => composerEditor?.toggleBulletList() },
    { label: 'noteFormatNumber', icon: ListOrdered, apply: () => composerEditor?.toggleOrderedList() },
    { label: 'noteFormatTask', icon: SquareCheck, apply: () => composerEditor?.toggleTaskList() },
    { label: 'noteFormatBold', icon: Bold, apply: () => composerEditor?.toggleBold() },
    { label: 'noteFormatItalic', icon: Italic, apply: () => composerEditor?.toggleItalic() },
    { label: 'noteFormatStrike', icon: Strikethrough, apply: () => composerEditor?.toggleStrike() },
    { label: 'noteFormatCode', icon: Code, apply: () => composerEditor?.toggleCode() },
  ];

  async function applyComposerFormat(apply: () => void): Promise<void> {
    if (previewDraft) {
      previewDraft = false;
      await tick();
    }
    apply();
  }

  let imageInputBusy = false;
  let viewAi = false;
  let showingAiDocument = false;
  let activeSummary: QuickNoteSummaryInfo | null = null;
  let aiKind: 'polish' | 'summary' = 'polish';
  let aiState: 'idle' | 'streaming' = 'idle';
  type AiTarget = {
    workspace: string;
    notesRoot: string;
    folder: string | null;
    key: string;
  };
  let aiTarget: AiTarget | null = null;
  let aiBriefSources: ReturnType<typeof quickNotesBriefSources> | null = null;
  let aiInView = false;
  let streamText = '';
  let activeAiContent = '';
  let thinkingText = '';
  let aiFinalizing = false;
  let aiError: string | null = null;
  let generationId = '';
  type AiProgress = {
    inputTokens: number;
    outputTokens: number;
    inputEstimated: boolean;
    outputEstimated: boolean;
  };
  let aiProgress: AiProgress | null = null;
  const MAX_COMPLETION_TOKENS = 8192;
  const QUICK_NOTES_SCROLLBAR_FADE_MS = 180;
  let confirmState: { message: string; onOk: () => void } | null = null;
  let exportConfirm: { targetPath: string; content: string } | null = null;
  let notifyMessage: string | null = null;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let contentRef: HTMLElement | null = null;
  let scrollHideTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollFadeFrame: number | null = null;
  let quickNotesScrollbarOpacity = 0;
  let quickNotesScrollbarVisible = false;
  let aiPanelRef: HTMLDivElement | null = null;
  let composerEditor: RichMarkdownEditor | null = null;
  let editingDayName: string | null = null;
  let titleDraft = '';
  let titleInput: HTMLInputElement | null = null;
  let savingTitleDayName: string | null = null;
  let sidebarLoading = false;
  let overflowingSidebarTitles = new Set<string>();
  let sidebarTitleMeasureFrame: number | null = null;
  let cardSaveState = new Map<string, 'saving' | 'saved'>();
  let pendingCardDrafts = new Map<string, { day: QuickNoteDayInfo; index: number; draft: string }>();
  const cardSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const cardSaveQueues = new Map<string, Promise<boolean>>();
  const imageCache = new Map<string, string>();
  const imageLoading = new Set<string>();
  let quickNoteImageData: Record<string, string> = {};

  async function editComposer(): Promise<void> {
    previewDraft = false;
    await tick();
    composerEditor?.focus();
  }

  $: quickNotesRoot = settings.quickNotes.folderPath ?? (workspaceRoot ? workspaceRoot + '/QuickNotes' : null);
  $: currentAiKey = rangeKey(range, refDate);
  $: aiInView = aiTarget?.workspace === workspaceRoot && aiTarget?.notesRoot === quickNotesRoot && aiTarget?.key === currentAiKey;
  $: rangeLabelText = (() => {
    const { start, end } = quickNoteDateRange(range, refDate);
    if (range === 'day') {
      return formatDateLabel(start);
    }
    return formatDateLabel(start) + ' – ' + formatDateLabel(end);
  })();

  $: headerTitle = (() => {
    if (range === 'day') {
      const day = activeDayInfo;
      const content = day ? dayContents.get(day.name) ?? '' : '';
      const explicit = day
        ? extractQuickNoteTitle(content)
        : null;
      return explicit ?? rangeLabelText;
    }
    const summaryTitle = summariesInRange
      .map((summary) => aiFileTitle(summary.name))
      .find((title): title is string => Boolean(title));
    return summaryTitle ?? rangeLabelText;
  })();

  $: daysInRange = (() => {
    const { start, end } = quickNoteDateRange(range, refDate);
    return snapshot.days.filter((day) => {
      const date = quickNoteDateFromFileName(day.name);
      return date !== null && date >= start && date <= end;
    });
  })();

  $: activeDayInfo = range === 'day' ? daysInRange[0] ?? null : null;
  $: if (currentAiKey || quickNotesRoot) {
    viewAi = false;
  }

  $: activeDayEntries = (() => {
    if (!activeDayInfo) {
      return [];
    }
    return splitEntries(dayContents.get(activeDayInfo.name) ?? '');
  })();

  $: summariesInRange = (() => {
    const key = rangeKey(range, refDate);
    return snapshot.summaries.filter((summary) => summary.rangeKey === key);
  })();

  $: if (activeSummary && !summariesInRange.some((s) => normalizePath(s.path) === normalizePath(activeSummary?.path ?? ''))) {
    activeSummary = summariesInRange[0] ?? null;
  }

  $: if (activeSummary && !hasPolishContent(activeSummary.path)) {
    void loadSummaryContent(activeSummary);
  }

  $: showingAiDocument = range === 'day' ? Boolean(activeDayInfo?.polishPath && viewAi) : Boolean(activeSummary);
  $: aiButtonExpanded = (aiInView && (aiState === 'streaming' || Boolean(aiError))) || showingAiDocument;
  $: aiButtonLabel = aiState === 'streaming' ? text.aiGenerating
    : aiButtonExpanded ? text.quickNotesAiHide
    : (range === 'day' ? Boolean(activeDayInfo?.polishPath) : summariesInRange.length > 0) ? text.quickNotesAiShow
    : range === 'day' ? text.quickNotesAiPolish : text.quickNotesAiSummary;

  // Keep the editor value reactive to asynchronous file reads, including the
  // case where the read-only editor mounted while its cache was still empty.
  $: activeAiContent = (() => {
    const path = range === 'day' ? activeDayInfo?.polishPath : activeSummary?.path;
    return path ? polishContents.get(normalizePath(path)) ?? '' : '';
  })();

  let lastLoadedSignature = '';

  $: loadSignature = range + '|' + rangeKey(range, refDate) + '|' + daysInRange.map((day) => day.name).join(',');
  $: if (loadSignature !== lastLoadedSignature && snapshot.days.length > 0) {
    lastLoadedSignature = loadSignature;
    void tick().then(() => ensureVisibleDaysLoaded());
  }

  $: flatItems = (() => {
    const items: FlatItem[] = [];
    for (const day of daysInRange) {
      items.push({ kind: 'group', day });
      const entries = splitEntries(dayContents.get(day.name) ?? '');
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        items.push({ kind: 'entry', day, entry: entries[index], index, anchor: entryAnchor(entries[index]) });
      }
    }
    return items;
  })();

  function formatDateLabel(date: Date): string {
    return date.getMonth() + 1 + '月' + date.getDate() + '日';
  }

  function formatGroupLabel(fileName: string): string {
    const date = quickNoteDateFromFileName(fileName);
    if (!date) {
      return fileName;
    }
    return date.getFullYear() + '年' + formatDateLabel(date);
  }

  function countEntries(day: QuickNoteDayInfo): number {
    return splitEntries(dayContents.get(day.name) ?? '').length;
  }

  function displayEntries(day: QuickNoteDayInfo): Array<{ entry: QuickNoteEntry; index: number }> {
    return splitEntries(dayContents.get(day.name) ?? '')
      .map((entry, index) => ({ entry, index }))
      .reverse();
  }

  function explicitTitleFor(day: QuickNoteDayInfo): string | null {
    const aiTitle = day.polishName ? aiFileTitle(day.polishName) : null;
    if (aiTitle) {
      return aiTitle;
    }
    const content = dayContents.get(day.name) ?? '';
    return extractQuickNoteTitle(content);
  }

  function displayTitle(day: QuickNoteDayInfo): string {
    const content = dayContents.get(day.name) ?? '';
    return explicitTitleFor(day) ?? quickNotePreviewTitle(content) ?? text.clickToView;
  }

  function displayDate(day: QuickNoteDayInfo): string {
    return day.name.replace(/\.md$/i, '');
  }

  function isActiveSidebarDay(day: QuickNoteDayInfo): boolean {
    const date = quickNoteDateFromFileName(day.name);
    return date !== null && dateKey(date) === dateKey(refDate);
  }

  function titleDraftFor(day: QuickNoteDayInfo): string {
    return explicitTitleFor(day) ?? '';
  }

  function scheduleSidebarTitleMeasure(): void {
    if (sidebarTitleMeasureFrame !== null || typeof window === 'undefined') {
      return;
    }
    sidebarTitleMeasureFrame = window.requestAnimationFrame(() => {
      sidebarTitleMeasureFrame = null;
      const next = new Set<string>();
      document.querySelectorAll<HTMLElement>('.qn-sidebar .qn-sidebar-title[data-day]').forEach((element) => {
        if (element.scrollWidth > element.clientWidth + 1 && element.dataset.day) {
          next.add(element.dataset.day);
        }
      });
      const unchanged = next.size === overflowingSidebarTitles.size && [...next].every((day) => overflowingSidebarTitles.has(day));
      if (!unchanged) {
        overflowingSidebarTitles = next;
      }
    });
  }

  export function toggleSidebar(): void {
    sidebarOpen = !sidebarOpen;
    if (sidebarOpen) {
      void ensureSidebarDaysLoaded();
    }
  }

  function closeSidebar(): void {
    sidebarOpen = false;
  }

  function selectSidebarDay(day: QuickNoteDayInfo): void {
    const date = quickNoteDateFromFileName(day.name);
    if (!date) {
      return;
    }
    refDate = date;
    range = 'day';
    activeSummary = null;
    viewAi = false;
    searchResults = null;
    searchQuery = '';
    editingDayName = null;
    closeSidebar();
  }

  async function startTitleEdit(day: QuickNoteDayInfo, event: MouseEvent): Promise<void> {
    event.stopPropagation();
    await loadDayContent(day.name);
    editingDayName = day.name;
    titleDraft = titleDraftFor(day);
    await tick();
    titleInput?.focus();
    titleInput?.select();
  }

  function cancelTitleEdit(): void {
    if (savingTitleDayName) {
      return;
    }
    editingDayName = null;
    titleDraft = '';
  }

  function handleTitleEditKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void commitTitleEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelTitleEdit();
    }
  }

  async function commitTitleEdit(): Promise<void> {
    const dayName = editingDayName;
    if (!dayName || savingTitleDayName) {
      return;
    }
    const day = snapshot.days.find((item) => item.name === dayName);
    if (!day) {
      return;
    }
    const cleanTitle = titleDraft.trim();
    const originalContent = await loadDayContent(day.name);
    const nextContent = setQuickNoteTitle(originalContent, cleanTitle);
    const oldPolishPath = day.polishPath ? normalizePath(day.polishPath) : null;
    const oldPolishName = day.polishName;
    const oldPolishTitle = oldPolishName ? aiFileTitle(oldPolishName) : null;
    const shouldRenamePolish = Boolean(oldPolishPath && cleanTitle && cleanTitle !== oldPolishTitle);
    let nextPolishPath = oldPolishPath;
    let nextPolishName = oldPolishName;
    let polishContent: string | null = null;

    savingTitleDayName = dayName;
    try {
      if (shouldRenamePolish && oldPolishPath) {
        polishContent = await loadPolishContent(oldPolishPath);
        const directory = oldPolishPath.slice(0, oldPolishPath.lastIndexOf('/'));
        nextPolishName = sanitizeFileNamePart(polishFileName(cleanTitle, dateKey(quickNoteDateFromFileName(day.name) ?? refDate))) + '.md';
        nextPolishPath = directory + '/' + nextPolishName;
      }

      const mock = getTestMock();
      if (mock) {
        mock.files.set(day.name, nextContent);
        setDayContent(day.name, nextContent);
        if (shouldRenamePolish && oldPolishPath && nextPolishPath && polishContent !== null) {
          mock.aiFiles.set(nextPolishPath, polishContent);
          deleteMockAiFile(mock, oldPolishPath);
          deletePolishContent(oldPolishPath);
          setPolishContent(nextPolishPath, polishContent);
        }
      } else {
        await writeMarkdownFile(day.path, nextContent, originalContent);
        try {
          if (shouldRenamePolish && oldPolishPath && nextPolishPath && polishContent !== null) {
            await writeMarkdownFile(nextPolishPath, polishContent);
            if (nextPolishPath !== oldPolishPath) {
              await deleteQuickNoteFile(oldPolishPath);
            }
          }
        } catch (error) {
          try {
            await writeMarkdownFile(day.path, originalContent);
          } catch {
            // 尽力恢复原始标题，原始写入失败信息仍需反馈给用户。
          }
          throw error;
        }
        setDayContent(day.name, nextContent);
        if (shouldRenamePolish && oldPolishPath && nextPolishPath && polishContent !== null) {
          deletePolishContent(oldPolishPath);
          setPolishContent(nextPolishPath, polishContent);
        }
      }

      editingDayName = null;
      titleDraft = '';
      await refresh();
      if (sidebarOpen) {
        await ensureSidebarDaysLoaded();
      }
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    } finally {
      savingTitleDayName = null;
    }
  }

  function setNotify(message: string): void {
    notifyMessage = message;
    if (notifyTimer) {
      clearTimeout(notifyTimer);
    }
    notifyTimer = setTimeout(() => {
      notifyMessage = null;
    }, 3200);
  }

  function resolveAsset(raw: string, root = workspaceRoot, notesRoot = quickNotesRoot): string | null {
    if (!root) {
      return null;
    }
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
      return null;
    }
    const normalized = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    const workspace = root.replace(/\\/g, '/').replace(/\/$/, '');
    const quickRoot = (notesRoot ?? '').replace(/\\/g, '/').replace(/\/$/, '');
    if (/^[A-Za-z]:\//.test(normalized) || normalized.startsWith('/')) {
      return normalized;
    }
    if (normalized.startsWith('QuickNotes/')) {
      return workspace + '/' + normalized;
    }
    const customRoot = quickRoot.startsWith(workspace + '/') ? quickRoot.slice(workspace.length + 1) : '';
    if (customRoot && normalized.startsWith(customRoot + '/')) {
      return workspace + '/' + normalized;
    }
    if (normalized.startsWith('images/') && quickRoot) {
      return quickRoot + '/' + normalized;
    }
    return (quickRoot || workspace) + '/' + normalized;
  }

  async function refresh(): Promise<void> {
    if (!workspaceRoot) {
      return;
    }
    const mock = getTestMock();
    if (mock) {
      if (mock.refreshDelayMs && mock.refreshDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, mock.refreshDelayMs));
      }
      const days: QuickNoteDayInfo[] = [];
      const summaries: QuickNoteSummaryInfo[] = [];
      for (const [name] of mock.files) {
        if (!isQuickNoteDateFile(name)) {
          continue;
        }
        let polishPath: string | null = null;
        let polishName: string | null = null;
        let polishModifiedAtMs: number | null = null;
        for (const [aiPath, aiContent] of mock.aiFiles) {
          const aiName = fileNameFromPath(aiPath);
          const key = aiFileRangeKey(aiName);
          if (key && !key.includes('_') && dateKey(quickNoteDateFromFileName(name) ?? new Date()) === key) {
            polishPath = normalizePath(aiPath);
            polishName = aiName;
            polishModifiedAtMs = 2000;
          }
          void aiContent;
        }
        days.push({
          path: normalizePath(workspaceRoot + '/QuickNotes/' + name),
          name,
          modifiedAtMs: 1000,
          polishPath,
          polishName,
          polishModifiedAtMs,
        });
      }
      for (const [aiPath] of mock.aiFiles) {
        const aiName = fileNameFromPath(aiPath);
        const key = aiFileRangeKey(aiName);
        if (key && key.includes('_')) {
          summaries.push({ path: normalizePath(aiPath), name: aiName, modifiedAtMs: 2000, rangeKey: key });
        }
      }
      days.sort((left, right) => right.name.localeCompare(left.name));
      summaries.sort((left, right) => right.name.localeCompare(left.name));
      snapshot = { days, summaries };
      return;
    }
    const listed = await listQuickNoteDays(workspaceRoot, settings.quickNotes.folderPath);
    snapshot = {
      days: listed.days.map((day) => ({
        ...day,
        path: normalizePath(day.path),
        polishPath: day.polishPath ? normalizePath(day.polishPath) : null,
      })),
      summaries: listed.summaries.map((summary) => ({ ...summary, path: normalizePath(summary.path) })),
    };
    for (const [name] of dayContents) {
      if (!snapshot.days.some((day) => day.name === name)) {
        deleteDayContent(name);
      }
    }
    for (const [path] of polishContents) {
      const stillExists =
        snapshot.days.some((day) => day.polishPath === normalizePath(path)) ||
        snapshot.summaries.some((summary) => summary.path === normalizePath(path));
      if (!stillExists) {
        deletePolishContent(path);
      }
    }
  }

  async function handleQuickNotesChanged(payload: QuickNotesChangedPayload): Promise<void> {
    if (!workspaceRoot || !isQuickNoteDateFile(payload.fileName)) {
      return;
    }
    deleteDayContent(payload.fileName);
    await refresh();
    await tick();
    await ensureVisibleDaysLoaded();
    if (sidebarOpen) {
      await ensureSidebarDaysLoaded();
    }
  }

  async function loadDayContent(name: string): Promise<string> {
    const cached = dayContents.get(name);
    if (cached !== undefined) {
      return cached;
    }
    const mock = getTestMock();
    if (mock) {
      const content = mock.files.get(name) ?? '';
      setDayContent(name, content);
      return content;
    }
    const day = snapshot.days.find((item) => item.name === name);
    if (!day) {
      return '';
    }
    const content = await readMarkdownFile(day.path);
    setDayContent(name, content);
    return content;
  }

  async function ensureSidebarDaysLoaded(): Promise<void> {
    if (!sidebarOpen || snapshot.days.length === 0) {
      return;
    }
    sidebarLoading = true;
    try {
      await Promise.all(snapshot.days.map((day) => loadDayContent(day.name)));
    } finally {
      sidebarLoading = false;
    }
  }

  async function ensureVisibleDaysLoaded(): Promise<void> {
    await Promise.all(
      daysInRange.map(async (day) => {
        await loadDayContent(day.name);
        if (day.polishPath && !hasPolishContent(day.polishPath)) {
          try {
            await loadPolishContent(day.polishPath);
          } catch {
            // polish 文件可能刚被删除
          }
        }
      }),
    );
  }

  async function loadPolishContent(path: string): Promise<string> {
    const normalizedPath = normalizePath(path);
    const cached = polishContents.get(normalizedPath);
    if (cached !== undefined) {
      return cached;
    }
    const mock = getTestMock();
    if (mock) {
      if (mock.polishReadDelayMs && mock.polishReadDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, mock.polishReadDelayMs));
      }
      const content = [...mock.aiFiles.entries()].find(([candidate]) => normalizePath(candidate) === normalizedPath)?.[1] ?? '';
      setPolishContent(normalizedPath, content);
      return content;
    }
    const content = await readMarkdownFile(normalizedPath);
    setPolishContent(normalizedPath, content);
    return content;
  }

  async function loadSummaryContent(summary: QuickNoteSummaryInfo): Promise<string> {
    return loadPolishContent(summary.path);
  }

  function moveRange(delta: number): void {
    if (range === 'day') {
      refDate = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() + delta);
    } else if (range === 'week') {
      refDate = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() + delta * 7);
    } else {
      refDate = new Date(refDate.getFullYear(), refDate.getMonth() + delta, 1);
    }
    activeSummary = null;
  }

  function jumpToToday(): void {
    refDate = new Date();
    activeSummary = null;
    searchResults = null;
    searchQuery = '';
    setTimeout(() => {
      contentRef?.scrollTo({ top: 0 });
      const label = contentRef?.querySelector('.qn-range-label');
      label?.classList.add('qn-today-pulse');
      setTimeout(() => label?.classList.remove('qn-today-pulse'), 900);
    }, 50);
  }

  function handleQuickNotesScroll(): void {
    quickNotesScrollbarVisible = true;
    animateQuickNotesScrollbar(1);
    if (scrollHideTimer !== null) {
      clearTimeout(scrollHideTimer);
    }
    scrollHideTimer = setTimeout(() => {
      quickNotesScrollbarVisible = false;
      animateQuickNotesScrollbar(0);
      scrollHideTimer = null;
    }, 1000);
  }

  function animateQuickNotesScrollbar(target: number): void {
    if (scrollFadeFrame !== null) {
      window.cancelAnimationFrame(scrollFadeFrame);
      scrollFadeFrame = null;
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = quickNotesScrollbarOpacity;
    if (reducedMotion || from === target) {
      quickNotesScrollbarOpacity = target;
      contentRef?.style.setProperty('--qn-scrollbar-opacity', String(target));
      return;
    }

    const startedAt = performance.now();
    const step = (now: number): void => {
      const progress = Math.max(0, Math.min(1, (now - startedAt) / QUICK_NOTES_SCROLLBAR_FADE_MS));
      const easedProgress = 1 - Math.pow(1 - progress, 3);
      quickNotesScrollbarOpacity = Math.max(0, Math.min(1, from + (target - from) * easedProgress));
      contentRef?.style.setProperty('--qn-scrollbar-opacity', String(quickNotesScrollbarOpacity));
      if (progress < 1) {
        scrollFadeFrame = window.requestAnimationFrame(step);
      } else {
        scrollFadeFrame = null;
      }
    };
    scrollFadeFrame = window.requestAnimationFrame(step);
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (rangeMenuOpen) rangeMenuOpen = false;
    else if (searchOpen) toggleSearch();
    else if (sidebarOpen) closeSidebar();
  }

  let submittingEntry = false;

  async function submitEntry(): Promise<void> {
    const value = newEntryText.trim();
    if (submittingEntry || !value || !workspaceRoot || !quickNotesRoot) {
      return;
    }
    submittingEntry = true;
    try {
      const draftKey = currentDraftKey;
      const fileName = dateFileName(refDate);
      const dayPath = activeDayInfo?.path ?? quickNotesRoot + '/' + fileName;
      if (!(await settleDayCardSaves(fileName))) return;
      const existing = dayContents.get(fileName) ?? '';
      const now = new Date();
      const mock = getTestMock();
      if (mock) {
        const next = appendEntry(existing, value, now);
        mock.files.set(fileName, next);
        setDayContent(fileName, next);
        clearSubmittedDraft(draftKey, value);
        await refresh();
        return;
      }
      const next = await appendQuickNoteFile(dayPath, value, now);
      setDayContent(fileName, next);
      clearSubmittedDraft(draftKey, value);
      await refresh();
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    } finally {
      submittingEntry = false;
    }
  }

  const handleComposerKeydown = createPasteAwareCtrlEnterShortcut(() => {
    void submitEntry();
  }, () => composerEditor?.insertNewline());

  function toggleSearch(): void {
    searchOpen = !searchOpen;
    if (searchOpen) void tick().then(() => searchInput?.focus());
    else { searchQuery = ''; searchResults = null; }
  }

  function triggerSearchAi(): void {
    if (aiState === 'streaming') {
      if (aiInView) aiPanelRef?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      return;
    }
    if (aiError && aiInView) {
      aiError = null;
      return;
    }
    if (range === 'day') {
      if (activeDayInfo?.polishPath) {
        viewAi = !viewAi;
        if (viewAi) void revealAiPanel();
      } else {
        void startAi('polish');
      }
      return;
    }
    if (summariesInRange.length > 0) {
      activeSummary = activeSummary ? null : summariesInRange[0];
      if (activeSummary) void revealAiPanel();
    } else {
      void startAi('summary');
    }
  }

  function hideAiResult(): void {
    viewAi = false;
    activeSummary = null;
  }

  async function revealAiPanel(): Promise<void> {
    await tick();
    aiPanelRef?.scrollIntoView({ block: 'nearest' });
  }

  function scrollToOriginalNotes(): void {
    contentRef?.querySelector('.qn-day-group')?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  // Providers do not expose a tokenizer during an active SSE response. Keep
  // the live numbers explicitly approximate until the final usage payload.
  function estimateTokenCount(value: string): number {
    let tokens = 0;
    let latinRun = 0;
    const flushLatinRun = (): void => {
      if (latinRun > 0) {
        tokens += Math.ceil(latinRun / 4);
        latinRun = 0;
      }
    };

    for (const character of value) {
      if (/\s/.test(character)) {
        flushLatinRun();
      } else if (/[A-Za-z0-9]/.test(character)) {
        latinRun += 1;
      } else if (/[^\u0000-\u00ff]/.test(character)) {
        flushLatinRun();
        tokens += 1;
      } else {
        flushLatinRun();
        tokens += 1;
      }
    }
    flushLatinRun();
    return tokens;
  }

  function estimateMessageTokens(messages: AiMessage[]): number {
    return messages.reduce((total, message) => {
      if (typeof message.content === 'string') {
        return total + estimateTokenCount(message.content);
      }
      return total + message.content.reduce((messageTotal, part) => {
        if (part.type === 'text') {
          return messageTotal + estimateTokenCount(part.text);
        }
        return messageTotal;
      }, 0);
    }, 0);
  }

  function updateAiOutputProgress(output: string): void {
    if (!aiProgress) {
      return;
    }
    const outputTokens = estimateTokenCount(output);
    aiProgress = {
      ...aiProgress,
      outputTokens,
    };
  }

  type AiUsageLike = {
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };

  function applyAiUsage(usage: AiUsageLike | null): void {
    if (!usage || !aiProgress) {
      return;
    }
    const inputTokens = usage.promptTokens ?? usage.prompt_tokens;
    const outputTokens = usage.completionTokens ?? usage.completion_tokens;
    if (inputTokens === undefined && outputTokens === undefined) {
      return;
    }
    aiProgress = {
      inputTokens: inputTokens ?? aiProgress.inputTokens,
      outputTokens: outputTokens ?? aiProgress.outputTokens,
      inputEstimated: inputTokens === undefined,
      outputEstimated: outputTokens === undefined,
    };
  }

  function moreCompleteAiOutput(streamed: string, completed: string | undefined): string {
    if (!completed?.trim()) {
      return streamed;
    }
    if (!streamed.trim() || completed.length >= streamed.length) {
      return completed;
    }
    return streamed;
  }

  async function saveComposerImage(bytes: number[], extension: string): Promise<string> {
    if (!workspaceRoot || !quickNotesRoot) {
      throw new Error('Workspace not ready.');
    }
    const mock = getTestMock();
    if (mock) {
      return 'QuickNotes/images/topplan-test.png';
    }
    return saveQuickNoteImage(workspaceRoot, settings.quickNotes.folderPath, bytes, extension);
  }

  function readImageDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Unable to preview the pasted image.'));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error('Unable to preview the pasted image.'));
      reader.readAsDataURL(file);
    });
  }

  function extensionFromPath(path: string): string {
    const extension = path.split(/[\\/.]/).pop()?.toLowerCase() ?? 'png';
    return extension === 'jpeg' ? 'jpg' : extension;
  }

  function dataUrlToBytes(dataUrl: string): number[] {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) {
      return [];
    }
    const binary = atob(dataUrl.slice(comma + 1));
    return Array.from(binary, (character) => character.charCodeAt(0));
  }

  async function handleEditorPaste(event: ClipboardEvent, insert?: (markdown: string) => void): Promise<boolean> {
    if (!workspaceRoot || !quickNotesRoot) {
      return false;
    }
    const item = Array.from(event.clipboardData?.items ?? []).find((entry) => entry.type.startsWith('image/'));
    if (!item) {
      return false;
    }
    event.preventDefault();
    const file = item.getAsFile();
    if (!file) {
      return true;
    }
    try {
      const extension = (file.type.split('/')[1] ?? 'png').toLowerCase();
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      const relative = await saveComposerImage(bytes, extension);
      quickNoteImageData = { ...quickNoteImageData, [relative]: await readImageDataUrl(file) };
      insert?.('![](' + relative + ')');
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  async function chooseComposerImage(): Promise<void> {
    if (imageInputBusy || !isTauriRuntime) {
      return;
    }
    imageInputBusy = true;
    try {
      const path = await selectImageFile();
      if (!path || !workspaceRoot || !quickNotesRoot) {
        return;
      }
      const dataUrl = await readLocalImageDataUrl(path);
      const relative = await saveComposerImage(dataUrlToBytes(dataUrl), extensionFromPath(path));
      quickNoteImageData = { ...quickNoteImageData, [relative]: dataUrl };
      await editComposer();
      composerEditor?.insertImage(relative);
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    } finally {
      imageInputBusy = false;
    }
  }

  function cardKey(dayName: string, index: number): string {
    return dayName + ':' + index;
  }

  function setCardSaveState(key: string, state: 'saving' | 'saved' | null): void {
    const next = new Map(cardSaveState);
    if (state) {
      next.set(key, state);
    } else {
      next.delete(key);
    }
    cardSaveState = next;
  }

  async function persistCardDraft(key: string, day: QuickNoteDayInfo, index: number, draft: string): Promise<boolean> {
    const pending = pendingCardDrafts.get(key);
    if (pending?.draft !== draft) return true;
    try {
      const current = dayContents.get(day.name) ?? '';
      const next = replaceEntryAt(current, index, draft.trim());
      const mock = getTestMock();
      if (mock) mock.files.set(day.name, next);
      else await writeMarkdownFile(day.path, next, current);
      setDayContent(day.name, next);
      if (pendingCardDrafts.get(key) === pending) {
        pendingCardDrafts.delete(key);
        pendingCardDrafts = pendingCardDrafts;
        setCardSaveState(key, 'saved');
        setTimeout(() => {
          if (cardSaveState.get(key) === 'saved') setCardSaveState(key, null);
        }, 1400);
      }
      void refresh().catch(error => setNotify(String(error)));
      return true;
    } catch (error) {
      setCardSaveState(key, null);
      setNotify(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function flushCardSave(key: string): Promise<boolean> {
    const pending = pendingCardDrafts.get(key);
    if (!pending) return Promise.resolve(true);
    const dayName = pending.day.name;
    const previous = cardSaveQueues.get(dayName) ?? Promise.resolve(true);
    const task = previous.then(() => persistCardDraft(key, pending.day, pending.index, pending.draft));
    cardSaveQueues.set(dayName, task);
    void task.finally(() => {
      if (cardSaveQueues.get(dayName) === task) cardSaveQueues.delete(dayName);
    });
    return task;
  }

  function scheduleCardSave(day: QuickNoteDayInfo, index: number, draft: string): void {
    const key = cardKey(day.name, index);
    pendingCardDrafts.set(key, { day, index, draft });
    pendingCardDrafts = pendingCardDrafts;
    setCardSaveState(key, 'saving');
    const oldTimer = cardSaveTimers.get(key);
    if (oldTimer) {
      clearTimeout(oldTimer);
    }
    cardSaveTimers.set(
      key,
      setTimeout(() => {
        cardSaveTimers.delete(key);
        void flushCardSave(key);
      }, 420),
    );
  }

  function handleCardBlur(day: QuickNoteDayInfo, index: number): void {
    const key = cardKey(day.name, index);
    const timer = cardSaveTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      cardSaveTimers.delete(key);
    }
    void flushCardSave(key);
  }

  async function settleDayCardSaves(dayName: string): Promise<boolean> {
    const prefix = dayName + ':';
    for (const key of pendingCardDrafts.keys()) {
      if (!key.startsWith(prefix)) continue;
      const timer = cardSaveTimers.get(key);
      if (timer) clearTimeout(timer);
      cardSaveTimers.delete(key);
      if (!(await flushCardSave(key))) return false;
    }
    return (await cardSaveQueues.get(dayName)) ?? true;
  }

  async function deleteEntry(day: QuickNoteDayInfo, index: number): Promise<void> {
    try {
      if (!(await settleDayCardSaves(day.name))) return;
      const current = dayContents.get(day.name) ?? '';
      const next = removeEntryAt(current, index);
      const mock = getTestMock();
      if (mock) {
        mock.files.set(day.name, next);
        setDayContent(day.name, next);
        await refresh();
        return;
      }
      await writeMarkdownFile(day.path, next, current);
      setDayContent(day.name, next);
      await refresh();
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    }
  }

  function confirmDeleteDay(day: QuickNoteDayInfo): void {
    confirmState = {
      message: text.deleteDayConfirm,
      onOk: () => {
        const mock = getTestMock();
        if (mock) {
          mock.files.delete(day.name);
          deleteDayContent(day.name);
          void refresh();
          return;
        }
        void deleteQuickNoteFile(day.path)
          .then(async () => {
            deleteDayContent(day.name);
            await refresh();
          })
          .catch((error) => setNotify(error instanceof Error ? error.message : String(error)));
      },
    };
  }

  function confirmDeleteAi(): void {
    const polishPath = activeDayInfo?.polishPath;
    if (!polishPath) {
      return;
    }
    confirmState = {
      message: text.deleteAiConfirm,
      onOk: () => {
        const mock = getTestMock();
        if (mock) {
          deleteMockAiFile(mock, polishPath);
          deletePolishContent(polishPath);
          viewAi = false;
          void refresh();
          return;
        }
        void deleteQuickNoteFile(polishPath)
          .then(async () => {
            deletePolishContent(polishPath);
            viewAi = false;
            await refresh();
          })
          .catch((error) => setNotify(error instanceof Error ? error.message : String(error)));
      },
    };
  }

  function confirmDeleteAiSummary(): void {
    if (!activeSummary) {
      return;
    }
    const summary = activeSummary;
    confirmState = {
      message: text.deleteAiConfirm,
      onOk: () => {
        const mock = getTestMock();
        if (mock) {
          deleteMockAiFile(mock, summary.path);
          deletePolishContent(summary.path);
          activeSummary = null;
          void refresh();
          return;
        }
        void deleteQuickNoteFile(summary.path)
          .then(async () => {
            deletePolishContent(summary.path);
            activeSummary = null;
            await refresh();
          })
          .catch((error) => setNotify(error instanceof Error ? error.message : String(error)));
      },
    };
  }

  async function runSearch(): Promise<void> {
    const query = searchQuery.trim().toLowerCase();
    if (!query || !workspaceRoot) {
      searchResults = null;
      return;
    }
    searching = true;
    try {
      const results: SearchResult[] = [];
      for (const day of snapshot.days) {
        const content = await loadDayContent(day.name);
        const entries = splitEntries(content);
        entries.forEach((entry, index) => {
          if (entry.raw.toLowerCase().includes(query)) {
            results.push({ kind: 'entry', dayName: day.name, index, snippet: entry.raw.replace(/\n/g, ' ').slice(0, 70) });
          }
        });
      }
      for (const summary of snapshot.summaries) {
        const content = await loadSummaryContent(summary);
        if (content.toLowerCase().includes(query)) {
          results.push({ kind: 'summary', dayName: null, summary, snippet: content.replace(/\n/g, ' ').slice(0, 70) });
        }
      }
      results.sort((left, right) => {
        const leftKey = left.kind === 'entry' ? left.dayName ?? '' : left.summary?.name ?? '';
        const rightKey = right.kind === 'entry' ? right.dayName ?? '' : right.summary?.name ?? '';
        return rightKey.localeCompare(leftKey);
      });
      searchResults = results;
    } finally {
      searching = false;
    }
  }

  function jumpToEntry(dayName: string, index: number): void {
    void jumpToDay(dayName, 'entry-' + index);
  }

  async function jumpToDay(fileName: string, anchor: string | null): Promise<void> {
    const date = quickNoteDateFromFileName(fileName);
    if (!date) {
      return;
    }
    refDate = date;
    range = 'day';
    searchQuery = '';
    searchResults = null;
    try {
      await loadDayContent(fileName);
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
      return;
    }
    await tick();
    if (range !== 'day' || fileName !== dateFileName(refDate)) return;
    const cards = [...(contentRef?.querySelectorAll<HTMLElement>('.qn-card') ?? [])];
    const index = anchor?.startsWith('entry-') ? anchor.slice(6) : null;
    const target = cards.find((card) => card.dataset.day === fileName
      && (index !== null ? card.dataset.index === index : !anchor || card.dataset.anchor === anchor));
    target?.scrollIntoView({ block: 'center' });
    target?.classList.add('qn-highlight');
    setTimeout(() => target?.classList.remove('qn-highlight'), 1600);
  }

  function handleWindowClick(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!link || !aiPanelRef?.contains(link)) {
      return;
    }
    const href = link.getAttribute('href') ?? '';
    const match = href.match(/^QuickNotes\/(\d{4}-\d{2}-\d{2}\.md)(?:#(\d{1,2}-\d{2}|entry-\d+))?$/i);
    if (match) {
      event.preventDefault();
      event.stopPropagation();
      void jumpToDay(match[1], match[2] ?? null);
      return;
    }
    if (href.startsWith('http://') || href.startsWith('https://')) {
      event.preventDefault();
      event.stopPropagation();
      void openExternalUrl(href);
    }
  }

  type AiImageReference = { path: string; context: string };

  function extractImageReferences(markdown: string): AiImageReference[] {
    const references = new Map<string, AiImageReference>();
    let section = '未标注条目';
    for (const line of markdown.split(/\r?\n/)) {
      const heading = line.match(/^#{2,4}\s+(.+?)\s*$/);
      if (heading) {
        section = heading[1];
      }
      for (const match of line.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) {
        const raw = parseMarkdownImageDestination(match[2].trim().split(/\s+/, 1)[0]).path;
        if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
          continue;
        }
        const previous = references.get(raw);
        references.set(raw, {
          path: raw,
          context: previous ? `${previous.context}；${section}` : section,
        });
      }
    }
    return [...references.values()];
  }

  async function buildMessages(
    prompt: string,
    content: string,
    ai: AppSettings['quickNotes']['ai'],
    target: AiTarget,
    evidence: string | null,
  ): Promise<{ messages: AiMessage[]; skipped: string[] }> {
    const references = extractImageReferences(content);
    const skipped: string[] = [];
    const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [
      {
        type: 'text',
        text: [
          '以下是需要严格依据的随手记原文。除非原文明确写出，否则不要补充事实、人物、时间、地点或结论。',
          '请把图片引用与其所在条目对应起来；图片二进制若未提供，只能把它当作不可见的引用，不能臆测图片内容。',
          '',
          evidence ? '以下是带日期、时间和编号的原记（JSON 数组）。content 字段是原文。' : '--- 原文 Markdown 开始 ---',
          evidence ?? content,
          evidence ? '带编号原记结束。' : '--- 原文 Markdown 结束 ---',
          '',
          '图片清单：',
          ...(references.length
            ? references.map((reference, index) => `${index + 1}. ${reference.path}（条目：${reference.context}）`)
            : ['无图片']),
        ].join('\n'),
      },
    ];
    if (ai.sendImages) {
      for (const reference of references) {
        const resolved = resolveAsset(reference.path, target.workspace, target.notesRoot);
        if (!resolved) {
          skipped.push(`${reference.path}（无法定位）`);
          continue;
        }
        const extension = (resolved.split('.').pop() ?? '').toLowerCase();
        if (!['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(extension)) {
          skipped.push(`${reference.path}（格式不支持）`);
          continue;
        }
        try {
          const dataUrl = await readLocalImageDataUrl(resolved);
          const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          if (base64.length * 0.75 > ai.maxImageBytes) {
            skipped.push(`${reference.path}（超过 ${Math.round(ai.maxImageBytes / 1024 / 1024)} MB）`);
            continue;
          }
          parts.push({ type: 'image_url', image_url: { url: dataUrl } });
        } catch {
          skipped.push(`${reference.path}（读取失败）`);
        }
      }
    } else {
      skipped.push(...references.map((reference) => `${reference.path}（未发送图片）`));
    }
    parts[0] = {
      type: 'text',
      text:
        (parts[0] as { type: 'text'; text: string }).text +
        '\n\n图片发送状态：\n' +
        (skipped.length ? skipped.map((item) => `- ${item}（未发送图片二进制）`).join('\n') : '- 以实际附带的图片为准。'),
    };
    return { messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: parts },
    ], skipped };
  }


  async function startAi(kind: 'polish' | 'summary'): Promise<void> {
    if (!workspaceRoot || !quickNotesRoot || aiState === 'streaming') return;
    const ai = settings.quickNotes.ai;
    const mock = getTestMock();
    const useGo = ai.provider === 'opencode-go';
    if (!mock && !useGo && !ai.apiKey.trim()) {
      setNotify(text.noAiKey);
      onOpenSettings();
      return;
    }
    const days = kind === 'polish' ? (activeDayInfo ? [activeDayInfo] : []) : daysInRange;
    if (days.length === 0) {
      setNotify(text.noEntriesForRange);
      return;
    }
    const target = {
      workspace: workspaceRoot,
      notesRoot: quickNotesRoot,
      folder: settings.quickNotes.folderPath,
      key: rangeKey(range, refDate),
    };
    const promptRange = kind === 'polish' ? days[0].name.replace(/\.md$/, '') : rangeLabelText;
    const id = crypto.randomUUID();
    aiTarget = target;
    aiKind = kind;
    generationId = id;
    aiState = 'streaming';
    aiError = null;
    aiProgress = null;
    streamText = '';
    thinkingText = '';
    aiBriefSources = null;
    void revealAiPanel();

    try {
      const sourceDays: Array<{ fileName: string; markdown: string }> = [];
      for (const day of days) {
        if (!(await settleDayCardSaves(day.name))) {
          if (id === generationId) void cancelStream();
          return;
        }
        if (id !== generationId) return;
        const content = mock ? mock.files.get(day.name) ?? '' : await readMarkdownFile(day.path);
        if (id !== generationId) return;
        if (splitEntries(content).length) sourceDays.push({ fileName: day.name, markdown: content });
      }
      const template = kind === 'polish' ? ai.polishPrompt : ai.summaryPrompt;
      const sources = template.includes('{briefFormat}') ? quickNotesBriefSources(
        [...sourceDays].sort((left, right) => left.fileName.localeCompare(right.fileName)),
      ) : null;
      if (sourceDays.length === 0 || sources?.length === 0) {
        setNotify(text.noEntriesForRange);
        void cancelStream();
        return;
      }
      const contentSource = sourceDays.map((day) => '### ' + day.fileName + '\n\n' + day.markdown).join('\n\n');
      const evidence = sources ? quickNotesBriefContext(sources) : null;
      const promptFields: Record<string, string> = {
        content: evidence ?? (kind === 'polish' ? sourceDays[0].markdown : contentSource),
        range: promptRange,
        imageList: extractImageReferences(contentSource).map((reference) => reference.path).join('、'),
        briefFormat: QUICK_NOTES_BRIEF_FORMAT,
      };
      const prompt = template.replace(/\{(content|range|imageList|briefFormat)\}/g, (_, field: string) => promptFields[field]);
      const { messages, skipped } = await buildMessages(prompt, contentSource, ai, target, evidence);
      if (id !== generationId) return;
      aiBriefSources = sources;
      if (aiInView && skipped.length) setNotify(text.aiImageSkipped + '：' + skipped.join('、'));
      aiProgress = {
        inputTokens: estimateMessageTokens(messages),
        outputTokens: 0,
        inputEstimated: true,
        outputEstimated: true,
      };
      const request: AiGenerateRequest = {
        generationId: id,
        provider: ai.provider,
        baseUrl: ai.baseUrl,
        apiKey: useGo ? ai.goApiKey : ai.apiKey,
        model: useGo ? ai.goModel : ai.model,
        messages,
        maxCompletionTokens: MAX_COMPLETION_TOKENS,
        temperature: 1.0,
        thinking: true,
      };
      if (mock) {
        mock.aiRequests ??= [];
        mock.aiRequests.push(request);
        thinkingText = mock.aiThinkingChunks?.join('') ?? '';
        const chunks = mock.aiChunks ?? ['# 测试标题\n\n润色内容\n\n---\n\n关键词：测试'];
        streamText = chunks.join('');
        updateAiOutputProgress(streamText);
        setTimeout(() => void finalizeAi(id, mock.aiDoneContent), mock.aiStreamDelayMs ?? 30);
        return;
      }
      await callAiStream(request);
    } catch (error) {
      failAi(id, error instanceof Error ? error.message : String(error));
    }
  }

  function finishAi(): void {
    generationId = '';
    aiState = 'idle';
    streamText = '';
    thinkingText = '';
    aiBriefSources = null;
    aiFinalizing = false;
  }

  function failAi(id: string, message: string): void {
    if (id !== generationId) return;
    finishAi();
    aiProgress = null;
    aiError = message;
  }

  async function cancelStream(): Promise<void> {
    if (aiFinalizing) return;
    const id = generationId;
    finishAi();
    aiProgress = null;
    aiError = null;
    if (id && isTauriRuntime) {
      try {
        await cancelAiGeneration(id);
      } catch {
        // 生成可能已结束
      }
    }
  }

  async function finalizeAi(id: string, completedContent?: string): Promise<void> {
    const target = aiTarget;
    if (id !== generationId || !target || aiFinalizing) return;

    const output = moreCompleteAiOutput(streamText, completedContent);
    if (!output.trim()) {
      failAi(id, text.quickNotesAiEmpty);
      return;
    }
    const kind = aiKind;
    let result: { title: string | null; body: string } | null;
    if (aiBriefSources) {
      const labels = {
        updates: text.quickNotesAiUpdates,
        actions: text.quickNotesAiActions,
        questions: text.quickNotesAiQuestions,
        noFindings: text.quickNotesAiNoFindings,
      };
      result = renderQuickNotesBrief(output, aiBriefSources, labels)
        ?? (output !== streamText ? renderQuickNotesBrief(streamText, aiBriefSources, labels) : null);
    } else {
      result = extractAiTitle(output);
    }
    if (!result) {
      failAi(id, text.quickNotesAiInvalidBrief);
      return;
    }
    aiFinalizing = true;
    const { title, body } = result;
    const shortTitle = title?.slice(0, 15) || (kind === 'polish' ? '随手记整理' : '随手记总结');
    const fileName = kind === 'polish' ? polishFileName(shortTitle, target.key) : summaryFileName(shortTitle, target.key);
    const safeName = sanitizeFileNamePart(fileName) + '.md';
    const path = normalizePath(target.notesRoot + '/ai/' + safeName);
    const content = body + '\n';

    try {
      const mock = getTestMock();
      if (mock) {
        const aiDirectory = path.slice(0, path.lastIndexOf('/'));
        const prefix = kind === 'polish' ? 'ai提炼的精炼版：' : 'ai提炼的精炼总结版：';
        for (const oldPath of mock.aiFiles.keys()) {
          const name = fileNameFromPath(oldPath);
          if (normalizePath(oldPath).startsWith(aiDirectory + '/') && name.startsWith(prefix) && aiFileRangeKey(name) === target.key) {
            mock.aiFiles.delete(oldPath);
          }
        }
        mock.aiFiles.set(path, content);
      } else {
        await writeMarkdownFile(path, content);
        await deleteQuickNoteAiVersions(target.workspace, target.folder, kind, target.key, safeName);
      }
      if (target.workspace === workspaceRoot && target.notesRoot === quickNotesRoot) {
        setPolishContent(path, content);
        await refresh();
        if (target.workspace === workspaceRoot && target.notesRoot === quickNotesRoot && target.key === rangeKey(range, refDate)) {
          if (!title) setNotify(text.aiNoTitle);
          else if (title.length > 15) setNotify(text.aiTitleTruncated);
          if (kind === 'polish') viewAi = true;
          else activeSummary = snapshot.summaries.find((summary) => summary.path === path) ?? null;
        }
      }
      finishAi();
    } catch (error) {
      failAi(id, error instanceof Error ? error.message : String(error));
    }
  }

  async function exportSummary(): Promise<void> {
    const summary = activeSummary ?? summariesInRange[0];
    if (!summary || !workspaceRoot) {
      return;
    }
    try {
      const content = await loadSummaryContent(summary);
      const title = aiFileTitle(summary.name) ?? '随手记总结';
      const targetPath =
        workspaceRoot.replace(/\\/g, '/').replace(/\/$/, '') + '/' + summaryFileName(title, summary.rangeKey) + '.md';
      const mock = getTestMock();
      const existing = mock ? (mock.exists(targetPath) ? targetPath : null) : await resolveLocalAsset(targetPath);
      if (existing) {
        exportConfirm = { targetPath, content };
      } else {
        await writeMarkdownFile(targetPath, content);
        setNotify(text.exportDone);
      }
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    }
  }

  async function applyExport(overwrite: boolean): Promise<void> {
    if (!exportConfirm) {
      return;
    }
    const { targetPath, content } = exportConfirm;
    exportConfirm = null;
    try {
      const mock = getTestMock();
      if (mock) {
        if (overwrite) {
          mock.writeFile(targetPath, content);
        } else {
          let candidate = targetPath.replace(/\.md$/, ' (2).md');
          let counter = 3;
          while (mock.exists(candidate)) {
            candidate = targetPath.replace(/\.md$/, ' (' + counter + ').md');
            counter += 1;
          }
          mock.writeFile(candidate, content);
        }
        setNotify(text.exportDone);
        return;
      }
      if (overwrite) {
        await writeMarkdownFile(targetPath, content);
        setNotify(text.exportDone);
        return;
      }
      let candidate = targetPath.replace(/\.md$/, ' (2).md');
      let counter = 3;
      while (await resolveLocalAsset(candidate)) {
        candidate = targetPath.replace(/\.md$/, ' (' + counter + ').md');
        counter += 1;
      }
      await writeMarkdownFile(candidate, content);
      setNotify(text.exportDone);
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    }
  }

  async function hydrateImages(): Promise<void> {
    const markdownSources = [
      newEntryText,
      streamText,
      ...[...pendingCardDrafts.values()].map((pending) => pending.draft),
      ...(showingAiDocument ? [activeAiContent] : []),
      ...flatItems.filter((item) => item.kind === 'entry').map((item) => item.entry.lines.join('\n')),
    ];
    const paths = new Set(markdownSources.flatMap((markdown) => extractImageReferences(markdown).map((reference) => reference.path)));
    await Promise.all(
      [...paths].map(async (raw) => {
        if (imageCache.has(raw) || imageLoading.has(raw)) {
          return;
        }
        const resolved = resolveAsset(raw);
        if (!resolved) {
          return;
        }
        imageLoading.add(raw);
        try {
          const dataUrl = await readLocalImageDataUrl(resolved);
          imageCache.set(raw, dataUrl);
          quickNoteImageData = { ...quickNoteImageData, [raw]: dataUrl };
        } catch {
          // 图片加载失败时保留 Markdown 引用，让只读内容仍然可读。
        } finally {
          imageLoading.delete(raw);
        }
      }),
    );
  }

  afterUpdate(() => {
    void hydrateImages();
    scheduleSidebarTitleMeasure();
  });

  onDestroy(() => {
    if (sidebarTitleMeasureFrame !== null) {
      window.cancelAnimationFrame(sidebarTitleMeasureFrame);
      sidebarTitleMeasureFrame = null;
    }
    if (scrollHideTimer !== null) {
      clearTimeout(scrollHideTimer);
      scrollHideTimer = null;
    }
    if (scrollFadeFrame !== null) {
      window.cancelAnimationFrame(scrollFadeFrame);
      scrollFadeFrame = null;
    }
    for (const timer of cardSaveTimers.values()) {
      clearTimeout(timer);
    }
    for (const key of pendingCardDrafts.keys()) {
      void flushCardSave(key);
    }
  });

  onMount(() => {
    const unlisteners: Array<() => void> = [];
    window.addEventListener('click', handleWindowClick, true);
    window.addEventListener('keydown', handleWindowKeydown);
    window.addEventListener('resize', scheduleSidebarTitleMeasure);

    void (async () => {
      try {
        unlisteners.push(
          await onQuickNotesChanged((payload) => {
            void handleQuickNotesChanged(payload).catch((error) => setNotify(error instanceof Error ? error.message : String(error)));
          }),
        );
      } catch {
        // 浏览器预览模式没有 Tauri 事件总线
      }
      try {
        unlisteners.push(
          await onAiChunk((payload) => {
            if (payload.generationId === generationId && aiState === 'streaming' && !aiFinalizing) {
              streamText += payload.text;
              updateAiOutputProgress(streamText);
            }
          }),
        );
        unlisteners.push(
          await onAiThinking((payload) => {
            if (payload.generationId === generationId && aiState === 'streaming' && !aiFinalizing) {
              if (payload.text.trim()) thinkingText = payload.text;
            }
          }),
        );
        unlisteners.push(
          await onAiDone((payload) => {
            if (payload.generationId === generationId) {
              applyAiUsage(payload.usage);
              void finalizeAi(payload.generationId, payload.content);
            }
          }),
        );
        unlisteners.push(
          await onAiError((payload) => {
            if (payload.generationId === generationId && !aiFinalizing) {
              failAi(payload.generationId, payload.message);
            }
          }),
        );
      } catch {
        // 浏览器预览模式没有 Tauri 事件总线
      }
      await refresh();
      await tick();
      await ensureVisibleDaysLoaded();
    })();

    return () => {
      unlisteners.forEach((unlisten) => {
        try {
          unlisten();
        } catch {
          // ignore
        }
      });
      window.removeEventListener('click', handleWindowClick, true);
      window.removeEventListener('keydown', handleWindowKeydown);
      window.removeEventListener('resize', scheduleSidebarTitleMeasure);
    };
  });
</script>

{#snippet noteIcon(name: 'range' | 'ai' | 'search' | 'image' | 'format', size: number)}
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    {#if name === 'range'}
      <path d="m6 9 6 6 6-6" />
    {:else if name === 'ai'}
      <path d="m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2zM19 2v4m-2-2h4" />
    {:else if name === 'search'}
      <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" />
    {:else if name === 'image'}
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="8" cy="8" r="1.5" /><path d="m4 18 5-5 3 3 5-6 4 5" />
    {:else if name === 'format'}
      <path d="m3 18 5-13 5 13m-8-4h6m4-4h6m-3 0v8" />
    {/if}
  </svg>
{/snippet}

{#if !workspaceRoot || !quickNotesRoot}
  <section class="qn-empty">
    <p>{text.selectDataFolder}</p>
  </section>
{:else}
  <section class="qn-view">
    {#if sidebarOpen}
      <button class="qn-sidebar-backdrop" aria-label={text.closeQuickNotesSidebar} onclick={closeSidebar}></button>
      <aside class="qn-sidebar" aria-label={text.quickNotesList} onpointerdown={(event) => event.stopPropagation()}>
        <header class="qn-sidebar-head">
          <div>
            <h2>{text.quickNotesList}</h2>
            <span>{snapshot.days.length} {text.entries}</span>
          </div>
          <button class="icon-button" title={text.closeQuickNotesSidebar} aria-label={text.closeQuickNotesSidebar} onclick={closeSidebar}>
            <X size={14} />
          </button>
        </header>
        <div class="qn-sidebar-list">
          {#if snapshot.days.length === 0}
            <p class="qn-sidebar-empty">{text.quickNotesEmpty}</p>
          {:else}
            {#each snapshot.days as day (day.name)}
              <div class:active={isActiveSidebarDay(day)} class="qn-sidebar-item" data-day={day.name}>
                <div class="qn-sidebar-item-main">
                  {#if editingDayName === day.name}
                    <input
                      bind:this={titleInput}
                      class="qn-sidebar-title-input"
                      value={titleDraft}
                      aria-label={text.editQuickNotesTitle}
                      title={titleDraft}
                      disabled={savingTitleDayName === day.name}
                      oninput={(event) => (titleDraft = event.currentTarget.value)}
                      onblur={() => void commitTitleEdit()}
                      onkeydown={handleTitleEditKeydown}
                      onclick={(event) => event.stopPropagation()}
                    />
                  {:else}
                    <button class="qn-sidebar-select" title={displayTitle(day)} onclick={() => selectSidebarDay(day)}>
                      <span
                        class:overflowing={overflowingSidebarTitles.has(day.name)}
                        class="qn-sidebar-title"
                        data-day={day.name}
                      >{displayTitle(day)}</span>
                      <span class="qn-sidebar-meta">
                        <span class="qn-sidebar-count">{countEntries(day)} {text.entries}</span>
                        <span class="qn-sidebar-date">{displayDate(day)}</span>
                      </span>
                    </button>
                  {/if}
                </div>
                <button
                  class="icon-button qn-title-edit"
                  title={text.editQuickNotesTitle}
                  aria-label={text.editQuickNotesTitle}
                  onclick={(event) => void startTitleEdit(day, event)}
                >
                  <Pencil size={13} />
                </button>
              </div>
            {/each}
          {/if}
          {#if sidebarLoading}
            <span class="qn-sidebar-loading" aria-live="polite">{text.loadingWorkspace}</span>
          {/if}
        </div>
      </aside>
    {/if}
    <div class="qn-toolbar">
      <div class="qn-day-heading">
        <h2><button
          class:qn-range-label-day={range === 'day'}
          class:qn-range-label-week={range === 'week'}
          class:qn-range-label-month={range === 'month'}
          class="qn-range-label qn-sidebar-toggle"
          title={sidebarOpen ? text.hideQuickNotesSidebar : text.showQuickNotesSidebar}
          onclick={toggleSidebar}
        >{rangeLabelText}</button></h2>
        {#if range === 'day'}
          {@const secondaryDate = headerTitle !== rangeLabelText ? headerTitle
            : new Intl.DateTimeFormat(settings.language === 'zh' ? 'zh-CN' : 'en', {weekday: 'long'}).format(refDate)}
          <span title={secondaryDate}>{secondaryDate}</span>
        {/if}
      </div>
      <div class="qn-date-actions">
        <button class="icon-button" title={text.prevRange} onclick={() => moveRange(-1)}><ChevronLeft size={14} /></button>
        <button class="icon-button" title={text.nextRange} onclick={() => moveRange(1)}><ChevronRight size={14} /></button>
        <button class="qn-range-trigger" title={text.noteRange} aria-label={text.noteRange} aria-expanded={rangeMenuOpen}
          onclick={() => (rangeMenuOpen = !rangeMenuOpen)}>
          {range === 'day' ? text.dayView : range === 'week' ? text.weekView : text.monthView}{@render noteIcon('range', 14)}
        </button>
        <button class="qn-search-ai-button"
          class:active={aiButtonExpanded}
          title={aiButtonLabel} aria-label={aiButtonLabel}
          aria-expanded={aiButtonExpanded}
          disabled={aiState === 'streaming' && !aiInView}
          onclick={triggerSearchAi}>
          {@render noteIcon('ai', 14)}
        </button>
        <button class="icon-button qn-search-trigger" title={text.searchPlaceholder}
          aria-label={text.searchPlaceholder} aria-expanded={searchOpen} onclick={toggleSearch}>{@render noteIcon('search', 14)}</button>
      </div>
      {#if rangeMenuOpen}
        <div class="qn-range-switch">
          {#each ['day', 'week', 'month'] as option}
            <button class:active={range === option} onclick={() => { range = option as QuickNoteRange; rangeMenuOpen = false; }}>
              {option === 'day' ? text.dayView : option === 'week' ? text.weekView : text.monthView}
            </button>
          {/each}
          <button class="qn-today-button" onclick={() => { jumpToToday(); rangeMenuOpen = false; }}>{text.returnToToday}</button>
        </div>
      {/if}
    </div>
    {#if searchOpen}
      <div class="qn-search">
        <Search size={14} aria-hidden="true" />
        <input bind:this={searchInput} value={searchQuery} placeholder={text.searchPlaceholder} aria-label={text.searchPlaceholder}
          oninput={(event) => { searchQuery = event.currentTarget.value; void runSearch(); }} />
        <button class="icon-button" title={text.close} onclick={toggleSearch}><X size={12} /></button>
      </div>
    {/if}

    <div
      class="qn-scroll-content"
      class:qn-scroll-visible={quickNotesScrollbarVisible}
      bind:this={contentRef}
      onscroll={handleQuickNotesScroll}
    >
    {#if searching}
      <p class="qn-note">{text.saving}</p>
    {:else if searchResults !== null}
      <div class="qn-search-results">
        {#if searchResults.length === 0}
          <p class="qn-note">{text.noEntriesForRange}</p>
        {:else}
          {#each searchResults as result}
            <button
              class="qn-search-result"
              onclick={() => {
                if (result.kind === 'entry' && result.dayName !== null && result.index !== undefined) {
                  jumpToEntry(result.dayName, result.index);
                } else if (result.summary) {
                  activeSummary = result.summary;
                  searchResults = null;
                  searchQuery = '';
                  refDate = new Date();
                  range = 'week';
                }
              }}
            >
              <span class="qn-search-date">{result.kind === 'entry' ? result.dayName : result.summary?.name}</span>
              <span class="qn-search-snippet">{result.snippet}</span>
            </button>
          {/each}
        {/if}
      </div>
    {:else}
      {#if range === 'day'}
        <div class="qn-composer">
          <div class="qn-composer-box">
          <header class="qn-composer-head">
            <span><Pencil size={14} />{dateKey(refDate) === dateKey(new Date()) ? text.noteWriteToday : text.noteWrite}</span>
            <button onkeydown={handleComposerKeydown} onclick={() => { if (previewDraft) void editComposer(); else previewDraft = true; }}>{previewDraft ? text.edit : text.preview}</button>
          </header>
          <div class="qn-composer-editor-host" hidden={previewDraft} role="textbox" aria-multiline="true" aria-label={text.entryPlaceholder} tabindex="-1">
            <RichMarkdownEditor
              bind:this={composerEditor}
              value={newEntryText}
              activeFilePath="__topplan_quick_notes_composer__"
              imageData={quickNoteImageData}
              compact={true}
              quickNoteTasks
              onChange={(value) => (newEntryText = value)}
              onKeydown={handleComposerKeydown}
              onPasteImage={handleEditorPaste}
            />
            {#if !newEntryText.trim()}
              <span class="qn-composer-placeholder">{text.notePrompt}</span>
            {/if}
          </div>
          {#if previewDraft && newEntryText.trim()}
            <div class="qn-draft-preview">
              <RichMarkdownEditor value={newEntryText} imageData={quickNoteImageData} compact quickNoteTasks editable={false} />
            </div>
          {:else if previewDraft}
            <button class="qn-draft-preview qn-draft-placeholder" onclick={() => void editComposer()}>{text.notePrompt}</button>
          {/if}
          <div class="qn-composer-toolbar">
            <button class="qn-composer-tool" title="插入图片" aria-label="插入图片" disabled={imageInputBusy} onclick={() => void chooseComposerImage()}>{@render noteIcon('image', 16)}</button>
            <button class:active={formatMenuOpen} class="qn-composer-tool qn-composer-format-trigger"
              title={text.noteFormat} aria-label={text.noteFormat} aria-expanded={formatMenuOpen} aria-controls="qn-composer-formats"
              onclick={() => (formatMenuOpen = !formatMenuOpen)}>{@render noteIcon('format', 16)}</button>
            <div id="qn-composer-formats" class="qn-composer-formats" class:expanded={formatMenuOpen} inert={!formatMenuOpen} aria-hidden={!formatMenuOpen}>
              <div class="qn-composer-format-strip" role="group" aria-label={text.noteFormat}>
                {#each formats as format}
                  <button type="button" class="qn-composer-tool" title={text[format.label]} aria-label={text[format.label]}
                    onmousedown={event => event.preventDefault()} onclick={() => void applyComposerFormat(format.apply)}>
                    <format.icon size={15} aria-hidden="true" />
                  </button>
                {/each}
              </div>
            </div>
            <span class="qn-composer-submit" title={text.noteRecordShortcut}>
              <button class="qn-add-button qn-composer-send" aria-label={text.addEntry} aria-keyshortcuts="Control+Enter" disabled={submittingEntry || !newEntryText.trim()} onclick={() => void submitEntry()}>
                <span class="qn-composer-send-label">{text.noteRecord}</span>
                <Send size={13} fill="currentColor" strokeWidth={1.4} aria-hidden="true" />
              </button>
            </span>
          </div>
          </div>
        </div>

      {/if}

      <div class="qn-ai-slot" class:qn-ai-slot-visible={(aiInView && (aiState === 'streaming' || aiError)) || showingAiDocument} bind:this={aiPanelRef}>
        {#if aiInView && (aiState === 'streaming' || aiError)}
          <QuickNotesAiPanel
            {text}
            kind={aiKind}
            phase={aiState === 'streaming' ? 'streaming' : 'error'}
            title=""
            body={streamText}
            error={aiError}
            progress={aiProgress}
            thinking={thinkingText}
            saving={aiFinalizing}
            imageData={quickNoteImageData}
            activeFilePath={null}
            onCancel={cancelStream}
            onRetry={() => void startAi(aiKind)}
            onHide={() => (aiError = null)}
            onDelete={() => {}}
            onExport={() => {}}
            onShowOriginals={scrollToOriginalNotes}
          />
        {:else if showingAiDocument}
          {@const name = (range === 'day' ? activeDayInfo?.polishName : activeSummary?.name) ?? ''}
          <QuickNotesAiPanel
            {text}
            kind={range === 'day' ? 'polish' : 'summary'}
            phase="ready"
            title={aiFileTitle(name) ?? name}
            body={activeAiContent}
            error={null}
            progress={aiInView ? aiProgress : null}
            thinking=""
            imageData={quickNoteImageData}
            activeFilePath={(range === 'day' ? activeDayInfo?.polishPath : activeSummary?.path) ?? null}
            onCancel={cancelStream}
            onRetry={() => void startAi(range === 'day' ? 'polish' : 'summary')}
            onHide={hideAiResult}
            onDelete={range === 'day' ? confirmDeleteAi : confirmDeleteAiSummary}
            onExport={exportSummary}
            onShowOriginals={scrollToOriginalNotes}
          />
        {/if}
      </div>

      <div class="qn-grid">

          {#if flatItems.filter((item) => item.kind === 'entry').length === 0}
            <p class="qn-note">{text.noEntriesForRange}</p>
          {:else}
            {#each daysInRange as day (day.name)}
              <section class="qn-day-group" data-day={day.name}>
                <header class="qn-group">
                  <span class="qn-group-date">{range === 'day' ? (dateKey(refDate) === dateKey(new Date()) ? text.noteTodayRecords : text.noteRecords) : formatGroupLabel(day.name)}</span>
                  <span class="qn-group-count">{countEntries(day)} {text.entries}</span>
                  <div class="qn-group-actions">
                    <button class="icon-button qn-group-delete" title={text.deleteDay} onclick={() => confirmDeleteDay(day)}>
                      <Trash2 size={12} />
                    </button>
                    {#if range === 'day' && day.polishPath}
                      <button class="icon-button qn-version-toggle" title={text.viewAiVersion} aria-label={text.viewAiVersion} onclick={() => { viewAi = true; void revealAiPanel(); }}>
                        <Sparkles class="qn-ai-spark" size={13} strokeWidth={1.8} aria-hidden="true" />
                        <span class="qn-ai-glyph" aria-hidden="true">AI</span>
                      </button>
                    {/if}
                  </div>
                </header>
                <div class="qn-card-grid">
                  {#each displayEntries(day) as card (day.name + ':' + card.index)}
                    {@const draft = pendingCardDrafts.get(cardKey(day.name, card.index))?.draft}
                    {@const lines = draft?.split('\n') ?? card.entry.lines}
                    {@const progress = quickNoteTaskProgress(lines)}
                    {@const heading = lines[0]?.match(/^#{1,6}\s+(.+)$/)?.[1]}
                    <article class="qn-card" class:qn-task-card={progress.total > 0} class:qn-titled-card={Boolean(heading)} data-day={day.name} data-index={card.index} data-anchor={entryAnchor(card.entry)}>
                      {#if heading && progress.total > 0}
                        <div class="qn-titled-progress">
                          <span class="qn-card-title-spacing" aria-hidden="true">{heading}</span>
                          <span class="qn-card-progress"><span aria-hidden="true" style:--progress={progress.checked / progress.total * 100 + '%'}></span>{progress.checked}/{progress.total}</span>
                        </div>
                      {/if}
                      <header class="qn-card-head">
                        {#if card.entry.time}
                          <span class="qn-card-time">{card.entry.time}</span>
                        {/if}
                        <span class="qn-card-head-meta">
                          {#if !heading && progress.total > 0}<span class="qn-card-progress"><span aria-hidden="true" style:--progress={progress.checked / progress.total * 100 + '%'}></span>{progress.checked}/{progress.total}</span>{/if}
                          {#if cardSaveState.get(cardKey(day.name, card.index)) === 'saving'}
                            <span class="qn-card-save-state" aria-live="polite">{text.saving}</span>
                          {:else if cardSaveState.get(cardKey(day.name, card.index)) === 'saved'}
                            <span class="qn-card-save-state qn-card-save-state-done" aria-live="polite"><Check size={11} />{text.saved}</span>
                          {/if}
                        </span>
                        <button class="icon-button qn-card-delete" title={text.deleteEntry} aria-label={text.deleteEntry} onclick={() => void deleteEntry(day, card.index)}>
                          <Trash2 size={12} />
                        </button>
                      </header>
                      <div class="qn-card-body" onfocusin={() => (formatMenuOpen = false)}>
                        <RichMarkdownEditor
                          value={draft ?? card.entry.lines.join('\n')}
                          activeFilePath={`__topplan_quick_notes_card__/${day.name}/${card.index}`}
                          imageData={quickNoteImageData}
                          compact={true}
                          quickNoteTasks
                          editable={true}
                          onChange={(value) => scheduleCardSave(day, card.index, value)}
                          onBlur={() => handleCardBlur(day, card.index)}
                          onPasteImage={handleEditorPaste}
                        />
                      </div>
                    </article>
                  {/each}
                </div>
              </section>
            {/each}
          {/if}
        </div>

    {/if}
    </div>
  </section>
{/if}

{#if confirmState}
  <div class="qn-dialog-backdrop" role="presentation">
    <div class="qn-dialog" role="alertdialog" aria-modal="true">
      <p>{confirmState.message}</p>
      <div class="qn-dialog-actions">
        <button class="bottom-icon" onclick={() => (confirmState = null)}>{text.cancel}</button>
        <button
          class="bottom-icon qn-generate"
          onclick={() => {
            const onOk = confirmState?.onOk;
            confirmState = null;
            onOk?.();
          }}
        >{text.confirm}</button>
      </div>
    </div>
  </div>
{/if}

{#if exportConfirm}
  <div class="qn-dialog-backdrop" role="presentation">
    <div class="qn-dialog" role="alertdialog" aria-modal="true">
      <h4>{text.exportTitle}</h4>
      <p>{text.exportFileExists}</p>
      <div class="qn-dialog-actions">
        <button class="bottom-icon" onclick={() => void applyExport(true)}>{text.exportOverwrite}</button>
        <button class="bottom-icon" onclick={() => void applyExport(false)}>{text.exportAddSuffix}</button>
        <button class="bottom-icon" onclick={() => (exportConfirm = null)}>{text.cancel}</button>
      </div>
    </div>
  </div>
{/if}

{#if notifyMessage}
  <div class="qn-notify" role="status">{notifyMessage}</div>
{/if}
