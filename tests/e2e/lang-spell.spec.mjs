import { test, expect, makePdf, openPdf } from '../fixtures.mjs';

const addText = async (app, text) => {
  await app.keyboard.press('t');
  await app.locator('.pw .pg').first().click({ position: { x: 120, y: 200 } });
  await app.keyboard.press('Control+a');
  await app.keyboard.type(text);
  await app.keyboard.press('Escape');
};
const marked = app => app.evaluate(() => CSS.highlights?.get('spell') ? [...CSS.highlights.get('spell')].map(r => r.toString()).sort() : null);

test('spelling: mistakes are underlined in each language and fixed from the menu', async ({ app }) => {
  test.skip(!(await app.evaluate(() => !!globalThis.CSS?.highlights)), 'no CSS Custom Highlight API in this browser');
  await openPdf(app, await makePdf(1));
  await addText(app, 'Перевірка докумнет wrold hello');
  await expect.poll(() => marked(app), { timeout: 30_000 }).toEqual(['wrold', 'докумнет']);
  const word = app.locator('.pw .tx').first();
  // right-click the misspelled Ukrainian word: the menu offers the right one
  const pos = await word.evaluate(el => {
    const t = el.firstChild || el, i = el.textContent.indexOf('докумнет'), r = document.createRange();
    const node = [...el.childNodes].find(n => n.nodeType === 3 && n.data.includes('докумнет')) || t;
    r.setStart(node, node.data.indexOf('докумнет') + 2); r.setEnd(node, node.data.indexOf('докумнет') + 3);
    const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, i };
  });
  await app.mouse.click(pos.x, pos.y, { button: 'right' });
  const menu = app.locator('.smenu');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'документ', exact: true }).click();
  await expect(word).toHaveText('Перевірка документ wrold hello');
  await expect.poll(() => marked(app)).toEqual(['wrold']);
  // F7 switches checking off: no underlines
  await app.keyboard.press('F7');
  await expect.poll(async () => (await marked(app)) ?? []).toEqual([]);
});

test('interface language: English and Russian translate everything and switch back', async ({ app }) => {
  await app.evaluate(() => { window.I18N_MISS = new Set(); });
  const cyrillicLeft = () => app.evaluate(() => {
    const out = new Set(), hard = '#pages,script,style,[data-noi18n]';
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const p = n.parentElement; if (/[Ѐ-ӿ]/.test(n.data) && !p.closest(hard + ',textarea') && p.getClientRects().length) out.add(n.data.trim()); }
    document.querySelectorAll('[title],[aria-label],[placeholder]').forEach(e => { if (e.closest(hard)) return; for (const a of ['title', 'aria-label', 'placeholder']) { const v = e.getAttribute(a); if (v && /[Ѐ-ӿ]/.test(v)) out.add(`${a}: ${v}`); } });
    return [...out];
  });
  await openPdf(app, await makePdf(2));
  await app.locator('[data-run=settings]').first().click();
  await app.locator('[data-st=lang]').click();
  await app.locator('input[data-p=lang][value=en]').check();
  await expect(app.locator('html')).toHaveAttribute('lang', 'en');
  await expect(app.locator('[data-st=lang]')).toHaveText('Language & spelling');
  expect(await cyrillicLeft()).toEqual([]);
  for (const st of ['quick', 'tools', 'doc', 'look']) { await app.locator(`[data-st=${st}]`).click(); expect(await cyrillicLeft(), `settings: ${st}`).toEqual([]); }
  await app.keyboard.press('Escape');
  await app.keyboard.press('F1');
  for (const b of await app.locator('#helpm [data-ht]').all()) { await b.click(); expect(await cyrillicLeft(), `help: ${await b.getAttribute('data-ht')}`).toEqual([]); }
  await app.keyboard.press('Escape');
  // the choice survives a reload
  await app.reload();
  await expect(app.locator('[data-mode=file]')).toHaveText('File');
  expect(await app.evaluate(() => [...(window.I18N_MISS || [])])).toEqual([]);
  // Russian, then back to Ukrainian without a reload
  await app.locator('[data-run=settings]').first().click();
  await app.locator('[data-st=lang]').click();
  await app.locator('input[data-p=lang][value=ru]').check();
  await expect(app.locator('[data-mode=add]')).toHaveText('Добавить и подписать');
  await app.locator('input[data-p=lang][value=uk]').check();
  await expect(app.locator('[data-mode=add]')).toHaveText('Додати й підписати');
  await expect(app.locator('[data-st=lang]')).toHaveText('Мова й правопис');
  await expect(app.locator('html')).toHaveAttribute('lang', 'uk');
});

test('fonts: Times New Roman by default, computer and built-in groups', async ({ app }) => {
  await openPdf(app, await makePdf(1));
  await addText(app, 'Підписано');
  await app.locator('.pw .tx').first().click();
  const sel = app.locator('#props select[data-k=font]');
  await expect(sel).toHaveValue('Times New Roman');
  const groups = await sel.locator('optgroup').evaluateAll(gs => gs.map(g => [g.label, [...g.children].map(o => o.value)]));
  expect(groups[0][1]).toEqual(expect.arrayContaining(['Times New Roman', 'Arial', 'Calibri', 'Courier New']));
  expect(groups[1][1]).toEqual(expect.arrayContaining(['Tinos', 'Arimo', 'PT Sans', 'Noto Serif', 'Ubuntu']));
  // text drawn with a font the computer may lack still has a same-width fallback in its stack
  expect(await app.locator('.pw .tx').first().evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/Times New Roman.*Tinos/);
  await sel.selectOption('PT Sans');
  await expect.poll(() => app.locator('.pw .tx').first().evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/PT Sans/); // the object is redrawn
});

test('help: editions table marks the web version', async ({ app }) => {
  await app.keyboard.press('F1');
  await app.locator('#helpm [data-ht=editions]').click();
  await expect(app.locator('#helpBody .htab.ed')).toBeVisible();
  await expect(app.locator('#helpBody .htab.ed thead th.cur')).toHaveText('Веб (браузер)');
});
