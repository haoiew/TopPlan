<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { Bold, Hash, Image as ImageIcon, Italic, List, ListOrdered, Pin, PinOff, Send, Strikethrough, Type, X, Code } from '@lucide/svelte';
  import RichMarkdownEditor from './RichMarkdownEditor.svelte';
  import { appendEntry } from './quickNotes';
  import { createPasteAwareCtrlEnterShortcut } from './quickNoteShortcuts';
  import {
    getSettings,
    emitQuickNotesChanged,
    hideWindow,
    isTauriRuntime,
    onSettingsChanged,
    readLocalImageDataUrl,
    readMarkdownFile,
    saveQuickCaptureState,
    saveQuickNoteImage,
    selectImageFile,
    setAlwaysOnTop,
    startWindowDrag,
    writeMarkdownFile,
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
  let unlistenSettings: (() => void) | null = null;
  let imageData: Record<string, string> = {};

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
      let existing = mock?.files.get(fileName) ?? '';
      if (!mock) {
        try {
          existing = await readMarkdownFile(path);
        } catch {
          existing = '';
        }
      }
      const next = appendEntry(existing, value, new Date());
      if (mock) {
        mock.files.set(fileName, next);
      } else {
        await writeMarkdownFile(path, next);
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
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (isTauriRuntime) {
      const position = pendingPosition;
      pendingPosition = null;
      await saveQuickCaptureState(draft, alwaysOnTop, position);
    }
    if (isTauriRuntime) {
      await hideWindow();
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

  function toggleFormatMenu(event: MouseEvent): void {
    event.stopPropagation();
    formatMenuOpen = !formatMenuOpen;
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
    unlistenSettings?.();
  });
</script>

<svelte:window onkeydown={handleKeydown} onclick={() => (formatMenuOpen = false)} />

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

  {#if formatMenuOpen}
    <div class="quick-capture-format-menu" role="menu" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => event.stopPropagation()}>
      <button title="粗体" aria-label="粗体" onclick={() => { editor?.toggleBold(); formatMenuOpen = false; }}><Bold size={16} /></button>
      <button title="斜体" aria-label="斜体" onclick={() => { editor?.toggleItalic(); formatMenuOpen = false; }}><Italic size={16} /></button>
      <button title="删除线" aria-label="删除线" onclick={() => { editor?.toggleStrike(); formatMenuOpen = false; }}><Strikethrough size={16} /></button>
      <button title="行内代码" aria-label="行内代码" onclick={() => { editor?.toggleCode(); formatMenuOpen = false; }}><Code size={16} /></button>
    </div>
  {/if}

  <footer class="quick-capture-toolbar">
    <button class="quick-capture-tool" title="插入标签" aria-label="插入标签" onclick={() => editor?.insertText('#')}><Hash size={27} strokeWidth={1.55} /></button>
    <button class="quick-capture-tool" title="插入图片" aria-label="插入图片" disabled={imageInputBusy} onclick={() => void chooseImage()}><ImageIcon size={23} strokeWidth={1.65} /></button>
    <span class="quick-capture-divider" aria-hidden="true"></span>
    <button class:active={formatMenuOpen} class="quick-capture-tool" title="文字格式" aria-label="文字格式" aria-expanded={formatMenuOpen} onclick={toggleFormatMenu}><Type size={25} strokeWidth={1.55} /></button>
    <button class="quick-capture-tool" title="无序列表" aria-label="无序列表" onclick={() => editor?.toggleBulletList()}><List size={25} strokeWidth={1.55} /></button>
    <button class="quick-capture-tool" title="有序列表" aria-label="有序列表" onclick={() => editor?.toggleOrderedList()}><ListOrdered size={25} strokeWidth={1.55} /></button>
    <button class="quick-capture-send" title="发送" aria-label="发送" disabled={!draft.trim() || submitting} onclick={() => void submit()}>
      <Send size={25} fill="currentColor" strokeWidth={1.4} />
    </button>
  </footer>
</main>
