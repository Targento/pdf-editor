import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument, PDFName, PDFRawStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const N = PDFName.of;
const images = doc => doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image')).map(([, o]) => o);

// a scanned text page: grey paper with noise, black "words" with soft edges; `paint` adds whatever the case needs
function scanPage(W, H, paint) {
  const px = new Uint8Array(W * H * 3); let s = 11;
  const rnd = n => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 16) % n; };
  const set = (x, y, r, g, b) => { const j = (y * W + x) * 3; px[j] = r; px[j + 1] = g; px[j + 2] = b; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 228 + rnd(24); set(x, y, v, v, v); }
  for (let line = 0; line < 40; line++) {
    const y0 = 150 + line * 70; let x = 150;
    while (x < W - 200) {
      const w = 20 + rnd(120);
      for (let y = y0; y < y0 + 28; y++) for (let xx = x; xx < x + w; xx++) {
        const edge = y === y0 || y === y0 + 27 || xx === x || xx === x + w - 1, v = edge ? 110 : 20 + rnd(30); set(xx, y, v, v, v);
      }
      x += w + 25;
    }
  }
  paint?.(set, rnd);
  return px;
}
async function pdfOf(px, W, H) {
  const doc = await PDFDocument.create(), page = doc.addPage([595, 842]);
  const img = doc.context.register(doc.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  const name = page.node.newXObject('Im', img);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 842, 0, 0), drawObject(name), popGraphicsState());
  return Buffer.from(await doc.save());
}
async function saveSmaller(app, src, name) {
  await openPdf(app, src, name);
  await app.locator('#bSave').click();
  await app.locator('#exCmp').selectOption('150');
  const { data } = await download(app, () => app.locator('#exGo').click());
  if (hasQpdf) { const f = test.info().outputPath(name); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); }
  return data;
}
// mean difference (0–255) between the first pages of two PDFs as pdf.js draws them
const renderDiff = (app, a, b) => app.evaluate(async ([a, b]) => {
  const draw = async b64 => {
    const pdf = await pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise, pg = await pdf.getPage(1), vp = pg.getViewport({ scale: 0.5 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  };
  const x = await draw(a), y = await draw(b); let d = 0;
  for (let i = 0; i < x.length; i += 4) d += Math.abs(x[i] - y[i]);
  return d / (x.length / 4);
}, [a.toString('base64'), b.toString('base64')]);

const W = 2480, H = 3508; // A4 at 300 dpi

test('a black-and-white scan is stored as 1-bit CCITT G4: many times smaller, looks the same', async ({ app }) => {
  const px = scanPage(W, H), src = await pdfOf(px, W, H);
  // what it should look like: the same page, each pixel black or white
  const bw = px.map(v => (v < 150 ? 0 : 255)), ref = await pdfOf(bw, W, H);
  const data = await saveSmaller(app, src, 'bw.pdf');
  const [pic] = images(await PDFDocument.load(data, { updateMetadata: false }));
  expect(pic.dict.get(N('Filter'))).toBe(N('CCITTFaxDecode'));
  expect(pic.dict.get(N('BitsPerComponent')).asNumber()).toBe(1);
  expect(pic.dict.get(N('Width')).asNumber()).toBe(W); // text keeps its 300 dpi
  expect(data.length).toBeLessThan(src.length / 10);
  expect(await renderDiff(app, ref, data)).toBeLessThan(2);
});

test('a scan with a blue stamp, a grey photo or a pastel background is not made black-and-white', async ({ app }) => {
  const cases = {
    stamp: (set) => { for (let y = 3000; y < 3250; y++) for (let x = 1800; x < 2050; x++) if (((x - 1925) ** 2 + (y - 3125) ** 2) < 125 ** 2) set(x, y, 40, 70, 200); },
    photo: (set) => { for (let y = 2400; y < 3100; y++) for (let x = 300; x < 1000; x++) { const v = 60 + ((x - 300) * 150 / 700 | 0); set(x, y, v, v, v); } },
    pastel: (set) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (y < 120 || y > 3000) set(x, y, 205, 225, 245); },
  };
  for (const [name, paint] of Object.entries(cases)) {
    const data = await saveSmaller(app, await pdfOf(scanPage(W, H, paint), W, H), `${name}.pdf`);
    const [pic] = images(await PDFDocument.load(data, { updateMetadata: false }));
    expect(pic.dict.get(N('Filter')), name).toBe(N('DCTDecode'));
  }
});

test('content stored without compression is deflated when saving smaller', async ({ app }) => {
  const doc = await PDFDocument.create(), page = doc.addPage([595, 842]), ctx = doc.context;
  const ops = Array.from({ length: 3000 }, (_, i) => `${i % 500} ${(i * 7) % 800} m ${(i * 3) % 590} ${(i * 11) % 840} l S`).join('\n');
  page.node.set(N('Contents'), ctx.register(ctx.stream(ops)));
  const src = Buffer.from(await doc.save({ useObjectStreams: false }));
  const data = await saveSmaller(app, src, 'raw.pdf');
  expect(data.length).toBeLessThan(src.length / 2);
  const out = await PDFDocument.load(data, { updateMetadata: false });
  const c = out.getPage(0).node.Contents();
  const streams = c instanceof PDFRawStream ? [c] : c.asArray().map(r => out.context.lookup(r));
  expect(streams.some(s => s.dict.get(N('Filter')) === N('FlateDecode') && s.contents.length < ops.length / 2)).toBe(true);
  expect(await renderDiff(app, src, data)).toBeLessThan(1);
});
