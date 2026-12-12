import { test, expect, openPdf, makePdf, download } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

const hf = app => app.locator('.obj.hf');
const field = (app, k) => app.locator(`#hfm [data-hk=${k}]`);

async function openDialog(app) {
  await app.locator('.tabs [data-mode=edit]').click();
  await app.locator('#ribbon [data-run=hf]').click();
  await expect(app.locator('#hfm')).toBeVisible();
}

test('header & footer: text and page numbers on every page, numbers follow the pages', async ({ app }) => {
  await openPdf(app, await makePdf(3), 'Договір.pdf');
  await openDialog(app);
  await expect(field(app, 'f1')).toHaveValue('{стор}'); // page numbers by default
  await field(app, 'h0').fill('ТОВ «Тест»');
  await field(app, 'f1').fill('Сторінка ');
  await app.locator('#hfm [data-ins="{стор}"]').click();
  await field(app, 'f1').press('End');
  await field(app, 'f1').pressSequentially(' з ');
  await app.locator('#hfm [data-ins="{усього}"]').click();
  await expect(field(app, 'f1')).toHaveValue('Сторінка {стор} з {усього}');
  await field(app, 'h2').fill('{файл}');
  await app.locator('#hfm [data-hf=apply]').click();

  await expect(hf(app)).toHaveCount(9);
  const page = n => app.locator('.pw').nth(n).locator('.obj.hf');
  await expect(page(1)).toHaveText(['ТОВ «Тест»', 'Договір', 'Сторінка 2 з 3']);
  await expect(page(2).last()).toHaveText('Сторінка 3 з 3');
  // the header sits near the top, the footer near the bottom, they cannot be clicked
  const pg = await app.locator('.pw').nth(0).locator('.pg').boundingBox(), top = await page(0).first().boundingBox(), bot = await page(0).last().boundingBox();
  expect(top.y - pg.y).toBeLessThan(pg.height * 0.1);
  expect(pg.y + pg.height - (bot.y + bot.height)).toBeLessThan(pg.height * 0.1);
  await expect(page(0).first()).toHaveCSS('pointer-events', 'none');

  await app.locator('.pw').nth(0).locator('[data-pa=del]').click();
  await expect(app.locator('.pw')).toHaveCount(2);
  await expect(app.locator('.pw').nth(0).locator('.obj.hf').last()).toHaveText('Сторінка 1 з 2');
  await app.keyboard.press('Control+z');
  await expect(app.locator('.pw')).toHaveCount(3);
  await expect(page(0).last()).toHaveText('Сторінка 1 з 3');

  // saved file keeps all pages (header and footer are drawn into them)
  await app.keyboard.press('Control+Shift+s');
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect((await PDFDocument.load(data)).getPageCount()).toBe(3);
});

test('header & footer: change, skip the title page, start number, remove and undo', async ({ app }) => {
  await openPdf(app, await makePdf(3));
  await openDialog(app);
  await app.locator('#hfm [data-hf=apply]').click(); // default: page number at the bottom centre
  await expect(hf(app)).toHaveText(['1', '2', '3']);

  await openDialog(app);
  await expect(app.locator('#hfm [data-hf=remove]')).toBeVisible();
  await field(app, 'skip').check();
  await field(app, 'start').fill('5');
  await app.locator('#hfm [data-hf=apply]').click();
  await expect(app.locator('.pw').nth(0).locator('.obj.hf')).toHaveCount(0);
  await expect(hf(app)).toHaveText(['6', '7']);

  await openDialog(app);
  await expect(field(app, 'start')).toHaveValue('5');
  await expect(field(app, 'skip')).toBeChecked();
  await app.locator('#hfm [data-hf=remove]').click();
  await expect(hf(app)).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await expect(hf(app)).toHaveText(['6', '7']);
});
