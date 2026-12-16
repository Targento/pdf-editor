import { test, expect, openPdf, download, makePdf } from '../fixtures.mjs';
import { PDFDocument, PDFName, PDFRawStream, PDFRef, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const N = PDFName.of;
const images = doc => doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image'));

// a noisy picture stored losslessly, like a scanner does; `spread` = how noisy (JPEG of strong noise stays big)
function noise(W, H, comps, seed, spread) {
  const px = new Uint8Array(W * H * comps); let s = seed;
  for (let i = 0; i < px.length; i++) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; px[i] = 255 - spread + ((s >>> 16) % spread); }
  return px;
}
function addPicture(doc, page, px, W, H, extra = {}) {
  const img = doc.context.register(doc.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, ...extra }));
  const name = page.node.newXObject('Im', img);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 842, 0, 0), drawObject(name), popGraphicsState());
  return img;
}
async function scans(pages, { W = 1600, H = 2263, spread = 255 } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) addPicture(doc, doc.addPage([595, 842]), noise(W, H, 3, 7 + i, spread), W, H);
  return Buffer.from(await doc.save());
}
async function openCompress(app) {
  await app.locator('.tabs [data-mode=file]').click();
  await app.locator('#ribbon [data-run=compress]').click();
  await expect(app.locator('#cpm')).toBeVisible();
}
const lim = mb => mb * 1048576;

test('«До розміру»: a scan bigger than the limit is compressed until it fits, then saved', async ({ app }) => {
  const src = await scans(1, { W: 2400, H: 3400, spread: 40 });
  expect(src.length).toBeGreaterThan(lim(2));
  await openPdf(app, src, 'scan.pdf');
  await openCompress(app);
  await expect(app.locator('#cpm input[name=cpMode][value=size]')).toBeChecked();
  await expect(app.locator('#cpMb')).toHaveValue('20');
  await app.locator('#cpMb').fill('2');
  await app.locator('#cpGo').click();
  await expect(app.locator('#cpRes')).toContainText('Розмір файлу');
  await expect(app.locator('#cpGo')).toHaveText('Зберегти');
  const { name, data } = await download(app, () => app.locator('#cpGo').click());
  expect(name).toBe('scan-стиснутий.pdf');
  expect(data.length).toBeLessThanOrEqual(lim(2));
  await expect(app.locator('#cpm')).toBeHidden();
  if (hasQpdf) { const f = test.info().outputPath('fit.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); }
  // the chosen limit is remembered
  await openCompress(app);
  await expect(app.locator('#cpMb')).toHaveValue('2');
});

test('«До розміру»: a file that already fits is left as it is', async ({ app }) => {
  await openPdf(app, await makePdf(2), 'small.pdf');
  await openCompress(app);
  await app.locator('#cpGo').click();
  await expect(app.locator('#cpRes')).toContainText('стискати не потрібно');
});

test('«До розміру»: what does not fit even at the strongest setting is split into parts, each under the limit', async ({ app }) => {
  const src = await scans(8, { W: 1200, H: 1700 });
  await openPdf(app, src, 'big.pdf');
  await openCompress(app);
  await app.locator('#cpMb').fill('0.3');
  await expect(app.locator('#cpSplit')).toBeChecked();
  await app.locator('#cpGo').click();
  await expect(app.locator('#cpGo')).toHaveText('Зберегти частини', { timeout: 120000 });
  const k = await app.locator('#cpRes div', { hasText: /^Частина \d+:/ }).count();
  expect(k).toBeGreaterThan(1);
  const got = [];
  app.on('download', async d => { const c = []; for await (const x of await d.createReadStream()) c.push(x); got.push({ name: d.suggestedFilename(), data: Buffer.concat(c) }); });
  await app.locator('#cpGo').click();
  await expect.poll(() => got.length, { timeout: 60000 }).toBe(k);
  let pages = 0;
  for (const g of got.sort((a, b) => a.name.localeCompare(b.name))) {
    expect(g.name).toMatch(new RegExp(`^big-стиснутий \\(\\d з ${k}\\)\\.pdf$`));
    expect(g.data.length).toBeLessThanOrEqual(lim(0.3));
    pages += (await PDFDocument.load(g.data)).getPageCount();
  }
  expect(pages).toBe(8);
  await expect(app.locator('#toast')).toContainText(`Збережено частин: ${k}`);
});

test('a picture shared by several pages goes into the saved file once', async ({ app }) => {
  // the same image object on three pages: saving used to copy it once per page, and the file grew
  const doc = await PDFDocument.create(), W = 800, H = 1100;
  const img = doc.context.register(doc.context.flateStream(noise(W, H, 3, 3, 255), { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  for (let i = 0; i < 3; i++) { const p = doc.addPage([595, 842]), n = p.node.newXObject('Im', img); p.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 842, 0, 0), drawObject(n), popGraphicsState()); }
  const src = Buffer.from(await doc.save());
  await openPdf(app, src, 'shared.pdf');
  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  const out = await PDFDocument.load(data, { updateMetadata: false });
  expect(out.getPageCount()).toBe(3);
  expect(images(out).length).toBe(1);
  expect(data.length).toBeLessThan(src.length * 1.1);
});

test('a picture with a transparency mask is compressed, and its mask stays a grey one', async ({ app }) => {
  const doc = await PDFDocument.create(), W = 2000, H = 2800, page = doc.addPage([595, 842]);
  const mask = doc.context.register(doc.context.flateStream(noise(W, H, 1, 5, 60), { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
  addPicture(doc, page, noise(W, H, 3, 9, 40), W, H, { SMask: mask });
  const src = Buffer.from(await doc.save());
  await openPdf(app, src, 'alpha.pdf');
  await app.locator('#bSave').click();
  await app.locator('#exCmp').selectOption('150');
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect(data.length).toBeLessThan(src.length * 0.8);
  if (hasQpdf) { const f = test.info().outputPath('alpha.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); }
  const out = await PDFDocument.load(data, { updateMetadata: false });
  const pic = images(out).map(([, o]) => o).find(o => o.dict.get(N('SMask')));
  expect(pic.dict.get(N('Filter'))).toBe(N('DCTDecode'));
  const sm = out.context.lookup(pic.dict.get(N('SMask')));
  expect(pic.dict.get(N('SMask'))).toBeInstanceOf(PDFRef);
  expect(sm.dict.get(N('ColorSpace'))).toBe(N('DeviceGray'));
  expect(sm.dict.get(N('Filter'))).not.toBe(N('DCTDecode'));
});
