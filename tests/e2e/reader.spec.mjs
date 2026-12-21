// Reading mode as an e-book reader: bookmarks, jumps, swipes, zoom, letter size, quotes and notes.
import { test, expect, makePdf, openPdf, download } from '../fixtures.mjs';
import { epubFiles } from '../books.mjs';

const read = async app => { await app.keyboard.press('b'); await expect(app.locator('body')).toHaveClass(/reading/); };
const touch = (app, type, id, x, y) => app.locator('#stage').dispatchEvent(type, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', isPrimary: id === 1, bubbles: true });
const num = app => app.locator('#rdNum');
const ribbon = (app, a) => app.locator(`#rdBar [data-rd=${a}]`);

test('@mobile bookmarks: add, jump from the list, still there after reopening the file, with the last page', async ({ app }) => {
  const pdf = await makePdf(9);
  await openPdf(app, pdf); await app.locator('[data-run=read]').click();
  await app.locator('#rdSl').fill('4'); await expect(num(app)).toHaveValue('4');
  await ribbon(app, 'mark').click(); await expect(ribbon(app, 'mark')).toHaveAttribute('aria-pressed', 'true');
  await app.locator('#rdSl').fill('8'); await expect(ribbon(app, 'mark')).toHaveAttribute('aria-pressed', 'false');
  await ribbon(app, 'toc').click(); await app.locator('#marks .mkg', { hasText: 'Сторінка 4' }).click(); await expect(num(app)).toHaveValue('4');
  await app.locator('#rdSl').fill('6'); await app.waitForTimeout(600);
  await app.reload(); await openPdf(app, pdf); await app.locator('[data-run=read]').click();
  await expect(num(app)).toHaveValue('6'); await expect(app.locator('#toast')).toContainText('Продовжуємо зі сторінки 6');
  await app.locator('#rdSl').fill('4'); await expect(ribbon(app, 'mark')).toHaveAttribute('aria-pressed', 'true');
  await ribbon(app, 'mark').click(); await expect(ribbon(app, 'mark')).toHaveAttribute('aria-pressed', 'false');
});

test('@mobile fingers: a swipe turns the page, two fingers zoom, a tap in the middle hides the bar', async ({ app }) => {
  await openPdf(app, await makePdf(5)); await app.locator('[data-run=read]').click();
  const b = await app.locator('#stage').boundingBox(), X = u => b.x + b.width * u, Y = u => b.y + b.height * u;
  await touch(app, 'pointerdown', 1, X(.8), Y(.5)); await touch(app, 'pointermove', 1, X(.4), Y(.5)); await touch(app, 'pointerup', 1, X(.2), Y(.5)); await expect(num(app)).toHaveValue('2');
  const w = () => app.locator('.pw.rd .pg').evaluate(e => e.offsetWidth), w0 = await w();
  await touch(app, 'pointerdown', 1, X(.45), Y(.5)); await touch(app, 'pointerdown', 2, X(.55), Y(.5)); await touch(app, 'pointermove', 1, X(.3), Y(.5)); await touch(app, 'pointermove', 2, X(.7), Y(.5)); await touch(app, 'pointerup', 1, X(.3), Y(.5)); await touch(app, 'pointerup', 2, X(.7), Y(.5));
  await expect.poll(w).toBeGreaterThan(w0 * 2); await expect(num(app)).toHaveValue('2');
  // a zoomed page is dragged, not turned
  const left = await app.locator('#stage').evaluate(e => e.scrollLeft);
  await touch(app, 'pointerdown', 1, X(.6), Y(.5)); await touch(app, 'pointermove', 1, X(.4), Y(.5)); await touch(app, 'pointerup', 1, X(.4), Y(.5));
  expect(await app.locator('#stage').evaluate(e => e.scrollLeft)).toBeGreaterThan(left + 20); await expect(num(app)).toHaveValue('2');
  const tap = async () => { await touch(app, 'pointerdown', 1, X(.5), Y(.5)); await touch(app, 'pointerup', 1, X(.5), Y(.5)); };
  await tap(); await tap(); await expect.poll(w).toBeLessThan(w0 * 1.1);
  await app.waitForTimeout(350); await tap(); await expect(app.locator('#rdBar')).toBeHidden(); await app.waitForTimeout(350); await tap(); await expect(app.locator('#rdBar')).toBeVisible();
});

test('keys: zoom, jump to a page, search inside the reading mode', async ({ app }) => {
  await openPdf(app, await makePdf(7)); await read(app);
  await app.keyboard.press('g'); await app.keyboard.type('5'); await app.keyboard.press('Enter'); await expect(num(app)).toHaveValue('5');
  const w = () => app.locator('.pw.rd .pg').evaluate(e => e.offsetWidth), w0 = await w();
  await app.keyboard.press('+'); await app.keyboard.press('+'); await app.keyboard.press('+'); await expect.poll(w).toBeGreaterThan(w0 * 1.8);
  await app.keyboard.press('Space'); await expect(num(app)).toHaveValue('5'); // first down the page
  await app.keyboard.press('0'); await expect.poll(w).toBeLessThan(w0 * 1.05);
  await app.keyboard.press('Control+f'); await app.locator('#sQ').fill('page 7'); await expect(num(app)).toHaveValue('7'); await expect(app.locator('.shl.cur')).toBeVisible();
  await app.locator('#sQ').press('Escape'); await expect(app.locator('body')).toHaveClass(/reading/);
  await app.keyboard.press('Escape'); await expect(app.locator('#pgNum')).toHaveValue('7');
});

test('quotes and remarks are collected, marked on the page, kept and exported', async ({ app }) => {
  const pdf = await makePdf(3); await openPdf(app, pdf); await read(app); await app.keyboard.press('ArrowRight');
  const at = async (x, y) => { const r = await app.locator('.pw.rd .pg').boundingBox(); return [r.x + r.width * x / 595, r.y + r.height * y / 842]; };
  await ribbon(app, 'note').click();
  await app.mouse.move(...await at(88, 117)); await app.mouse.down(); await app.mouse.move(...await at(140, 117), { steps: 4 }); await app.mouse.move(...await at(164, 117), { steps: 4 }); await expect(app.locator('.nhl.sel').first()).toBeAttached(); await app.mouse.up();
  await expect(app.locator('#ntQ')).toHaveValue('quick brown fox'); await app.locator('#ntC').fill('Про лисицю'); await app.locator('[data-ntm=ok]').click();
  await expect(app.locator('.nhl').first()).toBeAttached();
  await app.keyboard.press('ArrowRight'); await app.keyboard.press('c'); await app.mouse.click(...await at(300, 400)); await expect(app.locator('#ntQL')).toBeHidden(); await app.locator('#ntC').fill('Думка <b>тут</b>'); await app.locator('[data-ntm=ok]').click();
  await app.reload(); await openPdf(app, pdf); await read(app); await app.keyboard.press('l');
  await expect(app.locator('.nti')).toHaveCount(2); await expect(app.locator('.nti').first()).toContainText('quick brown fox'); await expect(app.locator('.nti').last()).toContainText('Думка <b>тут</b>');
  const txt = (await download(app, () => app.locator('[data-nt=txt]').click())).data.toString('utf8');
  for (const s of ['Сторінка 2', '«quick brown fox»', 'Про лисицю', 'Сторінка 3', 'Думка <b>тут</b>']) expect(txt).toContain(s);
  const docx = (await download(app, () => app.locator('[data-nt=docx]').click())).data;
  const xml = await app.evaluate(async b => (await JSZip.loadAsync(b, { base64: true })).file('word/document.xml').async('string'), docx.toString('base64'));
  expect(xml).toContain('quick brown fox'); expect(xml).toContain('Думка &lt;b&gt;тут&lt;/b&gt;');
  await app.locator('.nti').first().locator('.nth').click(); await expect(num(app)).toHaveValue('2');
  await app.locator('.nti').first().locator('[data-nt=del]').click(); await app.locator('.nti').first().locator('[data-nt=del]').click(); await expect(app.locator('.nti')).toHaveCount(1);
});

test('a book: larger letters lay the text out again, the place and the bookmark stay', async ({ app }) => {
  const text = Array.from({ length: 90 }, (_, i) => `<p>${Array.from({ length: 20 }, (_, k) => { let n = (i * 20 + k + 7) * 7919, w = ''; while (n) { w += String.fromCharCode(1072 + n % 32); n = Math.floor(n / 32); } return w; }).join(' ')}.</p>`).join('');
  const buffer = Buffer.from(await app.evaluate(async f => { const z = new JSZip(); for (const k in f) z.file(k, f[k]); return z.generateAsync({ type: 'base64' }); }, epubFiles([text])), 'base64');
  await app.locator('#fOpen').setInputFiles({ name: 'Книга.epub', mimeType: '', buffer }); await expect(app.locator('#toast')).toContainText('Книгу перетворено', { timeout: 30_000 });
  await read(app); const n0 = +await app.locator('#rdTot').textContent(); await app.locator('#rdSl').fill('6'); await ribbon(app, 'mark').click(); await expect(app.locator('.pw.rd canvas')).toBeVisible();
  const total = () => app.locator('#rdTot').textContent().then(Number);
  await ribbon(app, 'fup').click(); await expect.poll(total, { timeout: 30_000 }).toBeGreaterThan(n0); const n1 = await total(); await expect(app.locator('#busy')).toBeHidden();
  await ribbon(app, 'fup').click(); await expect.poll(total, { timeout: 30_000 }).toBeGreaterThan(n1); await expect(app.locator('#busy')).toBeHidden();
  expect(+await num(app).inputValue()).toBeGreaterThan(6); await expect(ribbon(app, 'mark')).toHaveAttribute('aria-pressed', 'true');
  for (const n of [n1, n0]) { await ribbon(app, 'fdn').click(); await expect(app.locator('#rdTot')).toHaveText(String(n), { timeout: 30_000 }); await expect(app.locator('#busy')).toBeHidden(); }
  await expect(num(app)).toHaveValue('6');
  await ribbon(app, 'toc').click(); await expect(app.locator('#marks .mkg', { hasText: 'Сторінка 6' })).toBeVisible();
});
