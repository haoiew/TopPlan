# TopPlan — Always-on-top Markdown Tasks for Windows

English | [简体中文](README.zh-CN.md)

[![Latest release](https://img.shields.io/github/v/release/haoiew/TopPlan?display_name=tag&sort=semver)](https://github.com/haoiew/TopPlan/releases/latest)
[![License: CC BY 4.0](https://img.shields.io/github/license/haoiew/TopPlan)](LICENSE)

TopPlan keeps an editable Markdown checklist on your Windows desktop. With daily files enabled, unfinished tasks carry into the next workday. Your files stay local and can be edited by scripts or agents. Quick notes and optional AI summaries are also available.

**[Download for Windows](https://github.com/haoiew/TopPlan/releases/latest)** · **[Try the sample plan](docs/examples/README.md#try-the-sample-in-english)**

<img src="docs/assets/topplan-portrait-overview.png" alt="Two portrait TopPlan windows, with the daily task list on the left and Quick Notes on the right" width="760">

Left shows the plan in Reading view, with directly editable task lists. Right shows the Quick Notes composer and two saved records, including a checklist with its progress.

## Core Features

- Daily planning with `TopPlan.md` or workday files named `YYYY-MM-DD.md`.
- Workday-aware rollover for unfinished tasks, including Chinese statutory holidays and adjusted workdays.
- Reading and source editing share a document, selection, and undo history. The outline is editable, and paragraph comparison opens on demand.
- Task lists with parent-child completion, ordered-list restart, timestamps, links, code blocks, local images, and two-document split editing.
- Frameless always-on-top window controls for minimizing, maximizing/restoring, and hiding, plus mini notes, opacity controls, and optional mouse click-through.
- Quick notes capture text and pasted images, browse by day, week, or month, and support search and inline editing. The `Alt+N` capture window saves its draft when it loses focus.
- Optional AI highlights and export use OpenCode Go by default, with automatic selection from available free models. A custom OpenAI-compatible service can also be configured.
- A separate Settings window includes a live preview for sticky-note color and opacity.

## Quick Start

1. Download and install TopPlan from [GitHub Releases](https://github.com/haoiew/TopPlan/releases/latest).
2. Select a local folder for your Markdown plan files on first launch.
3. Edit `TopPlan.md`, or enable workday files and start with today's plan.
4. Open an important file as a mini note when it should remain visible on the desktop.
5. Select **Go to notes**, or press `Alt+N` to capture a note from any app.

The current release supports 64-bit Windows 10 and later. Microsoft Edge WebView2 Runtime is required and is already included with most current installations. The installer is unsigned, so the system may display an unknown publisher warning.

## Markdown for Scripts and AI Agents

- **Plans.** Write `TopPlan.md` or a workday file such as `2026-12-08.md` in the workspace. Use Markdown headings for the outline and `- [ ]` or `- [x]` for task status.
- **Quick Notes.** The default location is `QuickNotes/YYYY-MM-DD.md`. An entry starts with `## HH:MM`, and entries are separated by a standalone `---` line outside fenced code. See the [Quick Notes file format](docs/design/quick-notes-design.md#文件和写入).

## Data and Privacy

- The first launch asks for a local data folder; TopPlan does not require an account or cloud service.
- Existing Markdown files are used directly and are not migrated into a database.
- Quick notes live in the workspace `QuickNotes/` folder (configurable) with AI polished/summary versions under its `ai/` subfolder.
- AI requires an API key. Settings stores the key in plain text in the local app config directory. Starting a polish or summary sends the selected notes to your configured provider, along with supported images when image sending is enabled.
- `.topplan/image-index.json` is a rebuildable local image index, not source data; AI usage statistics (`ai-usage.json`) live in the app config directory and are also rebuildable auxiliary data.
- The repository ignores local application data and personal Markdown files stored at the repository root.

## Feedback and Contributions

Bug reports, feature ideas, and focused pull requests are welcome in [GitHub Issues](https://github.com/haoiew/TopPlan/issues).

## Development

TopPlan is built with Tauri 2, Svelte 5, TypeScript, CodeMirror 6, and TipTap.

```powershell
pnpm install
pnpm check
pnpm test:e2e
pnpm tauri build
```

Desktop builds require Rust, Microsoft C++ Build Tools, and WebView2 on Windows. Do not install project dependencies into the Miniforge base environment.

See the [planner design and validation notes](docs/design/topplan-workbench-review.md) and the [Quick Notes implementation guide](docs/design/quick-notes-design.md).

## Citation

Use GitHub's **Cite this repository** action to export TopPlan citation metadata in APA or BibTeX format. The citation data is maintained in [CITATION.cff](CITATION.cff).

## License and Attribution

TopPlan is available under the [Creative Commons Attribution 4.0 International](LICENSE) license. You may use, modify, and distribute it, including for commercial purposes.

When sharing a modified version or a product based on TopPlan, retain the attribution in [NOTICE](NOTICE): credit `TopPlan` by `Haoiew`, link to the project source and license, and clearly state any changes you made.
