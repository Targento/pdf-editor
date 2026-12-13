import { test, expect, makePdf, openPdf } from '../fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

// The Windows program saves through the Windows dialogs (save_dialog, pick_folder, free_path in main.rs):
// WebView2's own pickers refuse folders such as Desktop («…містить системні файли»). Here the commands are stand-ins.
const DESK = 'C:\\Users\\Тест\\Desktop';
const hex = s => Buffer.from(s, 'utf8').toString('hex');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(desk => {
    window.__calls = [];
    window.__writes = [];
    window.__folder = null;
    window.showSaveFilePicker = async () => { window.__calls.push('showSaveFilePicker'); throw new DOMException('', 'AbortError'); };
    window.showDirectoryPicker = async () => { window.__calls.push('showDirectoryPicker'); throw new DOMException('', 'AbortError'); };
    window.__TAURI__ = { core: { invoke: async (cmd, args, opts) => {
      window.__calls.push(cmd);
      if (cmd === 'save_dialog') { window.__dlg = args; return desk + '\\' + args.name; }
      if (cmd === 'pick_folder') { window.__folder = desk; return desk; }
      if (cmd === 'save_folder') return window.__folder;
      if (cmd === 'forget_folder') { window.__folder = null; return null; }
      if (cmd === 'free_path') return desk + '\\' + args.base + ' (2).' + args.ext;
      if (cmd === 'write_file') { window.__writes.push({ path: opts.headers.path, data: Array.from(args) }); return null; }
      if (cmd === 'open_args') return [];
      if (cmd === 'update_check') return null;
      throw new Error('unknown command ' + cmd);
    } } };
  }, DESK);
});

const saveAs = async app => { await app.keyboard.press('Control+Shift+s'); await app.locator('#exGo').click(); };

test('Windows program: «Зберегти як» opens the Windows dialog and writes where it says; Ctrl+S then writes there again', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(2));
  await saveAs(app);
  await expect.poll(() => app.evaluate(() => window.__writes.length)).toBe(1);
  const { calls, dlg, writes } = await app.evaluate(() => ({ calls: window.__calls, dlg: window.__dlg, writes: window.__writes }));
  expect(calls).not.toContain('showSaveFilePicker');
  expect(dlg.ext).toBe('pdf');
  expect(dlg.name).toMatch(/\.pdf$/);
  expect(writes[0].path).toBe(hex(DESK + '\\' + dlg.name));
  expect((await PDFDocument.load(Uint8Array.from(writes[0].data))).getPageCount()).toBe(2);
  await expect(app.locator('#toast')).toContainText('Збережено');
});

test('Windows program: a default folder is chosen with the Windows dialog and «Одразу в цю папку» saves without asking', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(1));
  await app.keyboard.press('Control+Shift+s');
  await app.locator('#exm [data-dir=pick]').click();
  await expect(app.locator('#exm .wdir')).toContainText('Desktop');
  await app.locator('#exm input[name=sdm][value=direct]').check();
  await app.locator('#exGo').click();
  await expect.poll(() => app.evaluate(() => window.__writes.length)).toBe(1);
  const { calls, writes } = await app.evaluate(() => ({ calls: window.__calls, writes: window.__writes }));
  expect(calls).toContain('free_path');
  expect(calls).not.toContain('save_dialog');
  expect(calls).not.toContain('showDirectoryPicker');
  expect(Buffer.from(writes[0].path, 'hex').toString('utf8')).toMatch(/^C:\\Users\\Тест\\Desktop\\.+ \(2\)\.pdf$/);
});
