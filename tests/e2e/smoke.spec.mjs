// @smoke tests also run against the live staging and prod sites after each deploy.
import { test, expect } from '../fixtures.mjs';

test('@smoke app loads with all libraries and the right version', async ({ app, request, baseURL }) => {
  await expect(app).toHaveTitle(/Редактор PDF/);
  expect(await app.evaluate(() => [typeof pdfjsLib, typeof PDFLib, typeof JSZip])).toEqual(['object', 'object', 'function']);
  const v = await (await request.get(new URL('version.json', baseURL).href)).json();
  await app.keyboard.press('F1');
  await expect(app.locator('#hVer')).toHaveText('версія ' + v.version);
});

test('@smoke OCR dictionaries are served', async ({ request, baseURL }) => {
  for (const f of ['tessdata/ukr.js', 'tessdata/eng.js']) {
    const r = await request.head(new URL(f, baseURL).href);
    expect(r.ok(), f).toBeTruthy();
  }
});

test('@smoke @mobile layout fits a phone screen', async ({ app }) => {
  const overflow = await app.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
