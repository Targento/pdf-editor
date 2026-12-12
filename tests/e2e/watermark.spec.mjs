import { test, expect, openPdf, makePdf, download } from '../fixtures.mjs';
import { makeWatermarkedPdf, makeSamplePdf, pageText, hexOf } from '../watermark-pdf.mjs';
import { PDFDocument } from 'pdf-lib';

const wm = app => app.locator('.obj.wm');

async function openDialog(app) {
  await app.locator('.tabs [data-mode=edit]').click();
  await app.locator('#ribbon [data-run=wm]').click();
  await expect(app.locator('#wmm')).toBeVisible();
}
async function saveAs(app) {
  await app.keyboard.press('Control+Shift+s');
  return (await download(app, () => app.locator('#exGo').click())).data;
}

test('watermark: add a text on every page, change it, remove it, undo', async ({ app }) => {
  await openPdf(app, await makePdf(3));
  await openDialog(app);
  await expect(app.locator('#wmm [data-wk=text]')).toHaveValue('КОПІЯ');
  await app.locator('#wmm [data-wk=text]').fill('ЗРАЗОК');
  await expect(app.locator('#wmPv')).toHaveText('ЗРАЗОК'); // live preview
  await app.locator('#wmm [data-wm=apply]').click();
  await expect(wm(app)).toHaveCount(3);
  await expect(wm(app).first()).toHaveText('ЗРАЗОК');
  await expect(wm(app).first()).toHaveCSS('pointer-events', 'none');
  // centred on the page and turned
  const pg = await app.locator('.pw .pg').first().boundingBox(), b = await wm(app).first().boundingBox();
  expect(Math.abs(b.x + b.width / 2 - (pg.x + pg.width / 2))).toBeLessThan(4);
  expect(Math.abs(b.y + b.height / 2 - (pg.y + pg.height / 2))).toBeLessThan(4);
  expect(await wm(app).first().evaluate(e => e.style.transform)).toContain('-45deg');

  await openDialog(app);
  await app.locator('#wmm input[name=wmr][value="0"]').check();
  await app.locator('#wmm [data-wm=apply]').click();
  expect(await wm(app).first().evaluate(e => e.style.transform)).toContain('rotate(0deg)');

  await openDialog(app);
  await app.locator('#wmm [data-wm=off]').click();
  await expect(wm(app)).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await expect(wm(app)).toHaveCount(3);

  expect((await PDFDocument.load(await saveAs(app))).getPageCount()).toBe(3);
});

test('watermark: «Знайти й прибрати» removes watermarks marked in the PDF, Ctrl+Z brings them back', async ({ app }) => {
  await openPdf(app, await makeWatermarkedPdf(2, 'DRAFT'));
  await openDialog(app);
  await app.locator('#wmm [data-wm=strip]').click();
  await expect(app.locator('#wmx')).toBeVisible();
  await expect(app.locator('#wmxL label')).toHaveCount(1);
  await expect(app.locator('#wmxL')).toContainText('Позначені в PDF як водяний знак');
  await app.locator('#wmx [data-wx=go]').click();
  await expect(app.locator('#toast')).toContainText('прибрано на сторінках: 2');
  let text = await pageText(await saveAs(app));
  expect(text.every(t => !t.includes(hexOf('DRAFT')) && !t.includes('/Watermark'))).toBe(true);
  expect(text[1]).toContain(hexOf('Page 2')); // the page itself stays

  await app.keyboard.press('Control+z');
  text = await pageText(await saveAs(app));
  expect(text[0]).toContain(hexOf('DRAFT'));
});

test('watermark: a «ЗРАЗОК» sample — plain text at an angle is found, ticked and removed; the rest stays', async ({ app }) => {
  await openPdf(app, await makeSamplePdf(2, 'ZRAZOK'));
  await openDialog(app);
  await app.locator('#wmm [data-wm=strip]').click();
  await expect(app.locator('#wmx')).toBeVisible();
  const row = app.locator('#wmxL label', { hasText: 'ZRAZOK' });
  await expect(row).toContainText('під кутом');
  await expect(row).toContainText('Сторінок: 2');
  await expect(row.locator('input')).toBeChecked();
  const big = app.locator('#wmxL label', { hasText: 'Big Heading' });
  await expect(big.locator('input')).not.toBeChecked(); // a big heading is offered, never ticked by itself
  await expect.poll(() => app.locator('#wmxB').evaluate(c => c.width)).toBeGreaterThan(100); // preview drawn
  await app.locator('#wmx [data-wx=go]').click();
  await expect(app.locator('#toast')).toContainText('прибрано на сторінках: 2');
  const text = await pageText(await saveAs(app));
  for (const t of text) {
    expect(t).not.toContain(hexOf('ZRAZOK'));
    expect(t).toContain(hexOf('Big Heading'));
  }
  expect(text[1]).toContain(hexOf('Page 2'));
});

test('watermark: nothing to remove in a plain PDF', async ({ app }) => {
  await openPdf(app, await makePdf(1));
  await openDialog(app);
  await app.locator('#wmm [data-wm=strip]').click();
  await expect(app.locator('#toast')).toContainText('не знайдено');
});
