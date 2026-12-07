import { invoke } from '@tauri-apps/api/core';
import { emit, emitTo, listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { register, unregister, type ShortcutEvent } from '@tauri-apps/plugin-global-shortcut';
import { getCurrentWindow, LogicalSize, type PhysicalPosition, type PhysicalSize } from '@tauri-apps/api/window';
import type { AiProvider, AppSettings, ImageReference, PlanFile, SettingsPatch } from '../types';

export type ResizeDirection = 'East' | 'North' | 'NorthEast' | 'NorthWest' | 'South' | 'SouthEast' | 'SouthWest' | 'West';
export type WindowFrame = {
  position: PhysicalPosition;
  size: PhysicalSize;
};
export type MiniNoteContentUpdate = {
  sourceLabel: string;
  path: string;
  content: string;
};

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export const isTauriRuntime = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

function requireTauri(): void {
  if (!isTauriRuntime) {
    throw new Error('TopPlan desktop APIs are available when the app runs through Tauri.');
  }
}

export async function getSettings(): Promise<AppSettings> {
  requireTauri();
  return invoke<AppSettings>('get_settings');
}

export function mergeSettings(settings: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    ...settings,
    ...patch,
    window: { ...settings.window, ...patch.window },
    dailyFile: { ...settings.dailyFile, ...patch.dailyFile },
    miniNote: { ...settings.miniNote, ...patch.miniNote },
    quickNotes: {
      ...settings.quickNotes,
      ...patch.quickNotes,
      ai: { ...settings.quickNotes.ai, ...patch.quickNotes?.ai },
    },
  };
}

let settingsWrites = Promise.resolve();

export async function saveSettings(patch: SettingsPatch): Promise<void> {
  requireTauri();
  const write = settingsWrites.then(() => invoke<void>('save_settings_patch', { patch }));
  settingsWrites = write.catch(() => {});
  return write;
}

export async function saveQuickCaptureState(
  draft: string,
  alwaysOnTop: boolean,
  position: { x: number; y: number } | null = null,
): Promise<void> {
  requireTauri();
  await invoke('save_quick_capture_state', { draft, alwaysOnTop, position });
}

export async function selectWorkspaceDir(): Promise<string | null> {
  requireTauri();
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Select TopPlan data folder',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function selectImageFile(): Promise<string | null> {
  requireTauri();
  const selected = await open({
    directory: false,
    multiple: false,
    title: '选择图片',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function listMarkdownFiles(workspaceRoot: string, activeFilePath: string | null): Promise<PlanFile[]> {
  requireTauri();
  return invoke<PlanFile[]>('list_markdown_files', { workspaceRoot, activeFilePath });
}

export async function createMarkdownFile(workspaceRoot: string, name: string, content: string): Promise<PlanFile> {
  requireTauri();
  return invoke<PlanFile>('create_markdown_file', { workspaceRoot, name, content });
}

export async function renameMarkdownFile(path: string, newName: string): Promise<PlanFile> {
  requireTauri();
  return invoke<PlanFile>('rename_markdown_file', { path, newName });
}

export async function readMarkdownFile(path: string): Promise<string> {
  requireTauri();
  return invoke<string>('read_markdown_file', { path });
}

export async function readMarkdownFileIfExists(path: string): Promise<string | null> {
  requireTauri();
  return invoke<string | null>('read_markdown_file_if_exists', { path });
}

export async function writeMarkdownFile(path: string, content: string, expected?: string): Promise<void> {
  if (!(await tryWriteMarkdownFile(path, content, expected))) {
    throw new Error('Markdown file changed on disk: ' + path);
  }
}

export async function tryWriteMarkdownFile(path: string, content: string, expected?: string): Promise<boolean> {
  requireTauri();
  return invoke<boolean>('write_markdown_file', { path, content, expected });
}

export async function scanImageReferences(workspaceRoot: string): Promise<ImageReference[]> {
  requireTauri();
  return invoke<ImageReference[]>('scan_image_references', { workspaceRoot });
}

export async function readLocalImageDataUrl(path: string): Promise<string> {
  requireTauri();
  return invoke<string>('read_local_image_data_url', { path });
}

export async function resolveLocalAsset(path: string): Promise<string | null> {
  requireTauri();
  return invoke<string | null>('resolve_local_asset', { path });
}

export async function setAlwaysOnTop(alwaysOnTop: boolean): Promise<void> {
  requireTauri();
  await getCurrentWindow().setAlwaysOnTop(alwaysOnTop);
}

export async function setWindowShadow(enabled: boolean): Promise<void> {
  requireTauri();
  await getCurrentWindow().setShadow(enabled);
}

export async function hideWindow(): Promise<void> {
  requireTauri();
  await getCurrentWindow().hide();
}

export async function showWindow(): Promise<void> {
  requireTauri();
  const window = getCurrentWindow();
  await window.show();
  await window.setFocus();
}

export async function closeWindow(): Promise<void> {
  requireTauri();
  await getCurrentWindow().close();
}

export async function minimizeWindow(): Promise<void> {
  requireTauri();
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  requireTauri();
  await getCurrentWindow().toggleMaximize();
}

export async function startWindowDrag(): Promise<void> {
  requireTauri();
  await getCurrentWindow().startDragging();
}

export async function startWindowResize(direction: ResizeDirection): Promise<void> {
  requireTauri();
  await getCurrentWindow().startResizeDragging(direction);
}

export async function getWindowInnerSize(): Promise<PhysicalSize> {
  requireTauri();
  return getCurrentWindow().innerSize();
}

export async function getWindowFrame(): Promise<WindowFrame> {
  requireTauri();
  const window = getCurrentWindow();
  const [position, size] = await Promise.all([window.outerPosition(), window.outerSize()]);
  return { position, size };
}

export async function setWindowFrame(frame: WindowFrame): Promise<void> {
  requireTauri();
  const window = getCurrentWindow();
  await window.setSize(frame.size);
  await window.setPosition(frame.position);
}

export async function setWindowInnerSize(width: number, height: number): Promise<void> {
  requireTauri();
  await getCurrentWindow().setSize(new LogicalSize(width, height));
}

export async function setWindowSizeLimits(minWidth?: number, minHeight?: number, maxWidth?: number, maxHeight?: number): Promise<void> {
  requireTauri();
  const window = getCurrentWindow();
  await window.setMinSize(minWidth && minHeight ? new LogicalSize(minWidth, minHeight) : null);
  await window.setMaxSize(maxWidth && maxHeight ? new LogicalSize(maxWidth, maxHeight) : null);
}

export async function toggleAppWindows(): Promise<void> {
  requireTauri();
  await invoke('toggle_app_windows');
}

export async function openMiniNoteWindow(path: string): Promise<void> {
  requireTauri();
  await invoke('open_mini_note_window', { path });
}

export async function openMiniNotePair(paths: [string, string]): Promise<void> {
  requireTauri();
  await invoke('open_mini_note_pair', { paths });
}

export async function setMainSplitOpen(open: boolean): Promise<void> {
  requireTauri();
  await invoke('set_main_split_open', { open });
}

export async function openSettingsWindow(): Promise<void> {
  if (isTauriRuntime) {
    await invoke('open_settings_window');
  } else {
    window.open('?topplanMode=settings', 'topplan-settings', 'popup,width=720,height=540');
  }
}

export async function requestWorkspaceChange(root: string): Promise<void> {
  await emitTo('main', 'settings-workspace-requested', root);
}

export function onWorkspaceChangeRequested(callback: (root: string) => void): Promise<() => void> {
  return listen<string>('settings-workspace-requested', ({ payload }) => callback(payload));
}

export function validateWorkspaceDirectory(root: string): Promise<string> {
  return invoke('validate_workspace_directory', { root });
}

export async function reportWorkspaceChange(error: string | null): Promise<void> {
  await emitTo('settings', 'settings-workspace-result', error);
}

export function onWorkspaceChangeResult(callback: (error: string | null) => void): Promise<() => void> {
  return listen<string | null>('settings-workspace-result', ({ payload }) => callback(payload));
}

export function currentWindowLabel(): string {
  requireTauri();
  return getCurrentWindow().label;
}

export async function setMiniNoteClickThrough(parentLabel: string, enabled: boolean): Promise<void> {
  requireTauri();
  await invoke('set_mini_note_click_through', { parentLabel, enabled });
}

export async function getMiniNoteClickThroughState(): Promise<boolean> {
  requireTauri();
  return invoke<boolean>('get_mini_note_click_through_state');
}

export async function onMiniNoteClickThroughChanged(callback: (enabled: boolean) => void): Promise<() => void> {
  requireTauri();
  return listen<boolean>('mini-note-click-through-changed', (event) => callback(event.payload));
}

export async function openFileInMain(path: string): Promise<void> {
  requireTauri();
  await invoke('open_file_in_main', { path });
}

export async function onOpenFileInMain(callback: (path: string) => void | Promise<void>): Promise<() => void> {
  requireTauri();
  return listen<string>('open-file-in-main', (event) => {
    void callback(event.payload);
  });
}

export async function broadcastMiniNoteSettings(miniNote: AppSettings['miniNote']): Promise<void> {
  requireTauri();
  await emit('mini-note-settings-changed', miniNote);
}

export async function onMiniNoteSettingsChanged(callback: (miniNote: AppSettings['miniNote']) => void | Promise<void>): Promise<() => void> {
  requireTauri();
  return listen<AppSettings['miniNote']>('mini-note-settings-changed', (event) => {
    void callback(event.payload);
  });
}

export async function broadcastMiniNoteContent(path: string, content: string): Promise<void> {
  requireTauri();
  await emit('mini-note-content-changed', {
    sourceLabel: getCurrentWindow().label,
    path,
    content,
  } satisfies MiniNoteContentUpdate);
}

export async function onMiniNoteContentChanged(callback: (payload: MiniNoteContentUpdate) => void | Promise<void>): Promise<() => void> {
  requireTauri();
  return listen<MiniNoteContentUpdate>('mini-note-content-changed', (event) => {
    if (event.payload.sourceLabel === getCurrentWindow().label) {
      return;
    }
    void callback(event.payload);
  });
}

export async function savePastedImage(activeFilePath: string, bytes: number[], extension: string): Promise<string> {
  requireTauri();
  return invoke<string>('save_pasted_image', { activeFilePath, bytes, extension });
}

export interface QuickNoteDayInfo {
  path: string;
  name: string;
  modifiedAtMs: number;
  polishPath: string | null;
  polishName: string | null;
  polishModifiedAtMs: number | null;
}

export interface QuickNoteSummaryInfo {
  path: string;
  name: string;
  modifiedAtMs: number;
  rangeKey: string;
}

export interface QuickNotesSnapshot {
  days: QuickNoteDayInfo[];
  summaries: QuickNoteSummaryInfo[];
}

export type QuickNotesChangedPayload = {
  fileName: string;
  path: string;
};

export async function saveQuickNoteImage(workspaceRoot: string, folderPath: string | null, bytes: number[], extension: string): Promise<string> {
  requireTauri();
  return invoke<string>('save_quick_note_image', { workspaceRoot, folderPath, bytes, extension });
}

export async function listQuickNoteDays(workspaceRoot: string, folderPath: string | null): Promise<QuickNotesSnapshot> {
  requireTauri();
  return invoke<QuickNotesSnapshot>('list_quick_note_days', { workspaceRoot, folderPath });
}

export async function deleteQuickNoteFile(path: string): Promise<void> {
  requireTauri();
  await invoke('delete_quick_note_file', { path });
}

export async function deleteQuickNoteAiVersions(
  workspaceRoot: string,
  folderPath: string | null,
  kind: 'polish' | 'summary',
  rangeKey: string,
  keepName?: string,
): Promise<void> {
  requireTauri();
  await invoke('delete_quick_note_ai_versions', { workspaceRoot, folderPath, kind, rangeKey, keepName });
}

export async function emitQuickNotesChanged(payload: QuickNotesChangedPayload): Promise<void> {
  if (isTauriRuntime) {
    await emit('quick-notes-changed', payload);
    return;
  }
  window.dispatchEvent(new CustomEvent<QuickNotesChangedPayload>('quick-notes-changed', { detail: payload }));
}

export async function onQuickNotesChanged(callback: (payload: QuickNotesChangedPayload) => void | Promise<void>): Promise<() => void> {
  if (isTauriRuntime) {
    return listen<QuickNotesChangedPayload>('quick-notes-changed', (event) => void callback(event.payload));
  }
  const handler = (event: Event): void => {
    const payload = (event as CustomEvent<QuickNotesChangedPayload>).detail;
    if (payload) {
      void callback(payload);
    }
  };
  window.addEventListener('quick-notes-changed', handler);
  return () => window.removeEventListener('quick-notes-changed', handler);
}

export async function configureAutostart(enabled: boolean): Promise<boolean> {
  requireTauri();
  if (enabled) {
    await enable();
  } else {
    await disable();
  }
  return isEnabled();
}

export async function configureGlobalHotkey(hotkey: string, callback: (event: ShortcutEvent) => void): Promise<void> {
  requireTauri();
  try {
    await register(hotkey, callback);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.toLowerCase().includes('already registered')) {
      throw error;
    }
  }
}

export async function unregisterGlobalHotkey(hotkey: string): Promise<void> {
  requireTauri();
  await unregister(hotkey);
}

export async function showMainWindow(): Promise<void> {
  requireTauri();
  await invoke('show_main_window');
}

export async function openQuickCaptureWindow(): Promise<void> {
  requireTauri();
  await invoke('open_quick_capture_window');
}

export type AiMessageContent = string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: AiMessageContent;
}

export interface AiGenerateRequest {
  generationId: string;
  provider: AiProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: AiMessage[];
  maxCompletionTokens?: number;
  temperature?: number;
  thinking?: boolean;
}

export interface OpenCodeGoModel {
  id: string;
  name: string;
  free: boolean;
  reasoningEffort: string | null;
}

export function listOpenCodeGoModels(apiKey: string): Promise<OpenCodeGoModel[]> {
  requireTauri();
  return invoke('list_opencode_go_models', { apiKey });
}

export interface AiUsageRecord {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  estimatedCost: number;
}

export interface AiUsageSummary {
  month: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  estimatedCost: number;
}

export async function callAiStream(request: AiGenerateRequest): Promise<void> {
  requireTauri();
  await invoke('call_ai_stream', { request });
}

export async function cancelAiGeneration(generationId: string): Promise<void> {
  requireTauri();
  await invoke('cancel_ai_generation', { generationId });
}

export async function onAiChunk(callback: (payload: { generationId: string; text: string }) => void): Promise<() => void> {
  requireTauri();
  return listen<{ generationId: string; text: string }>('ai-chunk', (event) => callback(event.payload));
}

export async function onAiThinking(callback: (payload: { generationId: string; text: string }) => void): Promise<() => void> {
  requireTauri();
  return listen<{ generationId: string; text: string }>('ai-thinking', (event) => callback(event.payload));
}

export async function onAiDone(
  callback: (payload: { generationId: string; usage: AiUsageRecord | null; content?: string }) => void,
): Promise<() => void> {
  requireTauri();
  return listen<{ generationId: string; usage: AiUsageRecord | null; content?: string }>('ai-done', (event) => callback(event.payload));
}

export async function onAiError(callback: (payload: { generationId: string; message: string }) => void): Promise<() => void> {
  requireTauri();
  return listen<{ generationId: string; message: string }>('ai-error', (event) => callback(event.payload));
}

export async function testAiConnection(baseUrl: string, apiKey: string, model: string): Promise<{
  ok: boolean;
  latencyMs: number;
  models?: string[];
  error?: string;
}> {
  requireTauri();
  return invoke('test_ai_connection', { baseUrl, apiKey, model });
}

export async function getAiUsage(): Promise<AiUsageSummary> {
  requireTauri();
  return invoke<AiUsageSummary>('get_ai_usage');
}

export async function openExternalUrl(url: string): Promise<void> {
  requireTauri();
  await invoke('open_external_url', { url });
}

export async function onQuickNotesShortcut(callback: () => void): Promise<() => void> {
  requireTauri();
  return listen('quick-notes-shortcut', () => callback());
}

export async function onSettingsChanged(callback: (patch: SettingsPatch) => void): Promise<() => void> {
  requireTauri();
  return listen<SettingsPatch>('settings-changed', ({ payload }) => callback(payload));
}
