import { test, expect, makePdf, openPdf } from '../fixtures.mjs';
import { PDFDocument, rgb } from 'pdf-lib';

// The print window. Headless browsers have no PDF viewer and no print window, so the tests look at what would be printed:
// in the Windows program — the pictures of sheets and the settings the driver gets; in Chrome — the PDF of sheets.
const MM = 72 / 25.4;
const CAPS = { duplex: true, color: false, copies: 999, margins: [5, 5, 5, 5] };

// stand-in for the Windows program: keeps every job; of a sheet it keeps where the ink is (in mm) instead of all pixels
async function program(page, caps = CAPS) {
  await page.addInitScript(c => {
    window.__jobs = [];
    window.__TAURI__ = { core: { invoke: async (cmd, args, opts) => {
      if (cmd === 'open_args' || cmd === 'recent_files') return [];
      if (cmd === 'printers') return [['Canon', 'Xerox'], 'Canon'];
      if (cmd === 'print_caps') { const [w, h] = args.paper === 8 ? [297, 420] : [210, 297]; return { ...c, width: args.landscape ? h : w, height: args.landscape ? w : h }; }
      if (cmd === 'print_start') { window.__jobs.push({ ...args, sheets: [], end: null }); return null; }
      if (cmd === 'print_end') { const j = window.__jobs.at(-1); if (j) j.end = args.abort ? 'aborted' : 'done'; return null; }
      if (cmd === 'print_page') {
        const w = +opts.headers.w, h = +opts.headers.h, mm = window.__jobs.at(-1).landscape ? 297 / w : 210 / w;
        let x0 = w, y0 = h, x1 = 0, y1 = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (args[(y * w + x) * 4 + 1] < 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        window.__jobs.at(-1).sheets.push({ size: [w, h], ink: x1 ? [x0 * mm, y0 * mm, (w - 1 - x1) * mm, (h - 1 - y1) * mm] : null });
        return null;
      }
      return null;
    } } };
  }, caps);
  await page.reload();
}
// pages with a black frame along the very edge: the ink shows exactly where the page lies
async function framed(sizes) {
  const doc = await PDFDocument.create();
  for (const [w, h, rot] of sizes) {
    const p = doc.addPage([w, h]);
    p.drawRectangle({ x: 3, y: 3, width: w - 6, height: h - 6, borderWidth: 6, borderColor: rgb(0, 0, 0) });
    if (rot) p.setRotation({ type: 'degrees', angle: rot });
  }
  return Buffer.from(await doc.save());
}
const P = [210 * MM, 297 * MM], L = [297 * MM, 210 * MM];
const openPrint = async app => { await app.locator('#bPrint').click(); await expect(app.locator('#ptAt')).toContainText('Аркуш'); };
const go = async app => { await app.locator('#ptGo').click(); await expect(app.locator('#ptm')).toBeHidden({ timeout: 30000 }); return app.evaluate(() => window.__jobs); };
const near = (got, want) => got.forEach((v, i) => expect(Math.abs(v - want[i]), `${got.map(x => x.toFixed(1))} instead of ${want}`).toBeLessThan(0.8));

test('Windows program: landscape pages go two-sided over the short edge, fitted to the printer margins @smoke', async ({ app }) => {
  await program(app);
  await openPdf(app, await framed([L, L]));
  await openPrint(app);
  await expect(app.locator('#ptPr')).toHaveValue('Canon');
  await expect(app.locator('#ptDup')).toBeChecked();
  await expect(app.locator('#ptm input[value=short]')).toBeChecked();
  await expect(app.locator('#ptEs')).toHaveText('Перегортати, як книгу');
  await expect(app.locator('#ptInfo')).toContainText('масштаб 95%');
  const [job] = await go(app);
  expect(job).toMatchObject({ name: 'Canon', duplex: 3, landscape: true, paper: 9, copies: 1, gray: false, end: 'done' });
  expect(job.sheets.length).toBe(2);
  near(job.sheets[0].ink, [7.1, 5, 7.1, 5]); // 200 mm of height decide; the width is centred
});

test('portrait pages take the long edge; the chosen edge is remembered for each orientation', async ({ app }) => {
  await program(app);
  await openPdf(app, await framed([P, P]));
  await openPrint(app);
  await expect(app.locator('#ptm input[value=long]')).toBeChecked();
  await app.locator('#ptm input[value=short]').check({ force: true });
  await app.locator('#ptN').fill('3');
  const [job] = await go(app);
  expect(job).toMatchObject({ duplex: 3, landscape: false, copies: 3 });
  await openPrint(app);
  await expect(app.locator('#ptm input[value=short]')).toBeChecked();
  await app.locator('#ptDup').uncheck();
  expect((await go(app))[1]).toMatchObject({ duplex: 1, copies: 1 });
});

test('binding margin: on the back it is on the side where the sheets are bound', async ({ app }) => {
  await program(app);
  await openPdf(app, await framed([P, P]));
  await openPrint(app);
  await app.locator('#ptGut').check();
  await app.locator('#ptGutN').fill('20');
  await app.locator('#ptm input[value=actual]').check({ force: true });
  await expect(app.locator('#ptWarn')).toBeVisible();
  await app.locator('#ptm input[value=fit]').check({ force: true });
  await expect(app.locator('#ptWarn')).toBeHidden();
  await expect(app.locator('#ptCv')).toHaveAttribute('data-gut', 'left');
  await app.locator('[data-pt=next]').click();
  await expect(app.locator('#ptBack')).toHaveText('Зворотний бік');
  await expect(app.locator('#ptCv')).toHaveAttribute('data-gut', 'right');
  let jobs = await go(app);
  near([jobs[0].sheets[0].ink[0], jobs[0].sheets[0].ink[2]], [25, 5]);
  near([jobs[0].sheets[1].ink[0], jobs[0].sheets[1].ink[2]], [5, 25]);
  // turned over the short edge, the left side of the paper stays on the left; bound at the top, the back has it at the bottom
  await openPrint(app);
  await app.locator('#ptm input[value=short]').check({ force: true });
  await app.locator('[data-pt=next]').click();
  await expect(app.locator('#ptCv')).toHaveAttribute('data-gut', 'left');
  await app.locator('#ptGutAt').selectOption('top');
  await expect(app.locator('#ptCv')).toHaveAttribute('data-gut', 'bottom');
});

test('size: actual, custom, shrink only what is too big; a page turned in the file and a sideways page lie straight', async ({ app }) => {
  await program(app);
  await openPdf(app, await framed([[100 * MM, 100 * MM], [...L, 90], [420 * MM, 594 * MM], L]));
  await openPrint(app);
  await app.locator('#ptDup').uncheck();
  await app.locator('#ptm input[value=shrink]').check({ force: true });
  const s = (await go(app))[0].sheets;
  near(s[0].ink, [55, 98.5, 55, 98.5]);
  for (const i of [1, 2, 3]) near(s[i].ink, [5, 7.1, 5, 7.1].map((v, k) => i ? v : v + k));
  await openPrint(app);
  await app.locator('#ptm input[value=custom]').check({ force: true });
  await app.locator('#ptPct').fill('50');
  await app.locator('#ptm input[name=ptPg][value=range]').check({ force: true });
  await app.locator('#ptRange').fill('1');
  near((await go(app))[1].sheets[0].ink, [80, 123.5, 80, 123.5]);
});

test('several pages on a sheet, a booklet, manual two-sided printing in reverse order', async ({ app }) => {
  await program(app, { ...CAPS, duplex: false, copies: 1 });
  await openPdf(app, await framed(Array(5).fill(P)));
  await openPrint(app);
  await expect(app.locator('#ptDup')).toBeDisabled();
  await expect(app.locator('#ptDupH')).toBeVisible();
  await app.locator('#ptPer').selectOption('2');
  await expect(app.locator('#ptAt')).toHaveText('Аркуш 1 з 3');
  await app.locator('#ptPer').selectOption('book');
  await expect(app.locator('#ptAt')).toHaveText('Аркуш 1 з 4');
  await app.locator('#ptPer').selectOption('1');
  await app.locator('#ptMore summary').click();
  await app.locator('#ptSides').selectOption('even');
  await app.locator('#ptRev').check();
  await app.locator('#ptN').fill('2');
  const jobs = await go(app);
  // 5 pages: backs are 2, 4 and an empty one for the last sheet; the printer cannot sort copies, so each copy is a job
  expect(jobs.length).toBe(2);
  expect(jobs[0].sheets.map(x => !!x.ink)).toEqual([false, true, true]);
  expect(jobs[0]).toMatchObject({ duplex: 0, copies: 1 });
});

test('Chrome gets a PDF of whole sheets with the two-sided mode, copies and scale set; text stays text', async ({ app, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox prints pictures of the sheets');
  await app.addInitScript(() => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => true });
    Object.defineProperty(navigator, 'userAgentData', { get: () => ({ mobile: false, brands: [{ brand: 'Chromium', version: '1' }] }) });
    const mk = URL.createObjectURL.bind(URL);
    URL.createObjectURL = b => { if (b.type === 'application/pdf') b.arrayBuffer().then(a => { window.__pdf = Array.from(new Uint8Array(a)); }); return mk(b.type === 'application/pdf' ? new Blob(['x'], { type: 'text/plain' }) : b); };
    window.print = () => {};
  });
  await app.reload();
  await openPdf(app, await makePdf(4, { landscapeEvery: 1 }));
  await openPrint(app);
  await app.locator('#ptN').fill('2');
  await app.locator('#ptGo').click();
  await expect(app.locator('#ptm')).toBeHidden();
  await expect.poll(() => app.evaluate(() => !!window.__pdf)).toBe(true);
  const doc = await PDFDocument.load(Uint8Array.from(await app.evaluate(() => window.__pdf))), v = doc.catalog.getViewerPreferences();
  expect(doc.getPageCount()).toBe(4);
  expect([v.getDuplex(), v.getNumCopies(), v.getPrintScaling()]).toEqual(['DuplexFlipShortEdge', 2, 'None']);
  expect(doc.getPage(0).getWidth()).toBeCloseTo(297 * MM, 0);
  expect(doc.context.enumerateIndirectObjects().some(([, o]) => String(o.dict || o).includes('/Subtype /Image'))).toBe(false);
});

test('other browsers get pictures of the sheets; every copy of an odd document starts on a new sheet', async ({ app }) => {
  await app.addInitScript(() => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => false });
    if (window !== window.top) return;
    new MutationObserver(() => { const f = document.querySelector('iframe[aria-hidden=true]'); if (f && f.contentDocument) { const n = [...f.contentDocument.body.children].map(e => e.tagName); if (n.length) window.__sheets = n; } }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  });
  await app.reload();
  await openPdf(app, await makePdf(3));
  await openPrint(app);
  await expect(app.locator('#ptWeb')).toContainText('довгим краєм');
  await app.locator('#ptN').fill('2');
  await app.locator('#ptGo').click();
  await expect.poll(() => app.evaluate(() => window.__sheets), { timeout: 20000 }).toEqual(['IMG', 'IMG', 'IMG', 'DIV', 'IMG', 'IMG', 'IMG', 'DIV']);
});

test('the window fits a phone; Escape closes it, wrong pages cannot be printed @mobile', async ({ app }) => {
  await openPdf(app, await makePdf(3));
  await app.keyboard.press('Control+p');
  await expect(app.locator('#ptAt')).toHaveText('Аркуш 1 з 2');
  expect(await app.locator('#ptm .ecard').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await app.locator('#ptm input[name=ptPg][value=range]').check({ force: true });
  await app.locator('#ptRange').fill('9');
  await expect(app.locator('#ptGo')).toBeDisabled();
  await app.keyboard.press('Escape');
  await expect(app.locator('#ptm')).toBeHidden();
});
