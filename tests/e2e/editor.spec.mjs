import { PDFDocument } from 'pdf-lib';
import { test, expect, makePdf, openPdf, download } from '../fixtures.mjs';

test('open, add text, save PDF that keeps every page', async ({ app }) => {
  await openPdf(app, await makePdf(3, { landscapeEvery: 3 }));
  await expect(app.locator('#pgTot')).toHaveText('3');
  await app.keyboard.press('t');
  const pg = app.locator('.pw .pg').first();
  await pg.click({ position: { x: 120, y: 200 } });
  await app.keyboard.type('Підписано 12.12.2026');
  await app.keyboard.press('Escape');
  await expect(app.locator('#docTitle')).toContainText('●');
  await app.keyboard.press('Control+s'); // not opened from disk → «Зберегти як»
  await expect(app.locator('#exm')).toBeVisible();
  await expect(app.locator('#exName')).toHaveValue('test-редаговано');
  await app.locator('#exName').fill('Лист підписаний');
  const { name, data } = await download(app, () => app.locator('#exm [data-e=go]').click());
  expect(name).toBe('Лист підписаний.pdf');
  await expect(app.locator('#docTitle')).not.toContainText('●');
  expect(data.subarray(0, 5).toString()).toBe('%PDF-');
  const doc = await PDFDocument.load(data);
  expect(doc.getPageCount()).toBe(3);
  const [w, h] = [doc.getPage(2).getWidth(), doc.getPage(2).getHeight()];
  expect(w).toBeGreaterThan(h); // landscape page stays landscape
});

for (const [fmt, ext] of [['png', 'zip'], ['txt', 'txt'], ['docxi', 'docx'], ['pdfflat', 'pdf']]) {
  test(`export as ${fmt}`, async ({ app }) => {
    await openPdf(app, await makePdf(2));
    await app.locator('#bSave').click();
    await app.locator(`#exm input[name=fmt][value=${fmt}]`).check({ force: true });
    const { name, data } = await download(app, () => app.locator('#exm [data-e=go]').click());
    expect(name.endsWith('.' + ext)).toBeTruthy();
    if (ext === 'zip' || ext === 'docx') expect(data.subarray(0, 2).toString()).toBe('PK');
    if (ext === 'txt') { expect([...data.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); expect(data.toString('utf8')).toContain('quick brown fox'); }
    if (ext === 'pdf') expect((await PDFDocument.load(data)).getPageCount()).toBe(2);
  });
}

test('page navigation buttons and page number field', async ({ app }) => {
  await openPdf(app, await makePdf(6));
  await app.locator('#ribbon [data-nav="1"]').click();
  await expect(app.locator('#pgNum')).toHaveValue('2');
  await app.locator('#pgNum').fill('5');
  await app.locator('#pgNum').press('Enter');
  await expect(app.locator('#pgNum')).toHaveValue('5');
});
