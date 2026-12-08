# TopPlan - 本地优先的今日计划与记录工具

[English](README.md) | 简体中文

[![最新版本](https://img.shields.io/github/v/release/haoiew/TopPlan?display_name=tag&sort=semver)](https://github.com/haoiew/TopPlan/releases/latest)
[![许可证：CC BY 4.0](https://img.shields.io/github/license/haoiew/TopPlan)](LICENSE)

TopPlan 是一款开源、本地优先的今日计划与 Markdown 任务记录工具，用来写下当天安排、快速记录工作进展，并让重要事项始终留在桌面视线内。它不需要账号、云服务或复杂的项目管理配置，打开即可开始记录。

**[下载最新版本](https://github.com/haoiew/TopPlan/releases/latest)**

![TopPlan 计划工作台，左侧为章节目录，右侧为段落源码](docs/assets/topplan-plan-workspace.png)

目录跟随 Markdown 标题。打开「对照」后，可以在阅读视图里看到选中段落的原文和行号。

## 为什么选择 TopPlan

许多效率工具围绕项目、团队和数据库设计。TopPlan 专注于更小但每天都会发生的事情：确定今天最重要的工作，在执行过程中保持可见，随时记录进展，并将未完成任务自然带入下一个工作日。

- **开始足够快**：打开一个本地 Markdown 文件即可规划今天。
- **本地优先、方便迁移**：`.md` 文件可由任意编辑器读取，始终由你掌控。
- **常驻但不抢占工作空间**：可使用紧凑置顶窗口或不占任务栏的迷你便签。
- **需要时再增加结构**：按需启用工作日文件、任务滚动、父子任务或双栏编辑。

## 核心特点

- 使用 `TopPlan.md` 或按 `YYYY-MM-DD.md` 命名的工作日文件管理每日计划。
- 根据中国法定节假日和调休工作日迁移未完成任务。
- 阅读与源码共用同一份 Markdown、选区和撤销记录，支持编辑目录和按需查看段落对照。
- 支持父子任务联动、从指定条目重新编号、时间标签、链接、代码块、本地图片及双文档分栏编辑。
- 支持无边框置顶主窗口的最小化、最大化/还原和隐藏，以及迷你便签、透明度设置和鼠标穿透。
- 随手记支持按天保存文字和图片，按天、周、月浏览、搜索和就地编辑。`Alt+N` 呼出的浮窗失焦后隐藏并保留草稿。
- AI 整理默认接入 OpenCode Go，自动从可用的免费模型中选择。也可配置 OpenAI 兼容服务，整理结果可导出为 Markdown。
- 独立设置窗口支持实时预览便签背景色和透明度。

![随手记展示普通记录与带完成进度的任务清单](docs/assets/topplan-quick-notes.png)

上方输入区可以切换 Markdown 编辑和渲染预览。下方的任务清单在标题旁显示完成进度，普通记录保留正文与时间。

## 快速开始

1. 从 [GitHub Releases](https://github.com/haoiew/TopPlan/releases/latest) 下载并安装 TopPlan。
2. 首次启动时选择本地 Markdown 计划文件目录。
3. 编辑 `TopPlan.md`，或启用工作日文件并从今天的计划开始。
4. 将需要持续查看的文件打开为桌面迷你便签。
5. 点右上角「去随手记」，或在任意应用中按 `Alt+N` 快速记一条。

当前版本支持 64 位 Windows 10 及更高版本。应用需要 Microsoft Edge WebView2 Runtime，大多数新版系统已自带该组件。安装包尚未进行代码签名，因此系统可能显示未知发布者提示。

## 设计理念

TopPlan 刻意保持聚焦：今天的工作应该持续可见，记录过程应该足够快速，文件的寿命也应该长于应用本身。Markdown 是长期保存格式，桌面应用只负责提供更专注的编辑体验和每日计划流程，不将内容锁定在专有数据模型中。

## 数据与隐私

- 首次启动选择的数据目录仅保存在本地，不需要账号或云端服务。
- 已有 Markdown 文件会被直接使用，不会迁移到数据库。
- 随手记数据按天保存在工作区的 `QuickNotes/` 目录（可配置），AI 润色/总结版本保存在其 `ai/` 子目录。
- AI 功能需要 API Key，密钥以明文保存在本机应用配置目录。主动发起润色或总结时，所选随手记发送给配置的服务，开启图片发送后会附带符合要求的图片。
- `.topplan/image-index.json` 是可重建的本地图片索引，不属于源数据；AI 用量统计（`ai-usage.json`）保存在应用配置目录，同样属于可重建的辅助数据。
- 仓库已忽略应用本地数据及保存在仓库根目录的个人 Markdown 文件。

## 反馈与贡献

欢迎通过 [GitHub Issues](https://github.com/haoiew/TopPlan/issues) 提交问题、功能建议和边界清晰的 Pull Request。如果 TopPlan 对你有帮助，可以 Star 仓库帮助更多人发现项目，并持续关注后续版本。

## 开发

TopPlan 基于 Tauri 2、Svelte 5、TypeScript、CodeMirror 6 和 TipTap 构建。

```powershell
pnpm install
pnpm check
pnpm test:e2e
pnpm tauri build
```

Windows 桌面构建需要 Rust、Microsoft C++ Build Tools 和 WebView2。不要将项目依赖安装到 Miniforge 的 base 环境。

实现与验证入口见[计划工作台设计](docs/design/topplan-workbench-review.md)和[随手记实现说明](docs/design/quick-notes-design.md)。

## 引用

可使用 GitHub 仓库侧栏的 **Cite this repository** 功能导出 APA 或 BibTeX 格式的 TopPlan 引用信息。引用元数据保存在 [CITATION.cff](CITATION.cff)。

## 许可证与署名

TopPlan 使用 [Creative Commons Attribution 4.0 International](LICENSE) 许可证。你可以使用、修改和分发本项目，包括商业用途。

分享修改版本或基于 TopPlan 的产品时，请保留 [NOTICE](NOTICE) 中的署名信息：标注 `TopPlan` 和 `Haoiew`，附上项目来源与许可证链接，并明确说明修改内容。
