import { test, expect } from '../fixtures.mjs';

// Opens every tab, tool panel, dialog, settings and help section and looks for text
// that does not fit: an element wider than its own box, or sticking out of its container.
async function audit(page) {
  return page.evaluate(async () => {
    const out = new Set(); const $$ = s => [...document.querySelectorAll(s)];
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const check = (root, tag) => root.querySelectorAll('button,label,output,h2,h3,h4,p,span,small,a,summary,li').forEach(el => {
      const r = el.getBoundingClientRect(); if (!r.width || !el.getClientRects().length) return;
      const cs = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible' && cs.display !== 'inline')
        out.add(`${tag}: «${el.textContent.trim().slice(0, 40)}» ${el.scrollWidth}>${el.clientWidth}`);
      let p = el.parentElement;
      while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible' || p.matches('.mside,.mcard,.btn,.row,.hbody,.qitem,.qaddb')) break; p = p.parentElement; }
      if (p && p !== document.body) {
        const pr = p.getBoundingClientRect(), ox = getComputedStyle(p).overflowX;
        if (ox !== 'auto' && ox !== 'scroll' && r.right > pr.right + 1.5) out.add(`${tag}: «${el.textContent.trim().slice(0, 40)}» sticks out by ${Math.round(r.right - pr.right)}px`);
      }
    });
    for (const t of $$('[data-mode]')) { t.click(); await wait(60); check(document.body, 'tab ' + t.dataset.mode);
      for (const b of $$('#ribbon [data-tool]')) { b.click(); await wait(30); check(document.querySelector('#props') || document.body, 'tool ' + b.dataset.tool); } }
    for (const m of $$('.modal')) { m.hidden = false; if (m.id === 'crm') document.querySelector('#crOk').textContent = 'Далі: прибрати фон'; check(m, '#' + m.id); m.hidden = true; }
    document.querySelector('#bSet').click(); await wait(80);
    for (const s of $$('#setm [data-st]')) { s.click(); await wait(60); check(document.querySelector('#setm'), 'settings ' + s.dataset.st); }
    document.querySelector('#setm').hidden = true;
    document.querySelector('#bHelp').click(); await wait(80);
    for (const s of $$('#helpm [data-ht]')) { s.click(); await wait(60); $$('#helpm details').forEach(d => d.open = true); check(document.querySelector('#helpm'), 'help ' + s.dataset.ht); }
    document.querySelector('#helpm').hidden = true;
    return [...out];
  });
}

test('no text overflows its box (desktop and narrow window) @mobile', async ({ app }) => {
  expect(await audit(app)).toEqual([]);
  if ((app.viewportSize()?.width ?? 0) > 800) {
    await app.setViewportSize({ width: 900, height: 700 });
    expect(await audit(app)).toEqual([]);
  }
  expect(await app.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

// English and Russian words are longer than Ukrainian ones: the same audit in both
for (const lang of ['en', 'ru']) test(`no text overflows in the ${lang} interface @mobile`, async ({ app }) => {
  await app.evaluate(L => { const p = JSON.parse(localStorage.getItem('pdfed.prefs.v1') || '{}'); p.lang = L; localStorage.setItem('pdfed.prefs.v1', JSON.stringify(p)); }, lang);
  await app.reload();
  await expect(app.locator('html')).toHaveAttribute('lang', lang);
  expect(await audit(app)).toEqual([]);
  if ((app.viewportSize()?.width ?? 0) > 800) {
    await app.setViewportSize({ width: 900, height: 700 });
    expect(await audit(app)).toEqual([]);
  }
  expect(await app.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
