import { expect, test } from '@playwright/test';

const TOPPLAN_TEST_URL = process.env.TOPPLAN_TEST_URL ?? 'http://127.0.0.1:1430/';

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function loadPage(page) {
  await page.goto(TOPPLAN_TEST_URL);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
}

async function setQuickNotes(page, date, markdown) {
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, args.markdown),
    { date, markdown },
  );
  await page.waitForSelector('.qn-view');
  await page.waitForTimeout(200);
}

async function qnState(page) {
  return page.evaluate(() => window.__TOPPLAN_TEST__.getQuickNotesState());
}

async function helpers(page) {
  return page.evaluate(() => window.__TOPPLAN_TEST__.quickNotesHelpers);
}

async function dispatchPasteThenStaleCtrlEnter(page, selector) {
  await page.evaluate((editorSelector) => {
    const editor = document.querySelector(editorSelector);
    if (!(editor instanceof HTMLElement)) {
      throw new Error(`Editor not found: ${editorSelector}`);
    }
    const dispatch = (type, init) => {
      editor.dispatchEvent(new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        ...init,
      }));
    };
    dispatch('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    dispatch('keydown', { key: 'v', code: 'KeyV', ctrlKey: true });
    dispatch('keyup', { key: 'v', code: 'KeyV', ctrlKey: true });
    dispatch('keyup', { key: 'Control', code: 'ControlLeft', ctrlKey: false });
    // Some desktop input paths can report the released modifier on the next key event.
    dispatch('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true });
    dispatch('keyup', { key: 'Enter', code: 'Enter', ctrlKey: true });
  }, selector);
}

async function dispatchCtrlEnter(page, selector) {
  await page.evaluate((editorSelector) => {
    const editor = document.querySelector(editorSelector);
    if (!(editor instanceof HTMLElement)) {
      throw new Error(`Editor not found: ${editorSelector}`);
    }
    const dispatch = (type, init) => {
      editor.dispatchEvent(new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        ...init,
      }));
    };
    dispatch('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    dispatch('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true });
    dispatch('keyup', { key: 'Enter', code: 'Enter', ctrlKey: true });
    dispatch('keyup', { key: 'Control', code: 'ControlLeft', ctrlKey: false });
  }, selector);
}

test('quickNotes helpers split entries, escape separators and parse AI output', async ({ page }) => {
  await loadPage(page);
  const h = await helpers(page);

  const entries = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.splitEntries('## 09:30\n第一条内容\n\n---\n\n## 14:30\n第二条内容\n\n- - -\n仍是第二条');
  });
  expect(entries).toHaveLength(2);
  expect(entries[0].time).toBe('09:30');
  expect(entries[0].lines).toEqual(['第一条内容']);
  expect(entries[1].time).toBe('14:30');
  expect(entries[1].lines).toEqual(['第二条内容', '', '- - -', '仍是第二条']);

  const appended = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.appendEntry('## 09:30\n第一条', '新内容', '2025-01-13T10:00:00');
  });
  expect(appended).toContain('## 10:00');
  expect(appended).toContain('\n\n---\n\n## 10:00\n新内容');

  const escaped = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.appendEntry('## 09:30\n正文', '第一段\n---\n第二段', '2025-01-13T10:00:00');
  });
  expect(escaped).toContain('第一段\n- - -\n第二段');

  const titled = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.extractAiTitle('# 会议记录\n\n正文内容');
  });
  expect(titled.title).toBe('会议记录');
  expect(titled.body).toBe('正文内容');

  const documentTitle = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    const markdown = '# 手动标题\n\n## 09:30\n**正文标题**\n\n---\n\n## 14:30\n![](QuickNotes/images/note.png)';
    return {
      title: tools.extractQuickNoteTitle(markdown),
      preview: tools.quickNotePreviewTitle(markdown),
      entries: tools.splitEntries(markdown),
      renamed: tools.setQuickNoteTitle(markdown, '新标题'),
      cleared: tools.setQuickNoteTitle(markdown, ''),
    };
  });
  expect(documentTitle.title).toBe('手动标题');
  expect(documentTitle.preview).toBe('正文标题');
  expect(documentTitle.entries).toHaveLength(2);
  expect(documentTitle.entries[0].time).toBe('09:30');
  expect(documentTitle.renamed).toMatch(/^# 新标题\n\n## 09:30/);
  expect(documentTitle.cleared).toMatch(/^## 09:30/);

  const contentFallbacks = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return {
      image: tools.quickNotePreviewTitle('## 09:30\n![](QuickNotes/images/note.png)'),
      code: tools.quickNotePreviewTitle('## 09:30\n```\n```'),
      text: tools.quickNotePreviewTitle('## 09:30\n[ ]'),
    };
  });
  expect(contentFallbacks.image).toBe('[图片]');
  expect(contentFallbacks.code).toBe('[代码]');
  expect(contentFallbacks.text).toBeNull();

  const keywords = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.extractAiKeywords('总结内容\n\n---\n\n关键词：会议、待办、灵感');
  });
  expect(keywords.keywords).toEqual(['会议', '待办', '灵感']);
  expect(keywords.body).toBe('总结内容');

  const range = await page.evaluate(() => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    return tools.quickNoteDateRange('week', '2025-01-15T00:00:00');
  });
  expect(range.start).toBe(new Date(2025, 0, 13).toISOString()); // 周一
  expect(range.end).toBe(new Date(2025, 0, 19, 23, 59, 59, 999).toISOString());
});

test('quick notes view lists today entries newest first and adds a new entry', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n早上的想法\n\n---\n\n## 14:30\n下午的记录');

  const state = await qnState(page);
  expect(state.dayCount).toBe(1);
  expect(state.cardCount).toBe(2);
  expect(state.entries).toEqual(['## 14:30\n下午的记录', '## 09:30\n早上的想法']); // 倒序

  await page.locator('.qn-composer-editor-host .ProseMirror').fill('晚上补充一条');
  await page.click('button:has-text("记一条")');
  await page.waitForTimeout(250);

  const after = await qnState(page);
  expect(after.cardCount).toBe(3);
  expect(after.entries[0]).toContain('晚上补充一条');
});

test('long quick notes composer content shares the scroll surface with its cards', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 08:30\n已有卡片');

  const longText = Array.from({ length: 45 }, (_, index) => `输入框第 ${index + 1} 行，用于确认随手记输入框的滚动。`).join('\n');
  const editor = page.locator('.qn-composer-editor-host .ProseMirror');
  await editor.fill(longText);
  const scroll = page.locator('.qn-scroll-content');
  await scroll.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.waitForTimeout(1200);
  await expect(scroll).not.toHaveClass(/qn-scroll-visible/);

  const layout = await page.evaluate(() => {
    const view = document.querySelector('.qn-view');
    const scroll = document.querySelector('.qn-scroll-content');
    const host = document.querySelector('.qn-composer-editor-host');
    const composerBox = document.querySelector('.qn-composer-box');
    const grid = document.querySelector('.qn-grid');
    const card = document.querySelector('.qn-card');
    const toolbar = document.querySelector('.qn-toolbar');
    if (
      !(view instanceof HTMLElement)
      || !(scroll instanceof HTMLElement)
      || !(host instanceof HTMLElement)
      || !(composerBox instanceof HTMLElement)
      || !(grid instanceof HTMLElement)
      || !(card instanceof HTMLElement)
      || !(toolbar instanceof HTMLElement)
    ) {
      return null;
    }
    const scrollStyle = getComputedStyle(scroll);
    const style = getComputedStyle(host);
    const composerStyle = getComputedStyle(composerBox.parentElement);
    const gridStyle = getComputedStyle(grid);
    const viewRect = view.getBoundingClientRect();
    const scrollRect = scroll.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const composerBoxRect = composerBox.getBoundingClientRect();
    const gridRect = grid.getBoundingClientRect();
    const toolbarRect = toolbar.getBoundingClientRect();
    return {
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
      clientHeight: host.clientHeight,
      scrollHeight: host.scrollHeight,
      scrollOverflowY: scrollStyle.overflowY,
      scrollbarWidth: scrollStyle.scrollbarWidth,
      scrollbarColor: scrollStyle.scrollbarColor,
      scrollbarOpacity: scrollStyle.getPropertyValue('--qn-scrollbar-opacity'),
      thumbColor: getComputedStyle(scroll, '::-webkit-scrollbar-thumb').backgroundColor,
      scrollClientHeight: scroll.clientHeight,
      scrollHeightTotal: scroll.scrollHeight,
      gridOverflowY: gridStyle.overflowY,
      scrollTop: scroll.scrollTop,
      scrollTopEdge: scrollRect.top,
      scrollBottomEdge: scrollRect.bottom,
      hostTop: hostRect.top,
      hostBottom: hostRect.bottom,
      composerPaddingLeft: composerStyle.paddingLeft,
      composerPaddingRight: composerStyle.paddingRight,
      gridPaddingLeft: gridStyle.paddingLeft,
      gridPaddingRight: gridStyle.paddingRight,
      composerRight: composerBoxRect.right,
      gridRight: gridRect.right,
      scrollClientRight: scrollRect.left + scroll.clientWidth,
      scrollOffsetWidth: scroll.offsetWidth,
      scrollClientWidth: scroll.clientWidth,
      cardTop: card.getBoundingClientRect().top,
      cardBottom: card.getBoundingClientRect().bottom,
      toolbarTop: toolbarRect.top,
      viewTop: viewRect.top,
      viewBottom: viewRect.bottom,
      toolbarBottom: toolbarRect.bottom,
    };
  });
  expect(layout).not.toBeNull();
  expect(layout.overflowY).toBe('visible');
  expect(layout.maxHeight).toBe('none');
  expect(layout.clientHeight).toBeGreaterThan(500);
  expect(layout.scrollHeight).toBe(layout.clientHeight);
  expect(layout.scrollOverflowY).toBe('auto');
  expect(layout.scrollbarWidth).toBe('thin');
  expect(layout.scrollbarColor).toContain('rgba(0, 0, 0, 0)');
  expect(layout.scrollbarOpacity).toBe('0');
  expect(layout.thumbColor).toMatch(/rgba\(116, 139, 164, 0\)/);
  expect(layout.scrollHeightTotal).toBeGreaterThan(layout.scrollClientHeight);
  expect(layout.gridOverflowY).toBe('visible');
  expect(layout.composerPaddingLeft).toBe('9px');
  expect(layout.composerPaddingRight).toBe('0px');
  expect(layout.gridPaddingLeft).toBe('9px');
  expect(layout.gridPaddingRight).toBe('0px');
  expect(Math.abs(layout.composerRight - layout.scrollClientRight)).toBeLessThanOrEqual(1);
  expect(Math.abs(layout.gridRight - layout.scrollClientRight)).toBeLessThanOrEqual(1);
  expect(layout.toolbarTop).toBeGreaterThanOrEqual(layout.viewTop);
  expect(layout.toolbarBottom).toBeLessThanOrEqual(layout.viewBottom);
  expect(layout.hostTop).toBeGreaterThanOrEqual(layout.scrollTopEdge - 1);
  expect(layout.cardTop).toBeGreaterThan(layout.hostBottom);

  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(async () => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(scroll).toHaveClass(/qn-scroll-visible/);
  await page.waitForTimeout(40);
  const fadeInOpacity = await scroll.evaluate((element) => Number(getComputedStyle(element).getPropertyValue('--qn-scrollbar-opacity')));
  expect(fadeInOpacity).toBeGreaterThan(0);
  expect(fadeInOpacity).toBeLessThan(1);
  await expect.poll(async () => scroll.evaluate((element) => Number(getComputedStyle(element).getPropertyValue('--qn-scrollbar-opacity')))).toBe(1);

  await expect.poll(async () => scroll.evaluate((element) => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor)).toBe('rgba(116, 139, 164, 0.16)');

  const fadeOutSamples = await page.evaluate(() => new Promise((resolve) => {
    const element = document.querySelector('.qn-scroll-content');
    if (!(element instanceof HTMLElement)) {
      resolve([]);
      return;
    }
    let fadeOutStartedAt = null;
    const samples = [];
    const observer = new MutationObserver(() => {
      if (fadeOutStartedAt !== null || element.classList.contains('qn-scroll-visible')) {
        return;
      }
      fadeOutStartedAt = performance.now();
      requestAnimationFrame(sample);
    });
    const sample = (now) => {
      samples.push(Number(getComputedStyle(element).getPropertyValue('--qn-scrollbar-opacity')));
      if (fadeOutStartedAt !== null && now - fadeOutStartedAt >= 80) {
        observer.disconnect();
        resolve(samples);
        return;
      }
      requestAnimationFrame(sample);
    };
    observer.observe(element, { attributes: true, attributeFilter: ['class'] });
    element.dispatchEvent(new Event('scroll'));
  }));
  expect(fadeOutSamples.some((opacity) => opacity > 0 && opacity < 1)).toBe(true);
  await expect.poll(async () => scroll.evaluate((element) => Number(getComputedStyle(element).getPropertyValue('--qn-scrollbar-opacity')))).toBe(0);

  const bottomLayout = await scroll.evaluate((element) => {
    const scrollRect = element.getBoundingClientRect();
    const hostRect = element.querySelector('.qn-composer-editor-host')?.getBoundingClientRect();
    const cardRect = element.querySelector('.qn-card')?.getBoundingClientRect();
    return {
      scrollTop: element.scrollTop,
      scrollBottom: scrollRect.bottom,
      hostBottom: hostRect?.bottom ?? 0,
      cardTop: cardRect?.top ?? 0,
      cardBottom: cardRect?.bottom ?? 0,
    };
  });
  expect(bottomLayout.scrollTop).toBeGreaterThan(0);
  expect(bottomLayout.hostBottom).toBeLessThanOrEqual(bottomLayout.scrollBottom + 1);
  expect(bottomLayout.cardTop).toBeGreaterThanOrEqual(bottomLayout.scrollTop - 1);
  expect(bottomLayout.cardBottom).toBeLessThanOrEqual(bottomLayout.scrollBottom + 1);
});

test('long main editor content exposes a visible scrollbar for the document surface', async ({ page }) => {
  await loadPage(page);
  const longText = Array.from({ length: 70 }, (_, index) => `主编辑器第 ${index + 1} 行完整内容，用于确认长内容可以滚动查看。`).join('\n');
  await page.evaluate((markdown) => window.__TOPPLAN_TEST__.setDocument(markdown), `# 长文\n${longText}`);

  const surface = page.locator('.document-surface');
  const metrics = await surface.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      overflowY: style.overflowY,
      scrollbarWidth: style.scrollbarWidth,
      scrollbarColor: style.scrollbarColor,
      thumbColor: getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    };
  });

  expect(metrics.overflowY).toBe('auto');
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  expect(metrics.scrollbarWidth).toBe('thin');
  expect(metrics.scrollbarColor).toContain('rgba(116, 139, 164, 0.2)');
  expect(metrics.thumbColor).not.toBe('rgba(0, 0, 0, 0)');

  await surface.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(async () => surface.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test('quick notes does not submit when Enter inherits a stale Ctrl modifier after Ctrl+V', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '');

  const editor = page.locator('.qn-composer-editor-host .ProseMirror');
  await editor.fill('粘贴后的内容');
  await dispatchPasteThenStaleCtrlEnter(page, '.qn-composer-editor-host .ProseMirror');
  await page.waitForTimeout(150);

  expect((await qnState(page)).cardCount).toBe(0);
  await expect(editor).toContainText('粘贴后的内容');
  await expect(editor.locator('p')).toHaveCount(2);

  await dispatchCtrlEnter(page, '.qn-composer-editor-host .ProseMirror');
  await expect.poll(async () => (await qnState(page)).cardCount).toBe(1);
});

test('logo and date range open the quick notes sidebar and switch days', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDateKey(yesterdayDate);

  await setQuickNotes(page, yesterday, '## 08:30\n昨天的记录');
  await setQuickNotes(page, today, '# 今天标题\n\n## 09:30\n今天的记录');

  await page.locator('.app-menu-toggle').click();
  const sidebar = page.locator('.qn-sidebar');
  await expect(sidebar).toBeVisible();
  await expect(sidebar.locator('.qn-sidebar-item')).toHaveCount(2);
  await expect(sidebar.locator('.qn-sidebar-item').first()).toContainText('今天标题');
  await expect(sidebar.locator('.qn-sidebar-item').first()).toContainText(today);
  await expect(sidebar.locator('.qn-sidebar-item').first()).toContainText('1 条');

  const itemOpacity = await sidebar.locator('.qn-sidebar-item').nth(1).evaluate((item) => {
    const edit = item.querySelector('.qn-title-edit');
    return edit ? getComputedStyle(edit).opacity : '';
  });
  expect(itemOpacity).toBe('0');

  await sidebar.locator(`.qn-sidebar-item[data-day="${yesterday}.md"] .qn-sidebar-select`).click();
  await expect(page.locator('.qn-sidebar')).toHaveCount(0);
  const switched = await qnState(page);
  expect(switched.rangeKey).toBe(yesterday.replace(/-/g, ''));
  expect(switched.entries[0]).toContain('昨天的记录');

  await page.locator('.qn-range-label').click();
  await expect(page.locator('.qn-sidebar')).toBeVisible();
  await page.locator('.app-menu-toggle').click();
  await expect(page.locator('.qn-sidebar')).toHaveCount(0);
});

test('quick notes utility controls and sidebar rows keep the compact visual contract', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = localDateKey(yesterdayDate);
  await setQuickNotes(page, yesterday, '## 08:30\n昨天的记录');
  await setQuickNotes(page, today, '# 今天标题\n\n## 09:30\n今天的记录');

  await page.locator('.qn-range-label').click();
  const layout = await page.evaluate(() => {
    const todayButton = document.querySelector('.qn-today-button');
    const aiButton = document.querySelector('.qn-search-ai-button');
    const item = document.querySelector('.qn-sidebar-item');
    const select = item?.querySelector('.qn-sidebar-select');
    const title = item?.querySelector('.qn-sidebar-title');
    const count = item?.querySelector('.qn-sidebar-count');
    const date = item?.querySelector('.qn-sidebar-date');
    const edit = item?.querySelector('.qn-title-edit');
    const list = document.querySelector('.qn-sidebar-list');
    const rect = (element) => {
      const value = element?.getBoundingClientRect();
      return value ? { left: value.left, top: value.top, width: value.width, height: value.height } : null;
    };
    return {
      today: rect(todayButton),
      ai: rect(aiButton),
      todayAiGap: todayButton && aiButton ? aiButton.getBoundingClientRect().left - todayButton.getBoundingClientRect().right : null,
      todayCalendar: Boolean(todayButton?.querySelector('.qn-today-calendar')),
      todayCalendarSize: todayButton?.querySelector('.qn-today-calendar')?.getBoundingClientRect().width ?? null,
      todayLocator: Boolean(todayButton?.querySelector('.qn-today-locator')),
      todayLocatorSize: todayButton?.querySelector('.qn-today-locator')?.getBoundingClientRect().width ?? null,
      aiSpark: Boolean(aiButton?.querySelector('.qn-ai-spark')),
      aiText: aiButton?.querySelector('.qn-ai-glyph')?.textContent,
      aiTextSize: aiButton?.querySelector('.qn-ai-glyph') ? getComputedStyle(aiButton.querySelector('.qn-ai-glyph')).fontSize : null,
      selectBackground: select ? getComputedStyle(select).backgroundColor : null,
      editPosition: edit ? getComputedStyle(edit).position : null,
      itemBorderWidth: item ? getComputedStyle(item).borderTopWidth : null,
      itemBorderColor: item ? getComputedStyle(item).borderTopColor : null,
      listGap: list ? getComputedStyle(list).gap : null,
      title: rect(title),
      count: rect(count),
      date: rect(date),
      groupDate: document.querySelector('.qn-group-date')?.textContent,
      groupBorderTop: document.querySelector('.qn-group') ? getComputedStyle(document.querySelector('.qn-group')).borderTopStyle : null,
    };
  });

  expect(layout.today).not.toBeNull();
  expect(layout.ai).not.toBeNull();
  expect(Math.abs(layout.today.width - layout.ai.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(layout.today.height - layout.ai.height)).toBeLessThanOrEqual(1);
  expect(layout.todayAiGap).toBeGreaterThan(0);
  expect(layout.todayCalendar).toBe(true);
  expect(layout.todayCalendarSize).toBeLessThanOrEqual(11);
  expect(layout.todayLocator).toBe(true);
  expect(layout.todayLocatorSize).toBeLessThanOrEqual(6);
  expect(layout.aiSpark).toBe(true);
  expect(layout.aiText).toBe('AI');
  expect(Number.parseFloat(layout.aiTextSize)).toBeLessThanOrEqual(7);
  const now = new Date();
  expect(layout.groupDate).toBe(`${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`);
  expect(layout.groupBorderTop).toBe('none');
  expect(layout.selectBackground).toBe('rgba(0, 0, 0, 0)');
  expect(layout.editPosition).toBe('absolute');
  expect(layout.itemBorderWidth).toBe('1px');
  expect(layout.itemBorderColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(layout.listGap).toBe('6px');
  expect(layout.title.left).toBeCloseTo(layout.count.left, 0);
  expect(layout.count.top).toBeCloseTo(layout.date.top, 0);
  expect(layout.count.left).toBeLessThan(layout.date.left);
});

test('quick notes sidebar prefers AI titles and persists edited titles', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '# 原始手动标题\n\n## 09:30\n正文内容');
  await page.evaluate((todayLocal) => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    const aiName = tools.polishFileName('AI 标题', todayLocal.replace(/-/g, ''));
    window.__TOPPLAN_TEST__.setQuickNotesAiFile('__topplan_test__/QuickNotes/ai/' + aiName + '.md', '润色内容');
  }, today);
  await setQuickNotes(page, today, '# 原始手动标题\n\n## 09:30\n正文内容');

  await page.locator('.qn-range-label').click();
  const item = page.locator(`.qn-sidebar-item[data-day="${today}.md"]`);
  await expect(item.locator('.qn-sidebar-title')).toHaveText('AI 标题');
  await item.hover();
  await item.locator('.qn-title-edit').click();
  const input = item.locator('.qn-sidebar-title-input');
  await expect(input).toBeVisible();
  await input.fill('新的侧栏标题');
  await input.press('Enter');
  await expect(item.locator('.qn-sidebar-title')).toHaveText('新的侧栏标题');

  const state = await qnState(page);
  expect(state.polishNames).toEqual(['ai提炼的精炼版：新的侧栏标题 - ' + today.replace(/-/g, '') + '.md']);
  const files = await page.evaluate(() => Object.fromEntries(window.__TOPPLAN_TEST__.quickNotesMock.files));
  expect(files[`${today}.md`]).toMatch(/^# 新的侧栏标题\n\n## 09:30/);
});

test('quick notes sidebar truncates long titles but keeps the full hover preview', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const longTitle = '这是一个非常非常长的手动标题用于测试侧栏截断效果';
  await setQuickNotes(page, today, `# ${longTitle}\n\n## 09:30\n正文内容`);

  await page.locator('.qn-range-label').click();
  const title = page.locator(`.qn-sidebar-item[data-day="${today}.md"] .qn-sidebar-title`);
  await expect(title).toHaveClass(/overflowing/);
  const metrics = await title.evaluate((element) => {
    const style = getComputedStyle(element);
    const button = element.closest('button');
    const after = getComputedStyle(element, '::after');
    return {
      overflow: style.overflow,
      marker: after.content,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      hoverTitle: button?.getAttribute('title') ?? '',
    };
  });

  expect(metrics.overflow).toBe('hidden');
  expect(metrics.marker).toBe('".."');
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  expect(metrics.hoverTitle).toBe(longTitle);
});

test('quick notes header uses explicit titles and range-aware date fallback', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const date = new Date();
  const dayLabel = `${date.getMonth() + 1}月${date.getDate()}日`;
  await setQuickNotes(page, today, '## 09:30\n![](QuickNotes/images/note.png)');
  await expect(page.locator('.qn-header-title')).toHaveText(dayLabel);
  await page.locator('.app-menu-toggle').click();
  await expect(page.locator(`.qn-sidebar-item[data-day="${today}.md"] .qn-sidebar-title`)).toHaveText('[图片]');
  await page.locator('.app-menu-toggle').click();

  await setQuickNotes(page, today, '## 09:30\n[ ]');
  await page.locator('.app-menu-toggle').click();
  await expect(page.locator(`.qn-sidebar-item[data-day="${today}.md"] .qn-sidebar-title`)).toHaveText('[标题待编辑，点击查看正文..]');
  await page.locator('.app-menu-toggle').click();

  await setQuickNotes(page, today, '# 手动标题\n\n## 09:30\n正文内容');
  await expect(page.locator('.qn-header-title')).toHaveText('手动标题');

  await page.locator('.qn-range-switch button:has-text("周")').click();
  await expect(page.locator('.qn-header-title')).toContainText('–');
  await expect(page.locator('.qn-range-label-week')).toHaveCount(1);
  await page.locator('.qn-range-switch button:has-text("月")').click();
  await expect(page.locator('.qn-header-title')).toContainText('–');
  await expect(page.locator('.qn-range-label-month')).toHaveCount(1);

  const utilityPositions = [];
  for (const label of ['天', '周', '月']) {
    await page.locator(`.qn-range-switch button:has-text("${label}")`).click();
    utilityPositions.push(await page.evaluate(() => ({
      today: document.querySelector('.qn-today-button')?.getBoundingClientRect().left ?? 0,
      ai: document.querySelector('.qn-search-ai-button')?.getBoundingClientRect().left ?? 0,
    })));
  }
  expect(Math.max(...utilityPositions.map((position) => position.today)) - Math.min(...utilityPositions.map((position) => position.today))).toBeLessThanOrEqual(0.5);
  expect(Math.max(...utilityPositions.map((position) => position.ai)) - Math.min(...utilityPositions.map((position) => position.ai))).toBeLessThanOrEqual(0.5);

  const widths = await page.evaluate(() => {
    const readWidth = (selector) => {
      const element = document.querySelector(selector);
      return element ? Number.parseFloat(getComputedStyle(element).width) : 0;
    };
    return { month: readWidth('.qn-range-label-month') };
  });
  await page.locator('.qn-range-switch button:has-text("天")').click();
  widths.day = await page.locator('.qn-range-label-day').evaluate((element) => Number.parseFloat(getComputedStyle(element).width));
  await page.locator('.qn-range-switch button:has-text("周")').click();
  widths.week = await page.locator('.qn-range-label-week').evaluate((element) => Number.parseFloat(getComputedStyle(element).width));
  expect(new Set([widths.day, widths.week, widths.month]).size).toBe(3);
});

test('pasted image is previewed in the composer and enables adding the note', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '');

  await page.evaluate(() => {
    const editor = document.querySelector('.qn-composer-editor-host .ProseMirror');
    if (!(editor instanceof HTMLElement)) {
      throw new Error('Composer editor not found.');
    }
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const bytes = Uint8Array.from(atob(pngBase64), (character) => character.charCodeAt(0));
    const file = new File([bytes], 'pasted.png', { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  });

  const pastedImage = page.locator('.qn-composer-editor-host img:not(.ProseMirror-separator)');
  await expect(pastedImage).toHaveCount(1);
  await expect
    .poll(() => pastedImage.getAttribute('src'))
    .toMatch(/^data:image\/png;base64,/);
  await expect(page.locator('.qn-add-button')).toBeEnabled();
});

test('composer actions stay inside the input frame and AI sits beside the search field', async ({ page }) => {
  await loadPage(page);
  await setQuickNotes(page, localDateKey(), '');

  const layout = await page.evaluate(() => {
    const box = document.querySelector('.qn-composer-box')?.getBoundingClientRect();
    const toolbar = document.querySelector('.qn-composer-toolbar')?.getBoundingClientRect();
    const search = document.querySelector('.qn-search');
    const ai = document.querySelector('.qn-search-ai-button');
    return {
      box,
      toolbar,
      searchContainsAi: Boolean(search && ai && search.contains(ai)),
      toolbarContainsAi: Boolean(ai && ai.parentElement?.classList.contains('qn-toolbar')),
      aiBeforeSearch: Boolean(ai && search && ai.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING),
      searchStartsWithIcon: Boolean(search?.firstElementChild?.tagName === 'svg'),
      placeholder: document.querySelector('.qn-composer-placeholder')?.textContent,
    };
  });

  expect(layout.searchContainsAi).toBe(false);
  expect(layout.toolbarContainsAi).toBe(true);
  expect(layout.aiBeforeSearch).toBe(true);
  expect(layout.searchStartsWithIcon).toBe(true);
  expect(layout.placeholder).toBe('随手记录点什么…');
  expect(layout.toolbar.left).toBeGreaterThanOrEqual(layout.box.left);
  expect(layout.toolbar.right).toBeLessThanOrEqual(layout.box.right);
  expect(layout.toolbar.bottom).toBeLessThanOrEqual(layout.box.bottom);
});

test('card content is directly editable and auto-saves only that entry', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n第一条\n\n---\n\n## 14:30\n第二条');

  const cards = page.locator('.qn-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1).locator('button[title="编辑"]')).toHaveCount(0);
  await expect(page.locator('.qn-card-editor')).toHaveCount(0);
  await expect(cards.nth(1).locator('.ProseMirror')).toBeEditable();
  await cards.nth(1).locator('.ProseMirror').fill('第一条（已修改）');
  await page.waitForTimeout(700);

  const state = await qnState(page);
  expect(state.cardCount).toBe(2);
  expect(state.entries[1]).toBe('## 09:30\n第一条（已修改）');
  expect(state.entries[0]).toBe('## 14:30\n第二条');
});

test('cards render Markdown in a compact stable editor surface', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n**重点**\n\n- 一条内容\n- 另一条内容');

  const card = page.locator('.qn-card').first();
  await expect(card.locator('.ProseMirror strong')).toHaveText('重点');
  await expect(card.locator('.ProseMirror li')).toHaveCount(2);
  await expect(card.locator('.ProseMirror')).toBeEditable();
  const metrics = await card.evaluate((element) => {
    const body = element.querySelector('.qn-card-body')?.getBoundingClientRect();
    const editor = element.querySelector('.ProseMirror');
    return { bodyHeight: body?.height ?? 0, fontSize: editor ? getComputedStyle(editor).fontSize : '' };
  });
  expect(metrics.bodyHeight).toBeGreaterThan(0);
  expect(Number.parseFloat(metrics.fontSize)).toBeLessThanOrEqual(11);
});

test('long card content expands without an internal scrollbar', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const longContent = Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行完整内容，用于确认卡片会自然撑开。`).join('\n');
  await setQuickNotes(page, today, `## 09:30\n${longContent}`);

  const metrics = await page.locator('.qn-card-body').first().evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      overflowY: style.overflowY,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      cardHeight: element.closest('.qn-card')?.getBoundingClientRect().height ?? 0,
    };
  });
  expect(metrics.overflowY).not.toBe('auto');
  expect(metrics.overflowY).not.toBe('scroll');
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
  expect(metrics.cardHeight).toBeGreaterThan(400);
});

test('AI generation keeps status in one frame and completed controls inside the AI document', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n一条记录');
  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock(
    ['# 测试标题\n', '\n生成中的内容'],
    1000,
  ));

  await page.click('button[title="生成 AI 润色版"]');
  const panel = page.locator('.qn-ai-panel');
  await expect(panel).toHaveCount(1);
  await expect(panel.locator('.qn-stream')).toHaveCount(1);
  await expect(panel.locator('.qn-stream .qn-ai-actions button')).toHaveCount(1);
  await expect(panel.locator('button[title="取消生成"]')).toHaveCount(1);
  await expect(panel.locator('.qn-loading-dots span')).toHaveCount(3);
  await expect(panel.locator('.qn-thinking-preview')).toHaveText('');
  const metrics = panel.locator('.qn-stream-metrics');
  await expect(metrics).toContainText('↑');
  await expect(metrics).toContainText('↓');
  await expect(metrics).toContainText('tok');
  await expect(metrics).not.toContainText('~');
  await expect(metrics).not.toContainText('%');
  await expect(panel.locator('.qn-token-arrow')).toHaveCount(2);
  const tokenColors = await panel.locator('.qn-token-arrow').evaluateAll((arrows) => arrows.map((arrow) => getComputedStyle(arrow).color));
  const metricColor = await metrics.evaluate((element) => getComputedStyle(element).color);
  expect(tokenColors[0]).toBe(tokenColors[1]);
  expect(tokenColors[0]).not.toBe(metricColor);
  await expect(panel.locator('.qn-stream-progress-bar')).toHaveCount(0);
  await expect(panel.locator('.qn-stream-body .ProseMirror')).toContainText('生成中的内容');
  await expect(page.locator('.qn-grid')).toHaveCount(0);
  const metricsRightWithoutThinking = await metrics.evaluate((element) => element.getBoundingClientRect().right);

  await page.click('button[title="取消生成"]');
  await expect(page.locator('.qn-ai-panel')).toHaveCount(0);

  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock(
    ['# 测试标题\n', '\n生成中的内容'],
    1000,
    ['旧的分析内容 '.repeat(80), '最新判断：保留完整正文'],
  ));
  await page.click('button[title="生成 AI 润色版"]');
  const thinkingPreview = panel.locator('.qn-thinking-preview');
  await expect(thinkingPreview).toContainText('最新判断：保留完整正文');
  await page.click('button[title="取消生成"]');
  const latestThinking = '新一句话的最新内容 ' + 'x'.repeat(300);
  await page.evaluate(
    (thinking) => window.__TOPPLAN_TEST__.setAiStreamMock(
      ['# 测试标题\n', '\n生成中的内容'],
      1000,
      ['同一句话的前半句。', thinking],
    ),
    latestThinking,
  );
  await page.click('button[title="生成 AI 润色版"]');
  await expect(panel.locator('.qn-thinking-preview')).toContainText('新一句话的最新内容');
  await expect(panel.locator('.qn-thinking-preview')).not.toContainText('同一句话的前半句');
  const thinkingLayout = await panel.locator('.qn-stream-head').evaluate((head) => {
    const preview = head.querySelector('.qn-thinking-preview');
    const metric = head.querySelector('.qn-stream-metrics');
    const cancel = head.querySelector('.qn-ai-actions');
    if (!(preview instanceof HTMLElement) || !(metric instanceof HTMLElement) || !(cancel instanceof HTMLElement)) {
      throw new Error('AI status row is incomplete.');
    }
    const previewStyle = getComputedStyle(preview);
    const metricRect = metric.getBoundingClientRect();
    const cancelRect = cancel.getBoundingClientRect();
    return {
      whiteSpace: previewStyle.whiteSpace,
      opacity: Number(previewStyle.opacity),
      clientHeight: preview.clientHeight,
      scrollHeight: preview.scrollHeight,
      clientWidth: preview.clientWidth,
      scrollWidth: preview.scrollWidth,
      scrollLeft: preview.scrollLeft,
      metricsRight: metricRect.right,
      metricsBeforeCancel: metricRect.right <= cancelRect.left,
    };
  });
  expect(thinkingLayout.whiteSpace).toBe('nowrap');
  expect(thinkingLayout.opacity).toBeLessThan(0.8);
  expect(thinkingLayout.scrollHeight).toBeLessThanOrEqual(thinkingLayout.clientHeight + 1);
  expect(thinkingLayout.scrollWidth).toBeGreaterThan(thinkingLayout.clientWidth);
  expect(thinkingLayout.scrollLeft).toBeGreaterThan(0);
  expect(thinkingLayout.scrollLeft + thinkingLayout.clientWidth).toBeGreaterThanOrEqual(thinkingLayout.scrollWidth - 1);
  expect(thinkingLayout.metricsRight).toBeCloseTo(metricsRightWithoutThinking, 0);
  expect(thinkingLayout.metricsBeforeCancel).toBe(true);

  await page.click('button[title="取消生成"]');
  await expect(page.locator('.qn-ai-panel')).toHaveCount(0);

  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock(['# 完成标题\n\n完成内容'], 30));
  await page.click('button[title="生成 AI 润色版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  const doc = page.locator('.qn-ai-doc');
  const actions = doc.locator('.qn-ai-doc-head .qn-ai-actions');
  await expect(actions).toHaveCount(1);
  await expect(actions.locator('button[title="重新生成 AI 润色版"]')).toHaveCount(1);
  await expect(actions.locator('button')).toHaveCount(3);
  await expect(actions.locator('.qn-ai-glyph').first()).toHaveText('原');
  await expect(actions.locator('button').last().locator('.qn-ai-glyph')).toHaveText('原');
  await expect(doc.locator('.qn-ai-doc-body .ProseMirror')).toContainText('完成内容');
  const layout = await doc.evaluate((element) => {
    const frame = element.getBoundingClientRect();
    const action = element.querySelector('.qn-ai-doc-head .qn-ai-actions')?.getBoundingClientRect();
    return action
      ? { actionInsideRight: action.right <= frame.right + 1, actionNearTop: action.top <= frame.top + 40 }
      : { actionInsideRight: false, actionNearTop: false };
  });
  expect(layout.actionInsideRight).toBe(true);
  expect(layout.actionNearTop).toBe(true);

  await page.click('button[title="显示原始版"]');
  await expect(page.locator('.qn-version-toggle .qn-ai-glyph')).toHaveText('AI');
  await expect(page.locator('.qn-group-actions button').last().locator('.qn-ai-glyph')).toHaveText('AI');
  await page.click('button[title="查看 AI 版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
});

test('AI completion keeps the full streamed Markdown body after switching editors', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n原始记录');
  const output = [
    '# 多段记录标题\n',
    '\n## 09:30\n第一段完整正文，包含需要保留的细节。\n',
    '\n- 第一项\n- 第二项\n',
    '\n---\n\n## 14:23\n第二段完整正文。\n\n关键词：记录、细节',
  ];
  await page.evaluate((chunks) => window.__TOPPLAN_TEST__.setAiStreamMock(chunks, 30), output);

  await page.click('button[title="生成 AI 润色版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('第一段完整正文，包含需要保留的细节。');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('第二段完整正文。');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('第一项');

  const state = await qnState(page);
  const aiFile = [...(await page.evaluate(() => Array.from(window.__TOPPLAN_TEST__.quickNotesMock.aiFiles.entries())))]
    .find(([path]) => path.includes('多段记录标题'));
  expect(aiFile?.[1]).toContain('第一段完整正文，包含需要保留的细节。');
  expect(aiFile?.[1]).toContain('第二段完整正文。');
  expect(state.lastAiRequest.thinking).toBe(true);
});

test('AI completion keeps streamed body when the done event contains only a partial snapshot', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n原始记录');
  const streamedOutput = '# 完整标题\n\n## 09:30\n完成事件截断时仍需保存的正文。\n\n- 列表内容\n\n关键词：正文';
  await page.evaluate(
    (output) => window.__TOPPLAN_TEST__.setAiStreamMock([output], 30, [], '# 完整标题\n'),
    streamedOutput,
  );

  await page.click('button[title="生成 AI 润色版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('完成事件截断时仍需保存的正文。');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('列表内容');

  const aiFiles = await page.evaluate(() => Array.from(window.__TOPPLAN_TEST__.quickNotesMock.aiFiles.entries()));
  expect(aiFiles.find(([path]) => path.includes('完整标题'))?.[1]).toContain('完成事件截断时仍需保存的正文。');
});

test('AI completion renders the saved body when Windows paths are normalized during refresh', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 09:30\nWindows 路径记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'C:\\TopPlanTest' },
  );
  await page.waitForSelector('.qn-view');
  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock([
    '# Windows 路径标题\n',
    '\n## 09:30\n刷新后仍需显示的完整正文。\n\n关键词：路径、正文',
  ]));

  await page.click('button[title="生成 AI 润色版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  const aiFiles = await page.evaluate(() => Array.from(window.__TOPPLAN_TEST__.quickNotesMock.aiFiles.entries()));
  expect(aiFiles.find(([path]) => path.includes('Windows 路径标题'))?.[1]).toContain('刷新后仍需显示的完整正文。');
  const documentBody = page.locator('.qn-ai-doc-body .ProseMirror');
  await expect(documentBody).toContainText('刷新后仍需显示的完整正文。');
});

test('AI completion keeps the AI view selected while the saved file is being refreshed', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n原始记录');
  await page.evaluate(() => window.__TOPPLAN_TEST__.setQuickNotesRefreshDelay(80));
  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock([
    '# 异步刷新标题\n',
    '\n## 09:30\n异步刷新后仍需显示的正文。',
  ], 10));

  await page.click('button[title="生成 AI 润色版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('异步刷新后仍需显示的正文。');
});

test('existing AI file body renders after asynchronous loading of a Windows path', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const aiName = 'ai提炼的精炼版：波谱方法条件辨析与验证 - ' + today.replace(/-/g, '') + '.md';
  const persistedBody = '## 14:20\n\n当前无谱方法可以可靠计算总风浪与涌浪波高。\n\n- 第一项完整正文\n- 第二项完整正文';
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\Haoiew\\000任务清单' },
  );
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesAiFile(args.path, args.content),
    {
      path: 'D:\\Haoiew\\000任务清单\\QuickNotes\\ai\\' + aiName,
      content: persistedBody,
    },
  );
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\Haoiew\\000任务清单' },
  );
  await page.click('button[title="查看 AI 版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('当前无谱方法可以可靠计算总风浪与涌浪波高。');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('第一项完整正文');
});

test('AI document updates when its Markdown arrives after the editor mounts', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const aiName = 'ai提炼的精炼版：异步正文 - ' + today.replace(/-/g, '') + '.md';
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\TopPlanTest' },
  );
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesAiFile(args.path, args.content),
    {
      path: 'D:\\TopPlanTest\\QuickNotes\\ai\\' + aiName,
      content: '## 14:20\n\n异步读取后仍需显示的完整正文。',
    },
  );
  await page.evaluate(() => window.__TOPPLAN_TEST__.setQuickNotesPolishReadDelay(100));
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\TopPlanTest' },
  );

  await page.click('button[title="查看 AI 版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('异步读取后仍需显示的完整正文。');
});

test('persisted AI Markdown with images, lists, separators and keywords remains visible', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  const aiName = 'ai提炼的精炼版：真实结果 - ' + today.replace(/-/g, '') + '.md';
  const persistedBody = [
    '## 14:20',
    '',
    '当前无谱方法可以可靠计算总风浪与涌浪波高。',
    '',
    '- 第一项完整正文',
    '- 第二项完整正文',
    '',
    '---',
    '',
    '## 14:37',
    '![](QuickNotes/images/topplan-test.png|303)',
    '',
    '图：方案A与原有统计条件对比',
    '',
    '---',
    '关键词：波谱分析、分区方法、条件筛选',
  ].join('\n');
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\Haoiew\\000任务清单' },
  );
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesAiFile(args.path, args.content),
    {
      path: 'D:\\Haoiew\\000任务清单\\QuickNotes\\ai\\' + aiName,
      content: persistedBody,
    },
  );
  await page.evaluate(
    (args) => window.__TOPPLAN_TEST__.setQuickNotesDocument(args.date, '## 14:20\n原始记录', args.workspaceRoot),
    { date: today, workspaceRoot: 'D:\\Haoiew\\000任务清单' },
  );
  await page.click('button[title="查看 AI 版"]');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('当前无谱方法可以可靠计算总风浪与涌浪波高。');
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('关键词：波谱分析、分区方法、条件筛选');
});

test('long AI quick notes output shares the quick-notes scroll surface', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n需要整理的原始记录');
  const output = [
    '# 长篇整理结果\n\n',
    Array.from({ length: 70 }, (_, index) => `第 ${index + 1} 段整理内容，用于确认长输出能够前后滚动查看。`).join('\n\n'),
  ];
  await page.evaluate((chunks) => window.__TOPPLAN_TEST__.setAiStreamMock(chunks, 30), output);

  await page.click('button[title="生成 AI 润色版"]');
  const doc = page.locator('.qn-ai-doc');
  const scroll = page.locator('.qn-scroll-content');
  const body = doc.locator('.qn-ai-doc-body');
  await expect(doc).toBeVisible();

  const layout = await doc.evaluate((element) => {
    const scrollElement = element.closest('.qn-scroll-content');
    const bodyElement = element.querySelector('.qn-ai-doc-body');
    const header = element.querySelector('.qn-ai-doc-head');
    if (
      !(scrollElement instanceof HTMLElement)
      || !(bodyElement instanceof HTMLElement)
      || !(header instanceof HTMLElement)
    ) {
      return null;
    }
    const scrollStyle = getComputedStyle(scrollElement);
    const style = getComputedStyle(bodyElement);
    const docRect = element.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    return {
      scrollOverflowY: scrollStyle.overflowY,
      scrollClientHeight: scrollElement.clientHeight,
      scrollHeight: scrollElement.scrollHeight,
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
      scrollbarColor: style.scrollbarColor,
      thumbColor: getComputedStyle(bodyElement, '::-webkit-scrollbar-thumb').backgroundColor,
      clientHeight: bodyElement.clientHeight,
      scrollHeight: bodyElement.scrollHeight,
      headerTop: headerRect.top,
      docTop: docRect.top,
      headerBottom: headerRect.bottom,
      docBottom: docRect.bottom,
    };
  });

  expect(layout).not.toBeNull();
  expect(layout.scrollOverflowY).toBe('auto');
  expect(layout.scrollHeight).toBeGreaterThan(layout.scrollClientHeight);
  expect(layout.overflowY).toBe('visible');
  expect(layout.maxHeight).toBe('none');
  expect(layout.headerTop).toBeGreaterThanOrEqual(layout.docTop);
  expect(layout.headerBottom).toBeLessThanOrEqual(layout.docBottom);

  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(async () => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(body.locator('.ProseMirror')).toContainText('第 70 段整理内容');
});

test('deleting a neighboring card does not lose a pending direct edit', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n第一条\n\n---\n\n## 14:30\n第二条');

  const cards = page.locator('.qn-card');
  await cards.nth(1).locator('.ProseMirror').fill('第二条（已修改）');
  await cards.nth(0).locator('button[title="删除这条"]').click();
  await page.waitForTimeout(700);

  const state = await qnState(page);
  expect(state.cardCount).toBe(1);
  expect(state.entries[0]).toBe('## 09:30\n第二条（已修改）');
});

test('deleting an entry and deleting a whole day', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n第一条\n\n---\n\n## 14:30\n第二条');

  const cards = page.locator('.qn-card');
  await cards.nth(0).hover();
  await cards.nth(0).locator('button[title="删除这条"]').click();
  await page.waitForTimeout(250);
  let state = await qnState(page);
  expect(state.cardCount).toBe(1);
  expect(state.entries[0]).toContain('第一条');

  // 删除当天（确认框）
  await page.click('.qn-group-delete');
  await page.waitForSelector('.qn-dialog');
  const dialogButtons = page.locator('.qn-dialog-actions .bottom-icon');
  const dialogButtonLayout = await dialogButtons.evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, width: rect.width, whiteSpace: getComputedStyle(button).whiteSpace };
    }),
  );
  expect(dialogButtonLayout).toHaveLength(2);
  expect(dialogButtonLayout[0].bottom).toBeCloseTo(dialogButtonLayout[1].bottom, 0);
  expect(dialogButtonLayout.every((button) => button.width > 0 && button.whiteSpace === 'nowrap')).toBe(true);
  await page.click('.qn-dialog button:has-text("确认")');
  await page.waitForTimeout(250);
  state = await qnState(page);
  expect(state.dayCount).toBe(0);
  expect(state.cardCount).toBe(0);
});

test('week and month views group days', async ({ page }) => {
  await loadPage(page);
  const today = new Date();
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const firstDayOfSameWeek = new Date(monthStart);
  if (firstDayOfSameWeek.getDay() === 0) {
    firstDayOfSameWeek.setDate(firstDayOfSameWeek.getDate() + 1);
  }
  const day1 = localDateKey(firstDayOfSameWeek);
  const day2 = localDateKey(new Date(firstDayOfSameWeek.getFullYear(), firstDayOfSameWeek.getMonth(), firstDayOfSameWeek.getDate() + 1));

  await setQuickNotes(page, day1, '## 08:00\n周一第一条');
  await setQuickNotes(page, day2, '## 09:00\n周二第一条');

  await page.click('.qn-sidebar-toggle');
  await page.locator(`.qn-sidebar-item[data-day="${day1}.md"] .qn-sidebar-select`).click();
  await expect.poll(async () => (await qnState(page)).range).toBe('day');

  await page.click('button:has-text("周")');
  await page.waitForTimeout(250);
  const state = await qnState(page);
  expect(state.dayCount).toBe(2);
  expect(state.cardCount).toBe(2);
  expect(state.rangeKey).toContain('_');

  await page.click('button:has-text("月")');
  await page.waitForTimeout(250);
  const monthState = await qnState(page);
  expect(monthState.dayCount).toBeGreaterThanOrEqual(2);
});

test('search finds entries and jumps to the day', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n关于周末计划的灵感\n\n---\n\n## 14:30\n普通记录');

  await page.fill('.qn-search input', '灵感');
  await page.waitForTimeout(300);
  const result = page.locator('.qn-search-result');
  await expect(result).toHaveCount(1);
  await result.first().click();
  await page.waitForTimeout(300);

  const state = await qnState(page);
  expect(state.rangeKey).toBe(today.replace(/-/g, ''));
  expect(state.cardCount).toBe(2);
});

test('AI polish sends the original note as structured context and toggles original/AI', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n今天的一堆想法');
  await page.evaluate((todayLocal) => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    const oldName = tools.polishFileName('旧标题', todayLocal.replace(/-/g, ''));
    window.__TOPPLAN_TEST__.setQuickNotesAiFile('__topplan_test__/QuickNotes/ai/' + oldName + '.md', '# 旧标题\n\n旧结果');
  }, today);
  await setQuickNotes(page, today, '## 09:30\n今天的一堆想法');
  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock(['# 精炼标题\n', '\n## 09:30\n润色后的想法\n\n---\n\n关键词：想法']));

  await page.click('button[title="查看 AI 版"]');
  await expect(page.locator('.qn-ai-doc')).toBeVisible();
  await page.click('button[title="重新生成 AI 润色版"]');
  await page.waitForTimeout(400);

  const state = await qnState(page);
  expect(state.snapshotDays).toHaveLength(1);
  expect(state.viewAi).toBe(true);
  expect(state.lastAiRequest.messages[0].role).toBe('system');
  expect(state.lastAiRequest.messages[1].role).toBe('user');
  expect(state.lastAiRequest.messages[1].content[0].text).toContain('今天的一堆想法');
  expect(state.polishNames).toEqual(['ai提炼的精炼版：精炼标题 - ' + today.replace(/-/g, '') + '.md']);
  await expect(page.locator('.qn-ai-doc-body .ProseMirror')).toContainText('润色后的想法');

  // 切换回原始
  await page.click('button[title="显示原始版"]');
  await page.waitForTimeout(150);
  const original = await qnState(page);
  expect(original.viewAi).toBe(false);

  // 再切到 AI 版
  await page.click('button[title="查看 AI 版"]');
  await page.waitForTimeout(150);
  const aiView = await qnState(page);
  expect(aiView.viewAi).toBe(true);
});

test('AI context keeps image references and reports unavailable image bytes', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n现场记录\n\n![](QuickNotes/images/现场.png)');
  await page.evaluate(() => window.__TOPPLAN_TEST__.setAiStreamMock(['# 图片记录\n\n已处理']));

  await page.click('button[title="生成 AI 润色版"]');
  await page.waitForTimeout(400);

  const state = await qnState(page);
  const context = state.lastAiRequest.messages[1].content[0].text;
  expect(context).toContain('QuickNotes/images/现场.png');
  expect(context).toContain('未发送图片');
});

test('AI summary export with existing file asks and adds suffix', async ({ page }) => {
  await loadPage(page);
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  await setQuickNotes(page, localDateKey(monday), '## 08:00\n周一的记录');

  // 预置周总结 AI 文件 + 已存在的同名导出文件
  await page.evaluate((todayLocal) => {
    const tools = window.__TOPPLAN_TEST__.quickNotesHelpers;
    const weekKey = tools.rangeKey('week', todayLocal);
    const aiName = tools.summaryFileName('周总结', weekKey);
    window.__TOPPLAN_TEST__.setQuickNotesAiFile('__topplan_test__/QuickNotes/ai/' + aiName + '.md', '# 周总结\n\n本周要点');
    window.__TOPPLAN_TEST__.setQuickNotesAiFile('__topplan_test__/' + aiName + '.md', '旧导出内容');
  }, localDateKey());

  // 重挂载以刷新快照
  await setQuickNotes(page, localDateKey(monday), '## 08:00\n周一的记录');

  await page.click('button:has-text("周")');
  await page.waitForTimeout(250);
  await page.click('button[title="查看 AI 版"]');
  await page.waitForTimeout(200);
  await page.click('button[title="导出到工作区"]');
  await page.waitForSelector('.qn-dialog');
  await page.click('.qn-dialog button:has-text("保留并追加序号")');
  await page.waitForTimeout(250);

  const notify = await page.locator('.qn-notify').textContent();
  expect(notify).toBeTruthy();
});

test('quick notes main view refreshes after quick-capture writes a cached day', async ({ page }) => {
  await loadPage(page);
  const today = localDateKey();
  await setQuickNotes(page, today, '## 09:30\n主界面已有');
  expect((await qnState(page)).cardCount).toBe(1);

  await page.evaluate((date) => {
    const testWindow = window.__TOPPLAN_TEST__;
    const mock = testWindow.quickNotesMock;
    mock?.files.set(
      `${date}.md`,
      '## 09:30\n主界面已有\n\n---\n\n## 17:10\n弹窗新记录',
    );
    window.dispatchEvent(new CustomEvent('quick-notes-changed', { detail: { fileName: `${date}.md` } }));
  }, today);

  await expect.poll(async () => (await qnState(page)).cardCount).toBe(2);
  expect((await qnState(page)).entries[0]).toContain('弹窗新记录');
});

test('quick capture appends today note and keeps the flomo-style editor live', async ({ page }) => {
  await page.goto(`${TOPPLAN_TEST_URL}?topplanMode=quick-capture`);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  const today = localDateKey();
  await page.evaluate(
    ({ date }) => window.__TOPPLAN_TEST__.setQuickCaptureDocument(date, '## 08:30\n已有记录'),
    { date: today },
  );

  const editor = page.locator('.quick-capture-editor .ProseMirror');
  await expect(editor).toBeEditable();
  await expect(page.locator('.quick-capture-placeholder')).toHaveText('现在的想法是...');
  await editor.fill('刚想到的新记录');
  await page.click('[aria-label="无序列表"]');
  await expect(editor.locator('li')).toHaveCount(1);
  await page.click('[aria-label="文字格式"]');
  await expect(page.locator('.quick-capture-format-menu button')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('.quick-capture-send')).toBeEnabled();
  await page.click('[aria-label="插入标签"]');
  await page.click('.quick-capture-send');

  const state = await page.evaluate(() => window.__TOPPLAN_TEST__.getQuickCaptureState());
  const files = Object.fromEntries(state.files);
  expect(files[`${today}.md`]).toContain('已有记录');
  expect(files[`${today}.md`]).toContain('刚想到的新记录');
  expect(files[`${today}.md`]).toContain('\n\n---\n\n## ');
});

test('quick capture Ctrl+Enter submits directly and clears the editor', async ({ page }) => {
  await page.goto(`${TOPPLAN_TEST_URL}?topplanMode=quick-capture`);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  const today = localDateKey();
  await page.evaluate(
    ({ date }) => window.__TOPPLAN_TEST__.setQuickCaptureDocument(date, '## 08:30\n已有记录'),
    { date: today },
  );

  const editor = page.locator('.quick-capture-editor .ProseMirror');
  await editor.fill('快捷键提交的新记录');
  await page.keyboard.press('Control+Enter');
  await expect(editor).toHaveText('');

  const state = await page.evaluate(() => window.__TOPPLAN_TEST__.getQuickCaptureState());
  const files = Object.fromEntries(state.files);
  expect(files[`${today}.md`]).toContain('快捷键提交的新记录');
});

test('quick capture does not submit when Enter inherits a stale Ctrl modifier after Ctrl+V', async ({ page }) => {
  await page.goto(`${TOPPLAN_TEST_URL}?topplanMode=quick-capture`);
  await page.waitForFunction(() => window.__TOPPLAN_TEST__);
  const today = localDateKey();
  await page.evaluate(
    ({ date }) => window.__TOPPLAN_TEST__.setQuickCaptureDocument(date, ''),
    { date: today },
  );

  const editor = page.locator('.quick-capture-editor .ProseMirror');
  await editor.fill('快捷弹窗粘贴后的内容');
  await dispatchPasteThenStaleCtrlEnter(page, '.quick-capture-editor .ProseMirror');
  await page.waitForTimeout(150);

  const state = await page.evaluate(() => window.__TOPPLAN_TEST__.getQuickCaptureState());
  const files = Object.fromEntries(state.files);
  expect(files[`${today}.md`]).toBe('');
  await expect(editor).toContainText('快捷弹窗粘贴后的内容');
  await expect(editor.locator('p')).toHaveCount(2);

  await dispatchCtrlEnter(page, '.quick-capture-editor .ProseMirror');
  await expect.poll(async () => {
    const nextState = await page.evaluate(() => window.__TOPPLAN_TEST__.getQuickCaptureState());
    return Object.fromEntries(nextState.files)[`${today}.md`];
  }).toContain('快捷弹窗粘贴后的内容');
});
