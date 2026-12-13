import { test, expect, openPdf, makePdf } from '../fixtures.mjs';
// «Застосувати» was out of sight in a low window (the panel taller than the window, owner's screenshot)
for (const [w, hgt] of [[1280, 640], [1100, 560]]) test(`signature from a photo: «Далі» and «Застосувати» are in sight in a ${w}×${hgt} window`, async ({ app }) => {
  await app.setViewportSize({ width: w, height: hgt });
  await openPdf(app, await makePdf(1));
  const png = await app.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 1400; const x = c.getContext('2d');
    x.fillStyle = '#e8e4dc'; x.fillRect(0, 0, 900, 1400); x.strokeStyle = '#1e2a8a'; x.lineWidth = 6; x.beginPath(); x.moveTo(80, 600); x.bezierCurveTo(300, 300, 500, 900, 800, 600); x.stroke(); return c.toDataURL('image/png').split(',')[1]; });
  await app.locator('[data-tool=sign]').first().click();
  await app.locator('#fSig').setInputFiles({ name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(app.locator('#crOk')).toBeInViewport();
  await app.locator('#crOk').click();
  await app.locator('#bgm [data-b=ink]').click();
  await expect(app.locator('#bgm [data-b=apply]')).toBeInViewport();
  await app.locator('#bgm [data-b=apply]').click();
  await expect(app.locator('#bgm')).toBeHidden();
});
