// «AI for photos»: the neural network runs only if every byte is the reviewed one (OWASP LLM04), and it really works.
import { test, expect, openPdf, makePdf } from '../fixtures.mjs';

const DATA = /staticimgly\.com\/.*\/dist\//;

// a red mug on a wall with coloured spots, drawn here
async function openPhoto(app) {
  await openPdf(app, await makePdf(1));
  const png = await app.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 450; c.height = 550; const g = c.getContext('2d');
    const l = g.createLinearGradient(0, 0, 450, 550); l.addColorStop(0, '#c9b79c'); l.addColorStop(1, '#7d6a55'); g.fillStyle = l; g.fillRect(0, 0, 450, 550);
    g.filter = 'blur(4px)'; ['#6b8e9f', '#9f6b6b', '#7c9f6b', '#9f8f6b'].forEach((f, i) => { g.fillStyle = f; g.fillRect(20 + i * 110, 20 + i % 2 * 60, 70, 90); }); g.filter = 'none';
    g.strokeStyle = '#b8433a'; g.lineWidth = 19; g.beginPath(); g.ellipse(325, 300, 45, 65, 0, 0, 7); g.stroke();
    const m = g.createLinearGradient(125, 0, 325, 0); m.addColorStop(0, '#fff'); m.addColorStop(1, '#b8433a'); g.fillStyle = m; g.fillRect(125, 200, 200, 220);
    g.beginPath(); g.ellipse(225, 420, 100, 25, 0, 0, 7); g.fill(); g.fillStyle = '#7a231d'; g.beginPath(); g.ellipse(225, 200, 100, 25, 0, 0, 7); g.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  await app.locator('#fSig').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await app.locator('#crOk').click();
  await expect(app.locator('#bgm')).toBeVisible();
  // whole picture → the model must do the work, not an earlier step
  await app.locator('#bgm [data-b=reset]').click();
}
const alphaAt = (app, x, y) => app.evaluate(([x, y]) => { const c = document.querySelector('#bgc'); return c.getContext('2d').getImageData(c.width * x | 0, c.height * y | 0, 1, 1).data[3]; }, [x, y]);

for (const [what, broken] of [['list of parts', /resources\.json$/], ['part of the model', /\/dist\/[0-9a-f]{64}$/]]) {
  test(`a changed ${what} is refused: nothing runs`, async ({ app }) => {
    let parts = 0;
    await app.route(DATA, async r => {
      if (!broken.test(r.request().url())) return r.continue();
      if (parts++) return; // one replaced part of the right size is enough; the others stay unanswered
      await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: broken.source.includes('json') ? '{"/models/medium":{"size":1,"chunks":[]}}' : Buffer.alloc(4194304, 7) });
    });
    // the runtime arrives after the refusal: it must not write a progress over the explanation
    let late; const arrived = new Promise(r => { late = r; });
    await app.route(/ort-wasm-simd\.wasm$/, async r => { await new Promise(t => setTimeout(t, 2000)); await r.continue().catch(() => {}); setTimeout(late, 2000); });
    await openPhoto(app);
    await app.evaluate(() => { window.__workers = 0; const W = window.Worker; window.Worker = class extends W { constructor(...a) { super(...a); window.__workers++; } }; });
    await app.locator('#bgm [data-b=ai]').click();
    await expect(app.locator('#bgMsg')).toContainText('відрізняються від перевірених', { timeout: 30_000 });
    if (broken.source.includes('64')) { await arrived; await expect(app.locator('#bgMsg')).toContainText('відрізняються від перевірених'); }
    expect(await app.evaluate(() => window.__workers)).toBe(0);
    expect(await alphaAt(app, .5, .5)).toBe(255);
  });
}

test('the reviewed neural network loads and removes the background', async ({ app }) => {
  test.setTimeout(240_000); // ~100 MB and a real run of the model
  await expect(app.locator('#bgm [data-b=ai]')).toContainText('~100 МБ');
  await openPhoto(app);
  const sent = [];
  app.context().on('request', r => { if (r.method() !== 'GET') sent.push(r.url()); });
  await app.locator('#bgm [data-b=ai]').click();
  await expect(app.locator('#bgMsg')).toContainText('Готово', { timeout: 220_000 });
  const { w, h } = await app.evaluate(() => { const c = document.querySelector('#bgc'); return { w: c.width, h: c.height }; });
  expect(w * h).toBeGreaterThan(0);
  expect(await app.evaluate(() => { // share of the picture that stayed: the mug, not the wall and not nothing
    const c = document.querySelector('#bgc'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 127; return n / (d.length / 4);
  })).toBeGreaterThan(.1);
  expect(await alphaAt(app, .01, .01)).toBeLessThan(30);
  expect(sent).toEqual([]);
});
