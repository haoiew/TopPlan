<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { Pin, PinOff, Send, X } from '@lucide/svelte';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
  import QuickNoteTools, { type QuickNoteFormat } from './QuickNoteTools.svelte';
  import { appendEntry, appendQuickNoteFile } from './quickNotes';
  import { createPasteAwareCtrlEnterShortcut } from './quickNoteShortcuts';
  import {
    getSettings,
    emitQuickNotesChanged,
    hideWindow,
    isTauriRuntime,
    onSettingsChanged,
    readLocalImageDataUrl,
    saveQuickCaptureState,
    saveQuickNoteImage,
    selectImageFile,
    setAlwaysOnTop,
    startWindowDrag,
  } from './tauriClient';
  import type { AppSettings } from '../types';

  type QuickCaptureMock = {
    files: Map<string, string>;
  };

  export let settings: AppSettings;
  export let text: Record<string, string>;

  let editor: RichMarkdownEditor | null = null;
  let draft = settings.quickNotes.captureDraft ?? '';
  let alwaysOnTop = settings.quickNotes.captureAlwaysOnTop ?? true;
  let formatMenuOpen = false;
  let imageInputBusy = false;
  let submitting = false;
  let errorMessage = '';
  let userEditedDraft = false;
  let userEditedAlwaysOnTop = false;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPosition: { x: number; y: number } | null = null;
  let unlistenMoved: (() => void) | null = null;
  let unlistenFocus: (() => void) | null = null;
  let unlistenSettings: (() => void) | null = null;
  let imageData: Record<string, string> = {};
  let captureFocused = true;
  let hiding = false;

  const formats: Record<QuickNoteFormat, () => void> = {
    tag: () => editor?.insertText('#'),
    bullet: () => editor?.toggleBulletList(),
    number: () => editor?.toggleOrderedList(),
    task: () => editor?.toggleTaskList(),
    bold: () => editor?.toggleBold(),
    italic: () => editor?.toggleItalic(),
    strike: () => editor?.toggleStrike(),
    code: () => editor?.toggleCode(),
  };

  function getTestMock(): QuickCaptureMock | null {
    const testWindow = window as Window & { __TOPPLAN_TEST__?: { quickNotesMock?: QuickCaptureMock } };
    return testWindow.__TOPPLAN_TEST__?.quickNotesMock ?? null;
  }

  $: quickNotesRoot = settings.quickNotes.folderPath ?? (settings.workspaceRoot ? `${settings.workspaceRoot}/QuickNotes` : null);
  $: if (!userEditedDraft && settings.quickNotes.captureDraft !== draft) {
    draft = settings.quickNotes.captureDraft ?? '';
  }
  $: if (!userEditedAlwaysOnTop && settings.quickNotes.captureAlwaysOnTop !== alwaysOnTop) {
    alwaysOnTop = settings.quickNotes.captureAlwaysOnTop ?? true;
  }

  function setError(error: unknown): void {
    errorMessage = error instanceof Error ? error.message : String(error);
  }

  function schedulePersist(): void {
    if (!isTauriRuntime) {
      return;
    }
    if (persistTimer) {
      clearTimeout(persistTimer);
    }
    persistTimer = setTimeout(() => {
      persistTimer = null;
      const position = pendingPosition;
      pendingPosition = null;
      void saveQuickCaptureState(draft, alwaysOnTop, position).catch(setError);
    }, 220);
  }

  function updateDraft(value: string): void {
    userEditedDraft = true;
    draft = value;
    errorMessage = '';
    schedulePersist();
  }

  function updateAlwaysOnTop(next: boolean): void {
    userEditedAlwaysOnTop = true;
    alwaysOnTop = next;
    if (isTauriRuntime) {
      void setAlwaysOnTop(next).catch(setError);
      void saveQuickCaptureState(draft, next).catch(setError);
    }
  }

  function dateFileName(date = new Date()): string {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}.md`;
  }

  function joinPath(root: string, child: string): string {
    return `${root.replace(/[\\/]$/, '')}/${child.replace(/^[/\\]+/, '')}`;
  }

  async function submit(): Promise<void> {
    const value = draft.trim();
    if (!value || submitting) {
      return;
    }
    if (!settings.workspaceRoot || !quickNotesRoot) {
      errorMessage = text.selectDataFolder ?? '请先选择数据目录';
      return;
    }

    submitting = true;
    errorMessage = '';
    try {
      const fileName = dateFileName();
      const path = joinPath(quickNotesRoot, fileName);
      const mock = getTestMock();
      const now = new Date();
      if (mock) {
        mock.files.set(fileName, appendEntry(mock.files.get(fileName) ?? '', value, now));
      } else {
        await appendQuickNoteFile(path, value, now);
      }
      await emitQuickNotesChanged({ fileName, path }).catch(() => undefined);
      draft = '';
      if (isTauriRuntime) {
        await saveQuickCaptureState('', alwaysOnTop);
        await hideWindow();
      }
    } catch (error) {
      setError(error);
    } finally {
      submitting = false;
    }
  }

  const handleSubmitShortcut = createPasteAwareCtrlEnterShortcut(() => {
    void submit();
  }, () => editor?.insertNewline());

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      formatMenuOpen = false;
      void hideCapture();
      return;
    }
  }

  async function hideCapture(): Promise<void> {
    if (hiding || !isTauriRuntime) return;
    hiding = true;
    captureFocused = false;
    formatMenuOpen = false;
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    const position = pendingPosition;
    pendingPosition = null;
    try {
      await hideWindow();
      await saveQuickCaptureState(draft, alwaysOnTop, position);
    } catch (error) {
      setError(error);
    } finally {
      hiding = false;
    }
  }

  function extensionFromPath(path: string): string {
    const extension = path.split(/[\\/.]/).pop()?.toLowerCase() ?? 'png';
    return extension === 'jpeg' ? 'jpg' : extension;
  }

  function extensionFromMime(type: string, fallback = 'png'): string {
    if (type.includes('jpeg')) return 'jpg';
    if (type.includes('gif')) return 'gif';
    if (type.includes('webp')) return 'webp';
    if (type.includes('bmp')) return 'bmp';
    if (type.includes('png')) return 'png';
    return fallback;
  }

  function dataUrlToBytes(dataUrl: string): number[] {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) {
      return [];
    }
    const binary = atob(dataUrl.slice(comma + 1));
    return Array.from(binary, (character) => character.charCodeAt(0));
  }

  async function insertImageData(bytes: number[], extension: string, dataUrl: string): Promise<void> {
    if (!settings.workspaceRoot || !quickNotesRoot) {
      errorMessage = text.selectDataFolder ?? '请先选择数据目录';
      return;
    }
    const relative = getTestMock()
      ? 'QuickNotes/images/topplan-test.png'
      : await saveQuickNoteImage(settings.workspaceRoot, settings.quickNotes.folderPath, bytes, extension);
    imageData = { ...imageData, [relative]: dataUrl };
    editor?.insertImage(relative);
  }

  async function handlePasteImage(event: ClipboardEvent, insert?: (markdown: string) => void): Promise<boolean> {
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
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      const extension = extensionFromMime(file.type, extensionFromPath(file.name || 'png'));
      if (!settings.workspaceRoot || !quickNotesRoot) {
        errorMessage = text.selectDataFolder ?? '请先选择数据目录';
        return true;
      }
      const relative = getTestMock()
        ? 'QuickNotes/images/topplan-test.png'
        : await saveQuickNoteImage(settings.workspaceRoot, settings.quickNotes.folderPath, bytes, extension);
      imageData = { ...imageData, [relative]: dataUrl };
      if (insert) {
        insert(`![](${relative})`);
      } else {
        editor?.insertImage(relative);
      }
    } catch (error) {
      setError(error);
    }
    return true;
  }

  async function chooseImage(): Promise<void> {
    if (imageInputBusy || !isTauriRuntime) {
      return;
    }
    imageInputBusy = true;
    try {
      const path = await selectImageFile();
      if (!path || !settings.workspaceRoot || !quickNotesRoot) {
        return;
      }
      const dataUrl = await readLocalImageDataUrl(path);
      await insertImageData(dataUrlToBytes(dataUrl), extensionFromPath(path), dataUrl);
    } catch (error) {
      setError(error);
    } finally {
      imageInputBusy = false;
    }
  }

  function dragFromHeader(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button')) {
      return;
    }
    void startWindowDrag().catch(setError);
  }

  function schedulePositionPersist(position: { x: number; y: number }): void {
    pendingPosition = position;
    schedulePersist();
  }

  onMount(() => {
    if (isTauriRuntime) {
      void setAlwaysOnTop(alwaysOnTop).catch(setError);
      void onSettingsChanged(async () => {
        try {
          settings = await getSettings();
          if (!userEditedAlwaysOnTop) {
            alwaysOnTop = settings.quickNotes.captureAlwaysOnTop ?? alwaysOnTop;
          }
          if (!userEditedDraft && settings.quickNotes.captureDraft !== draft) {
            draft = settings.quickNotes.captureDraft ?? '';
          }
        } catch (error) {
          setError(error);
        }
      }).then((unlisten) => {
        unlistenSettings = unlisten;
      });

      const current = getCurrentWindow();
      void current.onFocusChanged(({ payload: focused }) => {
        const lostFocus = captureFocused && !focused;
        captureFocused = focused;
        if (lostFocus && !imageInputBusy && !submitting) void hideCapture();
      }).then((unlisten) => { unlistenFocus = unlisten; }).catch(setError);
      void current.onMoved(async ({ payload }) => {
        try {
          const scale = await current.scaleFactor();
          schedulePositionPersist({
            x: Math.round(payload.x / scale),
            y: Math.round(payload.y / scale),
          });
        } catch (error) {
          setError(error);
        }
      }).then((unlisten) => {
        unlistenMoved = unlisten;
      });
    }
    void tick().then(() => editor?.focus());
  });

  onDestroy(() => {
    if (persistTimer) {
      clearTimeout(persistTimer);
    }
    if (isTauriRuntime) {
      void saveQuickCaptureState(draft, alwaysOnTop, pendingPosition).catch(() => undefined);
    }
    unlistenMoved?.();
    unlistenFocus?.();
    unlistenSettings?.();
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<main class="quick-capture">
  <header class="quick-capture-header" role="toolbar" tabindex="-1" data-tauri-drag-region onpointerdown={dragFromHeader}>
    <h1 data-tauri-drag-region>随手记</h1>
    <div class="quick-capture-actions">
      <button
        class:active={alwaysOnTop}
        class="quick-capture-icon"
        title={alwaysOnTop ? '取消置顶' : '保持置顶'}
        aria-label={alwaysOnTop ? '取消置顶' : '保持置顶'}
        aria-pressed={alwaysOnTop}
        onclick={(event) => {
          event.stopPropagation();
          updateAlwaysOnTop(!alwaysOnTop);
        }}
      >
        {#if alwaysOnTop}<Pin size={18} />{:else}<PinOff size={18} />{/if}
      </button>
      <button class="quick-capture-icon" title="关闭" aria-label="关闭" onclick={() => void hideCapture()}>
        <X size={19} />
      </button>
    </div>
  </header>

  <section class="quick-capture-editor" aria-label="随手记输入区">
    <RichMarkdownEditor
      bind:this={editor}
      value={draft}
      activeFilePath="__topplan_quick_capture__"
      imageData={imageData}
      compact={true}
      quickNoteTasks
      onChange={updateDraft}
      onKeydown={handleSubmitShortcut}
      onPasteImage={handlePasteImage}
    />
    {#if !draft.trim()}
      <span class="quick-capture-placeholder">现在的想法是...</span>
    {/if}
  </section>

  {#if errorMessage}
    <div class="quick-capture-error" role="alert">{errorMessage}</div>
  {/if}

  <footer class="quick-capture-toolbar">
    <QuickNoteTools {text} bind:expanded={formatMenuOpen} groupId="quick-capture-formats"
      imageBusy={imageInputBusy} onImage={() => void chooseImage()} onFormat={(format) => formats[format]()} />
    <button class="quick-capture-send" title="发送" aria-label="发送" disabled={!draft.trim() || submitting} onclick={() => void submit()}>
      <Send size={25} fill="currentColor" strokeWidth={1.4} />
    </button>
  </footer>
</main>
