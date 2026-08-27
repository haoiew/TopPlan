export type ThemeMode = 'system' | 'light' | 'dark';
export type LanguageMode = 'zh' | 'en';
export type ViewMode = 'edit' | 'preview' | 'split';
export type ImageStatus = 'ok' | 'missing' | 'external';

export interface AppSettings {
  workspaceRoot: string | null;
  activeFilePath: string | null;
  window: {
    x: number;
    y: number;
    width: number;
    height: number;
    alwaysOnTop: boolean;
  };
  hotkey: string;
  autoStart: boolean;
  dailyFile: {
    enabled: boolean;
    pattern: 'YYYY-MM-DD.md';
  };
  splitView: {
    leftFilePath: string | null;
  };
  miniNote: {
    opacity: number;
    backgroundColor: string;
  };
  quickNotes: QuickNotesSettings;
  theme: ThemeMode;
  language: LanguageMode;
}

export interface QuickNotesSettings {
  /** 随手记根目录；null 表示 <workspaceRoot>/QuickNotes */
  folderPath: string | null;
  /** 全局快捷键：呼出随手记快速记录窗（默认 Alt+N） */
  hotkey: string;
  /** 快速记录窗中尚未提交的内容 */
  captureDraft: string;
  /** 快速记录窗是否保持置顶 */
  captureAlwaysOnTop: boolean;
  /** 快速记录窗上次拖动后的位置（逻辑像素） */
  capturePosition: { x: number; y: number } | null;
  ai: {
    /** OpenAI 兼容 API base URL（默认 https://api.xiaomimimo.com/v1） */
    baseUrl: string;
    apiKey: string;
    model: string;
    /** 是否将图片以 base64 发送给模型 */
    sendImages: boolean;
    /** 发送图片的大小上限（字节），超过则仅保留引用 */
    maxImageBytes: number;
    polishPrompt: string;
    summaryPrompt: string;
    /** 资费参数（¥/1M tokens），用于本地费用估算 */
    priceCacheHit: number;
    priceCacheMiss: number;
    priceOutput: number;
  };
}

export interface PlanFile {
  path: string;
  name: string;
  modifiedAt: string;
  size: number;
  isActive: boolean;
}

export interface ImageReference {
  sourceFile: string;
  line: number;
  rawPath: string;
  resolvedPath: string | null;
  status: ImageStatus;
  dataUrl?: string;
}

export interface WorkspaceSnapshot {
  files: PlanFile[];
  content: string;
  images: ImageReference[];
}
