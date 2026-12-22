// «Порівняти» with a Word document and the table of changes. The documents are made here: real ones are never committed.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { test, expect, download, openPdf } from '../fixtures.mjs';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const par = (t, l) => `<w:p><w:pPr>${l == null ? '' : `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="1"/></w:numPr>`}</w:pPr>${[].concat(t).map((x, i) => `<w:r><w:rPr>${i % 2 ? '<w:b/>' : ''}</w:rPr><w:t xml:space="preserve">${x}</w:t></w:r>`).join('')}</w:p>`;
const lvl = (i, text) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="700" w:hanging="700"/></w:pPr></w:lvl>`;
async function docx(app, body, foot = 'Договір № 7. ') {
  const T = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const files = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${T}.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/footer" Target="footer1.xml"/></Relationships>`,
    'word/styles.xml': `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style></w:styles>`,
    'word/numbering.xml': `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${lvl(0, '%1.')}${lvl(1, '%1.%2.')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/footer1.xml': `<w:ftr ${NS}><w:p><w:r><w:t xml:space="preserve">${foot}Аркуш </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve"> з </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`,
    'word/document.xml': `<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  };
  return Buffer.from(await app.evaluate(async f => { const z = new JSZip(); for (const k in f) z.file(k, f[k]); return z.generateAsync({ type: 'base64', compression: 'DEFLATE' }); }, files), 'base64');
}
const LONG = 'Сторони домовилися, що всі спори вирішуються шляхом переговорів, а в разі недосягнення згоди передаються на розгляд суду за місцем відповідача. ';
/* long enough for the page breaks to move; one word is half bold, as people type it */
const contract = ({ days = '30', extra = false, last = true }) =>
  par('Предмет договору', 0) + par('Виконавець надає послуги, а Замовник їх оплачує.', 1) + par(LONG.repeat(6), 1)
  + par('Розрахунки', 0) + par(`Оплата здійснюється протягом ${days} календарних днів з дати акта.`, 1)
  + (extra ? par('Сторони нараховують пеню за кожен день прострочення.', 1) : '')
  + par('Сторони звіряють розрахунки щокварталу.', 1) + (last ? par('Аванс не передбачено.', 1) : '')
  + par('Інші умови', 0) + par(['Дого', 'вір', ' діє до повного виконання.'], 1) + Array.from({ length: 9 }, () => par(LONG.repeat(3), 1)).join('');
const OCTET = 'application/octet-stream';
async function compare(app, next, prev, prevName = 'стара.docx') {
  await app.locator('#fOpen').setInputFiles({ name: 'нова.docx', mimeType: OCTET, buffer: next });
  await expect(app.locator('.pw').nth(1)).toBeVisible({ timeout: 30_000 });
  await app.locator('.tabs [data-mode=file]').click();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('#ribbon [data-run=compare]').click()]);
  await chooser.setFiles({ name: prevName, mimeType: OCTET, buffer: prev });
}
const cells = app => app.locator('#cmpT tbody tr').evaluateAll(rs => rs.map(r => [...r.cells].slice(1).map(c => (c.querySelector('small')?.remove(), c.innerText.trim().replace(/\s+/g, ' ')))));

test('two Word versions of a contract: a table of changes by clause, saved to Word', async ({ app }) => {
  const prev = await docx(app, contract({})), next = await docx(app, contract({ days: '45', extra: true, last: false }), 'Договір № 8. ');
  await compare(app, next, prev);
  await expect(app.locator('#cbar')).toBeVisible({ timeout: 30_000 });
  await app.locator('#cbar [data-c=table]').click();
  await expect(app.locator('#cmpF')).toContainText('стара.docx');
  // the new clause is one row, the renumbered ones are not mixed with it; page numbers in the footer are not changes
  expect(await cells(app)).toEqual([
    ['2.1', '2.1. Оплата здійснюється протягом 30 календарних днів з дати акта.', '2.1. Оплата здійснюється протягом 45 календарних днів з дати акта.'],
    ['2.2', '—', '2.2. Сторони нараховують пеню за кожен день прострочення.'],
    ['2.3', '2.3. Аванс не передбачено.', '—'],
    ['Колонтитул', 'Договір № 7. Аркуш 1 з 2', 'Договір № 8. Аркуш 1 з 2'],
    ['Номери пунктів', '2.2 → 2.3'],
  ]);
  await expect(app.locator('#cmpT tbody tr').first().locator('del')).toHaveText('30');
  const { name, data } = await download(app, () => app.locator('#cmpm [data-cm=docx]').click());
  expect(name).toBe('нова-зміни.docx');
  const xml = await app.evaluate(async b => (await JSZip.loadAsync(b, { base64: true })).file('word/document.xml').async('string'), data.toString('base64'));
  expect(await app.evaluate(x => new DOMParser().parseFromString(x, 'text/xml').querySelectorAll('parsererror').length, xml)).toBe(0);
  expect(xml.split('<w:tr>').length - 1).toBe(6);
  expect(xml).toMatch(/<w:strike\/>[^>]*>(?:<[^t][^>]*>)*<w:t xml:space="preserve">30</);
  expect(xml).toContain('w:orient="landscape"');
  // swapped columns, then a click on a row goes to the change
  await app.locator('#cmpm [data-cm=swap]').click();
  await expect(app.locator('#cmpT tbody tr').first().locator('del')).toHaveText('45');
  await app.locator('#cmpT tbody tr').nth(1).click();
  await expect(app.locator('#cmpm')).toBeHidden();
  await expect(app.locator('#cN')).toContainText('2 з 5');
  await expect(app.locator('.chl.cur').first()).toBeVisible();
  // the saved table opens in the editor itself; the old comparison is gone
  await app.locator('#fOpen').setInputFiles({ name, mimeType: OCTET, buffer: data });
  await expect(app.locator('.pw')).toHaveCount(1, { timeout: 30_000 });
  await expect(app.locator('#cbar')).toBeHidden();
});

test('a Word document and the PDF made from it have the same text', async ({ app }) => {
  const doc = await docx(app, contract({}));
  await app.locator('#fOpen').setInputFiles({ name: 'a.docx', mimeType: OCTET, buffer: doc });
  await expect(app.locator('.pw').nth(1)).toBeVisible({ timeout: 30_000 });
  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  await app.locator('.tabs [data-mode=file]').click();
  for (const [n, buffer] of [['a.pdf', data], ['a.docx', doc]]) {
    await app.locator('#fCmp').setInputFiles({ name: n, mimeType: n.endsWith('pdf') ? 'application/pdf' : OCTET, buffer });
    await expect(app.locator('#toast')).toContainText('змін немає', { timeout: 30_000 });
    await expect(app.locator('#cbar')).toBeHidden();
    await app.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  }
  await app.locator('#fCmp').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(app.locator('#toast')).toContainText('PDF або Word');
});

test('a removed clause does not mix with the next one, and a word carried over to the next line is one word', async ({ app }) => {
  const make = async lines => { const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([595, 842]); lines.forEach((l, i) => p.drawText(l, { x: 60, y: 700 - i * 20, size: 12, font: f })); return Buffer.from(await d.save()); };
  const A = ['1. The Customer pays the price of the services in full.'], C = ['The Customer accepts the services by an act.'];
  const prev = await make([...A, '2. The Customer keeps the act of the services for a year.', '3. ' + C[0], '4. The hand-', 'over takes a day.']);
  const next = await make([...A, '2. ' + C[0], '3. The handover takes a day.']);
  await openPdf(app, next, 'next.pdf');
  await app.locator('#fCmp').setInputFiles({ name: 'prev.pdf', mimeType: 'application/pdf', buffer: prev });
  await app.locator('#cbar [data-c=table]').click();
  expect(await cells(app)).toEqual([['2', '2. The Customer keeps the act of the services for a year.', '—'], ['Номери пунктів', '3 → 2; 4 → 3']]);
});

test('a heading at the top of a page is not taken for a page number', async ({ app }) => {
  const make = async heads => { const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica); heads.forEach((t, i) => { const p = d.addPage([595, 842]); p.drawText(t, { x: 60, y: 790, size: 12, font: f }); p.drawText('Text of sheet ' + 'abcd'[i], { x: 60, y: 600, size: 12, font: f }); p.drawText('- ' + (i + 1) + ' -', { x: 290, y: 30, size: 10, font: f }); }); return Buffer.from(await d.save()); };
  await openPdf(app, await make(['Contract', 'Annex 1', 'Annex 2', 'Annex 4']), 'next.pdf');
  await app.locator('#fCmp').setInputFiles({ name: 'prev.pdf', mimeType: 'application/pdf', buffer: await make(['Contract', 'Annex 1', 'Annex 2', 'Annex 3']) });
  await expect(app.locator('#cN')).toHaveText('1 з 1: 3 → 4');
});
