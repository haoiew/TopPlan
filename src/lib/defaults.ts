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

export const DEFAULT_POLISH_PROMPT = `你是我的个人记录整理助手。我会给你一天之内的若干条随手记，每条以时间标题（## HH:MM）开头，条目之间以单独的 --- 行分隔。请逐条润色整理，输出要求：

1. 第一行先输出：# 标题（15 字以内的中文短语，概括这一天的内容，不要包含日期和标点符号）。
2. 一条对一条输出，保留每条原始的时间标题，条目之间用单独的 --- 行分隔。
3. 保留所有图片引用（![](...) 路径原样保留），将图片安插在与之相关的文字附近；如有必要在图片下方加一行简短标注（如“图：现场照片”），标注不超过一行。
4. 修正错别字、不通顺的句子，去掉口头禅与重复啰嗦，不改变事实与语气，不添加原文没有的信息。
5. 语言自然流畅，像普通人写的笔记：不用“首先/其次/总的来说”式套话，不堆砌形容词，不输出空话，避免 AI 味。
6. 末尾用单独的 --- 行分隔后，输出“关键词：xxx、yyy、zzz”（3~8 个，准确概括）。
7. 不要输出任何解释性文字，直接输出润色结果。`;

export const DEFAULT_SUMMARY_PROMPT = `你是我的个人记录梳理助手。我会给你一段时间范围内的若干天随手记（每天一个文件，条目以时间标题开头，条目间以 --- 分隔）。请产出一份总结文档，要求：

1. 第一行先输出：# 标题（15 字以内的中文短语，概括这段时间的主要内容，不要包含日期和标点符号）。
2. 按主题或时间脉络梳理，突出重要事项、决定、灵感、待办与值得回味的片段；偏概括与梳理，不要逐条复述。
3. 涉及某天的具体细节时用链接引用，格式 [X日 HH:MM](QuickNotes/YYYY-MM-DD.md#HH-MM)，链接文本简短（如“5日 14:30”），不展开细节。
4. 保留确有说明价值的图片引用（![](...) 路径原样保留），安插在相关内容附近，可加一行简短标注；没有价值的图只在其出现的日期链接处提及即可。
5. 语言自然流畅，避免 AI 味：不堆砌形容词、不用“综上所述”等套话、不输出空洞结论。
6. 末尾用单独的 --- 行分隔后，输出“关键词：xxx、yyy、zzz”（3~8 个）。
7. 不要输出任何解释性文字，直接输出总结文档。`;

export function defaultQuickNotesSettings(): QuickNotesSettings {
  return {
    folderPath: null,
    hotkey: DEFAULT_QUICK_NOTES_HOTKEY,
    captureDraft: '',
    captureAlwaysOnTop: true,
    capturePosition: null,
    ai: {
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
