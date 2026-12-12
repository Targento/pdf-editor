import { test, expect } from '../fixtures.mjs';

const DL = 'https://github.com/Targento/pdf-editor/releases/latest/download/pdf-editor-windows-x64-setup.exe';

test.describe('on a Windows computer', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });

  test('start screen offers the Windows program', async ({ app }) => {
    const box = app.locator('#eWin');
    await expect(box).toBeVisible();
    await expect(box.locator('a')).toHaveText('Завантажити для Windows');
    await expect(box.locator('a')).toHaveAttribute('href', DL);
  });

  test('inside the Windows program the offer is not shown', async ({ page }) => {
    // the desktop build marks the page the same way (scripts/build-desktop.mjs)
    await page.route(u => new URL(u).pathname.endsWith('/'), async r => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: (await res.text()).replace('<head>', '<head>\n<meta name="pdfed-channel" content="desktop">') });
    });
    await page.goto('./');
    await expect(page.locator('#eWin')).toBeHidden();
    await page.keyboard.press('F1');
    await page.locator('#helpm [data-ht=editions]').click();
    await expect(page.locator('#helpm [data-win-dl]')).toHaveCount(0);
  });
});

test.describe('on a Mac', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });
test('no offer on the start screen, but Help has the download', async ({ app }) => {
  await expect(app.locator('#eWin')).toBeHidden();
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=editions]').click();
  const a = app.locator('#helpm [data-win-dl]');
  await expect(a).toHaveText('Завантажити для Windows');
  await expect(a).toHaveAttribute('href', DL);
});
});
