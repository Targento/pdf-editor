import { test, expect, openPdf } from '../fixtures.mjs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Two versions of a short contract (ASCII text: the standard PDF fonts have no Cyrillic).
async function contract(lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  lines.forEach((l, i) => p.drawText(l, { x: 60, y: 780 - i * 24, size: 12, font }));
  return Buffer.from(await doc.save());
}
const OLD = ['Lease agreement number 7', 'The rent is 1000 per month.', 'The term is one year.', 'Signed in Kyiv.'];
const NEW = ['Lease agreement number 7', 'The rent is 1200 per month.', 'The term is one year.', 'Signed in Kyiv.', 'Pets are allowed.'];

test('«Порівняти»: shows what changed against another version and steps through it', async ({ app }) => {
  await openPdf(app, await contract(NEW), 'new.pdf');
  await app.locator('.tabs [data-mode=file]').click();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('#ribbon [data-run=compare]').click()]);
  await chooser.setFiles({ name: 'old.pdf', mimeType: 'application/pdf', buffer: await contract(OLD) });
  await expect(app.locator('#cbar')).toBeVisible();
  await expect(app.locator('#cN')).toContainText('1 з 2');
  await expect(app.locator('#cN del')).toHaveText('1000');
  await expect(app.locator('#cN ins')).toHaveText('1200');
  // the new number is highlighted where it is on the page: second line, after «The rent is»
  const box = await app.evaluate(() => {
    const h = document.querySelector('.chl.cur'), pg = h.closest('.pg').getBoundingClientRect(), r = h.getBoundingClientRect();
    return { x: (r.left - pg.left) / pg.width * 595, y: (r.top - pg.top) / pg.height * 842 };
  });
  expect(box.x).toBeGreaterThan(110);
  expect(box.x).toBeLessThan(150);
  expect(box.y).toBeGreaterThan(70);
  expect(box.y).toBeLessThan(95);
  await app.locator('#cbar [data-c=next]').click();
  await expect(app.locator('#cN')).toContainText('2 з 2');
  await expect(app.locator('#cN ins')).toHaveText('Pets are allowed.');
  await expect(app.locator('#cN del')).toHaveCount(0);
  await app.locator('#cbar [data-c=close]').click();
  await expect(app.locator('#cbar')).toBeHidden();
  await expect(app.locator('.chl')).toHaveCount(0);
});

test('«Порівняти»: the same text says there are no changes', async ({ app }) => {
  await openPdf(app, await contract(OLD), 'a.pdf');
  await app.locator('.tabs [data-mode=file]').click();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('#ribbon [data-run=compare]').click()]);
  await chooser.setFiles({ name: 'b.pdf', mimeType: 'application/pdf', buffer: await contract(OLD) });
  await expect(app.locator('#toast')).toContainText('змін немає');
  await expect(app.locator('#cbar')).toBeHidden();
});
