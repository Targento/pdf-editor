// «Комплект документів»: several files become one PDF with a table of contents, page numbers and bookmarks.
import { test, expect, openPdf, download, makePdf } from '../fixtures.mjs';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, StandardFonts, degrees, rgb } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const qpdf = (data, n) => { const f = test.info().outputPath(n); writeFileSync(f, data); if (hasQpdf) execFileSync('qpdf', ['--check', f]); };
const N = s => PDFName.of(s);
const openKit = app => app.locator('.tabs [data-mode=file]').click().then(() => app.locator('#ribbon [data-run=kit]').click());
const add = async (app, files) => { const n = await app.locator('#dsL li').count(); await app.locator('#dsF').setInputFiles(files.map(([name, buffer, mimeType = 'application/pdf']) => ({ name, buffer, mimeType }))); await expect(app.locator('#dsL li')).toHaveCount(n + files.length, { timeout: 45000 }); };
const save = app => download(app, () => app.locator('#dsGo').click());
const titles = app => app.locator('#dsL input').evaluateAll(a => a.map(x => x.value));

// what pdf.js sees: words of every page with their boxes (as the page is seen), links, labels, outline
const look = (app, data) => app.evaluate(async b64 => {
  const d = await pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)), isEvalSupported: false }).promise, pages = [];
  for (let i = 1; i <= d.numPages; i++) {
    const p = await d.getPage(i), vp = p.getViewport({ scale: 1 }), tc = await p.getTextContent(), an = await p.getAnnotations();
    pages.push({ w: vp.width, h: vp.height, words: tc.items.filter(t => t.str.trim()).map(t => { const m = pdfjsLib.Util.transform(vp.transform, t.transform); return { s: t.str, x: m[4], y: m[5], w: t.width, flat: Math.abs(m[1]) < .01 && m[0] > 0 }; }),
      links: await Promise.all(an.filter(a => a.subtype === 'Link').map(async a => a.dest ? await d.getPageIndex((typeof a.dest === 'string' ? await d.getDestination(a.dest) : a.dest)[0]) + 1 : a.url)), kinds: an.map(a => a.subtype) });
  }
  const walk = async (l, lv) => { const r = []; for (const o of l || []) { r.push(`${lv} ${o.title} → ${await d.getPageIndex(o.dest[0]) + 1}`, ...await walk(o.items, lv + 1)); } return r; };
  return { pages, labels: await d.getPageLabels(), outline: await walk(await d.getOutline(), 0) };
}, data.toString('base64'));
const text = p => p.words.map(w => w.s).join(' ').replace(/\s+/g, ' ');
/* dark pixels in a box of a page picture */
const ink = (app, data, page, box) => app.evaluate(async ([b64, n, [x, y, w, h]]) => {
  const d = await pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise, p = await d.getPage(n), v = p.getViewport({ scale: 2 }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
  const g = c.getContext('2d'); await p.render({ canvasContext: g, viewport: v }).promise; const D = g.getImageData(x * 2, y * 2, w * 2, h * 2).data; let k = 0; for (let i = 0; i < D.length; i += 4) if (D[i] < 128) k++; return k;
}, [data.toString('base64'), page, box]);

test('@mobile set: contents, order, titles, page numbers, bookmarks and links', async ({ app }) => {
  await openKit(app);
  await expect(app.locator('#dsGo')).toBeDisabled();
  await add(app, [['10_Договір_поставки.pdf', await makePdf(3)], ['02_Статут.pdf', await makePdf(2)], ['зайвий.pdf', await makePdf(1)]]);
  expect(await titles(app)).toEqual(['Статут', '10 Договір поставки', 'зайвий']); // by name, 2 before 10; «02_» is only an order mark
  await app.locator('#dsL [data-dsx]').nth(2).click();
  await app.locator('#dsL [data-dsmv][data-d="1"]').first().click();
  await app.locator('#dsL input').nth(0).fill('Договір поставки №5 «Ґанок» їжі');
  await app.locator('#dsL input').nth(1).fill('Статут');
  await expect(app.locator('#dsSum')).toHaveText('Документів: 2, сторінок: 5');
  const { name, data } = await save(app);
  expect(name).toBe('Комплект документів.pdf');
  await expect(app.locator('#dsm')).toBeHidden();
  qpdf(data, 'kit.pdf');
  const r = await look(app, data);
  expect(r.pages).toHaveLength(6);
  expect(text(r.pages[0])).toMatch(/^Зміст № Назва документа Сторінка 1 Договір поставки №5 «Ґанок» їжі 2 2 Статут 5 1$/);
  expect(r.pages[0].links).toEqual([2, 5]);
  expect(r.outline).toEqual(['0 Зміст → 1', '0 1. Договір поставки №5 «Ґанок» їжі → 2', '0 2. Статут → 5']);
  r.pages.forEach((p, i) => { const last = p.words.at(-1); expect(last.s).toBe(String(i + 1)); expect(Math.abs(last.x + last.w / 2 - p.w / 2)).toBeLessThan(2); expect(p.h - last.y).toBeLessThan(45); });
});

test('set: first number, «1 / 25», contents without a number, viewer page labels', async ({ app }) => {
  await openKit(app);
  await add(app, [['a.pdf', await makePdf(2)], ['b.pdf', await makePdf(1)]]);
  await app.locator('#dsPos').selectOption('tr');
  await app.locator('#dsFmt').selectOption('of');
  await app.locator('#dsStart').fill('15');
  await app.locator('#dsTocN').uncheck();
  await app.locator('#dsTocT').fill('Перелік документів');
  const { data } = await save(app), r = await look(app, data);
  expect(text(r.pages[0])).toBe('Перелік документів № Назва документа Сторінка 1 a 15 2 b 17');
  expect(r.labels).toEqual(['i', '15', '16', '17']);
  expect(r.pages.slice(1).map(p => p.words.at(-1).s)).toEqual(['15 / 17', '16 / 17', '17 / 17']);
  for (const p of r.pages.slice(1)) { const l = p.words.at(-1); expect(l.y).toBeLessThan(50); expect(p.w - l.x - l.w).toBeLessThan(50); }
  // the choice of place is remembered, no numbers at all is possible, and so is no table of contents
  await openKit(app);
  await expect(app.locator('#dsPos')).toHaveValue('tr');
  await app.locator('#dsPos').selectOption('none');
  await app.locator('#dsToc').uncheck();
  const b = await look(app, (await save(app)).data);
  expect(b.pages).toHaveLength(3);
  expect(b.labels).toBeNull();
  expect(b.pages.map(p => p.words.at(-1).s)).toEqual(Array(3).fill('The quick brown fox jumps over the lazy dog.'));
});

test('set: a long table of contents goes over several pages, long names wrap', async ({ app }) => {
  test.setTimeout(120000);
  await openKit(app);
  const one = await makePdf(1);
  await add(app, Array.from({ length: 45 }, (_, i) => [`Документ ${i + 1}.pdf`, one]));
  const long = 'Довідка про відсутність заборгованості з податків і зборів, контроль за справлянням яких покладено на контролюючі органи, станом на перше число';
  await app.locator('#dsL input').nth(1).fill(long);
  await app.locator('#dsL input').nth(2).fill('Дужедовганазвабезпробілів'.repeat(6));
  const { data } = await save(app), r = await look(app, data), toc = r.pages.filter(p => /Назва документа/.test(text(p)));
  qpdf(data, 'long.pdf');
  expect(toc.length).toBeGreaterThan(1);
  expect(r.pages).toHaveLength(45 + toc.length);
  expect(toc.flatMap(p => p.links)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1 + toc.length));
  expect(text(toc[0])).toContain(long);
  for (const p of toc) for (const w of p.words) { expect(w.x + w.w).toBeLessThan(p.w - 40); expect(w.y).toBeLessThan(p.h - 20); }
  expect(text(toc[1])).toContain('Документ 45 ' + (45 + toc.length));
});

test('set: the number does not cover text, on landscape and turned pages too; a full page gets a strip', async ({ app }) => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), foot = 'Own footer of the page 1 of 9';
  for (const [w, h, rot] of [[595, 842, 0], [842, 595, 0], [595, 842, 90], [595, 842, 180], [595, 842, 270]]) {
    const p = doc.addPage([w, h]); p.setRotation(degrees(rot));
    const W = rot % 180 ? h : w, H = rot % 180 ? w : h, tw = font.widthOfTextAtSize(foot, 10), X = (W - tw) / 2, Y = 28; // Y from the bottom of the page as it is seen
    const at = { 0: [X, Y], 90: [w - Y, X], 180: [w - X, h - Y], 270: [Y, h - X] }[rot];
    p.drawText(foot, { x: at[0], y: at[1], size: 10, font, rotate: degrees(rot) });
  }
  const full = doc.addPage([595, 842]); for (let y = 6; y < 836; y += 9) full.drawText('full '.repeat(40), { x: 2, y, size: 9, font });
  const dark = doc.addPage([595, 842]); dark.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(.05, .1, .3) });
  await openKit(app);
  await add(app, [['pages.pdf', Buffer.from(await doc.save())]]);
  await app.locator('#dsToc').uncheck();
  const { data } = await save(app);
  await expect(app.locator('#toast')).toContainText('додано смужку паперу: 1');
  qpdf(data, 'numbers.pdf');
  const r = await look(app, data);
  r.pages.slice(0, 5).forEach((p, i) => {
    const n = p.words.find(w => w.s === String(i + 1)), f = p.words.find(w => w.s.startsWith('Own'));
    expect(n.flat).toBe(true);
    expect(p.w - n.x - n.w).toBeLessThan(60); // the middle is taken: the right corner
    expect(p.h - f.y).toBeGreaterThan(20); expect(p.h - f.y).toBeLessThan(36);
    expect(n.x).toBeGreaterThan(f.x + f.w + 10); // clear of the footer
    expect(p.h - n.y).toBeLessThan(45); expect(n.y).toBeLessThan(p.h - 6);
  });
  expect(r.pages[5].h).toBeCloseTo(842 + 22, 0);
  const last = r.pages[5].words.at(-1); expect(last.s).toBe('6'); expect(last.y).toBeGreaterThan(842);
  expect(r.pages[6].h).toBe(842);
  // white figures on a dark page
  const seven = r.pages[6].words.at(-1); expect(seven.s).toBe('7');
  const all = Math.round(seven.w + 4) * 2 * 24; expect(await ink(app, data, 7, [seven.x - 2, seven.y - 10, Math.round(seven.w + 4), 12])).toBeLessThan(all - 20);
});

test('set: forms with the same field names stay apart, comments, links, layers and bookmarks stay', async ({ app }) => {
  const form = async (val, bare) => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), p = doc.addPage([595, 842]), q = doc.addPage([595, 842]), f = doc.getForm();
    p.drawText('Form ' + val, { x: 60, y: 780, size: 18, font });
    const t = f.createTextField('name'); t.addToPage(p, { x: 60, y: 700, width: 300, height: 24 }); t.setText(val);
    const c = f.createCheckBox('agree'); c.addToPage(p, { x: 60, y: 650, width: 18, height: 18 }); if (bare) c.check();
    f.createTextField('empty').addToPage(q, { x: 200, y: 20, width: 200, height: 26 }); // where the number would go
    const x = doc.context, note = x.register(x.obj({ Type: 'Annot', Subtype: 'Text', Rect: [500, 700, 520, 720], Contents: PDFHexString.fromText('Примітка ' + val), P: p.ref }));
    p.node.Annots().push(note);
    p.node.Annots().push(x.register(x.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 600, 200, 620], Border: [0, 0, 0], Dest: PDFString.of('second'), P: p.ref })));
    p.node.Annots().push(x.register(x.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 560, 200, 580], Border: [0, 0, 0], A: { S: 'GoTo', D: [q.ref, 'Fit'] } })));
    doc.catalog.set(N('Names'), x.obj({ Dests: { Names: [PDFString.of('second'), [q.ref, 'Fit']] } }));
    const oc = x.register(x.obj({ Type: 'OCG', Name: PDFString.of('hidden') })); doc.catalog.set(N('OCProperties'), x.obj({ OCGs: [oc], D: { OFF: [oc], Order: [oc] } }));
    const root = x.nextRef(), it = x.register(x.obj({ Title: PDFHexString.fromText('Розділ ' + val), Parent: root, Dest: [q.ref, 'Fit'] })); x.assign(root, x.obj({ Type: 'Outlines', First: it, Last: it, Count: 1 })); doc.catalog.set(N('Outlines'), root);
    // each form has its own font under the same name F1; the first field takes it from the form, not from itself
    const f1 = x.register(x.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: bare ? 'Times-Roman' : 'Helvetica' }));
    f.updateFieldAppearances(font); t.acroField.dict.delete(N('DA'));
    f.acroForm.dict.set(N('DR'), x.obj({ Font: { F1: f1 } })); f.acroForm.dict.set(N('DA'), PDFString.of('/F1 12 Tf 0 g'));
    if (bare) { t.acroField.getWidgets()[0].dict.delete(N('AP')); f.acroForm.dict.set(N('NeedAppearances'), x.obj(true)); }
    return Buffer.from(await doc.save({ updateFieldAppearances: false }));
  };
  await openKit(app);
  await add(app, [['one.pdf', await form('First')], ['two.pdf', await form('Second', true)]]);
  const check = async (data, file) => {
    qpdf(data, file);
    const out = await PDFDocument.load(data), f = out.getForm();
    expect(f.getFields().map(x => x.getName()).sort()).toEqual(['agree', 'agree_2', 'empty', 'empty_2', 'name', 'name_2']);
    expect([f.getTextField('name').getText(), f.getTextField('name_2').getText()]).toEqual(['First', 'Second']);
    expect([f.getCheckBox('agree').isChecked(), f.getCheckBox('agree_2').isChecked()]).toEqual([false, true]);
    expect(f.getTextField('name_2').acroField.getWidgets()[0].dict.has(N('AP'))).toBe(true); // had none: drawn here
    const dr = f.acroForm.dict.lookup(N('DR'), PDFDict).lookup(N('Font'), PDFDict);
    expect(['name', 'name_2'].map(n => dr.lookup(N(f.getTextField(n).acroField.getDefaultAppearance().match(/\/(\S+)/)[1]), PDFDict).get(N('BaseFont')).decodeText())).toEqual(['Helvetica', 'Times-Roman']);
    expect(out.catalog.lookup(N('OCProperties'), PDFDict).lookup(N('D'), PDFDict).lookup(N('OFF'), PDFArray).size()).toBe(2);
    const refs = new Set(out.getPages().map(p => p.ref.toString())); // no hidden copies of pages behind the links
    expect(out.context.enumerateIndirectObjects().filter(([r, o]) => o instanceof PDFDict && o.get(N('Type')) === N('Page') && !refs.has(r.toString()))).toHaveLength(0);
    const r = await look(app, data);
    expect(r.pages.map(p => p.links)).toEqual([[2, 4], [3, 3], [], [5, 5], []]);
    expect(r.pages[1].kinds.filter(k => k === 'Text')).toHaveLength(1);
    expect(r.outline).toEqual(['0 Зміст → 1', '0 1. one → 2', '1 Розділ First → 3', '0 2. two → 4', '1 Розділ Second → 5']);
    expect(await ink(app, data, 4, [62, 842 - 722, 100, 20])).toBeGreaterThan(40); // «Second» is really drawn
    const n = r.pages[2].words.at(-1); expect(n.s).toBe('3'); expect(n.y < 842 - 46 || n.x > 400 || n.y > 842 - 20 + 8).toBe(true); // clear of the empty field
  };
  await check((await save(app)).data, 'forms.pdf');
  // the same through the editor: nothing is lost when the set is opened there and saved
  await openKit(app);
  await app.locator('#dsEd').click();
  await expect(app.locator('.pw')).toHaveCount(5);
  await expect(app.locator('#docTitle')).toHaveText('● Комплект документів');
  await expect(app.locator('.ff[data-fn="name_2"]')).toHaveValue('Second');
  await app.keyboard.press('Control+Shift+s');
  await check((await download(app, () => app.locator('#exGo').click())).data, 'forms-editor.pdf');
});

// a signature field as signing programs leave it: a value with /ByteRange, one shown on the page and one invisible
async function signedPdf() {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), p = doc.addPage([595, 842]), x = doc.context;
  p.drawText('Signed contract', { x: 60, y: 780, size: 18, font });
  const ap = x.register(x.formXObject([], { BBox: [0, 0, 100, 40], Resources: {} }));
  const fld = (T, Rect, extra) => x.register(x.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of(T), Rect, P: p.ref, F: 132, V: { Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of('00') }, ...extra }));
  const F = [fld('s1', [60, 100, 160, 140], { AP: { N: ap } }), fld('s2', [0, 0, 0, 0])];
  p.node.set(N('Annots'), x.obj(F)); doc.catalog.set(N('AcroForm'), x.obj({ Fields: F, SigFlags: 3 }));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
test('set: a file with an electronic signature is warned about and must be confirmed', async ({ app }) => {
  await openKit(app);
  await add(app, [['signed.pdf', await signedPdf()], ['plain.pdf', await makePdf(1)]]);
  await expect(app.locator('#dsL small').nth(1)).toContainText('електронний підпис не діятиме');
  await expect(app.locator('#dsSig')).toContainText('Файлів з електронним підписом: 1');
  await app.locator('#dsGo').click();
  await expect(app.locator('#toast')).toContainText('Підтвердьте');
  await expect(app.locator('#dsm')).toBeVisible();
  await app.locator('#dsOk').check();
  const { data } = await save(app); qpdf(data, 'signed.pdf');
  expect(data.includes('ByteRange')).toBe(false);
  const r = await look(app, data);
  expect(r.pages[2].kinds).toEqual(['Stamp']); // the visible mark stays as a picture, no field claims a signature
  await openKit(app); // without the signed file there is nothing to confirm
  await app.locator('#dsL [data-dsx]').nth(1).click();
  await expect(app.locator('#dsSig')).toBeHidden();
});

test('set: a protected file asks for its password, a damaged one is named, a picture and the open document go in', async ({ app }) => {
  await openPdf(app, await makePdf(2), 'Відкритий.pdf');
  await app.locator('#bLock').click();
  for (const id of ['#lkP1', '#lkP2']) await app.locator(id).fill('secret-1');
  const lock = await download(app, () => app.locator('#lockm [data-l=go]').click());
  const png = Buffer.from(await app.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 400); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  await openKit(app);
  await app.locator('#dsF').setInputFiles([['a-locked.pdf', lock.data, 'application/pdf'], ['b-bad.pdf', Buffer.from('nothing'), 'application/pdf'], ['c-photo.png', png, 'image/png'], ['d.exe', Buffer.from('x'), 'application/octet-stream']].map(([name, buffer, mimeType]) => ({ name, buffer, mimeType })));
  await expect(app.locator('#pwMsg')).toContainText('a-locked.pdf');
  await app.locator('#pwIn').fill('secret-1');
  await app.locator('#pwForm [type=submit]').click();
  await expect(app.locator('#dsL li')).toHaveCount(2, { timeout: 30000 });
  await expect(app.locator('#toast')).toContainText('b-bad.pdf');
  await expect(app.locator('#dsL small').first()).toContainText('сторінки стануть зображеннями');
  await app.locator('#dsCur').click();
  await expect(app.locator('#dsL li')).toHaveCount(3);
  expect(await titles(app)).toEqual(['a-locked', 'c-photo', 'Відкритий']);
  await app.locator('#dsL input').nth(1).fill(''); // no name: not in the contents, goes on from the document before it
  await expect(app.locator('#dsL .qnum')).toHaveText(['1', '–', '2']);
  const { data } = await save(app); qpdf(data, 'mixed.pdf');
  const r = await look(app, data);
  expect(text(r.pages[0])).toBe('Зміст № Назва документа Сторінка 1 a-locked 2 2 Відкритий 5 1');
  expect(r.pages).toHaveLength(6);
  await expect(app.locator('#docTitle')).toHaveText('Відкритий'); // the open document is not touched
});

test('set: a Word document goes in as PDF; the English interface makes English contents', async ({ app }) => {
  await app.evaluate(() => { const p = JSON.parse(localStorage.getItem('pdfed.prefs.v1') || '{}'); localStorage.setItem('pdfed.prefs.v1', JSON.stringify({ ...p, lang: 'en' })); });
  await app.reload();
  const docx = Buffer.from(await app.evaluate(async () => { const z = new JSZip(), R = 'http://schemas.openxmlformats.org', W = R + '/wordprocessingml/2006/main';
    z.file('[Content_Types].xml', `<Types xmlns="${R}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    z.file('_rels/.rels', `<Relationships xmlns="${R}/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    z.file('word/document.xml', `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Договір із Word</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`);
    return z.generateAsync({ type: 'base64' }); }), 'base64');
  await openKit(app);
  await add(app, [['Договір.docx', docx, 'application/octet-stream'], ['Annex.pdf', await makePdf(1)]]);
  await expect(app.locator('#dsL small', { hasText: 'Word' })).toContainText('converted from Word: check how it looks');
  const { name, data } = await save(app), r = await look(app, data);
  expect(name).toBe('Document set.pdf');
  expect(text(r.pages[0])).toContain('Contents № Document Page');
  expect(r.pages.map(text).join(' ')).toContain('Договір із Word');
  expect(r.pages).toHaveLength(3);
});

test('set: rows are dragged by the handle and moved with Alt+arrows', async ({ app }) => {
  await openKit(app);
  await add(app, [['a.pdf', await makePdf(1)], ['b.pdf', await makePdf(1)], ['c.pdf', await makePdf(1)]]);
  const h = await app.locator('#dsL .qhandle').nth(2).boundingBox(), t = await app.locator('#dsL li').first().boundingBox();
  await app.mouse.move(h.x + 10, h.y + 10); await app.mouse.down(); await app.mouse.move(h.x + 10, t.y + 20, { steps: 5 }); await app.mouse.move(h.x + 10, t.y + 3); await app.mouse.up();
  expect(await titles(app)).toEqual(['c', 'a', 'b']);
  await app.locator('#dsL .qhandle').first().focus();
  await app.keyboard.press('Alt+ArrowDown');
  expect(await titles(app)).toEqual(['a', 'c', 'b']);
  await app.locator('#dsClr').click();
  await expect(app.locator('#dsL li')).toHaveCount(0);
});

test('Windows program: the set takes files from its own window and saves through it', async ({ app }) => {
  const pdf = await makePdf(1), dir = 'C:\\Тека\\';
  await app.addInitScript(([b64, dir]) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); window.__calls = []; window.__writes = [];
    window.__TAURI__ = { core: { invoke: async (cmd, args, opts) => {
      if (cmd === 'open_args' || cmd === 'recent_files') return [];
      if (cmd === 'update_check' || cmd === 'save_folder' || cmd === 'set_dirty') return null;
      if (cmd === 'open_dialog') { window.__calls.push(args); return [dir + 'два.pdf', dir + 'один.pdf']; }
      if (cmd === 'read_file') return bytes.buffer.slice(0);
      if (cmd === 'save_dialog') { window.__calls.push(args); return dir + args.name; }
      if (cmd === 'write_file') { window.__writes.push([opts.headers.path, args.length ?? args.byteLength]); return null; }
      throw new Error('unknown command ' + cmd);
    } }, event: { listen: async () => () => {} } };
  }, [pdf.toString('base64'), dir]);
  await app.reload();
  await openKit(app);
  await app.locator('#dsAdd').click();
  await expect(app.locator('#dsL li')).toHaveCount(2);
  await app.locator('#dsGo').click();
  await expect(app.locator('#dsm')).toBeHidden();
  const { calls, writes } = await app.evaluate(() => ({ calls: window.__calls, writes: window.__writes }));
  expect(calls[0]).toMatchObject({ append: true, images: true });
  expect(calls[1]).toMatchObject({ name: 'Комплект документів.pdf', ext: 'pdf' });
  expect(writes).toHaveLength(1);
  expect(Buffer.from(writes[0][0], 'hex').toString('utf8')).toBe(dir + 'Комплект документів.pdf');
  expect(writes[0][1]).toBeGreaterThan(pdf.length);
});
