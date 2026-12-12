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
