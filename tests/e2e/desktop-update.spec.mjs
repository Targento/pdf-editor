import { test, expect, makePdf, openPdf } from '../fixtures.mjs';

// The Windows program exposes two commands (desktop/src-tauri/src/main.rs); here they are stand-ins.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__updCalls = [];
    window.__TAURI__ = { core: { invoke: async (cmd) => {
      window.__updCalls.push(cmd);
      if (cmd === 'update_check') return { version: '9.9.9', notes: '- Нова функція\n- Виправлення' };
      if (cmd === 'update_install') return null;
      throw new Error('unknown command ' + cmd);
    } } };
  });
});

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

test('Windows program: with unsaved changes the update warns first, then goes on without saving', async ({ app }) => {
  await app.reload();
  await openPdf(app, await makePdf(1));
  await app.keyboard.press('t');
  await app.locator('.pw .pg').first().click({ position: { x: 120, y: 200 } });
  await app.keyboard.type('Ще');
  await app.keyboard.press('Escape');
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=version]').click();
  await app.locator('#helpm [data-h=check]').click();
  await expect(app.locator('#helpm [data-h=install]')).toBeVisible();
  // update checks (the manual one and the automatic one 4 s after start) answer by toasts that may come later and
  // replace the one this test looks for: keep every text the toast shows
  await app.evaluate(() => { const t = document.getElementById('toast'); window.__toasts = [];
    new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true }); });
  await app.locator('#helpm [data-h=install]').click();
  await expect.poll(() => app.evaluate(() => window.__toasts.join('\n'))).toContain('незбережені зміни');
  expect(await app.evaluate(() => window.__updCalls)).not.toContain('update_install');
  const btn = app.locator('#helpm [data-h=install]');
  await expect(btn).toHaveText('Оновити без збереження');
  await btn.click();
  await expect.poll(() => app.evaluate(() => window.__updCalls)).toContain('update_install');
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
