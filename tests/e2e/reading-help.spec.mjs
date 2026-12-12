import { test, expect, makePdf, openPdf } from '../fixtures.mjs';

test('reading mode: flip pages with keys and return to the same page', async ({ app }) => {
  await openPdf(app, await makePdf(8));
  await app.keyboard.press('b');
  await expect(app.locator('body')).toHaveClass(/reading/);
  await expect(app.locator('#rdNum')).toHaveValue('1');
  await app.keyboard.press('ArrowRight');
  await app.keyboard.press('Space');
  await expect(app.locator('#rdNum')).toHaveValue('3');
  await app.keyboard.press('ArrowLeft');
  await expect(app.locator('#rdNum')).toHaveValue('2');
  await app.keyboard.press('End');
  await expect(app.locator('#rdNum')).toHaveValue('8');
  await expect(app.locator('#rdBar [data-rd=next]')).toBeDisabled();
  await app.keyboard.press('Escape');
  await expect(app.locator('body')).not.toHaveClass(/reading/);
  await expect(app.locator('#pgNum')).toHaveValue('8');
});

test('@mobile reading mode: swipe turns the page', async ({ app }) => {
  await openPdf(app, await makePdf(4));
  await app.locator('[data-run=read]').click();
  const box = await app.locator('#stage').boundingBox();
  const y = box.y + box.height / 2;
  await app.locator('#stage').dispatchEvent('pointerdown', { clientX: box.x + box.width * .8, clientY: y, pointerType: 'touch' });
  await app.locator('#stage').dispatchEvent('pointerup', { clientX: box.x + box.width * .2, clientY: y, pointerType: 'touch' });
  await expect(app.locator('#rdNum')).toHaveValue('2');
});

test('eye-comfort mode toggles with N and survives a reload', async ({ app }) => {
  await app.keyboard.press('n');
  await expect(app.locator('html')).toHaveAttribute('data-eye', /warm|dark/);
  await app.reload();
  await expect(app.locator('html')).toHaveAttribute('data-eye', /warm|dark/);
  await app.locator('#bEye').click();
  await expect(app.locator('html')).not.toHaveAttribute('data-eye', /.+/);
});

test('help: all sections render, F1 and Esc work', async ({ app }) => {
  await app.keyboard.press('F1');
  await expect(app.locator('#helpm')).toBeVisible();
  for (const t of ['about', 'guide', 'buttons', 'keys', 'settings', 'version']) {
    await app.locator(`#helpm [data-ht=${t}]`).click();
    await expect(app.locator(`#helpm [data-ht=${t}]`)).toHaveAttribute('aria-selected', 'true');
    expect((await app.locator('#helpBody').innerText()).length).toBeGreaterThan(200);
  }
  await app.keyboard.press('Escape');
  await expect(app.locator('#helpm')).toBeHidden();
});

test('update check announces a newer version', async ({ app }) => {
  await app.unroute(/version\.json/);
  await app.route(/cdn\.jsdelivr\.net\/gh\/.*\/version\.json/, r => r.fulfill({ json: { version: '99.0.0', date: '2030-01-01', notes: ['Тестове оновлення'], url: 'https://targento.github.io/pdf-editor/' } }));
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=version]').click();
  await app.locator('#helpm [data-h=check]').click();
  await expect(app.locator('#uState')).toContainText('99.0.0');
  await expect(app.locator('#bHelp .udot')).toBeVisible();
});
