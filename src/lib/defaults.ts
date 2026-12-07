import polishPrompt from './prompts/quick-notes-polish.md?raw';
import summaryPrompt from './prompts/quick-notes-summary.md?raw';
import type { AppSettings, QuickNotesSettings } from '../types';

export const DEFAULT_FILE_NAME = 'TopPlan.md';
export const AUTOSAVE_DELAY_MS = 800;
export const DEFAULT_HOTKEY = 'Ctrl+Alt+Space';
export const DEFAULT_QUICK_NOTES_HOTKEY = 'Alt+N';
export const DEFAULT_AI_BASE_URL = 'https://api.xiaomimimo.com/v1';
export const DEFAULT_AI_MODEL = 'mimo-v2.5';
export const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const DEFAULT_MARKDOWN = `# TopPlan

## 今日计划
- [ ] 

## 被打断任务

## 临时记录
`;

export const DEFAULT_POLISH_PROMPT = polishPrompt.trim();
export const DEFAULT_SUMMARY_PROMPT = summaryPrompt.trim();

export function defaultQuickNotesSettings(): QuickNotesSettings {
  return {
    folderPath: null,
    hotkey: DEFAULT_QUICK_NOTES_HOTKEY,
    captureDraft: '',
    captureAlwaysOnTop: true,
    capturePosition: null,
    ai: {
      provider: 'opencode-go',
      goApiKey: '',
      goModel: '',
      baseUrl: DEFAULT_AI_BASE_URL,
      apiKey: '',
      model: DEFAULT_AI_MODEL,
      sendImages: true,
      maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
      polishPrompt: DEFAULT_POLISH_PROMPT,
      summaryPrompt: DEFAULT_SUMMARY_PROMPT,
      priceCacheHit: 0.02,
      priceCacheMiss: 1.0,
      priceOutput: 2.0,
    },
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  workspaceRoot: null,
  activeFilePath: null,
  window: {
    x: 0,
    y: 0,
    width: 420,
    height: 640,
    alwaysOnTop: true,
  },
  hotkey: DEFAULT_HOTKEY,
  autoStart: false,
  startupView: 'plan',
  dailyFile: {
    enabled: false,
    pattern: 'YYYY-MM-DD.md',
  },
  splitView: {
    leftFilePath: null,
  },
  miniNote: {
    opacity: 1,
    backgroundColor: '#ffffff',
  },
  quickNotes: defaultQuickNotesSettings(),
  theme: 'light',
  language: 'zh',
};

export function todayFileName(date = new Date()): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}.md`;
}
