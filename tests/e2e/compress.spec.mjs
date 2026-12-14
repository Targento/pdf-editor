import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument, PDFName, PDFRawStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();

// A «scan»: one page with a 2400×3400 picture stored losslessly (Flate), like many scanners do.
async function makeScan() {
  const W = 2400, H = 3400, px = new Uint8Array(W * H * 3);
  let s = 7; for (let i = 0; i < px.length; i += 3) { s = (s * 1103515245 + 12345) & 0x7fffffff; const g = 200 + (s % 40); px[i] = g; px[i + 1] = g; px[i + 2] = g - 10; }
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const img = doc.context.register(doc.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  const name = page.node.newXObject('Im', img);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 842, 0, 0), drawObject(name), popGraphicsState());
  return Buffer.from(await doc.save());
}

test('smaller file: a scan saved «Менший» shrinks to 150 dpi JPEG, the file stays valid', async ({ app }) => {
  const scan = await makeScan();
  await openPdf(app, scan, 'scan.pdf');
  await app.locator('#bSave').click();
  await expect(app.locator('#exCmp')).toHaveValue('0');
  await app.locator('#exCmp').selectOption('150');
  const { data } = await download(app, () => app.locator('#exGo').click());
  await expect(app.locator('#toast')).toContainText('Розмір файлу');
  expect(data.length).toBeLessThan(scan.length * 0.4);
  if (hasQpdf) { const f = test.info().outputPath('small.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); }
  const out = await PDFDocument.load(data, { updateMetadata: false });
  const imgs = out.context.enumerateIndirectObjects().map(([, o]) => o).filter(o => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  expect(imgs.length).toBe(1);
  expect(imgs[0].dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
  expect(imgs[0].dict.get(PDFName.of('Height')).asNumber()).toBeLessThanOrEqual(Math.ceil(842 / 72 * 150));
  // the choice is remembered, and the smaller file opens and shows its page
  await app.locator('#bSave').click();
  await expect(app.locator('#exCmp')).toHaveValue('150');
  await app.keyboard.press('Escape');
  await openPdf(app, data, 'small.pdf');
  await expect(app.locator('.pg canvas').first()).toBeVisible();
});

test('«Як є» keeps the picture as it was', async ({ app }) => {
  const scan = await makeScan();
  await openPdf(app, scan, 'scan.pdf');
  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect(data.length).toBeGreaterThan(scan.length * 0.9);
});
