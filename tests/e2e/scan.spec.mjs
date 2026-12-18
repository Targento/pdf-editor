import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

// A «phone scan»: grey paper, text lines tilted by 3°, a dark scanner edge on the left. Made in the page, never a real document.
async function makeSkewedScan(app) {
  const jpg = await app.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 1240; c.height = 1754; const x = c.getContext('2d');
    x.fillStyle = '#c8c4bc'; x.fillRect(0, 0, c.width, c.height);
    x.save(); x.translate(620, 877); x.rotate(3 * Math.PI / 180); x.fillStyle = '#222'; x.font = '28px Arial';
    for (let i = 0; i < 30; i++) x.fillText('Договір оренди нежитлового приміщення № ' + i + ' — умови та строки', -520, -760 + i * 50);
    x.restore();
    x.fillStyle = '#111'; x.fillRect(0, 0, 70, c.height);
    return Array.from(new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .9))).arrayBuffer()));
  });
  const doc = await PDFDocument.create();
  const p = doc.addPage([595, 842]);
  p.drawImage(await doc.embedJpg(new Uint8Array(jpg)), { x: 0, y: 0, width: 595, height: 842 });
  return Buffer.from(await doc.save());
}
// what the page on screen looks like: tilt of its text rows (projection profile, as a check of its own),
// share of dark pixels in the left strip, paper brightness near the bottom
const measure = async app => {
  await expect(app.locator('.pg canvas').first()).toBeVisible(); // the picture comes a moment after the page frame
  return app.evaluate(() => {
  const c = document.querySelector('.pg canvas'), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, L = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  const ew = Math.round(W * .03); let edge = 0; for (let y = 0; y < H; y++) for (let x = 0; x < ew; x++) if (L[y * W + x] < 90) edge++;
  const pts = []; for (let y = 0; y < H; y += 2) for (let x = Math.round(W * .1); x < W * .9; x += 2) if (L[y * W + x] < 100) pts.push(x, y);
  let best = 0, bs = -1;
  for (let a = -6; a <= 6.001; a += .1) { const r = a * Math.PI / 180, sn = Math.sin(r), cs = Math.cos(r), bins = new Map();
    for (let i = 0; i < pts.length; i += 2) { const b = Math.round(pts[i + 1] * cs - pts[i] * sn); bins.set(b, (bins.get(b) || 0) + 1); }
    let t = 0; for (const v of bins.values()) t += v * v; if (t > bs) { bs = t; best = a; } }
  return { ang: best, edge: edge / (H * ew), paper: L[Math.round(H * .97) * W + Math.round(W * .5)] };
});
};
const settle = app => app.waitForTimeout(400); // the page picture is redrawn after a change

test('«Покращити скан»: straightens a 3° page, whitens the dark edge, black and white; Ctrl+Z brings it back', async ({ app }) => {
  await openPdf(app, await makeSkewedScan(app), 'scan.pdf');
  const before = await measure(app);
  expect(Math.abs(before.ang)).toBeGreaterThan(2.5);
  expect(before.edge).toBeGreaterThan(.9);
  await app.locator('.tabs [data-mode=edit]').click();
  await app.locator('#ribbon [data-run=scan]').click();
  await expect(app.locator('#scx')).toBeVisible();
  await expect(app.locator('#scAng')).toContainText(/нахил [23],\d°/);
  await app.locator('#scMode').selectOption('bw');
  await app.locator('#scx [data-sx=go]').click();
  await expect(app.locator('#scx')).toBeHidden();
  await expect(app.locator('#toast')).toContainText('Сторінку покращено');
  await settle(app);
  const after = await measure(app);
  expect(Math.abs(after.ang)).toBeLessThan(.6);
  expect(after.edge).toBeLessThan(.05);
  expect(after.paper).toBeGreaterThan(240);
  // the saved PDF holds a 1-bit picture: small
  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect(data.length).toBeLessThan(400000);
  await app.keyboard.press('Control+z');
  await settle(app);
  const back = await measure(app);
  expect(Math.abs(back.ang)).toBeGreaterThan(2.5);
});
