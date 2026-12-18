// pdf.js comes as ES modules, which run after the page's own script: opening a PDF must wait for them
import { test as base, expect } from '@playwright/test';
import { makePdf } from '../fixtures.mjs';

const MODULES = /pdfjs-dist@[^/]+\/.*\.mjs$/;
const pick = async (page, name) => page.locator('#fOpen').setInputFiles({ name, mimeType: 'application/pdf', buffer: await makePdf(1) });

base('a PDF chosen before pdf.js has loaded opens once it has', async ({ page }) => {
  let go; const gate = new Promise(r => { go = r; });
  await page.route(MODULES, async r => { await gate; await r.continue(); });
  await page.goto('./', { waitUntil: 'commit' });
  await expect(page.locator('#ribbon [data-run]').first()).toBeVisible(); // drawn by the page's script: it is listening now
  expect(await page.evaluate(() => typeof window.pdfjsLib)).toBe('undefined');
  await pick(page, 'early.pdf');
  await expect(page.locator('.pw')).toHaveCount(0);
  await expect(page.locator('#busy')).toBeVisible(); // it waits, and says so
  go();
  await expect(page.locator('.pw canvas').first()).toBeVisible();
});

base('when pdf.js cannot be loaded, the editor says so', async ({ page }) => {
  await page.route(MODULES, r => r.abort());
  await page.goto('./');
  await expect(page.locator('#toast')).toContainText('Не вдалося завантажити бібліотеки PDF');
  await pick(page, 'none.pdf');
  await expect(page.locator('#toast')).toContainText('бібліотеки PDF');
  await expect(page.locator('.pw')).toHaveCount(0);
});
