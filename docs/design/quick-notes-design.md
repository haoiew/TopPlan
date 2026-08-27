# 随手记（Quick Notes）功能设计定稿

> 状态：已确认并实施（grilling 三轮问答后收敛的设计定稿，用户确认后按 M1-M4 里程碑完成）。
> 相关调研：docs/research/mimo-api-factsheet.md（MiMo API 事实清单）。

## 1. 目标与范围

新增"随手记"功能：本地 Markdown 的零碎想法收集、浏览与 AI 整理。

- 输入：文字 + 粘贴/拖入图片，Markdown 格式
- 存储：工作区 QuickNotes/ 子目录（可配置），每天一个 YYYY-MM-DD.md，图片平铺于 QuickNotes/images/
- 浏览：天/周/月范围、按天分组、JS 瀑布流、模块化卡片、搜索
- AI：OpenAI 兼容接口（默认 MiMo mimo-v2.5，可自定义 base URL/key），按天润色 + 天/周/月总结
- 导出：AI 总结导出为工作区根目录正式 Markdown 文件
- 不引入数据库/云同步；Markdown 仍是唯一长期数据源

## 2. 已确认决策汇总

| # | 决策 | 结论 |
|---|---|---|
| Q1 | 存储位置 | 默认 <工作区>/QuickNotes/，设置中可改路径 |
| Q2 | 命名 | 每日 QuickNotes/YYYY-MM-DD.md；图片 QuickNotes/images/topplan-<epoch>.<ext> 平铺 |
| Q3 | 条目结构 | 每条以 ## HH:MM 开头，--- 单行分隔；正文中单独成行的 --- 保存时转义为 - - - |
| Q4 | 编辑 | 点击卡片就地编辑，保存重写该条目 |
| Q5 | 布局 | 天视图倒序（最新在前）；周/月按天分组、组内组间倒序；保持时间顺序的 JS 瀑布流 |
| Q6 | 入口 | 主窗口顶级视图（顶栏"编辑 / 随手记"分段切换）+ 全局快捷键 Alt+N 呼出独立快速记录窗 |
| Q7 | Key 存储 | 明文 settings.json，设置中显示/隐藏/清除 |
| Q8 | 关键词 | AI 输出末尾 --- + 关键词：xxx、yyy；视图内搜索框匹配关键词与全文、高亮定位 |
| Q9 | 版本 | 原始 + AI 双版本并存，UI 切换显示；删 AI 不影响原版；删原版连 AI 版一起删；再次生成需先删 AI 版 |
| Q10 | 导出 | 工作区根目录独立文件，命名 ai提炼的精炼总结版：<标题> - 20250101(.md) / - 20250101_0201 |
| Q11 | 顶栏 | 方案 A 变体：分段切换入顶栏左侧；刷新/设置移底栏；便签按钮留顶栏 |
| Q12 | 快捷键 | 全局，默认 Alt+N：呼出独立快速记录窗；已打开时只置前聚焦；设置中可改 |
| Q13 | 润色粒度 | 按天整体润色；单条卡片仅提供"查看该条 AI 版本"切换；润色版保留图片引用并加简短标注 |
| Q14 | AI 版文件名 | 实际文件名 = ai提炼的精炼版：<标题> - 20250101.md（标题 ≤15 字，清洗非法字符）；UI 显示同名 |
| Q15 | 图片发送 | 默认发送给模型（mimo-v2.5 多模态）；设置可关、可改单图大小阈值；超限/非支持格式降级为仅保留引用 |
| Q16 | 生成体验 | SSE 流式输出；可取消（取消不保存）；失败显示错误 + 重试 |
| Q17 | 范围语义 | 自然周（周一起）/自然月 |
| Q18 | 文件列表 | QuickNotes/（含 ai/、images/）排除出主编辑器文件列表；导出文件可见 |
| Q19 | 一致性 | 原版修改/单条删除 → 对应 AI 版低调"已过时"标记，可一键重新生成 |
| Q20 | 设置 UI | 独立二级设置页 + 5 标签页；测试连接按钮；本月用量与费用估算（本地累计） |
| Q21 | 标题变化 | 重新生成后标题变化 → 文件名跟随变化（旧文件删除） |
| Q22 | 总结版图片 | 全量保留引用，偏梳理概括；具体细节用链接跳转到对应每日卡片 |
| Q23 | 导出重名 | 弹确认框：覆盖 or 追加序号（(2) 后缀） |
| Q24 | 标签页 | 通用 / 编辑器 / 便签 / 随手记 / AI |

## 3. 数据模型与文件结构

### 3.1 目录树

    <工作区>/
    ├── QuickNotes/                  # 随手记根（路径可配置）
    │   ├── 2025-01-13.md            # 每日文件（条目结构见 3.2）
    │   ├── images/                  # 图片平铺，topplan-<epoch>.<ext>
    │   └── ai/                      # AI 生成文件
    │       ├── ai提炼的精炼版：会议记录 - 20250113.md        # 按天润色版
    │       └── ai提炼的精炼总结版：本周要点 - 20250106_0112.md # 周/月总结版
    └── ai提炼的精炼总结版：本周要点 - 20250106_0112.md      # 导出（工作区根目录）

### 3.2 每日文件条目结构

    ## 14:30
    第一条内容，支持 **markdown**、`代码`、任务 `- [ ] 待办` 等。
    
    ![](QuickNotes/images/topplan-1730000000000.png)
    
    - - -        ← 用户正文中单独成行的 --- 被转义，避免误切
    
    ## 15:02
    第二条内容…

- 条目分隔符：单独成行的 ---（两侧无其他字符）
- 保存管线转义：条目正文内单独成行的 --- → - - -（解析时不会被切分；展示按原文）
- 时间标题 ## HH:MM：条目第一行；缺失时按顺序编号（兼容手工编辑）
- 图片引用统一写相对工作区根的路径 QuickNotes/images/xxx.png

### 3.3 AI 版文件

- 润色版（按天）：内容 = 逐条润色结果（保留 ## HH:MM 时间标题与 --- 分隔、图片引用安插在相关内容附近并可加一行简短标注）+ 末尾 --- + 关键词：xxx、yyy（3~8 个）
- 总结版（周/月）：内容 = 结构化梳理（偏概括，不逐条复述）；涉及具体细节用链接 [5日 14:30](QuickNotes/2025-01-05.md#14-30)；保留有说明价值的图片引用 + 简短标注；末尾 --- + 关键词
- 两类文件**不含** # 标题 行（文件名即标题）；AI 输出第一行 # 标题（≤15 字）由程序解析用于命名并剔除
- 锚点：## 14:30 → #14-30（markdown 惯例）；应用内渲染拦截 QuickNotes/YYYY-MM-DD.md#... 链接 → 切换到对应日期视图并高亮条目

### 3.4 关联与删除语义

- 关联键：日期后缀 - 20250101 / - 20250101_0201（文件名匹配）
- 删除原版整日文件 → 同时删除对应润色版；删除润色版 → 原版不受影响
- 原版任意修改/单条删除 → 对应润色版、以及覆盖该日的周/月总结版标记"已过时"（低调小徽标）；重新生成后清除标记
- 周/月总结版无"原版"，删除后重新生成即可

## 4. 前端架构

### 4.1 视图与布局调整（App.svelte）

- 新增状态 mainView: "editor" | "quickNotes"
- 顶栏（header.titlebar）：identity 区不变；其后插入分段切换"编辑 | 随手记"；window-actions 保留 便签/置顶/最小化/最大化/隐藏（5 个）
- 底栏（footer.bottom-bar）左侧新增 刷新图片、设置 两按钮（4 → 6 个）；设置按钮改为打开设置页
- 编辑视图（现状）与随手记视图（新增 QuickNotesView.svelte）为 {#if} 互斥分支

### 4.2 随手记视图（QuickNotesView.svelte）

    ┌────────────────────────────────────────┐
    │ [天|周|月] ◀ ▶ 今天        🔍 搜索…     │  ← 范围导航 + 搜索
    ├────────────────────────────────────────┤
    │ 输入区（Markdown 文本域 + 粘贴图片 + 记一条）│  ← 天视图显示；快捷键直达
    │ AI 操作区：生成润色版 | 查看AI版(切换) |    │  ← 天视图；周/月为"生成总结版/查看/导出"
    │            删除AI版(生成后)              │
    ├────────────────────────────────────────┤
    │ 2025年1月13日 周一            (2 条)     │  ← 分组头（周/月视图）
    │ ┌──────────┐ ┌──────────┐              │
    │ │ 14:30 卡片│ │ 15:02 卡片│              │  ← JS 瀑布流，时间顺序
    │ └──────────┘ └──────────┘              │
    └────────────────────────────────────────┘

- 卡片：时间标题 + Markdown 渲染（受控子集：标题/列表/粗体/斜体/行内代码/引用/链接/图片；HTML 转义防 XSS；图片走 dataURL）；操作 = 编辑（就地）/删除单条/AI 版本切换（当天有润色版时）
- 瀑布流：等宽多列、按时间顺序填充（JS 计算高度，非 CSS columns），列数随可用宽度自适应（主窗口窄宽度下 1 列，全屏/大窗 2~3 列）
- 搜索：全库（QuickNotes 顶层每日文件 + AI 版关键词），结果按日期倒序，点击跳转日期视图并高亮
- 生成交互：SSE 流式写入预览区；取消按钮（取消不保存）；完成后写入 QuickNotes/ai/；失败展示错误 + 重试
- 过时徽标：浅色小圆点 + "已过时"文字，不抢视觉

### 4.2.1 快速切换侧栏

- 主窗口随手记视图中，点击程序 logo 或顶栏当前日期/日期范围项，打开同一个左侧覆盖式侧栏；遮罩、关闭按钮和 Esc 均可关闭。
- 侧栏只列出实际存在的 `QuickNotes/YYYY-MM-DD.md`，按日期倒序；点击日期项切换到对应天并关闭侧栏。日期为副标题，同时显示条目总数，不显示最新条目的短预览。
- 主标题优先使用对应 AI 润色文件名中的 `<标题>`；没有 AI 版时使用手动标题，若无手动标题则使用正文首个可读行或内容类型提示（如“[图片]”）；没有可识别内容时显示“[标题待编辑，点击查看正文..]”。
- 标题行单行显示，超出宽度以“..”表示；悬停可通过完整名称预览。鼠标悬停当前项时才显示铅笔按钮，支持直接编辑并保存手动标题。

### 4.3 解析模块（新文件 src/lib/quickNotes.ts）

遵循 markdownView.ts 风格与不变量，独立新模块（不动现有任务/缩进逻辑）：

    export interface QuickNoteEntry { time: string | null; lines: string[]; raw: string }
    export function splitEntries(markdown: string): QuickNoteEntry[]
    export function joinEntries(entries: QuickNoteEntry[]): string
    export function appendEntry(markdown: string, entryText: string, now: Date): string
    export function replaceEntryAt(markdown: string, index: number, newEntry: string): string
    export function removeEntryAt(markdown: string, index: number): string
    export function escapeSeparatorLine(markdown: string): string   // 正文 --- → - - -
    export function entryAnchor(entry: QuickNoteEntry): string      // "14:30" → "14-30"
    export function isQuickNoteDateFile(name: string): boolean      // YYYY-MM-DD.md
    export function quickNoteDateRange(range: "day"|"week"|"month", ref: Date): { start: Date; end: Date }

### 4.4 AI 前端（新文件 src/lib/aiClient.ts）

- generatePolish(day) / generateSummary(range)：组装 prompt（设置中的模板 + 变量替换：日期范围、原文内容、图片引用清单）→ 调 call_ai_stream → 监听 ai-chunk/ai-done/ai-error 事件组装流
- 图片发送：按设置开关；读取图片为 base64（复用 read_local_image_data_url），>maxImageBytes 或非 JPEG/PNG/GIF/WebP/BMP 的图片不发送但保留引用
- prompt 变量：{range}（日期范围）、{content}（原文 Markdown）、{imageList}（图片清单，供模型知悉有哪些图）

## 5. Rust 命令（src-tauri/src/lib.rs）

新增依赖：reqwest（features: json, stream）、futures-util。

| 命令 | 说明 |
|---|---|
| save_quick_note_image(root, bytes, extension) | 图片写入 QuickNotes/images/，复用 safe_image_extension 校验，返回相对根路径 |
| list_quick_note_days(root) | 列出 QuickNotes/ 顶层每日文件与 ai/ 文件（含解析出的标题、过时标记依据的 mtime 关联） |
| read_quick_note_file(path) | 读取（可复用 read_markdown_file） |
| write_quick_note_file(path, content) | 写入（可复用 write_markdown_file） |
| delete_quick_note_file(path) | 删除文件；若删除原版每日文件，同时删除匹配的 ai/ 润色版 |
| call_ai_stream(request) | async：reqwest POST {baseUrl}/chat/completions，SSE 逐 chunk emit("ai-chunk")，结束 emit("ai-done", usage)；错误 emit("ai-error", message) |
| cancel_ai_generation(id) | 中止进行中的生成（registry: HashMap<id, AbortHandle>） |
| test_ai_connection(baseUrl, apiKey, model) | 先 GET /v1/models，失败则最小 chat 请求（max_completion_tokens=1）；返回延迟与模型列表 |
| record_ai_usage(usage) | 由 call_ai_stream 内部调用，累计到 <app_config>/ai-usage.json（按自然月：调用次数、输入/输出/cached tokens、估算费用） |
| get_ai_usage() | 返回本月用量摘要 |
| open_external_url(url) | 打开官方用量页（复用 opener 插件） |

- 错误映射：401 → key 无效；402 → 余额不足；429 → 限流/额度耗尽；404 → 模型或端点不支持；网络失败 → 超时/连接失败（中英双语文案）
- 超时：连接 15s；总时长 10min（月总结可能较长）
- 快捷键：global-shortcut 注册 settings.quickNotes.hotkey（默认 Alt+N）→ emit quick-notes-shortcut；设置修改后重新注册
- 设置扩展：AppSettings 增加 quickNotes 组（folderPath: string|null、hotkey、ai: { baseUrl, apiKey, model, sendImages, maxImageBytes, polishPrompt, summaryPrompt, priceCacheHit, priceCacheMiss, priceOutput }），TS defaults.ts 与 Rust struct 同步（camelCase + serde default）
- 文件列表排除：list_markdown_files 跳过 QuickNotes 目录（导出到根目录的文件不受影响，仍可见）
- 图片索引：scan_image_references 跳过 QuickNotes（主编辑器索引纯净；随手记视图按需自行读取图片）

## 6. 设置页重构（5 标签页）

现状 settings-popover 退役，改为全窗口覆盖的二级设置页（SettingsPage.svelte）+ 顶部标签页：

1. **通用**：工作文件夹切换、语言、主题、自动启动、显示/隐藏快捷键（只读展示，沿用现状）
2. **编辑器**：每日文件开关、分栏相关、当前时间插入格式（原悬浮框编辑器项归入）
3. **便签**：透明度滑杆、背景色预设（原样迁移）
4. **随手记**：文件夹路径（默认 <工作区>/QuickNotes，可改）、新增快捷键 Alt+N（按键捕获输入框，可改）、发送图片开关、单图大小阈值（MB）
5. **AI**：Base URL（默认 https://api.xiaomimimo.com/v1）、API Key（明文，显示/隐藏/清除）、模型 ID（默认 mimo-v2.5）、测试连接按钮（结果：延迟/模型列表/错误）、润色 prompt 多行编辑、总结 prompt 多行编辑、资费参数（缓存命中 0.02 / 未命中 1.0 / 输出 2.0 ¥/M，可改）、本月用量与费用估算（调用次数、输入/输出 tokens、估算费用）+ "打开官方用量页面"链接（platform.xiaomimimo.com/#/console/usage，无官方 API，本地累计为准）

## 7. 默认 Prompt（设置中可改）

### 7.1 润色 prompt（按天）

    你是我的个人记录整理助手。我会给你一天之内的若干条随手记，每条以时间标题（## HH:MM）开头，条目之间以单独的 --- 行分隔。请逐条润色整理，输出要求：
    
    1. 第一行先输出：# 标题（15 字以内的中文短语，概括这一天的内容，不要包含日期和标点符号）。
    2. 一条对一条输出，保留每条原始的时间标题，条目之间用单独的 --- 行分隔。
    3. 保留所有图片引用（![](...) 路径原样保留），将图片安插在与之相关的文字附近；如有必要在图片下方加一行简短标注（如"图：现场照片"），标注不超过一行。
    4. 修正错别字、不通顺的句子，去掉口头禅与重复啰嗦，不改变事实与语气，不添加原文没有的信息。
    5. 语言自然流畅，像普通人写的笔记：不用"首先/其次/总的来说"式套话，不堆砌形容词，不输出空话，避免 AI 味。
    6. 末尾用单独的 --- 行分隔后，输出"关键词：xxx、yyy、zzz"（3~8 个，准确概括）。
    7. 不要输出任何解释性文字，直接输出润色结果。

### 7.2 总结 prompt（天/周/月）

    你是我的个人记录梳理助手。我会给你一段时间范围内的若干天随手记（每天一个文件，条目以时间标题开头，条目间以 --- 分隔）。请产出一份总结文档，要求：
    
    1. 第一行先输出：# 标题（15 字以内的中文短语，概括这段时间的主要内容，不要包含日期和标点符号）。
    2. 按主题或时间脉络梳理，突出重要事项、决定、灵感、待办与值得回味的片段；偏概括与梳理，不要逐条复述。
    3. 涉及某天的具体细节时用链接引用，格式 [X日 HH:MM](QuickNotes/YYYY-MM-DD.md#HH-MM)，链接文本简短（如"5日 14:30"），不展开细节。
    4. 保留确有说明价值的图片引用（![](...) 路径原样保留），安插在相关内容附近，可加一行简短标注；没有价值的图只在其出现的日期链接处提及即可。
    5. 语言自然流畅，避免 AI 味：不堆砌形容词、不用"综上所述"等套话、不输出空洞结论。
    6. 末尾用单独的 --- 行分隔后，输出"关键词：xxx、yyy、zzz"（3~8 个）。
    7. 不要输出任何解释性文字，直接输出总结文档。

## 8. i18n 与测试

- i18n：新增约 40 条文案（zh/en 同步）：视图切换、范围导航、卡片操作、AI 操作、设置标签页与字段、错误信息等
- e2e（新文件 tests/e2e/quick-notes.spec.js）：
  - 注入接口扩展（window.__TOPPLAN_TEST__）：setQuickNotesDocument(date, md)、getQuickNotesState()、setAiStreamMock(chunks)（AI 走 mock，不真调网络）
  - 用例：视图切换；条目切分/倒序/分组显示；新增条目落盘（断言写入的 Markdown 结构）；就地编辑重写单条；删除单条与整日（断言 AI 版联动删除）；搜索与跳转高亮；AI 润色版生成（mock 流）与"原始/AI"切换；总结版导出（重名确认框两种选择）；图片引用在 AI 输出中保留并渲染
- 现有 tests/e2e/task-checkbox.spec.js 不受影响（回归跑通）

## 9. 风险与不变量

- Markdown 为唯一数据源：AI 版、用量统计（ai-usage.json 于应用配置目录）均为可重建辅助数据；ai-usage.json 不入工作区
- 不动 markdownView.ts 的既有逻辑；quickNotes.ts 独立实现，遵循同样的解析风格
- 不修改 topplan-indent 兼容性；随手记文件不参与主编辑器（无缩进元数据需求）
- 图片降级规则（不发送）不会导致引用丢失；导出/润色/总结输出必须保留全部图片引用
- QuickNotes/ 从主编辑器文件列表与图片索引排除，避免污染；导出文件保持可见
- 资费估算为本地估算（官方无用量 API），以官方控制台账单为准

## 10. 实施里程碑

1. **M1 数据层**：quickNotes.ts；Rust 命令组（图片保存/列表/删除联动）；设置结构扩展；文件列表与图片索引排除
2. **M2 视图层**：顶栏/底栏调整；设置页重构（5 标签页）；QuickNotesView（范围导航/输入/卡片/编辑/删除/搜索）
3. **M3 AI 层**：reqwest + SSE + 取消；润色/总结流程；版本切换与过时标记；导出（重名确认）；用量统计与测试连接；快捷键 Alt+N
4. **M4 收尾**：i18n 全量文案；e2e 测试；README/CHANGELOG 更新；pnpm check + pnpm test:e2e

## 11. 快速记录窗补充决策

快捷键呼出的入口是独立的 `quick-capture` Tauri 窗口，固定约 384×408 逻辑像素、无系统装饰、圆角矩形、单例置前。窗口保留未提交草稿、置顶状态和拖动位置；发送或 `Ctrl+Enter` 将内容追加到发送时本地日期的 Markdown 文件后隐藏窗口，`Esc`/关闭仅隐藏并保留草稿。输入区使用共享 TipTap 所见即所得编辑器，底部工具栏支持标签、图片、文字格式、无序列表、有序列表和发送。
