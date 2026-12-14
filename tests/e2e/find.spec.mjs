import { test, expect, openPdf, makePdf } from '../fixtures.mjs';

test('Ctrl+F: finds the PDF text on every page, steps through the matches, Esc clears', async ({ app }) => {
  await openPdf(app, await makePdf(3));
  await app.keyboard.press('Control+f');
  const q = app.locator('#sQ');
  await expect(q).toBeFocused();
  await q.fill('QUICK   brown'); // case and spaces do not matter
  await expect(app.locator('#sN')).toHaveText('1 з 3');
  await expect(app.locator('.shl.cur')).toHaveCount(1);
  // the box is over the words: «The quick brown fox…» starts at x = 60 pt on the page
  const box = await app.evaluate(() => {
    const h = document.querySelector('.shl.cur'), pg = h.closest('.pg').getBoundingClientRect(), r = h.getBoundingClientRect();
    return { x: (r.left - pg.left) / pg.width * 595, y: (r.top - pg.top) / pg.height * 842, w: r.width / pg.width * 595 };
  });
  expect(box.x).toBeGreaterThan(70);
  expect(box.x).toBeLessThan(110);
  expect(box.y).toBeGreaterThan(100);
  expect(box.y).toBeLessThan(130);
  expect(box.w).toBeGreaterThan(40);
  await q.press('Enter');
  await expect(app.locator('#sN')).toHaveText('2 з 3');
  await q.press('Shift+Enter');
  await q.press('Shift+Enter');
  await expect(app.locator('#sN')).toHaveText('3 з 3');
  await q.fill('немає такого');
  await expect(app.locator('#sN')).toHaveText('Не знайдено');
  await q.press('Escape');
  await expect(app.locator('#sbar')).toBeHidden();
  await expect(app.locator('.shl')).toHaveCount(0);
});

test('search finds text added in the editor too', async ({ app }) => {
  await openPdf(app, await makePdf(1));
  await app.keyboard.press('t');
  await app.locator('.pw .pg').first().click({ position: { x: 150, y: 400 } });
  await app.keyboard.type('Договір оренди');
  await app.keyboard.press('Escape');
  await app.locator('#bFind').click();
  await app.locator('#sQ').fill('оренди');
  await expect(app.locator('#sN')).toHaveText('1 з 1');
});
