import { test, expect, openPdf, download, makePdf } from '../fixtures.mjs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const qpdf = (data, n) => { if (hasQpdf) { const f = test.info().outputPath(n); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); } };

const X = [50, 90, 300, 400, 545], RH = 26;
// a ruled table: shaded header, a merged «Total» cell, grey hairlines; `rows` = [[4 cells]…]
function table(page, font, top, rows, { total } = {}) {
  const H = page.getHeight(), n = rows.length + (total ? 1 : 0);
  page.drawRectangle({ x: X[0], y: H - top - RH, width: X[4] - X[0], height: RH, color: rgb(.72, .78, .88) });
  const line = (x0, y0, x1, y1) => page.drawLine({ start: { x: x0, y: H - y0 }, end: { x: x1, y: H - y1 }, thickness: .5, color: rgb(.3, .3, .3) });
  for (let r = 0; r <= n; r++) line(X[0], top + r * RH, X[4], top + r * RH);
  const low = top + rows.length * RH;
  X.forEach(x => line(x, top, x, low));
  rows.forEach((r, i) => r.forEach((s, c) => page.drawText(s, { x: X[c] + 5, y: H - top - i * RH - 17, size: 11, font })));
  if (total) { for (const x of [X[0], X[3], X[4]]) line(x, low, x, low + RH); page.drawText('Total', { x: X[0] + 5, y: H - low - 17, size: 11, font }); page.drawText(total, { x: X[3] + 5, y: H - low - 17, size: 11, font }); }
}
const HEAD = ['No', 'Item', 'Qty', 'Price'];
async function tablePdf() {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  const a = doc.addPage([595, 842]); a.drawText('Supply contract, annex 1', { x: 60, y: 780, size: 14, font });
  table(a, font, 100, [HEAD, ['1', 'Cable NYM 3x1.5', '1 200', '15 000,00'], ['2', 'Switch 0045', '4', '1.10']]);
  const b = doc.addPage([595, 842]);
  table(b, font, 60, [HEAD, ['3', 'Rack 19', '2', '7 450,50']], { total: '22 450,50' });
  return Buffer.from(await doc.save());
}
// JSZip of the page itself unpacks the file
const sheets = (app, data) => app.evaluate(async b => {
  const z = await JSZip.loadAsync(Uint8Array.from(b)), N = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const read = async f => { const d = new DOMParser().parseFromString(await z.file(f).async('string'), 'application/xml'); if (d.querySelector('parsererror')) throw new Error('bad xml ' + f); return n => [...d.getElementsByTagNameNS(N, n)]; };
  await read('xl/styles.xml');
  const out = [];
  for (const [i, s] of (await read('xl/workbook.xml'))('sheet').entries()) {
    const x = await read('xl/worksheets/sheet' + (i + 1) + '.xml');
    out.push({ name: s.getAttribute('name'), merges: x('mergeCell').map(m => m.getAttribute('ref')), rows: x('row').map(r => [...r.children].map(c => c.getAttribute('t') ? c.textContent : c.textContent && +c.textContent)) });
  }
  return out;
}, [...data]);
const tab = (app, m, id) => app.locator(`.tabs [data-mode=${m}]`).click().then(() => app.locator(`#ribbon [data-run=${id}]`).click());
const add = (app, files) => app.locator('#btF').setInputFiles(files.map(([name, buffer, mimeType = 'application/pdf']) => ({ name, buffer, mimeType })));

test('«Таблиці в Excel»: lines make the grid, the table goes on over the page, numbers are numbers', async ({ app }) => {
  await openPdf(app, await tablePdf(), 'annex.pdf');
  await tab(app, 'file', 'xlsx');
  await expect(app.locator('#exm input[value=xlsx]')).toBeChecked();
  await expect(app.locator('#exExt')).toHaveText('.xlsx');
  const { name, data } = await download(app, () => app.locator('#exGo').click());
  expect(name).toBe('annex-таблиці.xlsx');
  const s = await sheets(app, data);
  expect(s).toHaveLength(1);
  expect(s[0].name).toBe('Таблиця 1 (с. 1-2)');
  expect(s[0].rows).toEqual([HEAD, [1, 'Cable NYM 3x1.5', 1200, 15000], [2, 'Switch 0045', 4, '1.10'], [3, 'Rack 19', 2, 7450.5], ['Total', '', '', 22450.5]]);
  expect(s[0].merges).toEqual(['A5:C5']);
});

test('«Таблиці в Excel»: columns without lines; a document without tables is said to have none', async ({ app }) => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), p = doc.addPage([595, 842]);
  [['Name', 'City', 'Sum'], ['Alpha', 'Kyiv', '10'], ['Beta', 'Lviv', '20,5'], ['Gamma', 'Odesa', '30']].forEach((r, i) => r.forEach((s, c) => p.drawText(s, { x: 60 + c * 150, y: 700 - i * 18, size: 11, font })));
  await openPdf(app, Buffer.from(await doc.save()), 'plain.pdf');
  await tab(app, 'file', 'xlsx');
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect((await sheets(app, data))[0].rows).toEqual([['Name', 'City', 'Sum'], ['Alpha', 'Kyiv', 10], ['Beta', 'Lviv', 20.5], ['Gamma', 'Odesa', 30]]);
  await openPdf(app, await makePdf(1), 'text.pdf');
  await tab(app, 'file', 'xlsx');
  await app.locator('#exGo').click();
  await expect(app.locator('#toast')).toContainText('Таблиць у документі не знайдено');
});

test('numbers for Excel: sums become numbers, codes, dates and clause numbers stay text', async ({ app }) => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  table(doc.addPage([595, 842]), font, 60, [['15 000,00', '-5,5', '1 234 567', '12.50'], ['125.50', '1,234.50', '1,234', '0,125'], ['0045', '01.02.2026', '3.10', '12345678901234'], ['12 %', 'UA12', '7', '0']]);
  await openPdf(app, Buffer.from(await doc.save()), 'n.pdf');
  await tab(app, 'file', 'xlsx');
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect((await sheets(app, data))[0].rows).toEqual([[15000, -5.5, 1234567, '12.50'], [125.5, 1234.5, '1,234', 0.125], ['0045', '01.02.2026', '3.10', '12345678901234'], ['12 %', 'UA12', 7, 0]]);
});

test('scans: a slightly turned table goes to Excel; «Розпізнати скани» adds a text layer that can be searched', async ({ app }) => {
  test.setTimeout(180000);
  const jpg = await app.evaluate(() => {
    const K = 200 / 72, c = document.createElement('canvas'); c.width = 595 * K; c.height = 842 * K; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(.7 * Math.PI / 180); x.scale(K, K); x.translate(-297.5, -421); x.fillStyle = '#111'; x.strokeStyle = '#333'; x.lineWidth = .8;
    x.font = '14px Arial'; x.fillText('Supply contract, annex 1', 60, 62); x.font = '12px Arial';
    const X = [50, 90, 300, 400, 545], line = (a, b, d, e) => { x.beginPath(); x.moveTo(a, b); x.lineTo(d, e); x.stroke(); };
    for (let r = 0; r <= 3; r++) line(50, 100 + r * 26, 545, 100 + r * 26); X.forEach(v => line(v, 100, v, 178));
    [['No', 'Item', 'Qty', 'Price'], ['1', 'Cable NYM', '1 200', '15 000,00'], ['2', 'Switch', '45', '7 450,50']].forEach((r, i) => r.forEach((t, k) => x.fillText(t, X[k] + 6, 118 + i * 26)));
    return c.toDataURL('image/jpeg', .9).split(',')[1]; });
  const doc = await PDFDocument.create(), im = await doc.embedJpg(jpg), pg = doc.addPage([595, 842]); pg.drawImage(im, { x: 0, y: 0, width: 595, height: 842 });
  const scan = Buffer.from(await doc.save());
  await tab(app, 'file', 'batch');
  await add(app, [['scan.pdf', scan]]);
  await app.locator('#btm input[value=xlsx]').check({ force: true });
  await app.locator('#btGo').click();
  await expect(app.locator('#btL small')).toHaveText('таблиць: 1', { timeout: 120000 });
  const x = await download(app, () => app.locator('#btGo').click());
  const rows = (await sheets(app, x.data))[0].rows;
  expect(rows).toHaveLength(3);
  expect(rows[1].slice(2)).toEqual([1200, 15000]);
  expect(rows[1][1]).toContain('Cable');
  await tab(app, 'file', 'batch');
  await add(app, [['scan.pdf', scan], ['text.pdf', await makePdf(1)]]);
  await app.locator('#btm input[value=ocr]').check({ force: true });
  await app.locator('#btGo').click();
  await expect(app.locator('#btL small')).toHaveText(['розпізнано сторінок: 1', 'текст уже є, не змінено'], { timeout: 120000 });
  const got = []; app.on('download', d => got.push(d));
  await app.locator('#btGo').click();
  await expect.poll(() => got.length).toBe(2);
  expect(got[0].suggestedFilename()).toBe('scan-з-текстом.pdf');
  const chunks = []; for await (const c of await got[0].createReadStream()) chunks.push(c); const out = Buffer.concat(chunks);
  qpdf(out, 'ocr.pdf');
  // the text is where the picture shows it
  await openPdf(app, out, 'scan-text.pdf');
  await app.keyboard.press('Control+f');
  await app.locator('#sQ').fill('supply contract');
  await expect(app.locator('#sN')).toHaveText(/^1 /);
  const [h, l] = [await app.locator('.shl.cur').boundingBox(), await app.locator('.pw .layer').first().boundingBox()], k = 595 / l.width;
  expect(Math.abs((h.x - l.x) * k - 60)).toBeLessThan(14);
  expect(Math.abs((h.y + h.height - l.y) * k - 64)).toBeLessThan(14);
});

test('«Кілька файлів»: compresses each, says why a file is left out, leaves the open document alone', async ({ app }) => {
  await openPdf(app, await makePdf(2), 'mine.pdf');
  const png = Buffer.from((await app.evaluate(() => { const c = document.createElement('canvas'); c.width = 1800; c.height = 2400; const x = c.getContext('2d'), d = x.createImageData(1800, 2400); let s = 7; for (let i = 0; i < d.data.length; i++) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; d.data[i] = i % 4 === 3 ? 255 : 200 + (s >>> 16) % 55; } x.putImageData(d, 0, 0); return c.toDataURL('image/png').split(',')[1]; })), 'base64');
  const doc = await PDFDocument.create(), im = await doc.embedPng(png); doc.addPage([595, 842]).drawImage(im, { x: 0, y: 0, width: 595, height: 842 });
  const big = Buffer.from(await doc.save()), signed = Buffer.concat([await makePdf(1), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]);
  await tab(app, 'file', 'batch');
  await expect(app.locator('#btGo')).toBeDisabled();
  await add(app, [['big.pdf', big], ['small.pdf', await makePdf(1)], ['signed.pdf', signed], ['bad.pdf', Buffer.from('nothing')], ['photo.png', png, 'image/png']]);
  await app.locator('#btQ').selectOption('150');
  await app.locator('#btGo').click();
  const st = app.locator('#btL small');
  await expect(st.nth(4)).toContainText('МБ', { timeout: 60000 });
  await expect(st.nth(0)).toContainText('→');
  await expect(st.nth(2)).toContainText('має електронний підпис');
  await expect(st.nth(3)).toContainText('файл пошкоджений');
  await expect(app.locator('#btGo')).toHaveText('Зберегти файли: 3');
  const got = []; app.on('download', d => got.push(d.suggestedFilename()));
  const { data } = await download(app, () => app.locator('#btGo').click());
  expect(data.length).toBeLessThan(big.length / 2);
  qpdf(data, 'batch.pdf');
  await expect.poll(() => got).toEqual(['big-стиснутий.pdf', 'small-стиснутий.pdf', 'photo-стиснутий.pdf']);
  await expect(app.locator('#btm')).toBeHidden();
  await expect(app.locator('.pw')).toHaveCount(2);
  await expect(app.locator('#docTitle')).toHaveText('mine');
});

test('«Кілька файлів»: pictures become PDF pages, «✕» takes a file out, equal names do not overwrite each other', async ({ app }) => {
  const pic = async (w, h) => Buffer.from(await app.evaluate(([w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); return c.toDataURL('image/png').split(',')[1]; }, [w, h]), 'base64');
  await tab(app, 'file', 'batch');
  await app.locator('#btm input[value=pdf]').check({ force: true });
  await add(app, [['a.png', await pic(800, 400), 'image/png'], ['x.png', await pic(9, 9), 'image/png'], ['a.png', await pic(400, 800), 'image/png'], ['b.pdf', await makePdf(1)]]);
  await app.locator('#btL [data-btx="1"]').click();
  await app.locator('#btGo').click();
  await expect(app.locator('#btL small')).toHaveText(['перетворено', 'перетворено', 'це вже PDF']);
  const got = []; app.on('download', d => got.push(d.suggestedFilename()));
  const { data } = await download(app, () => app.locator('#btGo').click());
  const pg = (await PDFDocument.load(data)).getPage(0);
  expect(pg.getWidth()).toBeGreaterThan(pg.getHeight());
  await expect.poll(() => got).toEqual(['a.pdf', 'a (2).pdf']);
});

test('«Штамп»: placed where clicked, on every page, saved into the PDF, one undo', async ({ app }) => {
  await openPdf(app, await makePdf(3));
  await tab(app, 'add', 'stamp');
  await expect(app.locator('#stTx')).toHaveValue('ЗГІДНО З ОРИГІНАЛОМ');
  await app.locator('#stP [data-stp="КОПІЯ"]').click();
  await expect(app.locator('#stTx')).toHaveValue('КОПІЯ');
  await app.locator('#stLn').fill('Директор\nІ. Прізвище');
  await app.locator('#stAll').check();
  await expect(app.locator('#stPv canvas')).toBeVisible();
  await app.locator('#stm [data-st=go]').click();
  await expect(app.locator('#stm')).toBeHidden();
  await app.locator('.pw .layer').first().click({ position: { x: 300, y: 200 } });
  const at = await app.locator('.pw').evaluateAll(ps => ps.map(p => [...p.querySelectorAll('.obj')].map(o => [o.style.left, o.style.top, o.style.width].join())));
  expect(at.map(a => a.length)).toEqual([1, 1, 1]);
  expect(new Set(at.flat()).size).toBe(1);
  await app.keyboard.press('Control+Shift+s');
  const { data } = await download(app, () => app.locator('#exGo').click());
  qpdf(data, 'stamp.pdf');
  expect((await PDFDocument.load(data)).getPages().every(p => String(p.node.Resources()).includes('/Im'))).toBe(true);
  await app.keyboard.press('Control+z');
  await expect(app.locator('.obj')).toHaveCount(0);
  await tab(app, 'add', 'stamp');
  await expect(app.locator('#stTx')).toHaveValue('КОПІЯ');
});

test('«Зупинити» ends a long batch: what is not done is marked, nothing is lost', async ({ app }) => {
  await tab(app, 'file', 'batch');
  await add(app, [['long.pdf', await makePdf(60)], ['next.pdf', await makePdf(1)]]);
  await app.locator('#btm input[value=xlsx]').check({ force: true });
  await app.locator('#btGo').click();
  await app.locator('#busyX').click();
  await expect(app.locator('#btL small')).toHaveText(['зупинено', 'зупинено']);
  await expect(app.locator('#busy')).toBeHidden();
  await expect(app.locator('#btGo')).toHaveText('Почати');
});

test('Windows program: files are chosen in its own window (pictures too) and saved side by side', async ({ app }) => {
  const pdf = await makePdf(1), dir = 'C:\\Тека\\';
  await app.addInitScript(([b64, dir]) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); window.__calls = []; window.__writes = [];
    window.__TAURI__ = { core: { invoke: async (cmd, args, opts) => {
      if (cmd === 'open_args' || cmd === 'recent_files') return [];
      if (cmd === 'update_check' || cmd === 'save_folder') return null;
      if (cmd === 'open_dialog') { window.__calls.push(args); return [dir + 'один.pdf', dir + 'два.pdf']; }
      if (cmd === 'read_file') return bytes.buffer.slice(0);
      if (cmd === 'save_dialog') { window.__calls.push(args); return dir + args.name; }
      if (cmd === 'sibling_path') { window.__calls.push(args); return dir + args.base + '.' + args.ext; }
      if (cmd === 'write_file') { window.__writes.push(opts.headers.path); return null; }
      throw new Error('unknown command ' + cmd);
    } }, event: { listen: async () => () => {} } };
  }, [pdf.toString('base64'), dir]);
  await app.reload();
  await tab(app, 'file', 'batch');
  await app.locator('#btm input[value=txt]').check({ force: true });
  await app.locator('#btAdd').click();
  await expect(app.locator('#btL li')).toHaveCount(2);
  await app.locator('#btGo').click();
  await expect(app.locator('#btL small')).toHaveText(['сторінок: 1', 'сторінок: 1']);
  await app.locator('#btGo').click();
  await expect(app.locator('#btm')).toBeHidden();
  const { calls, writes } = await app.evaluate(() => ({ calls: window.__calls, writes: window.__writes }));
  expect(calls[0]).toMatchObject({ append: true, images: true });
  expect(calls[1]).toMatchObject({ name: 'один.txt', ext: 'txt' });
  expect(calls[2]).toEqual({ of: dir + 'один.txt', base: 'два', ext: 'txt' });
  expect(writes.map(h => Buffer.from(h, 'hex').toString('utf8'))).toEqual([dir + 'один.txt', dir + 'два.txt']);
});
