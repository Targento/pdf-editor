import { test, expect, openPdf, makePdf, download } from '../fixtures.mjs';

// a small picture made in the page (red square), handed to the «add image» input
async function picture(app) {
  const png = await app.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 120; c.height = 80; const x = c.getContext('2d');
    x.fillStyle = '#d00'; x.fillRect(10, 10, 100, 60);
    return Array.from(new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer()));
  });
  return { name: 'pic.png', mimeType: 'image/png', buffer: Buffer.from(png) };
}

test('draft: unsaved work comes back after the page is closed, and is gone once saved', async ({ app }) => {
  await openPdf(app, await makePdf(3), 'contract.pdf');
  await app.locator('#fImg').setInputFiles(await picture(app));
  await expect(app.locator('.layer .obj')).toHaveCount(1);
  await app.locator('.pw').nth(2).locator('[data-pa=del]').click();
  await expect(app.locator('.pw')).toHaveCount(2);
  await app.waitForTimeout(4600); // the draft is written every 4 s

  await app.reload();
  await expect(app.locator('#eDraft')).toBeVisible();
  await expect(app.locator('#eDraftT')).toContainText('«contract», 2 стор.');
  await app.locator('#eDraftGo').click();
  await expect(app.locator('.pw')).toHaveCount(2);
  await expect(app.locator('.layer .obj')).toHaveCount(1);
  await expect(app.locator('#docTitle')).toContainText('● contract');

  // the restored document saves normally; after that there is no draft any more
  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  expect(data.subarray(0, 5).toString()).toBe('%PDF-');
  await app.waitForTimeout(4600);
  await app.reload();
  await expect(app.locator('#empty')).toBeVisible();
  await expect(app.locator('#eDraft')).toBeHidden();
});

test('draft: «Видалити чернетку» removes it, and nothing is kept when the setting is off', async ({ app }) => {
  await openPdf(app, await makePdf(1), 'a.pdf');
  await app.locator('.pw').first().locator('[data-pa=rot]').click();
  await app.waitForTimeout(4600);
  await app.reload();
  await app.locator('#eDraftDel').click();
  await expect(app.locator('#eDraft')).toBeHidden();
  await app.reload();
  await expect(app.locator('#eDraft')).toBeHidden();

  await app.evaluate(() => { const p = JSON.parse(localStorage.getItem('pdfed.prefs.v1') || '{}'); p.draft = false; localStorage.setItem('pdfed.prefs.v1', JSON.stringify(p)); });
  await app.reload();
  await openPdf(app, await makePdf(1), 'b.pdf');
  await app.locator('.pw').first().locator('[data-pa=rot]').click();
  await app.waitForTimeout(4600);
  await app.reload();
  await expect(app.locator('#empty')).toBeVisible();
  await expect(app.locator('#eDraft')).toBeHidden();
});
