import { expect, test } from '@playwright/test';

const url = process.env.TOPPLAN_TEST_URL ?? 'http://127.0.0.1:1430/';

async function openPlan(page, markdown) {
  await page.setViewportSize({width: 420, height: 640});
  await page.goto(url);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  await page.evaluate(value => window.__TOPPLAN_TEST__.setDocument(value), markdown);
  await expect(page.locator('.plan-editor .cm-content')).toBeVisible();
}

const content = page => page.evaluate(() => window.__TOPPLAN_TEST__.getContent());

test('reading edits mutate only the selected source and undo across modes', async ({page}) => {
  const before = '\ufeff# 今日计划\r\n\r\n---\r\n\r\n海图校核\r\n\r\nbash run_199712_';
  await openPlan(page, before);
  await page.getByText('海图校核', {exact: true}).click();
  await page.getByRole('button', {name: '插入任务框'}).click();
  expect(await content(page)).toBe(before.replace('海图校核', '- [ ] 海图校核'));
  await page.getByRole('button', {name: '源码', exact: true}).click();
  await page.keyboard.press('Control+z');
  expect(await content(page)).toBe(before);
  await page.getByRole('button', {name: '阅读', exact: true}).click();
  await page.keyboard.press('Control+End');
  await page.locator('.plan-editor .cm-content').evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '2000.sh');
    el.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true}));
  });
  await page.keyboard.type(' ');
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('Enter');
  expect(await content(page)).toBe(before + '2000.sh \r\n\r\n\r\n\r\n');
});

test('the outline edits a specific heading and the comparison follows current text', async ({page}) => {
  const before = '# 同名\n\n正文一\n\n## 同名\n\n- [ ] 海图校核\n- [ ] 后处理';
  await openPlan(page, before);
  await expect(page.locator('.plan-outline, .plan-proof')).toHaveCount(0);
  await page.getByRole('button', {name: '目录', exact: true}).click();
  const outline = page.locator('.plan-outline');
  await expect(outline.getByRole('button', {name: '同名', exact: true})).toHaveCount(2);
  await outline.getByRole('button', {name: '编辑章节 同名', exact: true}).last().click();
  const form = page.getByRole('dialog', {name: '编辑章节'});
  await form.getByLabel('标题').fill('近日完成');
  await form.getByLabel('层级').selectOption('3');
  await form.getByRole('button', {name: '应用'}).click();
  expect(await content(page)).toBe(before.replace('## 同名', '### 近日完成'));
  await page.getByRole('button', {name: '目录', exact: true}).click();
  await page.locator('.cm-line').getByText('海图校核', {exact: true}).click();
  await page.getByRole('button', {name: '段落对照'}).click();
  const panel = page.locator('.plan-proof');
  await expect(panel.locator('.current')).toContainText('- [ ] 海图校核');
  await expect(page.locator('.plan-proof-current').first()).toHaveCSS('box-shadow', 'none');
  const sourceLink = await panel.locator('.plan-proof-link').boundingBox();
  const closeButton = await panel.locator('.plan-tool-heading .bottom-icon').boundingBox();
  expect(closeButton.x - sourceLink.x - sourceLink.width).toBeLessThanOrEqual(8);
  await page.getByRole('button', {name: '源码', exact: true}).click();
  await expect(panel).toContainText('此段排版');
  await page.keyboard.press('End');
  await page.keyboard.type(' updated');
  await expect(panel).toContainText('updated');
  await page.getByRole('button', {name: '段落对照'}).click();
  await expect(panel).toHaveCount(0);
});

test('checklist separates its rows and plan navigation preserves a notes draft', async ({page}) => {
  await openPlan(page, '# 近日完成\n\n- [ ] 海图校核\n- [ ] 后处理');
  await page.getByRole('button', {name: '更多操作'}).click();
  await page.getByRole('button', {name: '紧凑清单'}).click();
  const rows = page.locator('.plan-editor .plan-task');
  await expect(rows).toHaveCount(2);
  const style = await rows.first().evaluate(el => {
    const css = getComputedStyle(el);
    return [css.borderTopWidth, css.borderBottomWidth, css.backgroundClip];
  });
  expect(style).toEqual(['4px', '4px', 'padding-box']);
  const today = new Date();
  const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  await page.evaluate(date => window.__TOPPLAN_TEST__.setQuickNotesDocument(date, '## 08:30\n原来的笔记'), date);
  const editor = page.locator('.qn-source-editor .cm-content');
  await page.locator('.qn-draft-placeholder').click();
  await editor.fill('未提交的草稿');
  await page.getByRole('button', {name: '去计划'}).click();
  await page.getByRole('button', {name: '去随手记'}).click();
  await expect(editor).toHaveText('未提交的草稿');
});

test('checking a parent skips fenced code and regular writes preserve existing task states', async ({page}) => {
  const before = '- [ ] 父任务\n  - [x] 子一\n  - [ ] 子二\n\n    ~~~md\n    - [ ] 示例\n    ~~~\n';
  await openPlan(page, before);
  await page.getByRole('checkbox', {name: '父任务'}).check();
  const checked = before.replace('- [ ] 父任务', '- [x] 父任务').replace('- [ ] 子二', '- [x] 子二');
  expect(await content(page)).toBe(checked);
  await page.getByRole('button', {name: '源码', exact: true}).click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('说明');
  await page.keyboard.press('Enter');
  expect(await content(page)).toBe('说明\n' + checked);
});

test('reading formats lists and command escapes without rewriting Markdown', async ({page}) => {
  const before = [
    '- 服务器清单',
    '  - 公盘路径：' + String.raw`\\192.0.2.10\\Public`,
    '- [ ] 处理命令',
    '',
    '8. ' + String.raw`bash run\_1980\_1987.sh`,
    '9. bash run_199712_[2000.sh](http://2000.sh) → 81',
    '',
    '~~~bash',
    String.raw`bash run\_literal.sh`,
    '~~~',
  ].join('\n');
  await openPlan(page, before);
  const reader = page.locator('.plan-editor .cm-content');
  await expect(reader.locator('.plan-list-marker', {hasText: '•'})).toHaveCount(1);
  await expect(reader.locator('.plan-list-marker', {hasText: '◦'})).toHaveCount(1);
  await expect(reader.locator('.plan-list-marker', {hasText: '8.'})).toHaveCount(1);
  await expect(reader.locator('.plan-list-item', {hasText: '公盘路径'})).toContainText(String.raw`公盘路径：\\192.0.2.10\Public`);
  await expect(reader).toContainText('bash run_1980_1987.sh');
  await expect(reader.locator('[data-plan-href="http://2000.sh"]')).toHaveText('2000.sh');
  await expect(reader).toContainText(String.raw`bash run\_literal.sh`);
  await expect(reader).not.toContainText('~~~bash');
  await page.getByRole('button', {name: '源码', exact: true}).click();
  expect(await content(page)).toBe(before);
});

test('a wrapped selection stays inside both reading layouts and starts at the selected character', async ({page}) => {
  await openPlan(page, '首行从中间开始选中' + '，跨过自动换行的长文字'.repeat(4) + '\n\n第二段文字仍然对齐');
  for (const style of ['书页', '紧凑清单']) {
    await page.getByRole('button', {name: '更多操作'}).click();
    await page.getByRole('button', {name: style, exact: true}).click();
    await page.locator('.plan-editor .cm-content').focus();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+Shift+End');
    await expect(page.locator('.plan-reading-selection .cm-selectionBackground').first()).toBeVisible();
    const measured = await page.locator('.plan-editor').evaluate(el => {
      const body = el.querySelector('.cm-content');
      const line = body.querySelector('.cm-line');
      const firstChar = document.createRange();
      firstChar.setStart(line.firstChild, 0);
      firstChar.setEnd(line.firstChild, 1);
      return {
        left: body.getBoundingClientRect().left,
        right: body.getBoundingClientRect().right,
        firstCharRight: firstChar.getBoundingClientRect().right,
        selection: [...el.querySelectorAll('.plan-reading-selection .cm-selectionBackground')].map(block => ({
          left: block.getBoundingClientRect().left,
          right: block.getBoundingClientRect().right,
        })),
      };
    });
    expect(measured.selection.length).toBeGreaterThan(1);
    expect(measured.selection[0].left).toBeCloseTo(measured.firstCharRight, 0);
    expect(measured.selection.every(rect => rect.left >= measured.left - 4 && rect.right <= measured.right + 1)).toBe(true);
    expect(measured.selection.some(rect => rect.left < measured.left - 1)).toBe(true);
  }
});

test('right-click restarts a numbered task sequence without rewriting earlier rows', async ({page}) => {
  await openPlan(page, '- [x] 3. 前一项\n\n正文说明\n\n- [ ] 4. 当前项\n\n---\n\n- [ ] 5. 后一项\n\n## 另一组\n\n- [ ] 6. 其他事项\n');
  await page.locator('.plan-task-number').filter({hasText: '4.'}).click({button: 'right'});
  await page.getByRole('button', {name: '从此处重新编号'}).click();
  expect(await content(page)).toBe('- [x] 3. 前一项\n\n正文说明\n\n- [ ] 1. 当前项\n\n---\n\n- [ ] 2. 后一项\n\n## 另一组\n\n- [ ] 6. 其他事项\n');
});

test('restarting ordinary ordered Markdown creates a new numbering sequence', async ({page}) => {
  await openPlan(page, '1. 前一项\n2. 当前项\n3. 后一项\n');
  await page.locator('[data-plan-ordinal]').filter({hasText: '2.'}).click({button: 'right'});
  await page.getByRole('button', {name: '从此处重新编号'}).click();
  expect(await content(page)).toBe('1. 前一项\n1) 当前项\n2) 后一项\n');
});

test('Enter continues numbered tasks and Tab keeps list items in valid Markdown', async ({page}) => {
  await openPlan(page, '- [x] 4. 已完成\n- [ ] 5. 后一项\n');
  await page.locator('.plan-editor .cm-content').focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect.poll(() => content(page)).toBe('- [x] 4. 已完成\n- [ ] 5. \n- [ ] 6. 后一项\n');

  await openPlan(page, '- 上一级\n- 中间项\n- 当前项');
  await page.locator('.plan-editor .cm-content').focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect.poll(() => content(page)).toBe('- 上一级\n  - 中间项\n- 当前项');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Tab');
  await expect.poll(() => content(page)).toBe('- 上一级\n  - 中间项\n  - 当前项');
  await page.keyboard.press('Tab');
  await expect.poll(() => content(page)).toBe('- 上一级\n  - 中间项\n    - 当前项');
  await expect(page.locator('.plan-list-marker')).toHaveText(['•', '◦', '–']);
});

test('wrapping a selection within a task leaves the checkbox gutter clear', async ({page}) => {
  await page.setViewportSize({width: 420, height: 640});
  await openPlan(page, '- [ ] 1. ' + '水动力模型验证项目文件夹与规范条件。'.repeat(5) + '\n- [ ] 海图校核');
  const task = page.locator('.cm-line.plan-task').first();
  const sample = await task.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.textContent.includes('水动力模型')) node = walker.nextNode();
    const rows = new Map();
    for (let i = 0; i < node.length; i++) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getBoundingClientRect();
      const y = (rect.top + rect.bottom) / 2;
      const points = rows.get(y) ?? [];
      points.push({x: rect.left + rect.width / 2, y});
      rows.set(y, points);
    }
    const lines = [...rows.values()];
    const textEdge = element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft);
    return {start: lines[1][2], end: lines[2][5], textEdge};
  });
  await page.mouse.move(sample.start.x, sample.start.y);
  await page.mouse.down();
  await page.mouse.move(sample.end.x, sample.end.y, {steps: 10});
  await page.mouse.up();
  const selection = page.locator('.plan-reading-selection .cm-selectionBackground');
  await expect(selection.first()).toBeVisible();
  const starts = await selection.evaluateAll(rects => rects.map(rect => rect.getBoundingClientRect().left));
  expect(starts.length).toBeGreaterThan(1);
  expect(Math.min(...starts)).toBeGreaterThanOrEqual(sample.textEdge - 3);
});

test('a fenced separator stays inside the same quick-note record', async ({page}) => {
  await openPlan(page, '');
  const result = await page.evaluate(body => {
    const helpers = window.__TOPPLAN_TEST__.quickNotesHelpers;
    const saved = helpers.appendEntry('## 09:00\n旧条目', body, new Date().toISOString());
    return {saved, entries: helpers.splitEntries(saved)};
  }, '~~~text\n---\n~~~');
  expect(result.entries).toHaveLength(2);
  expect(result.entries[1].lines).toEqual(['~~~text', '---', '~~~']);
  expect(result.saved).toContain('~~~text\n---\n~~~');
});

