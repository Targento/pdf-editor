// Shared helpers. Test PDFs are generated here: real documents are never committed.
import { test as base, expect } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export async function makePdf(pages = 3, { landscapeEvery = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const land = landscapeEvery && (i + 1) % landscapeEvery === 0;
    const p = doc.addPage(land ? [842, 595] : [595, 842]);
    p.drawText(`Test page ${i + 1}`, { x: 60, y: p.getHeight() - 80, size: 24, font, color: rgb(0, 0, 0) });
    p.drawText('The quick brown fox jumps over the lazy dog.', { x: 60, y: p.getHeight() - 120, size: 12, font });
  }
  return Buffer.from(await doc.save());
}

const MINI_DICTS = {
  uk: { try: 'оаніитевлрксудмпзяьбгчйхжцшюєщфїґ', words: ['перевірка', 'документ', 'підписано', 'погоджено', 'текст', 'ще', 'новий'] },
  en: { try: "esianrtolcdugmphbyfvkwzESIANRTOLCDUGMPHBYFVKWZ'", words: ['hello', 'world', 'document', 'test', 'page'] },
  ru: { try: 'оеаинтсрвлкмдпуяыьгзбчйхжшюцщэфъё', words: ['проверка', 'документ', 'текст'] },
};

export const test = base.extend({
  // console messages a test expects (a RegExp); uncaught page errors always fail the test
  expectedConsole: [null, { option: true }],
  // page with console-error collection; fails the test on uncaught page errors
  app: async ({ page, expectedConsole }, use) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && !expectedConsole?.test(m.text())) errors.push(m.text()); });
    // native file dialogs cannot be driven headless: tests use the download path unless a test mocks the pickers
    await page.addInitScript(() => { if (!window.__keepPickers) { delete window.showSaveFilePicker; delete window.showOpenFilePicker; } });
    // never reach the real update server from tests
    await page.route(/cdn\.jsdelivr\.net\/gh\/.*\/version\.json/, r => r.fulfill({ status: 404, body: 'not found' }));
    // spelling: tiny stand-in dictionaries instead of 12 MB of real ones (the Hunspell engine itself is the real one)
    await page.route(/cdn\.jsdelivr\.net\/npm\/dictionary-([a-z-]+)@[^/]+\/index\.(aff|dic)$/, r => {
      const [, id, ext] = r.request().url().match(/dictionary-([a-z-]+)@[^/]+\/index\.(aff|dic)$/);
      const d = MINI_DICTS[id] || MINI_DICTS.en;
      r.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', body: ext === 'aff' ? `SET UTF-8\nTRY ${d.try}\n` : `${d.words.length}\n${d.words.join('\n')}\n` });
    });
    await page.goto('./');
    await expect(page.locator('#bSave')).toBeVisible();
    await use(page);
    expect(errors, 'no JavaScript errors on the page').toEqual([]);
  },
});

export async function openPdf(page, buf, name = 'test.pdf') {
  await page.locator('#fOpen').setInputFiles({ name, mimeType: 'application/pdf', buffer: buf });
  await expect(page.locator('.pw').first()).toBeVisible();
}

export async function download(page, action) {
  const [dl] = await Promise.all([page.waitForEvent('download'), action()]);
  const chunks = [];
  for await (const c of await dl.createReadStream()) chunks.push(c);
  return { name: dl.suggestedFilename(), data: Buffer.concat(chunks) };
}

export { expect };
