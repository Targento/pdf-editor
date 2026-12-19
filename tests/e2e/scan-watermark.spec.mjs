import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const checked = data => { if (hasQpdf) { const f = test.info().outputPath('saved.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); } return data; };

// «Scans» made in the page, never real documents: shaded paper, black text, a blue signature, a big diagonal mark.
// over: the mark is printed on top of the text, half-transparent; col null: no mark.
async function makeScan(app, pages) {
  const doc = await PDFDocument.create();
  for (const { col, over } of pages) {
    const jpg = await app.evaluate(async ({ col, over }) => {
      const c = document.createElement('canvas'); c.width = 1654; c.height = 2339; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, c.width, c.height); g.addColorStop(0, '#fbfaf6'); g.addColorStop(1, '#e6e3da'); x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
      const mark = () => { if (!col) return; x.save(); x.translate(827, 1170); x.rotate(-Math.PI / 4); x.fillStyle = col; x.font = 'bold 380px Arial'; x.textAlign = 'center'; x.fillText('ЗРАЗОК', 0, 130); x.restore(); };
      if (!over) mark();
      x.fillStyle = '#1a1a1a'; x.font = '34px Arial'; for (let i = 0; i < 34; i++) x.fillText('Договір оренди нежитлового приміщення № ' + i + ' — умови та строки дії', 150, 220 + i * 56);
      x.strokeStyle = '#2a3fa0'; x.lineWidth = 6; x.beginPath(); x.moveTo(1000, 2200); x.bezierCurveTo(1150, 2080, 1250, 2300, 1450, 2150); x.stroke();
      x.strokeStyle = '#4a62c8'; x.lineWidth = 7; for (const r of [150, 105]) { x.beginPath(); x.arc(500, 2160, r, 0, 7); x.stroke(); } // a round stamp: thin lines, not a mark
      if (over) mark();
      return Array.from(new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .85))).arrayBuffer()));
    }, { col, over });
    doc.addPage([595, 842]).drawImage(await doc.embedJpg(new Uint8Array(jpg)), { x: 0, y: 0, width: 595, height: 842 });
  }
  return Buffer.from(await doc.save());
}
// shares of the page on screen: mid-tones (the mark), ink, blue signature
const look = (app, n = 0) => app.evaluate(n => {
  const c = document.querySelectorAll('.pg')[n].querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let mid = 0, ink = 0, blue = 0;
  for (let i = 0; i < d.length; i += 4) { const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8, sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    if (d[i + 2] - d[i] > 60 && l < 140) blue++; else if (l < 90) ink++; else if (l < 205 || sat > 40) mid++; }
  const t = d.length / 4; return { mid: mid / t, ink: ink / t, blue: blue / t };
}, n);
const shown = async (app, n = 0) => { await app.locator('.pw').nth(n).scrollIntoViewIfNeeded(); await expect(app.locator('.pw').nth(n).locator('.pg canvas')).toBeVisible(); await app.waitForTimeout(500); return look(app, n); };
const openDialog = async app => {
  await app.locator('.tabs [data-mode=edit]').click();
  await app.locator('#ribbon [data-run=wm]').click();
  await app.locator('#wmm [data-wm=scan]').click();
  await expect(app.locator('#wsx')).toBeVisible();
};

for (const [name, page] of Object.entries({
  'grey, under the text': { col: '#bdbdbd' },
  'red, under the text': { col: '#f0a8a8' },
  'grey, half-transparent on top of the text': { col: 'rgba(150,150,150,.5)', over: true },
})) test(`scan watermark (${name}): gone, the text and the signature stay, Ctrl+Z`, async ({ app }) => {
  await openPdf(app, await makeScan(app, [{ col: null }, page]), 'scan.pdf');
  const clean = await shown(app, 0), before = await shown(app, 1);
  expect(before.mid).toBeGreaterThan(clean.mid + .03);
  await openDialog(app);
  await expect(app.locator('#wsMsg')).toContainText('Праворуч видно');
  await app.locator('#wsx [data-ws=go]').click();
  await expect(app.locator('#toast')).toContainText('прибрано на сторінках: 1');
  const after = await shown(app, 1);
  expect(after.mid).toBeLessThan(clean.mid + .01);
  expect(after.ink).toBeGreaterThan(clean.ink * .8);
  expect(after.ink).toBeLessThan(clean.ink * 1.25);
  expect(after.blue).toBeGreaterThan(clean.blue * .8);
  await app.keyboard.press('Control+z');
  expect((await shown(app, 1)).mid).toBeGreaterThan(clean.mid + .03);
});

test('scan watermark: all pages, those without the mark are left alone; nothing found on a clean scan', async ({ app }) => {
  await openPdf(app, await makeScan(app, [{ col: '#bdbdbd' }, { col: null }, { col: '#bdbdbd' }]), 'scan.pdf');
  await openDialog(app);
  await app.locator('#wsx input[name=wsPg][value=all]').check({ force: true });
  await app.locator('#wsx [data-ws=go]').click();
  await expect(app.locator('#toast')).toContainText('прибрано на сторінках: 2');
  await app.keyboard.press('Control+Shift+s');
  expect((await PDFDocument.load(checked((await download(app, () => app.locator('#exGo').click())).data))).getPageCount()).toBe(3);
  await shown(app, 1);
  await openDialog(app);
  await expect(app.locator('#wsMsg')).toContainText('не знайдено');
  await expect(app.locator('#wsx [data-ws=go]')).toBeDisabled();
});

test('scan watermark: the mark chosen by a click; a click on paper is refused', async ({ app }) => {
  await openPdf(app, await makeScan(app, [{ col: '#bdbdbd' }]), 'scan.pdf');
  await openDialog(app);
  const found = app.locator('#wsMsg');
  await expect(found).toContainText('Праворуч видно');
  const grey = () => app.evaluate(() => { const c = document.querySelector('#wsB'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 165 && d[i] < 200 && Math.abs(d[i] - d[i + 2]) < 14) n++; return n / (d.length / 4); });
  expect(await grey()).toBeLessThan(.02);
  const box = await app.locator('#wsA').boundingBox();
  await app.locator('#wsA').click({ position: { x: box.width * .97, y: box.height * .02 } }); // bare paper
  await expect(app.locator('#toast')).toContainText('Це папір');
  // a point of the mark itself, found on the picture
  const at = await app.evaluate(() => { const c = document.querySelector('#wsA'), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, ok = (x, y) => { const j = (y * W + x) * 4; return d[j] > 165 && d[j] < 200; };
    for (let y = 100; y < H - 100; y++) for (let x = 100; x < W - 100; x++) { let all = true; for (let a = -6; a <= 6 && all; a += 2) for (let b = -6; b <= 6 && all; b += 2) all = ok(x + a, y + b); if (all) return [x / W, y / H]; } });
  await app.locator('#wsA').click({ position: { x: at[0] * box.width, y: at[1] * box.height } });
  await expect(found).toContainText('Праворуч видно');
  expect(await grey()).toBeLessThan(.02);
});
