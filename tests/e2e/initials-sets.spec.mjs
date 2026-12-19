import { test, expect, openPdf, makePdf, download } from '../fixtures.mjs';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const checked = data => { if (hasQpdf) { const f = test.info().outputPath('saved.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); } return data; };

// a drawn scribble and a round «stamp»: never a real signature
const addToLibrary = app => app.evaluate(async () => {
  const pic = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d')); return c.toDataURL('image/png'); };
  const sig = pic(400, 160, x => { x.strokeStyle = '#1d2f8c'; x.lineWidth = 8; x.beginPath(); x.moveTo(10, 120); x.bezierCurveTo(120, -60, 200, 260, 390, 30); x.stroke(); });
  const stamp = pic(300, 300, x => { x.strokeStyle = '#2244cc'; x.lineWidth = 10; x.beginPath(); x.arc(150, 150, 140, 0, 7); x.stroke(); });
  localStorage.setItem('pdfed.sigs.v1', JSON.stringify([{ id: 'sig1', url: sig }, { id: 'stamp1', url: stamp }]));
}).then(() => app.reload()).then(() => expect(app.locator('#bSave')).toBeVisible());
const vi = app => app.locator('#pages .obj.vi');
const openInitials = async app => { await app.locator('#ribbon [data-run=vi]').click(); await expect(app.locator('#vim')).toBeVisible(); };
const apply = async app => { await app.locator('#vim [data-vi=apply]').click(); await expect(app.locator('#vim')).toBeHidden(); };
const saved = async app => { await app.keyboard.press('Control+Shift+s'); return checked((await download(app, () => app.locator('#exGo').click())).data); };

test('initials: picture and date on every page but the last, follow page changes, removed and undone', async ({ app }) => {
  await addToLibrary(app);
  await openPdf(app, await makePdf(4, { landscapeEvery: 2 }));
  await openInitials(app);
  await expect(app.locator('#viPv img')).toHaveCount(1); // live preview
  await app.locator('#vim [data-vk=dateT]').fill('01.02.2026');
  await app.locator('#vim [data-vk=sl]').check();
  await apply(app);
  await expect(app.locator('#toast')).toContainText('на сторінках: 3');
  await expect(vi(app)).toHaveCount(6); // picture + date on three pages
  await expect(app.locator('.pw').nth(3).locator('.obj.vi')).toHaveCount(0);
  for (const n of [0, 1]) { // bottom right corner, on a portrait and on a landscape page
    const pg = await app.locator('.pw .pg').nth(n).boundingBox(), d = await app.locator('.pw').nth(n).locator('.obj.vi.t-text').boundingBox();
    expect(d.x + d.width).toBeLessThan(pg.x + pg.width);
    expect(d.x).toBeGreaterThan(pg.x + pg.width * .6);
    expect(d.y).toBeGreaterThan(pg.y + pg.height * .85);
    expect(d.y + d.height).toBeLessThanOrEqual(pg.y + pg.height);
  }
  // the last page goes: the one before it is the last now, and has none
  await app.locator('.pw').nth(3).locator('[data-pa=del]').click();
  await expect(vi(app)).toHaveCount(4);
  await expect(app.locator('.pw').nth(2).locator('.obj.vi')).toHaveCount(0);

  // opened again, the dialog remembers the choice
  await openInitials(app);
  await expect(app.locator('#vim [data-vk=dateT]')).toHaveValue('01.02.2026');
  await expect(app.locator('#viPick [aria-pressed=true] img')).toHaveCount(1);
  await app.locator('#vim [data-vi=off]').click();
  await expect(vi(app)).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await expect(vi(app)).toHaveCount(4);
});

test('initials as text; on 12 pages the picture of the text is in the file once', async ({ app }) => {
  await openPdf(app, await makePdf(12));
  await openInitials(app);
  await app.locator('#vim [data-vk=txt]').fill('І. П.');
  await app.locator('#vim input[name=vip][value=l]').check({ force: true });
  await apply(app);
  await expect(vi(app)).toHaveCount(24);
  await expect(vi(app).first()).toHaveText('І. П.');
  const doc = await PDFDocument.load(await saved(app));
  const pics = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && String(o.dict.get(PDFName.of('Subtype'))) === '/Image' && o.dict.get(PDFName.of('SMask')));
  expect(pics.length).toBe(2); // initials and date, shared by the pages
});

test('signature set: made once, placed with one click, moves as one, survives a reload', async ({ app }) => {
  await addToLibrary(app);
  await app.locator('#ribbon [data-tool=sign]').click();
  await app.locator('#props [data-act=setnew]').click();
  await app.locator('#fsm [data-fk=name]').fill('Директор');
  await app.locator('#fsm [data-fk=post]').fill('Директор\nТОВ «Тест»');
  await app.locator('#fsm [data-fk=fio]').fill('Іван ТЕСТОВИЙ');
  await app.locator('#fsStamp [data-pick]').nth(2).click();
  await expect(app.locator('#fsPv img')).toHaveCount(2);
  await app.locator('#fsm [data-fs=save]').click();
  await expect(app.locator('#props [data-set]')).toHaveText('Директор');

  await app.reload();
  await openPdf(app, await makePdf(1));
  await app.locator('#ribbon [data-tool=sign]').click();
  await app.locator('#props [data-set]').click();
  await expect(app.locator('#stage')).toHaveClass(/placing/);
  await app.locator('.pw .layer').first().click({ position: { x: 300, y: 400 } });
  const parts = app.locator('#pages .obj');
  await expect(parts).toHaveCount(5); // stamp, signature, post, name, date
  const at = () => parts.evaluateAll(l => l.map(e => [parseFloat(e.style.left), parseFloat(e.style.top)]));
  const a = await at();
  await app.keyboard.press('Shift+ArrowDown');
  const b = await at();
  for (const i of a.keys()) { expect(b[i][1]).toBeGreaterThan(a[i][1]); expect(b[i][0]).toBeCloseTo(a[i][0], 1); }

  await app.keyboard.press('Control+d');
  await expect(parts).toHaveCount(10);
  await app.keyboard.press('Delete'); // the copy goes as a whole
  await expect(parts).toHaveCount(5);

  await app.locator('#pages .obj', { hasText: 'ТЕСТОВИЙ' }).click();
  await app.locator('#props [data-act=ungroup]').click();
  await app.keyboard.press('Delete');
  await expect(parts).toHaveCount(4);
  expect((await PDFDocument.load(await saved(app))).getPageCount()).toBe(1);
});

test('signature set: a name with HTML in it stays plain text', async ({ app }) => {
  const bad = '<img src=x onerror="window.__hit=1">"\'';
  await app.locator('#ribbon [data-tool=sign]').click();
  await app.locator('#props [data-act=setnew]').click();
  await app.locator('#fsm [data-fk=name]').fill(bad);
  await app.locator('#fsm [data-fk=fio]').fill('Тест');
  await app.locator('#fsm [data-fs=save]').click();
  await expect(app.locator('#props [data-set]')).toHaveText(bad);
  await app.locator('#props [data-sedit]').click();
  await expect(app.locator('#fsm [data-fk=name]')).toHaveValue(bad);
  await app.locator('#fsm [data-fs=cancel]').first().click();
  await app.locator('#props [data-setdel]').click();
  await expect(app.locator('#props [data-set]')).toHaveCount(0);
  expect(await app.evaluate(() => window.__hit)).toBeUndefined();
});
