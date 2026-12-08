# TopPlan 计划工作台

[TopPlan v0.5.0](https://github.com/haoiew/TopPlan/releases/tag/v0.5.0) 的计划页从同一份 Markdown 提供阅读和源码视图。标题栏右侧的入口直达随手记，文件列表从左上角应用图标打开。

<a id="plan-fusion"></a>

## 阅读、目录与段落对照

![计划页宽窗同时打开目录、阅读正文和段落源码](../assets/topplan-plan-workspace.png)

这是 `v0.5.0` 标签对应的前端在 Chromium 的 900 × 625 逻辑像素视口中渲染的独立示例。左侧目录来自标题，中间突出正在核对的任务，右侧显示源文件第 8 行及邻行。通过底栏分别打开目录和对照，窄窗的段落对照会移到正文下方。两个面板可按需关闭。

- 阅读能直接改字和勾选任务。切到源码可看语法与行号，两个视图保留同一份选区和撤销历史。
- 目录按文档顺序显示，支持跳转、编辑标题、调整层级及设置章节。同名标题按实际位置处理。
- 对照从当前段落定位源码。进入源码后，对照显示对应段落的排版。来自原文的横线仍按 Markdown 渲染。
- 在序号上右键可从该项重新编号。Enter 可延续有序列表，Tab 与 Shift+Tab 调整 Markdown 列表层级。底栏「更多」提供书页和紧凑清单样式、撤销、插入当前时间、文件列表与图片索引。

<a id="editor-architecture"></a>

## 编辑与保存

`v0.4.0` 的可编辑预览在视图与整篇 Markdown 往返时可能改到相邻分隔线，或在正文修改后重写未触碰的脚本名。插入命令也可能读取工具栏抢走焦点前的旧位置。这两类问题分别由编辑数据模型和选区映射决定。

- [CodeMirror 编辑器](../../src/lib/CodeMirrorEditor.svelte)保有全文与选区。[计划 Markdown 扩展](../../src/lib/planMarkdown.ts)从源文本派生阅读布局、目录位置及段落映射。文档写入使用明确的文本范围，普通编辑不经过整篇 HTML 转 Markdown。
- 任务命令按目标行写入。父子任务联动以真实任务结构为准。装饰、目录显隐、对照和自动折行的选区视觉样式不写进 Markdown。
- [App.svelte](../../src/App.svelte)协调活动文件、分栏、工作区切换和保存。[Tauri 文件命令](../../src-tauri/src/lib.rs)在保存时核对磁盘版本，并用同目录临时文件完成写入。图片索引可重建。普通保存不按单篇文档回收全局共享图片。
- [随手记](quick-notes-design.md)保持独立日文件、卡片与整理结果。快捷浮窗和主窗并发追加时以磁盘最新版为准。

<a id="capabilities"></a>

## 验证入口

| 检查 | 观察结果和入口 |
| --- | --- |
| 阅读定位与源码保真 | 点击分隔线下的段落再插入任务框，只有目标行变化。跨模式保留原文和撤销，折行选区与列表标记互不遮挡。见[计划工作台测试](../../tests/e2e/plan-workbench.spec.js) |
| 任务与文件 | 检查父子任务、工作日结转、左右文件隔离、图片索引及单独设置窗。见[任务与窗口测试](../../tests/e2e/task-checkbox.spec.js) |
| Windows 原生窗口 | 使用[scripts/run-clickthrough-smoke.ps1](../../scripts/run-clickthrough-smoke.ps1)验证鼠标穿透。全局快捷键、置顶、文件选择器及浮窗失焦需在 Windows 桌面实例验证 |

<a id="plan-options"></a>

## 原型档案

这些原型记录了从标题栏入口到工作台版式的取舍，界面细节以本页的发布版截图为准。

- [三个计划页方案](topplan-plan-comparison.html)对比原版、目录版和段落对照版。
- [融合计划页](topplan-plan-fusion.html)演示书页与紧凑清单，以及目录和对照。
- [工作台原型](topplan-workbench-prototype.html)记录计划与随手记的切换及记录流。
- [早期双栏截图](../assets/topplan-overview.png)和[原型与当时实现的比较](../assets/topplan-implementation-comparison.png)保留历史界面基线。其它评审图见[工作台预览](../assets/topplan-workbench-preview.png)、[标题栏方案](../assets/topplan-workspace-switch.png)、[阅读方案](../assets/topplan-plan-reading-options.png)、[源码方案](../assets/topplan-plan-source-options.png)、[融合阅读样式](../assets/topplan-plan-fusion-reading.png)和[融合工具](../assets/topplan-plan-fusion-tools.png)。
