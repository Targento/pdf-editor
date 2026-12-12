import { PDFDocument } from 'pdf-lib';
import { test, expect, makePdf } from '../fixtures.mjs';

test('File → New creates a blank document of the chosen size', async ({ app }) => {
  await app.locator('.tabs [data-mode=file]').click();
  await app.locator('#ribbon [data-run=new]').click();
  await expect(app.locator('#newm')).toBeVisible();
  await app.locator('#newm input[name=nsz][value=A5]').check({ force: true });
  await app.locator('#newm input[name=nor][value=l]').check({ force: true });
  await app.locator('#nPages').fill('3');
  await app.locator('#nName').fill('Чернетка');
  await app.locator('#newm [data-n=go]').click();
  await expect(app.locator('.pw')).toHaveCount(3);
  await expect(app.locator('#docTitle')).toHaveText('Чернетка');
  const { w, h } = await app.locator('.pw .pg').first().evaluate(el => ({ w: el.offsetWidth, h: el.offsetHeight }));
  expect(w).toBeGreaterThan(h);
});

test('File → Open and Save write back to the same file (File System Access)', async ({ page }) => {
  const pdf = await makePdf(2);
  await page.addInitScript(b64 => {
    window.__keepPickers = true;
    window.__writes = [];
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const handle = {
      kind: 'file', name: 'Договір.pdf',
      getFile: async () => new File([bytes], 'Договір.pdf', { type: 'application/pdf' }),
      createWritable: async () => { const parts = []; return { write: async b => parts.push(b), close: async () => window.__writes.push(new Uint8Array(await new Blob(parts).arrayBuffer())) }; },
    };
    window.showOpenFilePicker = async () => [handle];
    window.showSaveFilePicker = async () => handle;
  }, pdf.toString('base64'));
  await page.route(/version\.json/, r => r.fulfill({ status: 404, body: '' }));
  await page.goto('./');
  await page.keyboard.press('Control+o');
  await expect(page.locator('.pw')).toHaveCount(2);
  await expect(page.locator('#docTitle')).toHaveText('Договір.pdf');

  await page.keyboard.press('t');
  await page.locator('.pw .pg').first().click({ position: { x: 100, y: 150 } });
  await page.keyboard.type('Погоджено');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');
  await expect(page.locator('#svm')).toBeVisible(); // first overwrite asks
  await page.locator('#svm [data-sv=over]').click();
  await expect.poll(() => page.evaluate(() => window.__writes.length)).toBe(1);
  const written = Buffer.from(await page.evaluate(() => Array.from(window.__writes[0])));
  expect((await PDFDocument.load(written)).getPageCount()).toBe(2);
  await expect(page.locator('#docTitle')).toHaveText('Договір.pdf');

  // second save does not ask again
  await page.keyboard.press('t');
  await page.locator('.pw .pg').nth(1).click({ position: { x: 100, y: 150 } });
  await page.keyboard.type('Ще');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__writes.length)).toBe(2);
  await expect(page.locator('#svm')).toBeHidden();
});

test('Default save folder: dialog opens there, or saves straight in with a free name', async ({ page }) => {
  await page.addInitScript(() => {
    window.__keepPickers = true;
    window.__files = { 'Лист.pdf': 1 }; window.__writes = {}; window.__picks = [];
    const file = n => ({ kind: 'file', name: n, createWritable: async () => ({ write: async b => { window.__writes[n] = b.size; }, close: async () => {} }) });
    const dir = { kind: 'directory', name: 'Підписані', queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      getFileHandle: async (n, o) => { if (window.__files[n] || o?.create) { window.__files[n] = 1; return file(n); } throw new DOMException('no', 'NotFoundError'); } };
    window.showDirectoryPicker = async () => dir;
    window.showSaveFilePicker = async o => { window.__picks.push(o.startIn?.name || ''); return file(o.suggestedName); };
  });
  await page.route(/version\.json/, r => r.fulfill({ status: 404, body: '' }));
  await page.goto('./');
  await page.locator('#eBlank').click();
  await page.locator('#nName').fill('Лист');
  await page.locator('#newm [data-n=go]').click();

  await page.keyboard.press('Control+Shift+S');
  await page.locator('#exWhere [data-dir=pick]').click();
  await expect(page.locator('#exWhere')).toContainText('Підписані');
  await page.locator('#exName').fill('Лист');
  await page.locator('#exm [data-e=go]').click();
  await expect.poll(() => page.evaluate(() => window.__picks)).toEqual(['Підписані']); // dialog opened in the folder

  await page.keyboard.press('Control+Shift+S');
  await page.locator('#exWhere input[value=direct]').check({ force: true });
  await page.locator('#exName').fill('Лист');
  await page.locator('#exm [data-e=go]').click();
  await expect.poll(() => page.evaluate(() => Object.keys(window.__writes))).toContain('Лист (2).pdf'); // no dialog, free name
  expect(await page.evaluate(() => window.__picks.length)).toBe(1);

  // the choice is kept in settings
  await page.locator('#bSet').click();
  await page.locator('#setm [data-st=doc]').click();
  await expect(page.locator('#setBody .where')).toContainText('Підписані');
  await expect(page.locator('#setBody .where input[value=direct]')).toBeChecked();
});
