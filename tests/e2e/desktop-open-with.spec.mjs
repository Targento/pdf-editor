import { test, expect, makePdf } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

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
