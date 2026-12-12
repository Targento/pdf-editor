import { test, expect, openPdf, makePdf, download } from '../fixtures.mjs';
import { makeOutlinedPdf, SAMPLE } from '../outline-pdf.mjs';
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';

const rows = app => app.locator('#marks .mkg');
const row = (app, t) => app.locator('#marks .mkr', { has: app.locator('.mkg', { hasText: t }) }).first();

// the outline of a saved PDF: "level title → page"
async function outlineOf(buf) {
  const doc = await PDFDocument.load(buf), pages = doc.getPages().map(p => p.ref.toString());
  const root = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict), out = [];
  const walk = (first, lv) => {
    for (let it = first; it; it = it.lookup(PDFName.of('Next'))) {
      const dest = it.lookup(PDFName.of('Dest')), title = it.lookup(PDFName.of('Title')).decodeText();
      out.push(`${lv} ${title} → ${pages.indexOf(dest.get(0).toString()) + 1}`);
      walk(it.lookup(PDFName.of('First')), lv + 1);
    }
  };
  if (root) walk(root.lookup(PDFName.of('First')), 0);
  return out;
}

test('bookmarks: the outline of a PDF shows as a tree, folds and leads to its page', async ({ app }) => {
  await openPdf(app, await makeOutlinedPdf(7, SAMPLE), 'Курс.pdf');
  await expect(app.locator('#marks')).toBeVisible(); // a document with bookmarks opens the panel
  await expect(rows(app)).toHaveText(['Аннотация', 'Введение', 'Урок 1', '11 Шагов по повышению безопасности вашего компьютера', 'Урок 2', 'Заключение']);
  await expect(row(app, 'Урок 2')).toHaveAttribute('aria-expanded', 'false'); // closed in the file stays closed
  await row(app, 'Урок 2').locator('[data-mk=tog]').click();
  await expect(rows(app).filter({ hasText: '9 Мифов' })).toHaveCount(1);
  await row(app, 'Введение').locator('[data-mk=tog]').click();
  await expect(rows(app)).toHaveText(['Аннотация', 'Введение', 'Заключение']);

  await rows(app).filter({ hasText: 'Заключение' }).click();
  await expect(app.locator('#pgNum')).toHaveValue('7');
  await expect(row(app, 'Заключение')).toHaveClass(/cur/);
});

test('bookmarks: the icon and K open and close the panel', async ({ app }) => {
  await openPdf(app, await makePdf(2));
  await expect(app.locator('#marks')).toBeHidden();
  await app.locator('#bMarks').click();
  await expect(app.locator('#marks')).toBeVisible();
  await expect(app.locator('#bMarks')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('#marks .mke')).toContainText('немає закладок');
  await app.locator('#bMarks').click();
  await expect(app.locator('#marks')).toBeHidden();
  await app.keyboard.press('k');
  await expect(app.locator('#marks')).toBeVisible();
  await app.keyboard.press('k');
  await expect(app.locator('#marks')).toBeHidden();
});

test('bookmarks: add, rename, delete with undo, and they are saved into the PDF', async ({ app }) => {
  await openPdf(app, await makeOutlinedPdf(7, SAMPLE), 'Курс.pdf');
  await rows(app).filter({ hasText: 'Заключение' }).click();
  await app.locator('#marks [data-mk=add]').click();
  const inp = app.locator('#marks input');
  await expect(inp).toHaveValue('Сторінка 7');
  await inp.fill('Підписи сторін');
  await inp.press('Enter');
  await expect(rows(app).last()).toHaveText('Підписи сторін');

  await row(app, 'Аннотация').locator('.mkg').dblclick();
  await app.locator('#marks input').fill('Анотація');
  await app.locator('#marks input').press('Enter');
  await expect(rows(app).first()).toHaveText('Анотація');

  await row(app, 'Заключение').hover();
  await row(app, 'Заключение').locator('[data-mk=del]').click();
  await expect(rows(app).filter({ hasText: 'Заключение' })).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await expect(rows(app).filter({ hasText: 'Заключение' })).toHaveCount(1);

  // a deleted page: its bookmark is greyed out and left out of the saved file
  await app.locator('.pw').nth(2).locator('[data-pa=del]').click();
  await expect(app.locator('.pw')).toHaveCount(6);
  await expect(row(app, 'Урок 1').locator('.mkg')).toBeDisabled();

  await app.keyboard.press('Control+Shift+s');
  const { data } = await download(app, () => app.locator('#exGo').click());
  // «Урок 1» lost its page but keeps its sub-bookmark, so it leads there
  expect(await outlineOf(data)).toEqual([
    '0 Анотація → 1', '0 Введение → 2', '1 Урок 1 → 3', '2 11 Шагов по повышению безопасности вашего компьютера → 3',
    '1 Урок 2 → 4', '2 9 Мифов → 5', '0 Заключение → 6', '0 Підписи сторін → 6',
  ]);
});
