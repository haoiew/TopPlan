<script lang="ts">
  import { onMount, tick } from 'svelte';
  import SettingsPage from './SettingsPage.svelte';
  import { DEFAULT_SETTINGS } from './defaults';
  import { TEXT } from './i18n';
  import { normalizeColor } from './colorUtils';
  import {
    broadcastMiniNoteSettings,
    closeWindow,
    configureAutostart,
    getSettings,
    isTauriRuntime,
    mergeSettings,
    minimizeWindow,
    onSettingsChanged,
    onWorkspaceChangeResult,
    requestWorkspaceChange,
    saveSettings,
    selectWorkspaceDir,
    showWindow,
  } from './tauriClient';
  import type { SettingsPatch } from '../types';

  let settings = structuredClone(DEFAULT_SETTINGS);
  let error = '';
  let ready = !isTauriRuntime;
  let unlisten: (() => void) | undefined;
  let unlistenWorkspace: (() => void) | undefined;
  let workspacePending = false;
  $: text = TEXT[settings.language] ?? TEXT.zh;
  $: document.documentElement.dataset.theme = settings.theme;
  $: document.documentElement.lang = settings.language === 'zh' ? 'zh-CN' : 'en';

  function showError(reason: unknown): void {
    error = reason instanceof Error ? reason.message : String(reason);
  }

  async function update(patch: SettingsPatch): Promise<void> {
    error = '';
    settings = mergeSettings(settings, patch);
    if (isTauriRuntime) {
      try {
        await saveSettings(patch);
        if (patch.miniNote) await broadcastMiniNoteSettings(settings.miniNote);
      } catch (reason) {
        showError(reason);
      }
    }
  }

  async function chooseFolder(workspace: boolean): Promise<void> {
    try {
      const selected = await selectWorkspaceDir();
      if (!selected) return;
      if (workspace) await applyWorkspace(selected);
      else await update({ quickNotes: { folderPath: selected } });
    } catch (reason) {
      showError(reason);
    }
  }

  async function applyWorkspace(root: string): Promise<void> {
    if (workspacePending || !root.trim()) return;
    workspacePending = true;
    error = '';
    try {
      if (!isTauriRuntime) throw new Error(text.desktopOnly);
      await requestWorkspaceChange(root);
    } catch (reason) {
      workspacePending = false;
      showError(reason);
    }
  }

  async function toggleAutostart(): Promise<void> {
    try {
      const enabled = await configureAutostart(!settings.autoStart);
      await update({ autoStart: enabled });
    } catch (reason) {
      showError(reason);
    }
  }

  onMount(() => {
    if (!isTauriRuntime) return;
    void (async () => {
      try {
        unlisten = await onSettingsChanged(patch => { settings = mergeSettings(settings, patch); });
        unlistenWorkspace = await onWorkspaceChangeResult(reason => {
          workspacePending = false;
          if (reason) showError(reason);
        });
        settings = await getSettings();
        ready = true;
      } catch (reason) {
        showError(reason);
      } finally {
        await tick();
        await showWindow();
      }
    })().catch(showError);
    return () => {
      unlisten?.();
      unlistenWorkspace?.();
    };
  });
</script>

<SettingsPage
  {settings}
  {text}
  {error}
  {ready}
  {workspacePending}
  onClose={() => { if (isTauriRuntime) void closeWindow().catch(showError); else window.close(); }}
  onMinimize={() => { if (isTauriRuntime) void minimizeWindow().catch(showError); }}
  onUpdate={update}
  chooseWorkspace={() => void chooseFolder(true)}
  {applyWorkspace}
  toggleDailyFile={() => void update({ dailyFile: { enabled: !settings.dailyFile.enabled } })}
  {toggleAutostart}
  setMiniOpacity={(value) => void update({ miniNote: { opacity: Number(value) / 100 } })}
  setMiniBackgroundColor={(color) => void update({ miniNote: { backgroundColor: normalizeColor(color) } })}
  chooseQuickNotesFolder={() => void chooseFolder(false)}
/>
