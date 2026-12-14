import { test, expect, makePdf } from '../fixtures.mjs';

// Real file handles (they can be kept in IndexedDB, mocks cannot): files in the page's private storage (OPFS),
// handed out by a stand-in «Open» window.
async function setup(page, files) {
  await page.addInitScript(() => {
    window.__keepPickers = true;
    window.showOpenFilePicker = async () => { const d = await navigator.storage.getDirectory(); return [await d.getFileHandle(window.__pick)]; };
    window.showSaveFilePicker = async () => { throw new DOMException('cancelled', 'AbortError'); }; // the page uses its pickers only when both exist
  });
  await page.route(/version\.json/, r => r.fulfill({ status: 404, body: '' }));
  await page.goto('./');
  for (const [name, buf] of files) await page.evaluate(async ([n, b64]) => {
    const d = await navigator.storage.getDirectory(), w = await (await d.getFileHandle(n, { create: true })).createWritable();
    await w.write(Uint8Array.from(atob(b64), c => c.charCodeAt(0))); await w.close();
  }, [name, buf.toString('base64')]);
}
const open = async (page, name) => { await page.evaluate(n => { window.__pick = n; }, name); await page.keyboard.press('Control+o'); await expect(page.locator('#docTitle')).toContainText(name); };

test('«Нещодавні»: opened files are listed on the start screen and open again with one click', async ({ page }) => {
  await setup(page, [['Договір.pdf', await makePdf(2)], ['Акт.pdf', await makePdf(1)]]);
  await expect(page.locator('#eRecent')).toBeHidden();
  await open(page, 'Договір.pdf');
  await open(page, 'Акт.pdf');
  await page.reload();
  await expect(page.locator('#eRecent')).toBeVisible();
  await expect(page.locator('#eRecentL .rn')).toHaveText(['Акт.pdf', 'Договір.pdf']);
  await page.locator('#eRecentL button', { hasText: 'Договір.pdf' }).click();
  await expect(page.locator('.pw')).toHaveCount(2);
  await expect(page.locator('#docTitle')).toHaveText('Договір.pdf');

  // a file that is gone is dropped from the list with a message
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('Акт.pdf'));
  await page.reload();
  await page.locator('#eRecentL button', { hasText: 'Акт.pdf' }).click();
  await expect(page.locator('#toast')).toContainText('Його прибрано зі списку');
  await expect(page.locator('#eRecentL .rn')).toHaveText(['Договір.pdf']);

  await page.locator('#eRecentClr').click();
  await expect(page.locator('#eRecent')).toBeHidden();
  await page.reload();
  await expect(page.locator('#eRecent')).toBeHidden();
});

test('«Нещодавні»: nothing is kept when the setting is off', async ({ page }) => {
  await setup(page, [['Лист.pdf', await makePdf(1)]]);
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('pdfed.prefs.v1') || '{}'); p.recent = false; localStorage.setItem('pdfed.prefs.v1', JSON.stringify(p)); });
  await page.reload();
  await open(page, 'Лист.pdf');
  await page.reload();
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator('#eRecent')).toBeHidden();
});
