import { test, expect, makePdf } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';
import { PNG, epubFiles, mobi } from '../books.mjs';

// The Windows program, started by a double click on a PDF in Explorer: main.rs keeps the path,
// the page takes it with open_args, reads it with read_file and saves back with write_file.
// Here the three commands and the 'open-files' event are stand-ins.
const PATH = 'C:\\Users\\Тест\\Документи\\Договір оренди.pdf';
const hex = s => Buffer.from(s, 'utf8').toString('hex');

async function startWith(page, pdf) {
  await page.addInitScript(([b64, path]) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    window.__pending = [path];
    window.__writes = [];
    window.__listeners = {};
    window.__TAURI__ = {
      core: { invoke: async (cmd, args, opts) => {
        if (cmd === 'open_args') { const p = window.__pending; window.__pending = []; return p; }
        if (cmd === 'read_file') { if (args.path !== path && !String(args.path).endsWith('Другий.pdf')) throw new Error('цей файл не відкривали'); return bytes.buffer.slice(0); }
        if (cmd === 'write_file') { window.__writes.push({ path: opts.headers.path, data: Array.from(args) }); return null; }
        if (cmd === 'update_check') return null;
        throw new Error('unknown command ' + cmd);
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; } },
    };
  }, [pdf.toString('base64'), PATH]);
  await page.goto('./');
}

test('Windows program: a PDF opened from Explorer opens, and Ctrl+S writes it back', async ({ app }) => {
  await startWith(app, await makePdf(2));
  await expect(app.locator('.pw')).toHaveCount(2);
  await expect(app.locator('#docTitle')).toHaveText('Договір оренди.pdf');

  await app.keyboard.press('t');
  await app.locator('.pw .pg').first().click({ position: { x: 100, y: 150 } });
  await app.keyboard.type('Погоджено');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Control+s');
  await expect(app.locator('#svm')).toBeVisible(); // the first overwrite asks
  await expect(app.locator('#svMsg')).toContainText('Договір оренди.pdf');
  await app.locator('#svm [data-sv=over]').click();
  await expect.poll(() => app.evaluate(() => window.__writes.length)).toBe(1);
  const w = await app.evaluate(() => window.__writes[0]);
  expect(w.path).toBe(hex(PATH));
  expect((await PDFDocument.load(Buffer.from(w.data))).getPageCount()).toBe(2);
  await expect(app.locator('#docTitle')).toHaveText('Договір оренди.pdf');
});

test('Windows program: a second PDF from Explorer opens in the running window', async ({ app }) => {
  await startWith(app, await makePdf(2));
  await expect(app.locator('.pw')).toHaveCount(2);
  await app.evaluate(() => { window.__pending = ['D:\\Скани\\Другий.pdf']; window.__listeners['open-files']?.(); });
  await expect(app.locator('#docTitle')).toHaveText('Другий.pdf');
});

/* the same stand-in with any files: explorer — passed by Windows, dialog — what the user picks in the «Open» window */
async function program(page, files, { explorer = [], dialog = [], recent = [] } = {}) {
  await page.addInitScript(([files, explorer, dialog, recent]) => {
    Object.assign(window, { __files: files, __pending: explorer, __dialog: dialog, __asked: [], __listeners: {}, __writes: [] });
    const read = p => { if (!window.__files[p]) throw new Error('цей файл не відкривали'); return Uint8Array.from(atob(window.__files[p]), c => c.charCodeAt(0)).buffer; };
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      if (cmd === 'open_args') { const p = window.__pending; window.__pending = []; return p; }
      if (cmd === 'open_dialog') { window.__asked.push(args); return window.__dialog; }
      if (cmd === 'read_file' || cmd === 'open_recent') return read(args.path);
      if (cmd === 'recent_files') return recent.map(p => [p, Date.now()]);
      if (cmd === 'write_file') { window.__writes.push(1); return null; }
      return null;
    } }, event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; } } };
  }, [Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString('base64')])), explorer, dialog, recent]);
  await page.goto('./');
}
const D = 'C:\\Книги\\', BOOK = D + 'Повість.fb2', KINDLE = D + 'Стара.mobi', PDF = D + 'Звіт.PDF', PIC = D + 'фото.png';
const fb2 = '<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>Повість</book-title></title-info></description><body><section><title><p>Глава</p></title><p>Текст повісті</p></section></body></FictionBook>';
const book = app => expect(app.locator('#toast')).toContainText('Книгу перетворено на PDF', { timeout: 30_000 });

test('Windows program: books from Explorer open at once and are never overwritten with a PDF', async ({ app }) => {
  await program(app, { [BOOK]: fb2 }, { explorer: [BOOK] });
  await book(app); await expect(app.locator('#docTitle')).toHaveText('Повість');
  await app.keyboard.press('Control+s'); // no «overwrite?» question: only «save as» a new file
  await expect(app.locator('#exGo')).toBeVisible(); await expect(app.locator('#svm')).toBeHidden(); await app.keyboard.press('Escape');

  // an EPUB while the program is already running
  const epub = await app.evaluate(async f => { const z = new JSZip(); for (const k in f) z.file(k, f[k]); return z.generateAsync({ type: 'base64' }); }, epubFiles(['<h1>Вступ</h1><p>Початок</p>']));
  await app.evaluate(([p, b]) => { window.__files[p] = b; window.__pending = [p]; window.__listeners['open-files'](); }, [D + 'Нова.epub', epub]);
  await expect(app.locator('#docTitle')).toHaveText('Нова', { timeout: 30_000 });
  expect(await app.evaluate(() => window.__writes.length)).toBe(0);
});

test('Windows program: a format that is not supported is explained, not ignored', async ({ app }) => {
  await program(app, { [D + 'старий.doc']: 'x' }, { explorer: [D + 'старий.doc'] });
  await expect(app.locator('#toast')).toContainText('Цей формат не підтримується');
});

test('Windows program: «Відкрити файл» asks through the Windows window of the program', async ({ app }) => {
  await program(app, { [PDF]: await makePdf(2), [KINDLE]: mobi('<html><body><h1>Стара книга</h1><p>Вступ</p></body></html>'), [PIC]: Buffer.from(PNG, 'base64') }, { dialog: [KINDLE] });
  await expect(app.locator('#eOpen')).toHaveText('Відкрити файл');
  await app.locator('#eOpen').click(); await book(app); await expect(app.locator('#docTitle')).toHaveText('Стара');
  expect(await app.evaluate(() => window.__asked)).toEqual([{ append: false, desc: 'PDF, Word, книги або зображення', all: 'Усі файли' }]);

  await app.evaluate(p => { window.__dialog = [p]; }, PDF); // a PDF keeps its file: Ctrl+S writes back
  await app.keyboard.press('Control+o'); await expect(app.locator('.pw')).toHaveCount(2); await expect(app.locator('#docTitle')).toHaveText('Звіт.pdf');
  await app.evaluate(p => { window.__dialog = p; }, [KINDLE, PDF]); await app.locator('[data-mode=file]').click(); await app.locator('[data-run=append]:visible').first().click();
  await expect(app.locator('.pw')).toHaveCount(5, { timeout: 30_000 }); await expect(app.locator('#docTitle')).toContainText('Звіт.pdf');
  await app.evaluate(() => { window.__dialog = []; }); await app.keyboard.press('Control+o'); // cancelled: nothing changes
  await expect.poll(() => app.evaluate(() => window.__asked.length)).toBe(4); await expect(app.locator('.pw')).toHaveCount(5);
});

test('Windows program: a book and a picture open from «Нещодавні»', async ({ app }) => {
  await program(app, { [BOOK]: fb2, [PIC]: Buffer.from(PNG, 'base64') }, { recent: [BOOK] });
  await app.locator('#eRecentL button').click(); await book(app); await expect(app.locator('#docTitle')).toHaveText('Повість');
  await app.evaluate(p => { window.__pending = [p]; window.__listeners['open-files'](); }, PIC);
  await expect(app.locator('.obj')).toHaveCount(1);
});

test('Windows program: «Порівняти» takes the other version through the same window', async ({ app }) => {
  const NEW = D + 'нова.pdf', OLD = D + 'стара.pdf';
  await program(app, { [NEW]: await makePdf(2), [OLD]: await makePdf(1) }, { explorer: [NEW], dialog: [OLD] });
  await expect(app.locator('.pw')).toHaveCount(2);
  await app.locator('[data-mode=file]').click(); await app.locator('#ribbon [data-run=compare]').click();
  await expect(app.locator('#cbar')).toBeVisible(); await expect(app.locator('#cN ins')).toContainText('The quick brown fox');
  await expect(app.locator('.pw')).toHaveCount(2); // the other file is only read
});
