import { expect, test } from '@playwright/test';

const TOPPLAN_TEST_URL = process.env.TOPPLAN_TEST_URL ?? 'http://127.0.0.1:1430/';

test('quick capture reserves a transparent outer buffer for its shadow', async ({ page }) => {
  const url = new URL(TOPPLAN_TEST_URL);
  url.searchParams.set('topplanMode', 'quick-capture');
  await page.setViewportSize({ width: 400, height: 424 });
  await page.goto(url.toString());
  const panel = page.locator('.quick-capture');
  await expect(panel).toBeVisible();

  const layout = await page.evaluate(() => {
    const app = document.querySelector('#app');
    const surface = document.querySelector('.quick-capture');
    if (!app || !surface) {
      return null;
    }
    const appRect = app.getBoundingClientRect();
    const surfaceRect = surface.getBoundingClientRect();
    const style = getComputedStyle(surface);
    return {
      buffer: {
        left: surfaceRect.left - appRect.left,
        top: surfaceRect.top - appRect.top,
        right: appRect.right - surfaceRect.right,
        bottom: appRect.bottom - surfaceRect.bottom,
      },
      appClipPath: getComputedStyle(app).clipPath,
      surfaceClipPath: style.clipPath,
      shadow: style.boxShadow,
      filter: style.filter,
    };
  });

  expect(layout).not.toBeNull();
  expect(layout.buffer.left).toBeGreaterThanOrEqual(6);
  expect(layout.buffer.top).toBeGreaterThanOrEqual(6);
  expect(layout.buffer.right).toBeGreaterThanOrEqual(6);
  expect(layout.buffer.bottom).toBeGreaterThanOrEqual(6);
  expect(layout.appClipPath).toBe('none');
  expect(layout.surfaceClipPath).toBe('none');
  expect(layout.shadow).not.toBe('none');
  expect(layout.shadow).not.toContain('16px');
  expect(layout.filter).toBe('none');
});
