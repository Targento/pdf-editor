// Text recognition: Tesseract runs only if every file is the reviewed one (OWASP LLM04), and it really reads.
import { test, expect, openPdf } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

const CDN = /cdn\.jsdelivr\.net\/npm\/tesseract\.js/;
const CHANGED = 'відрізняються від перевірених';
const REFUSED = /відрізняються від перевірених|^Error$/; // Firefox reports a logged Error object without its message

// a scan made here: the text is only a picture
async function openScan(app) {
  const png = await app.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1240; c.height = 500; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 1240, 500); g.fillStyle = '#000'; g.font = '64px Arial, sans-serif';
    g.fillText('Договір поставки', 100, 160); g.fillText('Invoice 2026', 100, 320);
    return c.toDataURL('image/png').split(',')[1];
  });
  const doc = await PDFDocument.create(), img = await doc.embedPng(Buffer.from(png, 'base64'));
  doc.addPage([595, 842]).drawImage(img, { x: 0, y: 560, width: 595, height: 240 });
  await openPdf(app, Buffer.from(await doc.save()), 'scan.pdf');
  await app.evaluate(() => { window.__workers = 0; const W = window.Worker; window.Worker = class extends W { constructor(...a) { super(...a); window.__workers++; } }; });
}
const read = async app => { await app.locator('.tabs [data-mode=edit]').click(); await app.locator('[data-ed=ocrCur]').click(); };
async function expectText(app) {
  await expect(app.locator('.ln')).toHaveCount(2, { timeout: 90_000 });
  const t = (await app.locator('.ln').evaluateAll(l => l.map(e => e.title))).join('\n');
  expect(t).toContain('Договір поставки'); expect(t).toContain('Invoice 2026');
}

test.describe('changed files', () => {
  test.use({ expectedConsole: REFUSED });
  for (const f of ['tesseract.min.js', 'worker.min.js', 'tesseract-core']) {
    test(`a changed ${f} is refused: nothing runs`, async ({ app }) => {
      let hit = 0;
      await app.route(CDN, async r => {
        if (!r.request().url().includes('/' + f)) return r.continue();
        hit++; await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/javascript', body: 'self.__trap=1;' });
      });
      await openScan(app); await read(app);
      await expect(app.locator('#toast')).toContainText(CHANGED, { timeout: 60_000 });
      expect(hit).toBe(1);
      expect(await app.evaluate(() => [window.__workers, typeof window.Tesseract, window.__trap])).toEqual([0, 'undefined', undefined]);
    });
  }
});

test('the reviewed files read a scan, each is downloaded once', async ({ app }) => {
  test.setTimeout(120_000);
  const asked = [], sent = [];
  app.context().on('request', r => { if (/tesseract|traineddata/.test(r.url())) asked.push(r.url().split('/').pop()); if (r.method() !== 'GET') sent.push(r.url()); });
  await openScan(app); await read(app); await expectText(app);
  expect(asked.length).toBe(3); // the worker itself asks for no code
  expect(sent).toEqual([]);
});

// Claude allows the artifact only its own files
test.describe('inside Claude', () => {
  test.use({ expectedConsole: new RegExp(REFUSED.source + '|ERR_FAILED|CORS') });
  for (const changed of [false, true]) test(changed ? 'its own changed copy is refused too' : 'the artifact reads with its own copy', async ({ app }) => {
    test.setTimeout(120_000);
    await app.addInitScript(() => { window.claude = { use: async () => null }; });
    await app.reload(); await expect(app.locator('#bSave')).toBeVisible();
    await app.route(CDN, r => r.abort());
    let own = 0;
    await app.route(/\/vendor\/tesseract\.js/, async r => {
      own++; const u = r.request().url();
      if (changed && u.includes('worker')) return r.fulfill({ status: 200, body: 'self.__trap=1;' });
      const f = await fetch('https://cdn.jsdelivr.net/npm/' + u.split('/vendor/')[1]);
      await r.fulfill({ status: 200, contentType: 'text/javascript', body: Buffer.from(await f.arrayBuffer()) });
    });
    await openScan(app); await read(app);
    if (changed) { await expect(app.locator('#toast')).toContainText(CHANGED, { timeout: 60_000 }); expect(await app.evaluate(() => window.__workers)).toBe(0); }
    else { await expectText(app); expect(own).toBe(3); }
  });
});
