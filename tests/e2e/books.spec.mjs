// E-books open as PDF. The books are made in ../books.mjs: real ones are never committed.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { test, expect, download } from '../fixtures.mjs';
import { PNG, epubFiles, mobi, azw3, djvu } from '../books.mjs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const LINE = 'Стара мельниця стояла на березі річки, і щовечора її колеса співали ту саму пісню. ';
const many = n => Array.from({ length: n }, (_, i) => `<p>${LINE.repeat(1 + i % 4)}</p>`).join('');
const zip = async (app, files) => Buffer.from(await app.evaluate(async ([f, png]) => { const z = new JSZip(); for (const k in f) z.file(k, f[k]); z.file('OPS/img/фото.png', png, { base64: true }); return z.generateAsync({ type: 'base64', compression: 'DEFLATE' }); }, [files, PNG]), 'base64');
const open = (app, name, buffer) => app.locator('#fOpen').setInputFiles({ name, mimeType: '', buffer });
const opened = async app => { await expect(app.locator('#toast')).toContainText('Книгу перетворено на PDF', { timeout: 30_000 }); await expect(app.locator('.pw').first()).toBeVisible(); };
/* what the editor saves: text of the pages, the contents, the title */
const saved = async app => {
  await app.locator('#bSave').click(); const { data } = await download(app, () => app.locator('#exGo').click());
  return { data, ...await app.evaluate(async b64 => {
    const d = await pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise, t = [];
    for (let i = 1; i <= d.numPages; i++) t.push((await (await d.getPage(i)).getTextContent()).items.map(x => x.str + (x.hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' '));
    const list = async a => Promise.all((a || []).map(async m => [m.title, await d.getPageIndex(m.dest[0]) + 1, await list(m.items)])); return { t, toc: await list(await d.getOutline()) };
  }, Buffer.from(data).toString('base64')) };
};
const count = (t, s) => t.join(' ').replace(/ \d+ (?=\S)/g, ' ').replace(/\s+/g, ' ').split(s).length - 1;

/* the text first, so that a failure shows what was read */
const whole = (t, s, n) => { expect(t.join(' ')).toContain(s); expect(count(t, s)).toBe(n); };

test('EPUB: text, lists, a table, a picture and the contents are all in place', async ({ app }) => {
  const long = `<div><h1 id="a">Розділ перший</h1>${many(24)}<ul><li>перший</li><li>другий<ol start="3"><li>третій</li></ol></li></ul><p><img src="../img/%D1%84%D0%BE%D1%82%D0%BE.png" width="90" height="90"/></p><h2 id="b">Таблиця</h2><table><thead><tr><th>Назва</th><th>Опис</th></tr></thead><tbody>${Array.from({ length: 40 }, (_, i) => `<tr><td>Рядок ${i}</td><td>${LINE}</td></tr>`).join('')}</tbody></table><p>сло\u00adво</p></div>`;
  await open(app, 'Книга.epub', await zip(app, epubFiles(['<h1>Вступ</h1><p>Початок</p>', long], { css: 'p{text-indent:1.5em;margin:0}', nav: '<li><a href="text/c0.xhtml">Вступ</a></li><li><a href="text/c1.xhtml#a">Перший</a><ol><li><a href="text/c1.xhtml#b">Таблиця</a></li></ol></li>' })));
  await opened(app); await expect(app.locator('#toast')).not.toContainText('Зверніть увагу');
  const { data, t, toc } = await saved(app);
  expect(t.length).toBeGreaterThan(4); expect(t[0]).toContain('Вступ'); expect(t[1]).toContain('Розділ перший');
  for (const s of ['• перший', '3. третій', 'Рядок 39', 'слово']) expect(t.join(' ')).toContain(s);
  whole(t, LINE.trim(), 24 / 4 * 10 + 40);
  expect(t.filter(s => s.includes('Назва Опис')).length).toBeGreaterThan(1); // the head of the table is on every sheet
  expect(toc.map(m => [m[0], m[1]])).toEqual([['Вступ', 1], ['Перший', 2]]); expect(t[toc[1][2][0][1] - 1]).toContain('Таблиця');
  if (hasQpdf) { writeFileSync('test-results/book.pdf', data); execFileSync('qpdf', ['--check', 'test-results/book.pdf']); }
});

test('FB2 in windows-1251: author, chapters, notes', async ({ app }) => {
  const xml = `<?xml version="1.0" encoding="windows-1251"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><first-name>Олена</first-name><last-name>Зразок</last-name></author><book-title>Млин</book-title></title-info></description><body><title><p>Млин</p></title><section><title><p>Глава 1</p></title><p>Їжак і ґава<a l:href="#n1" type="note">1</a></p><poem><stanza><v>Рядок один</v><v>Рядок два</v></stanza></poem></section></body><body name="notes"><title><p>Примітки</p></title><section id="n1"><title><p>1</p></title><p>Текст примітки.</p></section></body></FictionBook>`;
  const cp = c => { const k = c.charCodeAt(0), x = { 'І': 0xB2, 'і': 0xB3, 'Ї': 0xAF, 'ї': 0xBF, 'Є': 0xAA, 'є': 0xBA, 'Ґ': 0xA5, 'ґ': 0xB4 }[c]; return x ?? (k < 128 ? k : k - 0x410 + 0xC0); };
  await open(app, 'Млин.fb2', Buffer.from([...xml].map(cp))); await opened(app);
  const { t, toc } = await saved(app), all = t.join(' ');
  for (const s of ['Олена Зразок', 'Їжак і ґава', 'Рядок один', 'Текст примітки.']) expect(all).toContain(s);
  expect(toc.map(m => m[0])).toEqual(expect.arrayContaining(['Глава 1', 'Примітки']));
});

test('Kindle: MOBI and AZW3', async ({ app }) => {
  await open(app, 'Стара.mobi', mobi(`<html><head></head><body><h1>Стара книга</h1><p>Вступ</p><mbp:pagebreak/><h2>Глава</h2>${many(20)}<p><img recindex="00001"></p></body></html>`)); await opened(app);
  let r = await saved(app); expect(r.t.join(' ')).toContain('Стара книга'); whole(r.t, LINE.trim(), 50);
  await app.reload();
  await open(app, 'Нова.azw3', azw3([`<h1>Перша</h1>${many(20)}`, '<h1>Друга</h1><p class="q">Кінець</p><p><img src="kindle:embed:0001?mime=image/png"/></p>'], '.q{font-style:italic}')); await opened(app);
  await expect(app.locator('#toast')).not.toContainText('Зверніть увагу');
  r = await saved(app); whole(r.t, LINE.trim(), 50); expect(r.t.at(-1)).toContain('Кінець'); expect(r.toc.map(m => m[0])).toEqual(['Глава 1', 'Глава 2']);
});

test('DjVu: the picture of the page and its hidden text', async ({ app }) => {
  await open(app, 'Скан.djvu', djvu()); await opened(app);
  const { t } = await saved(app); expect(t).toHaveLength(1); expect(t[0]).toContain('Слово1');
  const px = await app.evaluate(async () => { const c = document.querySelector('.pg canvas'), x = c.getContext('2d'), at = (u, v) => x.getImageData(c.width * u | 0, c.height * v | 0, 1, 1).data[0]; return [at(.37, .3), at(.1, .3), at(.37, .8)]; });
  expect(px[0]).toBeLessThan(60); expect(px[1]).toBeGreaterThan(200); expect(px[2]).toBeGreaterThan(200);
});

test.describe('a hostile, protected or damaged book', () => {
  test.use({ expectedConsole: /Content[ -]Security[ -]Policy|sandboxed|damaged|drm|not supported|blocked/i });
  test('scripts do not run and nothing is requested from outside', async ({ app }) => {
    const out = []; await app.route(/evil\.example/, r => { out.push(r.request().url()); return r.abort(); });
    await open(app, 'Зла.epub', await zip(app, epubFiles(['<p>Текст</p><script>parent.postMessage("x","*");top.hacked=1</script><img src="https://evil.example/a.png" onerror="top.hacked=1"/><iframe src="https://evil.example/f"></iframe><p style="background:url(https://evil.example/b.png)">Далі</p>'], { css: '@import "https://evil.example/c.css";p{background:url(https://evil.example/d.png)}' })));
    await opened(app); expect(out).toEqual([]); expect(await app.evaluate(() => window.hacked)).toBeUndefined();
    expect((await saved(app)).t.join(' ')).toContain('Далі');
  });
  test('protected and damaged books are refused with a clear message', async ({ app }) => {
    const toast = app.locator('#toast');
    await open(app, 'Магазин.epub', await zip(app, epubFiles(['<p>x</p>'], { encryption: 'http://www.w3.org/2001/04/xmlenc#aes128-cbc' }))); await expect(toast).toContainText('DRM', { timeout: 30_000 });
    await open(app, 'Магазин.mobi', mobi('<p>x</p>', { encryption: 2 })); await expect(toast).toContainText('DRM');
    await open(app, 'Биті.epub', Buffer.from('PK not a zip')); await expect(toast).toContainText('Не вдалося прочитати книгу', { timeout: 30_000 });
    await open(app, 'Книга.kfx', Buffer.from('x')); await expect(toast).toContainText('Цей формат не підтримується');
    await expect(app.locator('.pw')).toHaveCount(0);
  });
});
