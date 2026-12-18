import { test, expect, openPdf } from '../fixtures.mjs';
import { makeEvilPdf } from '../evil-pdf.mjs';

// Firefox reports the broken font of the attack file itself
test.use({ expectedConsole: /downloadable font: / });

test('code hidden in a PDF font does not run', async ({ app }) => {
  // the same file does run its code in the old pdf.js (3.11.174, on a page of its own): proves that the test file is a real attack
  const evil = await makeEvilPdf();
  const old = await app.context().newPage();
  for (const f of ['pdf.min.js', 'pdf.worker.min.js']) await old.addScriptTag({ url: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/' + f });
  const ran = await old.evaluate(async b64 => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: true }).promise, page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 }), c = document.createElement('canvas'); c.width = 595; c.height = 842;
    await page.render({ canvasContext: c.getContext('2d'), viewport }).promise; await pdf.destroy();
    const r = window.__evil === 1; delete window.__evil; return r;
  }, evil.toString('base64'));
  expect(ran, 'the test file is a working attack').toBe(true);
  await old.close();
  expect(await app.evaluate(() => pdfjsLib.version)).not.toMatch(/^3\./);

  await openPdf(app, evil, 'evil.pdf');
  await expect(app.locator('.pw canvas').first()).toBeVisible();
  await app.waitForTimeout(1500);
  expect(await app.evaluate(() => window.__evil)).toBeUndefined();
});
