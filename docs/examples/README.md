# 试跑一份 TopPlan 日计划

[下载示例 Markdown](https://raw.githubusercontent.com/haoiew/TopPlan/main/docs/examples/TopPlan.md) · [下载 Windows 安装版](https://github.com/haoiew/TopPlan/releases/latest) · [English instructions](#try-the-sample-in-english)

把示例保存为 `TopPlan.md`，放进一个新的本地文件夹。在 TopPlan 中选这个文件夹作为数据目录，打开 `TopPlan.md`，勾选「确认交付范围」。文件里的 `- [ ]` 会变成 `- [x]`。通过标题栏的便签按钮，可以把这份计划留在桌面上。

<img src="../assets/topplan-rollover-demo.gif" alt="三步演示同一份 Markdown 在源码、勾选后和工作日结转后的状态" width="460">

演示取自 `v0.5.0` 的前端和结转函数，使用示例数据。勾选后，下一工作日的桌面便签把「确认交付范围」放在「近日完成」，剩余两项继续留在「今日计划」。

## 在桌面版验证结转

1. 将已勾选一项的示例复制到新的测试目录，把文件名改成上一工作日的日期，例如 `2026-12-07.md`。保留「今日计划」和「近日完成」两个标题。
2. 在当前工作日打开 TopPlan，切换到该测试目录，并在「设置 → 常规与数据」启用「每日自动新建」。该目录应当还没有当天的日期文件。
3. 打开自动生成的当天文件。核对未完成的两项留在「今日计划」，已勾选项移到「近日完成」。前一天的文件仍可查看。

`v0.5.0` 内置的中国工作日历覆盖至 2026 年。跨出该范围的自动建档需要更新日历数据。本版阅读视图有时会显示结转时生成的原始 HTML 日期标记，桌面便签会隐藏这些标记。

## 让智能体写入同一份计划

把测试目录提供给你正在使用的智能体，然后给它一个明确的文件编辑任务。

> 在我指定的测试目录中，把「汇总会审意见」作为一项待办追加到 `TopPlan.md` 的「今日计划」。使用 `- [ ]`，保留原有标题和任务状态。

保存后回到 TopPlan 查看。若主窗口正在编辑同一文件，先保存当前改动，再重新打开该文件。

试跑后，欢迎反馈在哪一步卡住，以及文件里的勾选和结转是否符合预期。[提交试用反馈](https://github.com/haoiew/TopPlan/issues/new?title=TopPlan%20%E8%AF%95%E7%94%A8%E5%8F%8D%E9%A6%88) · [在 GitHub 上加星](https://github.com/haoiew/TopPlan)

## Try the sample in English

1. [Save the sample](https://raw.githubusercontent.com/haoiew/TopPlan/main/docs/examples/TopPlan.md) as `TopPlan.md` in a fresh folder. Open that folder in TopPlan and check the task “确认交付范围” (confirm the delivery scope). Its Markdown checkbox changes from `- [ ]` to `- [x]`.
2. To test rollover, copy the edited sample to a fresh test folder under the previous workday’s filename, such as `2026-12-07.md`. Keep the Chinese section headings. Open the test folder on a workday with daily-file creation enabled and no file for today yet.
3. In the generated file, check that the open tasks remain in 今日计划 (Today’s plan) and the checked task appears in 近日完成 (Recently completed). The v0.5.0 Chinese workday calendar covers dates through 2026.

An agent with access to the test folder can append a `- [ ]` task under 今日计划 in `TopPlan.md`. Save pending edits in TopPlan before reopening a file changed by another tool.

[Share trial feedback](https://github.com/haoiew/TopPlan/issues/new?title=TopPlan%20trial%20feedback) · [Star on GitHub](https://github.com/haoiew/TopPlan)
