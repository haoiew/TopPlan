import { expect, test } from '@playwright/test';

const TOPPLAN_TEST_URL = process.env.TOPPLAN_TEST_URL ?? 'http://127.0.0.1:1430/';
const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const markdown = [
  '## 一、今日已做',
  '- [ ] 1.;',
  '- [ ] 2.;',
  '',
  '## 二、今日计划',
  '- [ ] 1. 2024、 2025年普通工况跑起来；',
  '  - [ ] swn输入文件制作；',
  '  - [ ] 服务器文件构建；',
  '- [ ] 2. 台风筛选和需求提交；',
  '',
  '3.',
  '',
].join('\n');

async function loadFixture(page, value = markdown) {
  await page.goto(TOPPLAN_TEST_URL);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  await page.evaluate(async (nextValue) => window.__TOPPLAN_TEST__.setDocument(nextValue), value);
  await page.waitForSelector('.plan-editor .cm-content');
  await page.waitForTimeout(250);
}

async function openSettings(page) {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', {name: '设置', exact: true}).click(),
  ]);
  await popup.setViewportSize({width: 720, height: 540});
  await expect(popup.getByRole('heading', {name: '设置', exact: true})).toBeVisible();
  return popup;
}

async function snapshot(page) {
  return page.evaluate(() => ({
    content: window.__TOPPLAN_TEST__.getContent(),
    debug: window.__TOPPLAN_TEST__.getRichDebugSnapshot(),
  }));
}

async function clickTaskButton(page) {
  await page.click('button[title="插入任务框"]');
  await page.waitForTimeout(300);
}

async function clickBlockLeft(page, block) {
  await page.mouse.click(80, (block.top + block.bottom) / 2);
  await page.waitForTimeout(80);
}

test('task button toggles the clicked marker line, not the line above', async ({ page }) => {
  await loadFixture(page);
  const before = await snapshot(page);
  const line3Block = before.debug.blocks.find((block) => block.line === 11);
  expect(line3Block, JSON.stringify(before, null, 2)).toBeTruthy();

  await clickBlockLeft(page, line3Block);
  await clickTaskButton(page);

  const after = await snapshot(page);
  const lines = after.content.split('\n');
  expect(lines[9]).toBe('');
  expect(lines[10]).toBe('- [ ] 3.');
  expect(lines[11]).toBe('');
});

test('task button toggles the clicked source line inside a multi-line rich paragraph', async ({ page }) => {
  await loadFixture(page, ['第一行', '第二行', '第三行'].join('\n'));
  await page.getByText('第三行', { exact: true }).click();

  const selected = await snapshot(page);
  expect(selected.debug.selectedSourceLine).toBe(3);
  await clickTaskButton(page);

  const after = await snapshot(page);
  expect(after.content.split('\n')).toEqual(['第一行', '第二行', '- [ ] 第三行']);
});

test('task button stays on typed text after multiple blank paragraphs', async ({ page }) => {
  const listDocument = [
    '## 今日计划',
    '- [ ] 1.',
    '- [ ] 2.',
    '- [ ] 3.',
  ].join('\n');
  await loadFixture(page, listDocument);

  await page.locator('.plan-editor .cm-content').click();
  await page.keyboard.press('Control+End');
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Enter');
  }
  await page.keyboard.type('11');
  await page.waitForTimeout(150);

  for (let index = 0; index < 4; index += 1) {
    await clickTaskButton(page);
    const after = await snapshot(page);
    const lines = after.content.split('\n');
    const expectedLine = index % 2 === 0 ? '- [ ] 11' : '11';
    expect(lines).toContain(expectedLine);
    expect(lines.some((line) => /^\s*[-*+]\s+\[[ xX]\]\s*$/.test(line))).toBe(false);
  }
});

test('task button accounts for visual-indent metadata before the selected line', async ({ page }) => {
  const indentedDocument = [
    '##### 今日计划',
    '- [ ] 第一项',
    '<!-- topplan-indent:2 -->',
    '- [ ] 缩进项',
    '',
    '',
    '11',
  ].join('\n');
  await loadFixture(page, indentedDocument);

  const before = await snapshot(page);
  const target = before.debug.blocks.find((block) => block.text === '11');
  expect(target, JSON.stringify(before, null, 2)).toBeTruthy();
  await page.mouse.click(target.left + 60, (target.top + target.bottom) / 2);
  await page.waitForTimeout(80);
  await clickTaskButton(page);

  const after = await snapshot(page);
  expect(after.content.split('\n')).toEqual([
    '##### 今日计划',
    '- [ ] 第一项',
    '<!-- topplan-indent:2 -->',
    '- [ ] 缩进项',
    '',
    '',
    '- [ ] 11',
  ]);
});

test('mini note applies visual-indent metadata without showing its comment', async ({ page }) => {
  const indentedDocument = [
    '- [ ] 第一项',
    '<!-- topplan-indent:2 -->',
    '- [ ] 缩进项',
  ].join('\n');
  await loadFixture(page, indentedDocument);

  await page.click('button[title="便签模式"]');
  const miniNote = page.locator('.mini-note-content');
  await expect(miniNote).toBeVisible();
  await expect(miniNote).not.toContainText('topplan-indent');

  const firstTask = miniNote.locator('.mini-task').filter({ hasText: '第一项' });
  const indentedTask = miniNote.locator('.mini-task').filter({ hasText: '缩进项' });
  const firstBox = await firstTask.boundingBox();
  const indentedBox = await indentedTask.boundingBox();
  expect(firstBox).toBeTruthy();
  expect(indentedBox).toBeTruthy();
  expect(indentedBox.x - firstBox.x).toBeGreaterThanOrEqual(20);

  await indentedTask.locator('input').check();
  await expect.poll(async () => (await snapshot(page)).content).toBe([
    '- [x] 第一项',
    '<!-- topplan-indent:2 -->',
    '- [x] 缩进项',
  ].join('\n'));
});

test('empty task row toggles in place without consuming neighbouring rows', async ({ page }) => {
  const emptyTaskDocument = [
    '##### 今日计划',
    '- [ ] 3.',
    '- [ ] ',
    '- [ ] ',
    '- [ ] ',
    '- [ ] 11',
  ].join('\n');
  await loadFixture(page, emptyTaskDocument);

  const before = await snapshot(page);
  const emptyTaskBlocks = before.debug.blocks.filter((block) => block.text === '- [ ] ');
  const target = emptyTaskBlocks[1];
  expect(target, JSON.stringify(before, null, 2)).toBeTruthy();
  await page.mouse.click(target.left + 60, (target.top + target.bottom) / 2);
  await page.waitForTimeout(80);

  for (let index = 0; index < 6; index += 1) {
    await clickTaskButton(page);
    const after = await snapshot(page);
    const lines = after.content.split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe('- [ ] 3.');
    expect(lines[2]).toBe('- [ ] ');
    expect(lines[3]).toBe(index % 2 === 0 ? '' : '- [ ] ');
    expect(lines[4]).toBe('- [ ] ');
    expect(lines[5]).toBe('- [ ] 11');
    expect(after.debug.selectedSourceLine).toBe(4);
  }
});

test('source mode removes an empty task marker without producing an invalid cursor', async ({ page }) => {
  await loadFixture(page, '- [ ] ');
  await page.click('button[title="启用源码模式"]');
  await page.waitForSelector('.cm-editor');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Home');
  await clickTaskButton(page);

  const after = await snapshot(page);
  expect(after.content).toBe('');
});

test('task button toggles the trailing blank line, not the previous text line', async ({ page }) => {
  await loadFixture(page);
  const before = await snapshot(page);
  const trailingBlank = before.debug.blocks.filter((block) => block.blank).at(-1);
  expect(trailingBlank, JSON.stringify(before, null, 2)).toBeTruthy();

  await clickBlockLeft(page, trailingBlank);
  await clickTaskButton(page);

  const after = await snapshot(page);
  const lines = after.content.split('\n');
  expect(lines[10]).toBe('3.');
  expect(lines[11]).toBe('- [ ] ');
});

test('repeated toggles preserve preceding blank lines', async ({ page }) => {
  await loadFixture(page);
  const before = await snapshot(page);
  const line3Block = before.debug.blocks.find((block) => block.line === 11);
  expect(line3Block, JSON.stringify(before, null, 2)).toBeTruthy();
  const originalBlankCount = before.content.split('\n').filter((line) => line === '').length;

  for (let index = 0; index < 4; index += 1) {
    const current = await snapshot(page);
    const block = current.debug.blocks.find((item) => item.line === 11);
    expect(block, JSON.stringify(current, null, 2)).toBeTruthy();
    await clickBlockLeft(page, block);
    await clickTaskButton(page);
  }

  const after = await snapshot(page);
  expect(after.content.split('\n').filter((line) => line === '').length).toBe(originalBlankCount);
  expect(after.content.split('\n')[10]).toBe('3.');
});

test('mini note hides time labels while keeping the task text', async ({ page }) => {
  await loadFixture(
    page,
    '- [x] 1. 已完成 <span data-topplan-time="2026/7/21 14:30">2026/7/21 14:30</span>',
  );

  await page.click('button[title="便签模式"]');
  const miniNote = page.locator('.mini-note-content');
  await expect(miniNote).toContainText('1. 已完成');
  await expect(miniNote).not.toContainText('2026/7/21');
});

test('mini note renders blockquotes without exposing markdown markers', async ({ page }) => {
  await loadFixture(page, ['> 上午', '> **重点事项**'].join('\n'));

  await page.click('button[title="便签模式"]');
  const quotes = page.locator('.mini-quote');
  await expect(quotes).toHaveCount(2);
  await expect(quotes.nth(0)).toHaveText('上午');
  await expect(quotes.nth(1)).toHaveText('重点事项');
  await expect(quotes.nth(0)).toHaveCSS('border-left-style', 'solid');
  await expect(page.locator('.mini-note-content')).not.toContainText('>');
});

test('mini note opacity applies to the complete surface including its content', async ({ page }) => {
  await loadFixture(page, ['##### 今日计划', '- [ ] 测试任务'].join('\n'));
  await page.evaluate(() => window.__TOPPLAN_TEST__.setMiniNoteAppearance({opacity: 0.4}));

  await page.click('button[title="便签模式"]');
  const shell = page.locator('.mini-note-shell');
  await expect(shell).toHaveCSS('opacity', '0.4');
  await expect(shell).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(shell.locator('.mini-heading')).toBeVisible();
  await expect(shell.locator('.mini-task input[type="checkbox"]')).toBeVisible();
});

test('mini note edit button supports modifying and deleting Markdown text', async ({ page }) => {
  await loadFixture(page, ['##### 原始计划', '', '- [ ] 保留任务', '删除这行'].join('\n'));

  await page.click('button[title="便签模式"]');
  await page.click('button[title="编辑便签内容"]');
  const heading = page.locator('.mini-heading .mini-line-text');
  const taskText = page.locator('.mini-task .mini-line-text');
  const deletableText = page.locator('.mini-text .mini-line-text');
  await expect(heading).toHaveAttribute('contenteditable', 'true');
  await expect(page.locator('.mini-note-content')).not.toContainText('#####');
  await heading.fill('修改后的计划');
  await taskText.fill('保留任务已修改');
  await deletableText.fill('');

  await expect.poll(async () => (await snapshot(page)).content).toBe(['##### 修改后的计划', '', '- [ ] 保留任务已修改', ''].join('\n'));
  await page.click('button[title="完成编辑便签"]');
  await expect(heading).not.toHaveAttribute('contenteditable', 'true');
  await expect(page.locator('.mini-note-content')).toContainText('修改后的计划');
  await expect(page.locator('.mini-note-content')).not.toContainText('删除这行');
});

test('checking a parent task checks all visually indented children', async ({ page }) => {
  const document = [
    '- [ ] 6. 建模流程梳理',
    '<!-- topplan-indent:2 -->',
    '- [ ] 已有代码梳理',
    '<!-- topplan-indent:2 -->',
    '- [ ] 加个UI壳',
  ].join('\n');
  await loadFixture(page, document);
  await page.click('button[title="便签模式"]');
  await page.locator('.mini-task').filter({ hasText: '建模流程梳理' }).locator('input').check();

  await expect.poll(async () => (await snapshot(page)).content).toBe(
    document.replaceAll('- [ ]', '- [x]'),
  );
});

test('unchecking a parent task unchecks all visually indented children', async ({ page }) => {
  const document = [
    '- [x] 6. 建模流程梳理',
    '<!-- topplan-indent:2 -->',
    '- [x] 已有代码梳理',
  ].join('\n');
  await loadFixture(page, document);
  await page.click('button[title="便签模式"]');
  await page.locator('.mini-task').filter({ hasText: '建模流程梳理' }).locator('input').uncheck();

  await expect.poll(async () => (await snapshot(page)).content).toBe(
    document.replaceAll('- [x]', '- [ ]'),
  );
});

test('rich editor can uncheck a completed parent task and its children', async ({ page }) => {
  const document = [
    '- [x] 6. 建模流程梳理',
    '<!-- topplan-indent:2 -->',
    '- [x] 已有代码梳理',
  ].join('\n');
  await loadFixture(page, document);
  await page.locator('.plan-editor .cm-content input[type="checkbox"]').first().uncheck();

  await expect.poll(async () => (await snapshot(page)).content.trimEnd()).toBe(
    document.replaceAll('- [x]', '- [ ]').trimEnd(),
  );
});

test('checking every child automatically checks its parent', async ({ page }) => {
  const document = [
    '- [ ] 6. 建模流程梳理',
    '<!-- topplan-indent:2 -->',
    '- [x] 已有代码梳理',
    '<!-- topplan-indent:2 -->',
    '- [ ] 加个UI壳',
  ].join('\n');
  await loadFixture(page, document);
  await page.click('button[title="便签模式"]');
  await page.locator('.mini-task').filter({ hasText: '加个UI壳' }).locator('input').check();

  await expect.poll(async () => (await snapshot(page)).content).toBe(
    document.replace('- [ ] 6.', '- [x] 6.').replace('- [ ] 加个UI壳', '- [x] 加个UI壳'),
  );
});

test('daily rollover splits partially completed child tasks and renumbers both sections', async ({ page }) => {
  await loadFixture(page);
  const previous = [
    '##### 一、今日计划',
    '',
    '- [ ] 6. **建模流程梳理**',
    '<!-- topplan-indent:2 -->',
    '- [ ] **已有代码梳理，更流程化、规范化**',
    '<!-- topplan-indent:2 -->',
    '- [x] **加个UI壳；**',
    '',
    '##### 二、近日完成',
    '',
    '- [x] 8. 旧完成项 <span data-topplan-time="2026/7/18">2026/7/18</span>',
  ].join('\n');

  const rolled = await page.evaluate(
    ({ markdown, date }) => window.__TOPPLAN_TEST__.createDailyMarkdown(markdown, date),
    { markdown: previous, date: '2026-07-21' },
  );

  expect(rolled).toContain('- [ ] 1. **建模流程梳理**\n<!-- topplan-indent:2 -->\n- [ ] **已有代码梳理，更流程化、规范化**');
  expect(rolled).toContain('- [ ] 1. **建模流程梳理**\n<!-- topplan-indent:2 -->\n- [x] **加个UI壳；** <span data-topplan-time="2026/7/21">2026/7/21</span>');
  expect(rolled).toContain('- [x] 2. 旧完成项 <span data-topplan-time="2026/7/18">2026/7/18</span>');
  expect(rolled).not.toContain('- [ ] 6.');
});

test('daily creation follows Chinese statutory holidays and adjusted workdays', async ({ page }) => {
  await loadFixture(page);
  const result = await page.evaluate(() => ({
    nationalDay: window.__TOPPLAN_TEST__.isOfficialChineseWorkday('2026-10-01'),
    adjustedSaturday: window.__TOPPLAN_TEST__.isOfficialChineseWorkday('2026-10-10'),
  }));

  expect(result.nationalDay).toBe(false);
  expect(result.adjustedSaturday).toBe(true);
});

test('daily rollover preserves notes and indentation metadata inside completed task groups', async ({ page }) => {
  await loadFixture(page);
  const previous = [
    '##### 一、今日计划',
    '',
    '##### 二、近日完成',
    '',
    '- [x] 4. 已完成父项',
    '父项说明保持原位',
    '<!-- topplan-indent:2 -->',
    '- [x] 已完成子项',
  ].join('\n');

  const rolled = await page.evaluate(
    ({ markdown, date }) => window.__TOPPLAN_TEST__.createDailyMarkdown(markdown, date),
    { markdown: previous, date: '2026-07-21' },
  );

  expect(rolled).toContain('- [x] 1. 已完成父项\n父项说明保持原位\n<!-- topplan-indent:2 -->\n- [x] 已完成子项');
});

test('split view renders editable left and right documents and either close button exits split mode', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));

  await expect(page.locator('.document-pane')).toHaveCount(2);
  await expect(page.locator('.left-pane')).toContainText('长期计划');
  await expect(page.locator('.right-pane')).toContainText('今日工作');

  await page.locator('.left-pane .pane-close-button').click();
  await expect(page.locator('.document-pane')).toHaveCount(1);

  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));
  await page.locator('.right-pane .pane-close-button').click();
  await expect(page.locator('.document-pane')).toHaveCount(1);
  await expect(page.locator('.right-pane')).toContainText('长期计划');
});

test('titlebar places the maximize control between minimize and hide', async ({ page }) => {
  await loadFixture(page);

  const controls = await page.locator('.window-actions > button').evaluateAll((buttons) => {
    return buttons.map((button) => button.getAttribute('aria-label') ?? button.getAttribute('title'));
  });

  expect(controls.indexOf('便签模式') + 1).toBe(controls.indexOf('设置'));
  await expect(page.locator('.bottom-bar .settings-toggle')).toHaveCount(0);
  expect(controls.indexOf('最大化/还原')).toBe(controls.indexOf('最小化') + 1);
  expect(controls.indexOf('隐藏窗口')).toBe(controls.indexOf('最大化/还原') + 1);
});

test('settings opens separately with left navigation and a plain parameters area', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await loadFixture(page);
  const before = await page.locator('.primary-surface').boundingBox();
  const settings = await openSettings(page);
  await expect(settings.getByRole('button', {name: '最小化'})).toBeVisible();
  await expect(page.locator('.primary-surface')).toHaveCount(1);
  expect(await page.locator('.primary-surface').boundingBox()).toEqual(before);
  await expect(page.locator('.settings-window')).toHaveCount(0);
  await expect(settings.locator('.settings-categories button')).toHaveText(['常规与数据', '外观与便签', '随手记', '智能整理']);
  await expect(settings.locator('.settings-section').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(settings.getByLabel('数据目录', {exact: true})).toBeEditable();
  await expect(settings.getByRole('button', {name: '应用', exact: true})).toBeDisabled();
  const fieldSurface = async locator => locator.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.borderColor, style.borderRadius, style.backgroundColor, style.boxShadow, style.height];
  });
  const workspaceSurface = await fieldSurface(settings.locator('.settings-workspace-path'));
  expect(await fieldSurface(settings.getByRole('button', {name: '应用', exact: true}))).toEqual(workspaceSurface);
  await settings.getByLabel('数据目录', {exact: true}).fill('D:/Plans');
  await expect(settings.getByRole('button', {name: '应用', exact: true})).toBeEnabled();
  await settings.getByLabel('启动后打开', {exact: true}).selectOption('quickNotes');
  await expect(settings.getByLabel('启动后打开', {exact: true})).toHaveValue('quickNotes');
  await settings.getByRole('button', {name: '外观与便签', exact: true}).click();
  await settings.getByRole('slider', {name: '便签透明度'}).fill('40');
  await expect(settings.locator('.mini-opacity-row strong')).toHaveText('40%');
  await expect(settings.locator('.settings-mini-preview > div')).toHaveCSS('opacity', '0.4');
  const controls = await settings.locator('.settings-appearance-controls').boundingBox();
  await expect(settings.locator('.settings-mini-preview')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(settings.locator('.settings-mini-preview')).toHaveCSS('background-image', 'none');
  const preview = await settings.locator('.settings-preview-note').boundingBox();
  expect(preview.x).toBeGreaterThanOrEqual(controls.x + controls.width);
  expect(preview.y).toBeCloseTo(controls.y);
  expect(preview.height).toBeCloseTo(controls.height);
  const headingBaseline = await settings.getByRole('heading', {name: '语言与界面'}).evaluate(element => {
    const baseline = document.createElement('span');
    baseline.style.display = 'inline-block';
    element.append(baseline);
    const y = baseline.getBoundingClientRect().bottom;
    baseline.remove();
    return y;
  });
  const previewGrip = await settings.locator('.settings-preview-note-head > span').boundingBox();
  expect(Math.abs(headingBaseline - (previewGrip.y + previewGrip.height / 2))).toBeLessThan(2);
  const slider = await settings.getByRole('slider', {name: '便签透明度'}).boundingBox();
  const palette = await settings.getByRole('group', {name: '便签背景色'}).boundingBox();
  expect(palette.x).toBeCloseTo(slider.x);
  expect(palette.width).toBeCloseTo(slider.width);
  await expect(settings.locator('.mini-color-preset')).toHaveCount(7);
  await settings.getByRole('button', {name: '便签背景色 #edf8f8'}).click();
  await expect(settings.locator('.settings-preview-note')).toHaveCSS('background-color', 'rgb(237, 248, 248)');
  await settings.getByRole('button', {name: '随手记', exact: true}).click();
  expect(await fieldSurface(settings.locator('.setting-path-row'))).toEqual(workspaceSurface);
  expect(await fieldSurface(settings.locator('.hotkey-capture'))).toEqual(workspaceSurface);
  await settings.getByRole('button', {name: '智能整理', exact: true}).click();
  await expect(settings.getByLabel('服务', {exact: true})).toHaveValue('opencode-go');
  await expect(settings.getByLabel('模型', {exact: true}).locator('option').first()).toHaveText('自动选择免费模型');
  await expect(settings.getByRole('button', {name: '刷新可用模型'})).toBeVisible();
  await expect(settings.getByRole('heading', {name: 'AI 连接'})).toBeVisible();
  const prompt = settings.getByLabel('润色提示词', {exact: true});
  await expect(prompt).toHaveCSS('resize', 'none');
  for (const field of [settings.getByLabel('服务', {exact: true}), settings.locator('.setting-key-row'), settings.locator('.settings-image-limit input'), prompt]) {
    expect((await fieldSurface(field)).slice(0, 4)).toEqual(workspaceSurface.slice(0, 4));
  }
  const compactHeight = (await prompt.boundingBox()).height;
  await settings.getByRole('button', {name: '展开编辑', exact: true}).first().click();
  await expect.poll(async () => (await prompt.boundingBox()).height).toBeGreaterThan(compactHeight + 50);
  await Promise.all([
    settings.waitForEvent('close'),
    settings.getByRole('button', {name: '关闭设置', exact: true}).click(),
  ]);
  await page.getByRole('button', {name: '打开文件列表', exact: true}).click();
  await expect(page.locator('.file-sidebar')).toBeVisible();
});

test('single pane does not draw an active divider below the titlebar', async ({ page }) => {
  await loadFixture(page, ['##### 一、今日计划', '', '- [ ] 1. 测试任务'].join('\n'));

  const singlePaneShadow = await page.locator('.right-pane').evaluate((element) => getComputedStyle(element).boxShadow);
  expect(singlePaneShadow).toBe('none');
});

test('split panes do not draw an active divider below the titlebar', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));

  const paneShadows = await page.locator('.document-pane').evaluateAll((panes) => {
    return panes.map((pane) => getComputedStyle(pane).boxShadow);
  });
  expect(paneShadows).toEqual(['none', 'none']);
});

test('mini note scrollbar track starts below the top controls', async ({ page }) => {
  await loadFixture(page, ['##### 一、今日计划', '', '- [ ] 1. 测试任务'].join('\n'));
  await page.click('button[title="便签模式"]');
  const miniContent = page.locator('.mini-note-content');
  const scrollbarTrackTop = await miniContent.evaluate((element) => {
    return Number.parseFloat(getComputedStyle(element, '::-webkit-scrollbar-track').marginBlockStart) || 0;
  });
  expect(scrollbarTrackTop).toBeGreaterThanOrEqual(46);
});

test('mini note top center is a draggable move zone', async ({ page }) => {
  await loadFixture(page, ['##### 一、今日计划', '', '- [ ] 1. 测试任务'].join('\n'));
  await page.click('button[title="便签模式"]');
  const topHitTarget = await page.locator('.mini-note-shell').evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.left + box.width / 2, box.top + 7);
    return target?.className ?? '';
  });
  expect(topHitTarget).toContain('mini-move-zone');
});

test('mini note controls stay above the scrollbar clearance area', async ({ page }) => {
  await loadFixture(page, ['##### 一、今日计划', '', '- [ ] 1. 测试任务'].join('\n'));
  await page.click('button[title="便签模式"]');
  await expect(page.locator('.mini-exit')).toBeVisible();

  const controlTops = await page.locator('.mini-exit').evaluateAll((controls) => {
    return controls.map((control) => Number.parseFloat(getComputedStyle(control).top));
  });
  expect(controlTops).toEqual([5]);
});

test('mini note top controls center their icons and reveal inactive controls on hover', async ({ page }) => {
  await page.goto(`${TOPPLAN_TEST_URL}?topplanMode=mini`);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  await page.evaluate(async (value) => window.__TOPPLAN_TEST__.setDocument(value), ['##### 一、今日计划', '', '- [ ] 1. 测试任务'].join('\n'));
  await page.click('button[title="便签模式"]');
  await expect(page.locator('.mini-note-shell')).toBeVisible();

  const geometry = await page.locator('.mini-edit, .mini-click-through, .mini-exit, .mini-close').evaluateAll((controls) => {
    return controls.map((control) => {
      const button = control.getBoundingClientRect();
      const icon = control.querySelector('svg').getBoundingClientRect();
      const style = getComputedStyle(control);
      return {
        className: control.className,
        left: button.left,
        deltaX: Math.abs(button.left + button.width / 2 - (icon.left + icon.width / 2)),
        deltaY: Math.abs(button.top + button.height / 2 - (icon.top + icon.height / 2)),
        padding: style.padding,
      };
    });
  });

  expect(geometry).toHaveLength(4);
  for (const control of geometry) {
    expect(control.deltaX, control.className).toBeLessThanOrEqual(0.5);
    expect(control.deltaY, control.className).toBeLessThanOrEqual(0.5);
    expect(control.padding, control.className).toBe('0px');
  }
  expect([...geometry].sort((a, b) => a.left - b.left).map((control) => control.className)).toEqual([
    'mini-edit',
    'mini-exit',
    'mini-close',
    'mini-click-through',
  ]);
  await page.locator('.mini-note-shell').hover();
  for (const selector of ['.mini-edit', '.mini-click-through', '.mini-exit', '.mini-close']) {
    await expect(page.locator(selector)).toHaveCSS('opacity', '0.52');
  }
});

test('active click-through control keeps the exit button visible', async ({ page }) => {
  await page.goto(`${TOPPLAN_TEST_URL}?topplanMode=mini-control&parent=bWluaS1ub3RlLXRlc3Q`);
  const control = page.locator('.mini-through-control');
  await expect(control).toBeVisible();

  const appearance = await page.evaluate(() => {
    const shellStyle = getComputedStyle(document.querySelector('.app-shell'));
    const buttonStyle = getComputedStyle(document.querySelector('.mini-through-control'));
    const accentProbe = document.createElement('span');
    accentProbe.style.color = 'var(--accent)';
    document.body.append(accentProbe);
    const accentColor = getComputedStyle(accentProbe).color;
    accentProbe.remove();
    return {
      shellBackground: shellStyle.backgroundColor,
      shellBorder: shellStyle.borderTopWidth,
      buttonBackground: buttonStyle.backgroundColor,
      buttonBorder: buttonStyle.borderTopWidth,
      buttonColor: buttonStyle.color,
      buttonOpacity: buttonStyle.opacity,
      buttonShadow: buttonStyle.boxShadow,
      accentColor,
      hasIcon: Boolean(document.querySelector('.mini-through-control svg')),
    };
  });

  expect(appearance).toEqual({
    shellBackground: 'rgba(0, 0, 0, 0)',
    shellBorder: '0px',
    buttonBackground: 'rgba(0, 0, 0, 0)',
    buttonBorder: '0px',
    buttonColor: appearance.accentColor,
    buttonOpacity: '0.3',
    buttonShadow: 'none',
    accentColor: appearance.accentColor,
    hasIcon: true,
  });
});

test('split view keeps the file sidebar overlaid instead of consuming an editor column', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));
  await page.locator('.app-menu-toggle').click();

  const layout = await page.evaluate(() => {
    const workspace = document.querySelector('.workspace-main').getBoundingClientRect();
    const sidebar = document.querySelector('.file-sidebar');
    const documents = document.querySelector('.document-layout').getBoundingClientRect();
    return {
      sidebarPosition: getComputedStyle(sidebar).position,
      workspaceWidth: workspace.width,
      documentWidth: documents.width,
    };
  });
  expect(layout.sidebarPosition).toBe('absolute');
  expect(Math.abs(layout.workspaceWidth - layout.documentWidth)).toBeLessThanOrEqual(1);
});

test('split sidebar keeps the same width as the normal sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1260, height: 900 });
  await loadFixture(page);
  await page.locator('.app-menu-toggle').click();
  const normalWidth = await page.locator('.file-sidebar').evaluate((sidebar) => sidebar.getBoundingClientRect().width);

  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));
  const splitWidth = await page.locator('.file-sidebar').evaluate((sidebar) => sidebar.getBoundingClientRect().width);
  expect(splitWidth).toBe(normalWidth);
});

test('split sidebar uses outline-only rows and persistent blue split icons for both files', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));
  await page.locator('.app-menu-toggle').click();

  const appearance = await page.locator('.file-list-item.active, .file-list-item.split-active').evaluateAll((rows) => {
    const accentProbe = document.createElement('span');
    accentProbe.style.color = 'var(--accent)';
    document.body.append(accentProbe);
    const accentColor = getComputedStyle(accentProbe).color;
    accentProbe.remove();
    return rows.map((row) => {
      const rowStyle = getComputedStyle(row);
      const buttonStyle = getComputedStyle(row.querySelector('.file-split-button'));
      return {
        className: row.className,
        rowBackground: rowStyle.backgroundColor,
        rowBorder: rowStyle.borderTopColor,
        buttonBackground: buttonStyle.backgroundColor,
        buttonColor: buttonStyle.color,
        buttonOpacity: buttonStyle.opacity,
        buttonShadow: buttonStyle.boxShadow,
        accentColor,
      };
    });
  });

  expect(appearance).toHaveLength(2);
  expect(new Set(appearance.map((item) => item.rowBackground)).size).toBe(1);
  expect(new Set(appearance.map((item) => item.rowBorder)).size).toBe(1);
  for (const item of appearance) {
    expect(item.buttonBackground, item.className).toBe('rgba(0, 0, 0, 0)');
    expect(item.buttonColor, item.className).toBe(item.accentColor);
    expect(item.buttonOpacity, item.className).toBe('1');
    expect(item.buttonShadow, item.className).toBe('none');
  }
});

test('split view leaves sidebar and toolbar controls clickable', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));
  await page.locator('.app-menu-toggle').click();

  const settings = await openSettings(page);
  await settings.close();
  if (!(await page.locator('.file-sidebar').isVisible())) await page.locator('.app-menu-toggle').click();

  await page.locator('.file-list-item.split-active .file-split-button').click();
  await expect(page.locator('.document-pane')).toHaveCount(1);
});

test('settings fields stay aligned inside a padded content column', async ({ page }) => {
  await loadFixture(page);
  const settings = await openSettings(page);
  await settings.getByRole('button', {name: '智能整理', exact: true}).click();
  await settings.getByLabel('服务', {exact: true}).selectOption('compatible');

  const layout = await settings.evaluate(() => {
    const body = document.querySelector('.settings-page-body');
    const content = document.querySelector('.settings-content');
    const controls = [...document.querySelectorAll('.setting-row-control > input')].map((input) => input.getBoundingClientRect());
    const style = body ? getComputedStyle(body) : null;
    return {
      bodyLeft: body?.getBoundingClientRect().left ?? 0,
      bodyRight: body?.getBoundingClientRect().right ?? 0,
      contentLeft: content?.getBoundingClientRect().left ?? 0,
      contentRight: content?.getBoundingClientRect().right ?? 0,
      paddingBottom: Number.parseFloat(style?.paddingBottom ?? '0'),
      controlRights: controls.map((rect) => rect.right),
    };
  });

  expect(layout.contentLeft - layout.bodyLeft).toBeGreaterThanOrEqual(15);
  expect(layout.bodyRight - layout.contentRight).toBeGreaterThanOrEqual(15);
  expect(layout.paddingBottom).toBeGreaterThanOrEqual(24);
  expect(Math.max(...layout.controlRights) - Math.min(...layout.controlRights)).toBeLessThan(1);
});

test('quick notes settings keep compact controls and secondary labels out of the editor', async ({ page }) => {
  await loadFixture(page);
  const settings = await openSettings(page);
  await settings.getByRole('button', {name: '智能整理', exact: true}).click();
  await settings.getByLabel('服务', {exact: true}).selectOption('compatible');

  const layout = await settings.evaluate(() => {
    const refresh = document.querySelector('.usage-refresh');
    const prompt = document.querySelector('.prompt-editor');
    const pricingHeading = [...document.querySelectorAll('.settings-section-heading h3')].find((heading) => heading.textContent?.includes('计费参数'));
    const pricingSection = pricingHeading?.closest('.settings-section');
    const pricingLabels = pricingSection ? [...pricingSection.querySelectorAll('.setting-row > span:first-child')].map((label) => label.textContent ?? '') : [];
    const compactRows = [...document.querySelectorAll('.settings-window .setting-row')].map((row) => row.getBoundingClientRect().height);
    return {
      refreshText: refresh?.textContent?.trim() ?? '',
      refreshWhiteSpace: refresh ? getComputedStyle(refresh).whiteSpace : '',
      refreshHeight: refresh?.getBoundingClientRect().height ?? 0,
      promptFont: prompt ? getComputedStyle(prompt).fontFamily : '',
      pageFont: getComputedStyle(document.querySelector('.settings-window') ?? document.body).fontFamily,
      hasVariableHint: [...document.querySelectorAll('.setting-note')].some((note) => note.textContent?.includes('{content}')),
      pricingUnit: pricingHeading?.parentElement?.querySelector('.settings-section-unit')?.textContent?.trim() ?? '',
      pricingLabels,
      maxRowHeight: Math.max(...compactRows),
    };
  });

  expect(layout.refreshText).toBe('刷新');
  expect(layout.refreshWhiteSpace).toBe('nowrap');
  expect(layout.refreshHeight).toBeLessThanOrEqual(32);
  expect(layout.promptFont).toBe(layout.pageFont);
  expect(layout.hasVariableHint).toBe(false);
  expect(layout.pricingUnit).toBe('(¥/1M tokens)');
  expect(layout.pricingLabels).toEqual(['缓存命中输入', '缓存未命中输入', '输出']);
  expect(layout.maxRowHeight).toBeLessThanOrEqual(34);
});

test('split mini note mode targets both panes in left-to-right order', async ({ page }) => {
  await loadFixture(page);
  await page.evaluate(async () => window.__TOPPLAN_TEST__.setSplitDocuments('# 长期计划', '# 今日工作'));

  const paths = await page.evaluate(() => window.__TOPPLAN_TEST__.getMiniNotePaths());
  expect(paths).toEqual(['__topplan_test__/left.md', '__topplan_test__/right.md']);
});

test('narrow single-pane sidebar still covers the full workspace height', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await loadFixture(page);
  await page.locator('.app-menu-toggle').click();

  const offsets = await page.evaluate(() => {
    const workspace = document.querySelector('.workspace-main').getBoundingClientRect();
    const sidebar = document.querySelector('.file-sidebar').getBoundingClientRect();
    return {
      top: sidebar.top - workspace.top,
      bottom: workspace.bottom - sidebar.bottom,
    };
  });
  expect(offsets).toEqual({ top: 0, bottom: 0 });
});

test('rich editor resizes images from the bottom-right and persists width metadata', async ({ page }) => {
  const imageMarkdown = `前面的内容\n\n![](data:image/png;base64,${ONE_PIXEL_PNG}|120)\n\n后面的内容`;
  await loadFixture(page, imageMarkdown);

  const image = page.locator('.plan-editor .plan-image img');
  const handle = page.locator('.plan-editor .cm-content [data-resize-handle="bottom-right"]');
  await expect(image).toHaveCount(1);
  await expect(handle).toHaveCount(1);
  await image.hover();

  const handleCorner = await handle.evaluate((element) => {
    const marker = getComputedStyle(element, '::before');
    return {
      content: marker.content,
      borderRightStyle: marker.borderRightStyle,
      borderBottomStyle: marker.borderBottomStyle,
      borderBottomRightRadius: marker.borderBottomRightRadius,
    };
  });
  expect(handleCorner.content).toBe('""');
  expect(handleCorner.borderRightStyle).toBe('solid');
  expect(handleCorner.borderBottomStyle).toBe('solid');
  expect(Number.parseFloat(handleCorner.borderBottomRightRadius)).toBeGreaterThan(0);

  const before = await image.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) };
  });
  expect(before.width).toBeGreaterThanOrEqual(120);
  expect(before.height).toBeGreaterThan(0);

  const handleBox = await handle.boundingBox();
  if (!handleBox) {
    throw new Error('Image resize handle is not measurable.');
  }
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 36, handleBox.y + handleBox.height / 2 + 36, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);

  const after = await image.evaluate((element) => Number.parseFloat(getComputedStyle(element).width));
  expect(after).toBeGreaterThan(before.width + 20);
  const saved = await snapshot(page);
  const width = saved.content.match(/\|(\d+)\)/)?.[1];
  expect(Number(width)).toBeGreaterThan(120);
});

test('rich editor drags an image node to a different content position', async ({ page }) => {
  const imageMarkdown = `前面的内容\n\n![](data:image/png;base64,${ONE_PIXEL_PNG}|120)\n\n后面的内容`;
  await loadFixture(page, imageMarkdown);

  const image = page.locator('.plan-editor .plan-image img');
  const imageBox = await image.boundingBox();
  const target = page.locator('.plan-editor .cm-line').last();
  const targetBox = await target.boundingBox();
  if (!imageBox || !targetBox) {
    throw new Error('Image drag geometry is not measurable.');
  }

  await page.mouse.move(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(260);
  await page.mouse.move(targetBox.x + Math.max(4, targetBox.width - 4), targetBox.y + targetBox.height + 16, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(180);

  const saved = await snapshot(page);
  expect(saved.content.indexOf('后面的内容')).toBeLessThan(saved.content.indexOf('![](data:image/png'));
});

test('rich editor moves an image after a long-press pointer drag', async ({ page }) => {
  const imageMarkdown = `前面的内容\n\n![](data:image/png;base64,${ONE_PIXEL_PNG}|120)\n\n后面的内容`;
  await loadFixture(page, imageMarkdown);

  const target = page.locator('.plan-editor .cm-line').last();
  const targetBox = await target.boundingBox();
  if (!targetBox) {
    throw new Error('Image drag target is not measurable.');
  }

  const image = await page.locator('.plan-editor .plan-image img').boundingBox();
  expect(image).toBeTruthy();
  await page.mouse.move(image.x + image.width / 2, image.y + image.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(260);
  await page.mouse.move(targetBox.x + targetBox.width - 4, targetBox.y + targetBox.height / 2 + 1);
  await expect(page.locator('.image-drop-caret')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.image-drop-caret')).toHaveCount(0);
  const saved = await snapshot(page);
  expect(saved.content.indexOf('后面的内容')).toBeLessThan(saved.content.indexOf('![](data:image/png'));
});

test('rich editor keeps resized images left aligned and inline with neighboring content', async ({ page }) => {
  const imageMarkdown = [
    `![](data:image/png;base64,${ONE_PIXEL_PNG}|120)`,
    '',
    `左侧文字 ![](data:image/png;base64,${ONE_PIXEL_PNG}|80) 右侧文字`,
  ].join('\n');
  await loadFixture(page, imageMarkdown);

  const layout = await page.evaluate(() => {
    const paragraphs = [...document.querySelectorAll('.plan-editor .cm-line')].filter(line => line.querySelector('.plan-image'));
    const images = [...document.querySelectorAll('.plan-editor .plan-image img')];
    const firstParagraph = paragraphs[0];
    const secondParagraph = paragraphs[1];
    const firstImage = images[0];
    const secondImage = images[1];
    const firstImageContainer = firstImage?.closest('[data-resize-container]');
    const summarizeChildren = (element) => [...(element?.childNodes ?? [])].map((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return `text:${node.textContent}`;
      }
      return node instanceof HTMLElement ? `${node.tagName}:${node.dataset.node ?? ''}` : node.nodeName;
    });
    const firstParagraphBox = firstParagraph?.getBoundingClientRect();
    const firstImageBox = firstImage?.getBoundingClientRect();
    const secondImageContainer = secondImage?.closest('[data-resize-container]');
    return {
      firstImageLeftOffset: (firstImageBox?.left ?? 0) - (firstParagraphBox?.left ?? 0),
      firstContainerWidth: firstImageContainer?.getBoundingClientRect().width ?? 0,
      secondContainerWidth: secondImageContainer?.getBoundingClientRect().width ?? 0,
      secondParagraphWidth: secondParagraph?.getBoundingClientRect().width ?? 0,
      secondChildren: summarizeChildren(secondParagraph),
    };
  });

  expect(layout.firstImageLeftOffset).toBeLessThanOrEqual(2);
  expect(layout.firstContainerWidth).toBeLessThan(layout.secondParagraphWidth);
  expect(layout.secondContainerWidth).toBeLessThan(layout.secondParagraphWidth);
  expect(layout.secondChildren.filter((child) => child.startsWith('text:')).length).toBeGreaterThanOrEqual(2);
});

test('resized quick note card images keep their width after auto-save', async ({ page }) => {
  await page.goto(TOPPLAN_TEST_URL);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  const today = localDateKey();
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, args.markdown),
    { date: today, markdown: `## 09:30\n![](data:image/png;base64,${ONE_PIXEL_PNG}|90)` },
  );
  await page.waitForSelector('.qn-card .ProseMirror img');

  const image = page.locator('.qn-card .ProseMirror img:not(.ProseMirror-separator)');
  const handle = page.locator('.qn-card .ProseMirror [data-resize-handle="bottom-right"]');
  await image.hover();
  const handleBox = await handle.boundingBox();
  if (!handleBox) {
    throw new Error('Quick note image resize handle is not measurable.');
  }
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 28, handleBox.y + handleBox.height / 2 + 28, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(850);

  const files = await page.evaluate(() => Object.fromEntries(window.__TOPPLAN_TEST__.quickNotesMock.files));
  const saved = files[`${today}.md`];
  const width = saved?.match(/\|(\d+)\)/)?.[1];
  expect(Number(width)).toBeGreaterThan(90);
});
