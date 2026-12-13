import { test, expect, makePdf, openPdf } from '../fixtures.mjs';

// The Windows program's commands (desktop/src-tauri/src/main.rs) and its events are stand-ins here.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__updCalls = [];
    window.__dirty = [];
    window.__listeners = {};
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      window.__updCalls.push(cmd);
      if (cmd === 'update_check') return { version: '9.9.9', notes: '- Нова функція\n- Виправлення' };
      if (cmd === 'update_install' || cmd === 'quit_app' || cmd === 'write_file') return null;
      if (cmd === 'set_dirty') { window.__dirty.push(args.dirty); return null; }
      if (cmd === 'save_dialog') return 'C:\\Users\\Тест\\Desktop\\' + args.name;
      if (cmd === 'open_args') return [];
      throw new Error('unknown command ' + cmd);
    } }, event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; } } };
  });
});

async function edit(app) {
  await app.keyboard.press('t');
  await app.locator('.pw .pg').first().click({ position: { x: 120, y: 200 } });
  await app.keyboard.type('Ще');
  await app.keyboard.press('Escape');
}
async function clickInstall(app) {
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=version]').click();
  await app.locator('#helpm [data-h=check]').click();
  await expect(app.locator('#helpm [data-h=install]')).toBeVisible();
  await app.locator('#helpm [data-h=install]').click();
}
const calls = app => app.evaluate(() => window.__updCalls);

test('Windows program: newer version → «Оновити й перезапустити» installs it', async ({ app }) => {
  await app.reload(); // the stand-in is in place from the first script on
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=version]').click();
  await app.locator('#helpm [data-h=check]').click();
  const btn = app.locator('#helpm [data-h=install]');
  await expect(btn).toHaveText('Оновити й перезапустити');
  await expect(app.locator('#uState')).toContainText('9.9.9');
  await expect(app.locator('#uState li')).toHaveText(['Нова функція', 'Виправлення']);
  await expect(app.locator('#helpm a[href*="releases"]')).toHaveCount(0);
  await btn.click();
  await expect.poll(() => app.evaluate(() => window.__updCalls)).toContain('update_install');
});

test('Windows program: with unsaved changes the update asks — cancel, continue without saving', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(1));
  await edit(app);
  await expect.poll(() => app.evaluate(() => window.__dirty.at(-1))).toBe(true); // main.rs knows: ask before closing
  await clickInstall(app);
  const m = app.locator('#updm');
  await expect(m).toBeVisible();
  await expect(m.locator('[data-up=save]')).toHaveText('Зберегти й продовжити');
  await m.locator('[data-up=cancel]').click();
  await expect(m).toBeHidden();
  expect(await calls(app)).not.toContain('update_install');
  await app.locator('#helpm [data-h=install]').click();
  await m.locator('[data-up=nosave]').click();
  await expect.poll(() => calls(app)).toContain('update_install');
});

test('Windows program: «Зберегти й продовжити» saves through the Windows dialog, then updates', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(1));
  await edit(app);
  await clickInstall(app);
  await app.locator('#updm [data-up=save]').click();
  await app.locator('#exGo').click();
  await expect.poll(() => calls(app)).toContain('update_install');
  const c = await calls(app);
  expect(c.indexOf('write_file')).toBeGreaterThan(-1);
  expect(c.indexOf('write_file')).toBeLessThan(c.indexOf('update_install'));
  expect(await app.evaluate(() => window.__dirty.at(-1))).toBe(false);
});

test('Windows program: closing with unsaved changes asks «Зберегти / Вийти без збереження / Скасувати»', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(1));
  await edit(app);
  await app.evaluate(() => window.__listeners['close-requested']());
  const m = app.locator('#updm');
  await expect(m).toBeVisible();
  await expect(m.locator('[data-up=save]')).toHaveText('Зберегти');
  await expect(m.locator('[data-up=nosave]')).toHaveText('Вийти без збереження');
  await m.locator('[data-up=cancel]').click();
  expect(await calls(app)).not.toContain('quit_app');
  await app.evaluate(() => window.__listeners['close-requested']());
  await m.locator('[data-up=nosave]').click();
  await expect.poll(() => calls(app)).toContain('quit_app');
});

test('web version keeps the link to the new version', async ({ page }) => {
  await page.addInitScript(() => { delete window.__TAURI__; });
  await page.route(/cdn\.jsdelivr\.net\/gh\/.*\/version\.json/, r => r.fulfill({ json: { version: '9.9.9', date: '2099-01-01', notes: ['Нова функція'], url: 'https://targento.github.io/pdf-editor/' } }));
  await page.goto('./');
  await page.keyboard.press('F1');
  await page.locator('#helpm [data-ht=version]').click();
  await page.locator('#helpm [data-h=check]').click();
  await expect(page.locator('#uState a.btn')).toHaveText('Відкрити нову версію');
  await expect(page.locator('#helpm [data-h=install]')).toHaveCount(0);
});
