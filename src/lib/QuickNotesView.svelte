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
    FileDown,
    Hash,
    Image as ImageIcon,
    Italic,
    List,
    ListOrdered,
    LocateFixed,
    Pencil,
    RotateCw,
    Search,
    Send,
    Sparkles,
    Strikethrough,
    Trash2,
    Type,
    X,
  } from '@lucide/svelte';
  import type { AppSettings } from '../types';
  import {
    aiFileRangeKey,
    appendEntry,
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
    summaryFileName,
    type QuickNoteEntry,
    type QuickNoteRange,
  } from './quickNotes';
  import { parseMarkdownImageDestination } from './markdownView';
  import { createPasteAwareCtrlEnterShortcut } from './quickNoteShortcuts';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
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

  function getPolishContent(path: string | null | undefined): string {
    return path ? polishContents.get(normalizePath(path)) ?? '' : '';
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
  let searchResults: SearchResult[] | null = null;
  let searching = false;
  let formatMenuOpen = false;
  let imageInputBusy = false;
  let viewAi = false;
  let showingAiDocument = false;
  let activeSummary: QuickNoteSummaryInfo | null = null;
  let aiKind: 'polish' | 'summary' = 'polish';
  let aiState: 'idle' | 'streaming' = 'idle';
  let streamText = '';
  let activeAiContent = '';
  let thinkingText = '';
  let thinkingWaitingForNextSentence = false;
  let aiFinalizing = false;
  let aiError: string | null = null;
  let skippedAiImages: string[] = [];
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
  let thinkingPreviewRef: HTMLSpanElement | null = null;
  let composerEditor: RichMarkdownEditor | null = null;
  let editingDayName: string | null = null;
  let titleDraft = '';
  let titleInput: HTMLInputElement | null = null;
  let savingTitleDayName: string | null = null;
  let sidebarLoading = false;
  let overflowingSidebarTitles = new Set<string>();
  let sidebarTitleMeasureFrame: number | null = null;
  let cardSaveState = new Map<string, 'saving' | 'saved'>();
  const pendingCardDrafts = new Map<string, { day: QuickNoteDayInfo; index: number; draft: string }>();
  const cardSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const cardSaveQueues = new Map<string, Promise<void>>();
  const imageCache = new Map<string, string>();
  const imageLoading = new Set<string>();
  let quickNoteImageData: Record<string, string> = {};

  export function focusComposer(): void {
    composerEditor?.focus();
  }

  $: quickNotesRoot = settings.quickNotes.folderPath ?? (workspaceRoot ? workspaceRoot + '/QuickNotes' : null);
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
        ? (day.polishName ? aiFileTitle(day.polishName) : null) ?? extractQuickNoteTitle(content)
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
  $: if (activeDayInfo === null || !activeDayInfo.polishPath) {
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
        await writeMarkdownFile(day.path, nextContent);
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

  function resolveAsset(raw: string): string | null {
    if (!workspaceRoot) {
      return null;
    }
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
      return null;
    }
    const normalized = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    const workspace = workspaceRoot.replace(/\\/g, '/').replace(/\/$/, '');
    const quickRoot = (quickNotesRoot ?? '').replace(/\\/g, '/').replace(/\/$/, '');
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
    if (event.key === 'Escape' && sidebarOpen && !event.defaultPrevented) {
      closeSidebar();
    }
  }

  async function submitEntry(): Promise<void> {
    const value = newEntryText.trim();
    if (!value || !workspaceRoot || !quickNotesRoot) {
      return;
    }
    try {
      const fileName = dateFileName(refDate);
      const existing = activeDayInfo ? dayContents.get(activeDayInfo.name) ?? '' : '';
      const next = appendEntry(existing, value, new Date());
      const dayPath = activeDayInfo?.path ?? quickNotesRoot + '/' + fileName;
      const mock = getTestMock();
      if (mock) {
        mock.files.set(fileName, next);
        setDayContent(fileName, next);
        newEntryText = '';
        await refresh();
        return;
      }
      await writeMarkdownFile(dayPath, next);
      setDayContent(fileName, next);
      newEntryText = '';
      await refresh();
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
    }
  }

  const handleComposerKeydown = createPasteAwareCtrlEnterShortcut(() => {
    void submitEntry();
  }, () => composerEditor?.insertNewline());

  function triggerSearchAi(): void {
    if (range === 'day') {
      if (activeDayInfo?.polishPath) {
        viewAi = !viewAi;
      } else {
        void startAi('polish');
      }
      return;
    }
    if (summariesInRange.length > 0) {
      activeSummary = activeSummary ? null : summariesInRange[0];
    } else {
      void startAi('summary');
    }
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

  function formatAiTokenCount(value: number, estimated: boolean): string {
    const locale = settings.language === 'zh' ? 'zh-CN' : 'en-US';
    void estimated;
    return value.toLocaleString(locale) + ' ' + text.aiTokenUnit;
  }

  function appendThinkingText(value: string): void {
    let next = thinkingText;
    const sentenceEnd = /[。！？!?；;.\n\r]/;
    for (const character of value) {
      if (thinkingWaitingForNextSentence && !/\s/.test(character)) {
        next = '';
        thinkingWaitingForNextSentence = false;
      }
      next += character;
      if (sentenceEnd.test(character)) {
        thinkingWaitingForNextSentence = true;
      }
    }
    thinkingText = next.slice(-2400);
  }

  function resetThinkingPreview(): void {
    thinkingText = '';
    thinkingWaitingForNextSentence = false;
  }

  function thinkingPreview(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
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

  async function persistCardDraft(key: string, day: QuickNoteDayInfo, index: number, draft: string): Promise<void> {
    if (pendingCardDrafts.get(key)?.draft !== draft) {
      return;
    }
    pendingCardDrafts.delete(key);
    try {
      const current = dayContents.get(day.name) ?? '';
      const next = replaceEntryAt(current, index, draft.trim());
      const mock = getTestMock();
      if (mock) {
        mock.files.set(day.name, next);
        setDayContent(day.name, next);
      } else {
        await writeMarkdownFile(day.path, next);
        setDayContent(day.name, next);
      }
      await refresh();
      setCardSaveState(key, 'saved');
      setTimeout(() => {
        if (cardSaveState.get(key) === 'saved') {
          setCardSaveState(key, null);
        }
      }, 1400);
    } catch (error) {
      setCardSaveState(key, null);
      setNotify(error instanceof Error ? error.message : String(error));
    }
  }

  function flushCardSave(key: string): Promise<void> {
    const pending = pendingCardDrafts.get(key);
    if (!pending) {
      return Promise.resolve();
    }
    const previous = cardSaveQueues.get(key) ?? Promise.resolve();
    const task = previous
      .catch(() => {})
      .then(() => persistCardDraft(key, pending.day, pending.index, pending.draft));
    cardSaveQueues.set(key, task);
    void task.finally(() => {
      if (cardSaveQueues.get(key) === task) {
        cardSaveQueues.delete(key);
      }
    });
    return task;
  }

  function scheduleCardSave(day: QuickNoteDayInfo, index: number, draft: string): void {
    const key = cardKey(day.name, index);
    pendingCardDrafts.set(key, { day, index, draft });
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

  async function settleCardSave(key: string): Promise<void> {
    const timer = cardSaveTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      cardSaveTimers.delete(key);
    }
    await flushCardSave(key);
    await (cardSaveQueues.get(key) ?? Promise.resolve());
  }

  async function settleDayCardSaves(dayName: string): Promise<void> {
    const prefix = dayName + ':';
    const keys = new Set([
      ...[...pendingCardDrafts.keys()].filter((key) => key.startsWith(prefix)),
      ...[...cardSaveQueues.keys()].filter((key) => key.startsWith(prefix)),
    ]);
    await Promise.all([...keys].map((key) => settleCardSave(key)));
  }

  async function deleteEntry(day: QuickNoteDayInfo, index: number): Promise<void> {
    try {
      await settleDayCardSaves(day.name);
      const current = dayContents.get(day.name) ?? '';
      const next = removeEntryAt(current, index);
      const mock = getTestMock();
      if (mock) {
        mock.files.set(day.name, next);
        setDayContent(day.name, next);
        await refresh();
        return;
      }
      await writeMarkdownFile(day.path, next);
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
    const date = quickNoteDateFromFileName(dayName);
    if (!date) {
      return;
    }
    refDate = date;
    range = 'day';
    searchResults = null;
    searchQuery = '';
    setTimeout(() => {
      const card = contentRef?.querySelector('.qn-card[data-day="' + dayName + '"][data-index="' + index + '"]');
      card?.scrollIntoView({ block: 'center' });
      card?.classList.add('qn-highlight');
      setTimeout(() => card?.classList.remove('qn-highlight'), 1600);
    }, 60);
  }

  function jumpToDay(fileName: string, anchor: string | null): void {
    const date = quickNoteDateFromFileName(fileName);
    if (!date) {
      return;
    }
    refDate = date;
    range = 'day';
    setTimeout(() => {
      const target = anchor
        ? contentRef?.querySelector('.qn-card[data-day="' + fileName + '"][data-anchor="' + anchor + '"]')
        : contentRef?.querySelector('.qn-card[data-day="' + fileName + '"]');
      target?.scrollIntoView({ block: 'center' });
      target?.classList.add('qn-highlight');
      setTimeout(() => target?.classList.remove('qn-highlight'), 1600);
    }, 60);
  }

  function handleWindowClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.qn-composer-format-menu, .qn-composer-format-trigger')) {
      formatMenuOpen = false;
    }
    const link = target?.closest('a[data-qn-link]') as HTMLAnchorElement | null;
    if (!link) {
      return;
    }
    const href = link.dataset.qnLink ?? '';
    const match = href.match(/^QuickNotes\/(\d{4}-\d{2}-\d{2})\.md(?:#(.+))?$/i);
    if (match) {
      event.preventDefault();
      jumpToDay(match[1], match[2] ?? null);
      return;
    }
    if (href.startsWith('http://') || href.startsWith('https://')) {
      event.preventDefault();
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

  async function buildMessages(prompt: string, content: string): Promise<AiMessage[]> {
    const ai = settings.quickNotes.ai;
    const references = extractImageReferences(content);
    const skipped: string[] = [];
    const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [
      {
        type: 'text',
        text: [
          '以下是需要严格依据的随手记原文。除非原文明确写出，否则不要补充事实、人物、时间、地点或结论。',
          '请把图片引用与其所在条目对应起来；图片二进制若未提供，只能把它当作不可见的引用，不能臆测图片内容。',
          '',
          '--- 原文 Markdown 开始 ---',
          content,
          '--- 原文 Markdown 结束 ---',
          '',
          '图片清单：',
          ...(references.length
            ? references.map((reference, index) => `${index + 1}. ${reference.path}（条目：${reference.context}）`)
            : ['无图片']),
        ].join('\n'),
      },
    ];
    if (ai.sendImages && workspaceRoot) {
      for (const reference of references) {
        const resolved = resolveAsset(reference.path);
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
    skippedAiImages = skipped;
    if (skipped.length > 0) {
      setNotify(text.aiImageSkipped + '：' + skipped.join('、'));
    }
    parts[0] = {
      type: 'text',
      text:
        (parts[0] as { type: 'text'; text: string }).text +
        '\n\n图片发送状态：\n' +
        (skipped.length ? skipped.map((item) => `- ${item}（未发送图片二进制）`).join('\n') : '- 所有可读取图片均已随请求提供。'),
    };
    return [
      { role: 'system', content: prompt },
      { role: 'user', content: parts },
    ];
  }

  async function startAi(kind: 'polish' | 'summary'): Promise<void> {
    if (!workspaceRoot || aiState === 'streaming') {
      return;
    }
    const ai = settings.quickNotes.ai;
    const mock = getTestMock();
    if (!mock && !ai.apiKey.trim()) {
      setNotify(text.noAiKey);
      onOpenSettings();
      return;
    }
    aiKind = kind;
    let prompt: string;
    let contentSource: string;
    if (kind === 'polish') {
      if (!activeDayInfo) {
        return;
      }
      contentSource = await loadDayContent(activeDayInfo.name);
      if (!contentSource.trim()) {
        setNotify(text.noEntriesForRange);
        return;
      }
      prompt = ai.polishPrompt
        .replace(/\{content\}/g, contentSource)
        .replace(/\{range\}/g, activeDayInfo.name.replace(/\.md$/, ''))
        .replace(/\{imageList\}/g, extractImageReferences(contentSource).map((reference) => reference.path).join('、'));
    } else {
      if (daysInRange.length === 0) {
        setNotify(text.noEntriesForRange);
        return;
      }
      const buffer: string[] = [];
      for (const day of daysInRange) {
        const content = await loadDayContent(day.name);
        buffer.push('### ' + day.name + '\n\n' + content);
      }
      contentSource = buffer.join('\n\n');
      prompt = ai.summaryPrompt
        .replace(/\{content\}/g, contentSource)
        .replace(/\{range\}/g, rangeLabelText)
        .replace(/\{imageList\}/g, extractImageReferences(contentSource).map((reference) => reference.path).join('、'));
    }

    try {
      skippedAiImages = [];
      const messages = await buildMessages(prompt, contentSource);
      generationId = crypto.randomUUID();
      streamText = '';
       resetThinkingPreview();
      aiFinalizing = false;
      aiError = null;
      aiState = 'streaming';
      aiProgress = {
        inputTokens: estimateMessageTokens(messages),
        outputTokens: 0,
        inputEstimated: true,
        outputEstimated: true,
      };
      const request: AiGenerateRequest = {
        generationId,
        baseUrl: ai.baseUrl,
        apiKey: ai.apiKey,
        model: ai.model,
        messages,
        maxCompletionTokens: MAX_COMPLETION_TOKENS,
        temperature: 1.0,
        thinking: true,
      };
      if (mock) {
        mock.aiRequests ??= [];
        mock.aiRequests.push(request);
        for (const thinkingChunk of mock.aiThinkingChunks ?? []) {
          appendThinkingText(thinkingChunk);
        }
        const chunks = mock.aiChunks ?? ['# 测试标题\n\n润色内容\n\n---\n\n关键词：测试'];
        const mockGenerationId = generationId;
        for (let index = 0; index < chunks.length; index += 1) {
          streamText += chunks[index];
          updateAiOutputProgress(streamText);
        }
        setTimeout(() => {
          if (generationId === mockGenerationId && aiState === 'streaming') {
             void finalizeAi(mockGenerationId, mock.aiDoneContent);
          }
        }, mock.aiStreamDelayMs ?? 30);
        return;
      }
      await callAiStream(request);
    } catch (error) {
      aiState = 'idle';
      generationId = '';
       resetThinkingPreview();
      aiFinalizing = false;
      aiProgress = null;
      aiError = error instanceof Error ? error.message : String(error);
    }
  }

  async function cancelStream(): Promise<void> {
    const cancelledGenerationId = generationId;
    generationId = '';
    aiState = 'idle';
    streamText = '';
    resetThinkingPreview();
    aiFinalizing = false;
    aiProgress = null;
    aiError = null;
    skippedAiImages = [];
    if (cancelledGenerationId && isTauriRuntime) {
      try {
        await cancelAiGeneration(cancelledGenerationId);
      } catch {
        // 生成可能已结束
      }
    }
  }

  async function finalizeAi(expectedGenerationId?: string, completedContent?: string): Promise<void> {
    if (expectedGenerationId && expectedGenerationId !== generationId) {
      return;
    }
    aiFinalizing = true;
    await tick();
    if (expectedGenerationId && expectedGenerationId !== generationId) {
      aiFinalizing = false;
      return;
    }
    const output = moreCompleteAiOutput(streamText, completedContent);
    aiState = 'idle';
    streamText = '';
    generationId = '';
    resetThinkingPreview();
    aiFinalizing = false;
    aiProgress = null;
    skippedAiImages = [];
    if (!output.trim() || !workspaceRoot || !quickNotesRoot) {
      return;
    }
    try {
      const { title, body } = extractAiTitle(output);
      let fileName: string;
      if (aiKind === 'polish') {
        if (title && title.length > 15) {
          setNotify(text.aiTitleTruncated);
        } else if (!title) {
          setNotify(text.aiNoTitle);
        }
        fileName = polishFileName(title ? title.slice(0, 15) : '随手记润色', dateKey(refDate));
      } else {
        if (title && title.length > 15) {
          setNotify(text.aiTitleTruncated);
        } else if (!title) {
          setNotify(text.aiNoTitle);
        }
        fileName = summaryFileName(title ? title.slice(0, 15) : '随手记总结', rangeKey(range, refDate));
      }
      const safeName = sanitizeFileNamePart(fileName) + '.md';
      const target = normalizePath(quickNotesRoot + '/ai/' + safeName);
      const mock = getTestMock();
      if (mock) {
        const aiDirectory = target.slice(0, target.lastIndexOf('/'));
        for (const path of mock.aiFiles.keys()) {
          const normalizedPath = normalizePath(path);
          const name = fileNameFromPath(path);
          const sameKind = aiKind === 'polish' ? name.startsWith('ai提炼的精炼版：') : name.startsWith('ai提炼的精炼总结版：');
          if (normalizedPath.startsWith(aiDirectory + '/') && sameKind && aiFileRangeKey(name) === (aiKind === 'polish' ? dateKey(refDate) : rangeKey(range, refDate))) {
            mock.aiFiles.delete(path);
          }
        }
        mock.aiFiles.set(target, body + '\n');
      } else {
        await deleteQuickNoteAiVersions(
          workspaceRoot,
          settings.quickNotes.folderPath,
          aiKind,
          aiKind === 'polish' ? dateKey(refDate) : rangeKey(range, refDate),
        );
        await writeMarkdownFile(target, body + '\n');
      }
      setPolishContent(target, body + '\n');
      if (aiKind === 'polish') {
        viewAi = true;
      }
      await refresh();
      if (aiKind === 'summary') {
        activeSummary = snapshot.summaries.find((summary) => summary.rangeKey === rangeKey(range, refDate)) ?? null;
      }
    } catch (error) {
      setNotify(error instanceof Error ? error.message : String(error));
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
      ...(showingAiDocument
        ? [
            range === 'day' ? getPolishContent(activeDayInfo?.polishPath) : '',
            range !== 'day' ? getPolishContent(activeSummary?.path) : '',
          ]
        : flatItems.filter((item) => item.kind === 'entry').map((item) => item.entry.lines.join('\n'))),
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
    if (thinkingPreviewRef) {
      thinkingPreviewRef.scrollLeft = thinkingPreviewRef.scrollWidth;
    }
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
    window.addEventListener('click', handleWindowClick);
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
              appendThinkingText(payload.text);
            }
          }),
        );
        unlisteners.push(
          await onAiDone((payload) => {
            if (payload.generationId === generationId) {
              applyAiUsage(payload.usage);
              aiFinalizing = true;
              if (typeof payload.content === 'string') {
                streamText = moreCompleteAiOutput(streamText, payload.content);
                updateAiOutputProgress(streamText);
              }
              void finalizeAi(payload.generationId, payload.content);
            }
          }),
        );
        unlisteners.push(
          await onAiError((payload) => {
            if (payload.generationId === generationId) {
              aiState = 'idle';
              generationId = '';
              streamText = '';
              resetThinkingPreview();
              aiFinalizing = false;
              aiProgress = null;
              skippedAiImages = [];
              aiError = payload.message;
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
      window.removeEventListener('click', handleWindowClick);
      window.removeEventListener('keydown', handleWindowKeydown);
      window.removeEventListener('resize', scheduleSidebarTitleMeasure);
    };
  });
</script>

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
      <div class="qn-range-control">
        <div class="segmented-row qn-range-switch">
          <button class:active={range === 'day'} onclick={() => (range = 'day')}>{text.dayView}</button>
          <button class:active={range === 'week'} onclick={() => (range = 'week')}>{text.weekView}</button>
          <button class:active={range === 'month'} onclick={() => (range = 'month')}>{text.monthView}</button>
        </div>
        <button class="icon-button" title={text.prevRange} onclick={() => moveRange(-1)}>
          <ChevronLeft size={14} />
        </button>
        <button
          class:active={sidebarOpen}
          class:qn-range-label-day={range === 'day'}
          class:qn-range-label-week={range === 'week'}
          class:qn-range-label-month={range === 'month'}
          class="qn-range-label qn-sidebar-toggle"
          title={sidebarOpen ? text.hideQuickNotesSidebar : text.showQuickNotesSidebar}
          aria-label={sidebarOpen ? text.hideQuickNotesSidebar : text.showQuickNotesSidebar}
          onclick={toggleSidebar}
        >
          {rangeLabelText}
        </button>
        <button class="icon-button" title={text.nextRange} onclick={() => moveRange(1)}>
          <ChevronRight size={14} />
        </button>
      </div>

      <button class="qn-today-button" title={text.returnToToday} aria-label={text.returnToToday} onclick={jumpToToday}>
        <span class="qn-today-glyph" aria-hidden="true">
          <CalendarDays class="qn-today-calendar" size={15} strokeWidth={1.65} />
          <LocateFixed class="qn-today-locator" size={8} strokeWidth={1.8} />
        </span>
        <span class="qn-today-label">{text.returnToToday}</span>
      </button>

      <button
        class="qn-search-ai-button"
        title={showingAiDocument ? text.showOriginal : range === 'day' && activeDayInfo?.polishPath ? text.viewAiVersion : range === 'day' ? text.generatePolish : summariesInRange.length > 0 ? text.viewAiVersion : text.generateSummary}
        aria-label={showingAiDocument ? text.showOriginal : range === 'day' && activeDayInfo?.polishPath ? text.viewAiVersion : range === 'day' ? text.generatePolish : summariesInRange.length > 0 ? text.viewAiVersion : text.generateSummary}
        onclick={triggerSearchAi}
      >
        <Sparkles class="qn-ai-spark" size={15} strokeWidth={1.65} aria-hidden="true" />
        <span class="qn-ai-glyph" aria-hidden="true">{showingAiDocument ? '原' : 'AI'}</span>
      </button>

      <div class="qn-search">
        <Search size={13} aria-hidden="true" />
        <input
          value={searchQuery}
          placeholder={text.searchPlaceholder}
          aria-label={text.searchPlaceholder}
          oninput={(event) => {
            searchQuery = event.currentTarget.value;
            void runSearch();
          }}
        />
        {#if searchQuery}
          <button class="icon-button" title={text.close} onclick={() => { searchQuery = ''; searchResults = null; }}>
            <X size={12} />
          </button>
        {/if}
      </div>
    </div>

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
          <div class="qn-composer-editor-host" role="textbox" aria-multiline="true" aria-label={text.entryPlaceholder} tabindex="-1">
            <RichMarkdownEditor
              bind:this={composerEditor}
              value={newEntryText}
              activeFilePath="__topplan_quick_notes_composer__"
              imageData={quickNoteImageData}
              compact={true}
              onChange={(value) => (newEntryText = value)}
              onKeydown={handleComposerKeydown}
              onPasteImage={handleEditorPaste}
            />
            {#if !newEntryText.trim()}
              <span class="qn-composer-placeholder">{text.entryPlaceholder}</span>
            {/if}
          </div>
          {#if formatMenuOpen}
            <div class="qn-composer-format-menu" role="menu" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => event.stopPropagation()}>
              <button title="粗体" aria-label="粗体" onclick={() => { composerEditor?.toggleBold(); formatMenuOpen = false; }}><Bold size={15} /></button>
              <button title="斜体" aria-label="斜体" onclick={() => { composerEditor?.toggleItalic(); formatMenuOpen = false; }}><Italic size={15} /></button>
              <button title="删除线" aria-label="删除线" onclick={() => { composerEditor?.toggleStrike(); formatMenuOpen = false; }}><Strikethrough size={15} /></button>
              <button title="行内代码" aria-label="行内代码" onclick={() => { composerEditor?.toggleCode(); formatMenuOpen = false; }}><Code size={15} /></button>
            </div>
          {/if}
          <div class="qn-composer-toolbar">
            <button class="qn-composer-tool" title="插入标签" aria-label="插入标签" onclick={() => composerEditor?.insertText('#')}><Hash size={21} strokeWidth={1.65} /></button>
            <button class="qn-composer-tool" title="插入图片" aria-label="插入图片" disabled={imageInputBusy} onclick={() => void chooseComposerImage()}><ImageIcon size={20} strokeWidth={1.7} /></button>
            <span class="qn-composer-divider" aria-hidden="true"></span>
            <button class:active={formatMenuOpen} class="qn-composer-tool qn-composer-format-trigger" title="文字格式" aria-label="文字格式" aria-expanded={formatMenuOpen} onclick={(event) => { event.stopPropagation(); formatMenuOpen = !formatMenuOpen; }}><Type size={21} strokeWidth={1.6} /></button>
            <button class="qn-composer-tool" title="无序列表" aria-label="无序列表" onclick={() => composerEditor?.toggleBulletList()}><List size={21} strokeWidth={1.6} /></button>
            <button class="qn-composer-tool" title="有序列表" aria-label="有序列表" onclick={() => composerEditor?.toggleOrderedList()}><ListOrdered size={21} strokeWidth={1.6} /></button>
            <button class="qn-add-button qn-composer-send" title={text.addEntry} aria-label={text.addEntry} disabled={!newEntryText.trim()} onclick={() => void submitEntry()}>
              <Send size={12} fill="currentColor" strokeWidth={1.5} />
              <span class="qn-composer-send-label">{text.addEntry}</span>
            </button>
          </div>
          </div>
        </div>

      {/if}

      {#if aiState === 'streaming' || aiError}
        <section class="qn-ai-panel" aria-label="AI">
          {#if aiState === 'streaming'}
            <div class="qn-stream" aria-live="polite">
              <div class="qn-stream-head">
                <p class="qn-stream-label" role="status">
                  <span>{text.aiGenerating}</span>
                  {' '}
                  <span class="qn-loading-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
                </p>
                <span class="qn-thinking-preview" aria-hidden="true" bind:this={thinkingPreviewRef}>{thinkingPreview(thinkingText)}</span>
                {#if aiProgress}
                  <div class="qn-stream-metrics" aria-label={text.aiProgress} title={text.aiProgress}>
                    <span><span class="qn-token-arrow" aria-hidden="true">↑</span> {formatAiTokenCount(aiProgress.inputTokens, aiProgress.inputEstimated)}</span>
                    <span class="qn-stream-metrics-separator" aria-hidden="true">▪</span>
                    <span><span class="qn-token-arrow" aria-hidden="true">↓</span> {formatAiTokenCount(aiProgress.outputTokens, aiProgress.outputEstimated)}</span>
                  </div>
                {/if}
                <div class="qn-ai-actions">
                  <button class="bottom-icon qn-ai-icon" title={text.cancelGeneration} aria-label={text.cancelGeneration} onclick={cancelStream}>
                    <X size={13} />
                  </button>
                </div>
              </div>
              {#if skippedAiImages.length > 0}
                <p class="qn-ai-image-note">{text.aiImageSkipped}：{skippedAiImages.join('、')}</p>
              {/if}
              {#if streamText.trim()}
                <div class="qn-stream-body">
                  <RichMarkdownEditor
                    value={streamText}
                    activeFilePath="__topplan_quick_notes_ai_stream__"
                    imageData={quickNoteImageData}
                    compact={true}
                    editable={false}
                  />
                </div>
              {/if}
            </div>
          {:else if aiError}
            <div class="qn-error" role="alert">
              <span>{text.aiGenerationFailed}: {aiError}</span>
              <button class="bottom-icon qn-ai-icon" title={text.retry} aria-label={text.retry} onclick={() => void startAi(aiKind)}>
                <RotateCw size={13} />
              </button>
            </div>
          {/if}
        </section>
      {/if}

      {#if aiState !== 'streaming' && range === 'day' && activeDayInfo?.polishPath && viewAi}
        <div class="qn-ai-doc">
          <div class="qn-ai-doc-head">
            <h3>{aiFileTitle(activeDayInfo.polishName ?? '') ?? activeDayInfo.polishName}</h3>
            <div class="qn-ai-actions">
              <button class="bottom-icon qn-generate qn-ai-icon" title={text.regeneratePolish} aria-label={text.regeneratePolish} onclick={() => void startAi('polish')}>
                <RotateCw size={13} />
              </button>
              <button class="bottom-icon qn-ai-icon" title={text.deleteAiVersion} aria-label={text.deleteAiVersion} onclick={confirmDeleteAi}>
                <Trash2 size={13} />
              </button>
              <button class="bottom-icon qn-ai-icon" title={text.showOriginal} aria-label={text.showOriginal} onclick={() => (viewAi = false)}>
                <Sparkles class="qn-ai-spark" size={13} strokeWidth={1.8} aria-hidden="true" />
                <span class="qn-ai-glyph" aria-hidden="true">原</span>
              </button>
            </div>
          </div>
          <div class="qn-ai-doc-body">
            <RichMarkdownEditor
              value={activeAiContent}
              activeFilePath={activeDayInfo.polishPath}
              imageData={quickNoteImageData}
              compact={true}
              editable={false}
            />
          </div>
        </div>
      {:else if aiState !== 'streaming' && range !== 'day' && activeSummary}
        <div class="qn-ai-doc">
          <div class="qn-ai-doc-head">
            <h3>{aiFileTitle(activeSummary.name) ?? activeSummary.name}</h3>
            <div class="qn-ai-actions">
              <button class="bottom-icon qn-generate qn-ai-icon" title={text.regenerateSummary} aria-label={text.regenerateSummary} onclick={() => void startAi('summary')}>
                <RotateCw size={13} />
              </button>
              <button class="bottom-icon qn-ai-icon" title={text.exportSummary} aria-label={text.exportSummary} onclick={exportSummary}>
                <FileDown size={14} />
              </button>
              <button class="bottom-icon qn-ai-icon" title={text.deleteAiVersion} aria-label={text.deleteAiVersion} onclick={confirmDeleteAiSummary}>
                <Trash2 size={13} />
              </button>
              <button class="bottom-icon qn-ai-icon" title={text.showOriginal} aria-label={text.showOriginal} onclick={() => (activeSummary = null)}>
                <Sparkles class="qn-ai-spark" size={13} strokeWidth={1.8} aria-hidden="true" />
                <span class="qn-ai-glyph" aria-hidden="true">原</span>
              </button>
            </div>
          </div>
          <div class="qn-ai-doc-body">
            <RichMarkdownEditor
              value={activeAiContent}
              activeFilePath={activeSummary.path}
              imageData={quickNoteImageData}
              compact={true}
              editable={false}
            />
          </div>
        </div>
      {/if}

      {#if aiState !== 'streaming' && !showingAiDocument}
        <div class="qn-grid">
          {#if flatItems.filter((item) => item.kind === 'entry').length === 0}
            <p class="qn-note">{text.noEntriesForRange}</p>
          {:else}
            {#each daysInRange as day (day.name)}
              <section class="qn-day-group" data-day={day.name}>
                <header class="qn-group">
                  <span class="qn-group-date">{formatGroupLabel(day.name)}</span>
                  <span class="qn-group-count">{countEntries(day)} {text.entries}</span>
                  <div class="qn-group-actions">
                    <button class="icon-button qn-group-delete" title={text.deleteDay} onclick={() => confirmDeleteDay(day)}>
                      <Trash2 size={12} />
                    </button>
                    {#if range === 'day' && day.polishPath}
                      <button class="icon-button qn-version-toggle" title={text.viewAiVersion} aria-label={text.viewAiVersion} onclick={() => (viewAi = true)}>
                        <Sparkles class="qn-ai-spark" size={13} strokeWidth={1.8} aria-hidden="true" />
                        <span class="qn-ai-glyph" aria-hidden="true">AI</span>
                      </button>
                    {/if}
                  </div>
                </header>
                <div class="qn-card-grid">
                  {#each displayEntries(day) as card (day.name + ':' + card.index)}
                    <article class="qn-card" data-day={day.name} data-index={card.index} data-anchor={entryAnchor(card.entry)}>
                      <header class="qn-card-head">
                        {#if card.entry.time}
                          <span class="qn-card-time"><Clock3 size={11} />{card.entry.time}</span>
                        {/if}
                        <span class="qn-card-head-meta">
                          {#if cardSaveState.get(cardKey(day.name, card.index)) === 'saving'}
                            <span class="qn-card-save-state" aria-live="polite">{text.saving}</span>
                          {:else if cardSaveState.get(cardKey(day.name, card.index)) === 'saved'}
                            <span class="qn-card-save-state qn-card-save-state-done" aria-live="polite"><Check size={11} />{text.saved}</span>
                          {/if}
                          <span class="qn-card-actions">
                            <button class="icon-button" title={text.deleteEntry} onclick={() => void deleteEntry(day, card.index)}>
                              <Trash2 size={11} />
                            </button>
                          </span>
                        </span>
                      </header>
                      <div class="qn-card-body">
                        <RichMarkdownEditor
                          value={card.entry.lines.join('\n')}
                          activeFilePath={`__topplan_quick_notes_card__/${day.name}/${card.index}`}
                          imageData={quickNoteImageData}
                          compact={true}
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
