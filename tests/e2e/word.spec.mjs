// Word documents open as PDF. The .docx files are made here: real documents are never committed.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { test, expect, makePdf, openPdf, download } from '../fixtures.mjs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const p = (t, pr = '') => `<w:p><w:pPr>${pr}</w:pPr><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const num = (id, l) => `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`;
const lvl = (i, fmt, text) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="700" w:hanging="700"/></w:pPr></w:lvl>`;
const cell = (t, w) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${t}</w:tc>`;
const table = rows => `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>${rows}</w:tbl>`;
const LONG = 'Сторони домовилися, що всі спори вирішуються шляхом переговорів, а в разі недосягнення згоди передаються на розгляд суду. ';

/* JSZip of the page itself puts the document together */
async function docx(app, body, extra = {}) {
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/footer" Target="footer1.xml"/><Relationship Id="rId4" Type="${REL}/footnotes" Target="footnotes.xml"/><Relationship Id="rId5" Type="${REL}/image" Target="http://evil.example/track.png" TargetMode="External"/></Relationships>`,
    'word/styles.xml': `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style></w:styles>`,
    'word/numbering.xml': `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1.')}${lvl(1, 'decimal', '%1.%2.')}${lvl(2, 'russianLower', '%3)')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/footer1.xml': `<w:ftr ${NS}><w:p><w:r><w:t xml:space="preserve">Аркуш </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve"> з </w:t></w:r><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`,
    'word/footnotes.xml': `<w:footnotes ${NS}><w:footnote w:id="1"><w:p><w:r><w:t>Текст виноски</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    'word/document.xml': `<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ...extra,
  };
  return Buffer.from(await app.evaluate(async f => { const z = new JSZip(); for (const k in f) z.file(k, f[k]); return z.generateAsync({ type: 'base64', compression: 'DEFLATE' }); }, files), 'base64');
}
const open = (app, buffer, name = 'Договір.docx', input = '#fOpen') => app.locator(input).setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
/* text of every page of the PDF that the editor saves */
const save = async app => { await app.locator('#bSave').click(); return download(app, () => app.locator('#exGo').click()); };
const texts = (app, data) => app.evaluate(async b64 => { const d = await pdfjsLib.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise, out = []; for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map(x => x.str + (x.hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' ')); return out; }, data.toString('base64'));

test('a Word document opens as PDF pages with real text, right clause numbers and page numbers', async ({ app }) => {
  const body = p('Загальні умови', num(1, 0)) + p('Предмет', num(1, 0)) + p('Пункт другого розділу', num(2, 1)) + p('Підпункт', num(2, 2)) + p('Ще підпункт', num(2, 2)) + p('Наступний пункт', num(1, 1))
    + `<w:p><w:r><w:t>Слово</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:t>темно</w:t><w:noBreakHyphen/><w:t>синій ґанок</w:t></w:r></w:p>` + p(LONG.repeat(3)).repeat(22);
  await open(app, await docx(app, body));
  await expect(app.locator('.pw').first()).toBeVisible({ timeout: 30_000 });
  await expect(app.locator('#toast')).toContainText('Документ Word перетворено на PDF');
  await expect(app.locator('#toast')).not.toContainText('Зверніть увагу'); // every letter is in place
  const { name, data } = await save(app), t = await texts(app, data);
  expect(t.length).toBeGreaterThan(1);
  expect(await app.locator('.pw').count()).toBe(t.length);
  for (const s of ['1. Загальні умови', '2. Предмет', '2.1. Пункт другого розділу', 'а) Підпункт', 'б) Ще підпункт', '2.2. Наступний пункт', 'темно\u2011синій ґанок', 'Текст виноски']) expect(t[0]).toContain(s);
  t.forEach((s, i) => expect(s).toContain(`Аркуш ${i + 1} з ${t.length}`));
  expect(t.map(s => s.replace(/ ?Аркуш \d.*$/, '')).join(' ').replace(/\s+/g, ' ').split(LONG.trim()).length - 1).toBe(66); // whole sentences, also across the page breaks

  // the Word file itself is not overwritten: saving makes a new PDF
  expect(name).toMatch(/^Договір.*\.pdf$/);
  expect((await PDFDocument.load(data)).getPageCount()).toBe(t.length);
  if (hasQpdf) { const f = test.info().outputPath('word.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); }
});

test('a table row taller than a sheet continues on the next one, nothing is lost', async ({ app }) => {
  const rows = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cell(p('Українською'), 4500)}${cell(p('In English'), 4500)}</w:tr><w:tr>${cell(p(LONG).repeat(30), 4500)}${cell(p('The Parties agree. ').repeat(10), 4500)}</w:tr>`;
  await open(app, await docx(app, table(rows) + p('Кінець')));
  await expect(app.locator('#toast')).toContainText('перетворено на PDF', { timeout: 30_000 });
  await expect(app.locator('#toast')).not.toContainText('Зверніть увагу');
  const t = await texts(app, (await save(app)).data);
  expect(t.length).toBeGreaterThan(1);
  for (const s of t.slice(0, 2)) expect(s).toContain('Українською In English'); // the heading is repeated
  expect(t.join(' ').split('Сторони домовилися').length - 1).toBe(30);
  expect(t.join(' ').split('The Parties agree').length - 1).toBe(10);
});

test('pages of a Word document are added to an open PDF', async ({ app }) => {
  await openPdf(app, await makePdf(2));
  await open(app, await docx(app, p('Додаток')), 'Додаток.docx', '#fAppend');
  await expect(app.locator('.pw')).toHaveCount(3, { timeout: 30_000 });
});

test.describe('a hostile or unreadable file', () => {
  test.use({ expectedConsole: /Content[ -]Security[ -]Policy|Refused to|evil\.example/ });
  test('cannot reach the network or the editor', async ({ app }) => {
    // the route sees only requests that really leave the page: those stopped by the policy never get here
    const asked = []; await app.route(/evil\.example/, r => { asked.push(r.request().url()); return r.abort(); });
    const link = '<w:hyperlink r:id="rId9"><w:r><w:t>натисни</w:t></w:r></w:hyperlink>';
    const pic = '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="width:50pt;height:50pt;background:url(http://evil.example/css.png)"><v:imagedata r:id="rId5"/></v:shape></w:pict></w:r></w:p>';
    const extra = { 'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId5" Type="${REL}/image" Target="http://evil.example/track.png" TargetMode="External"/><Relationship Id="rId9" Type="${REL}/hyperlink" Target="javascript:parent.hacked=1" TargetMode="External"/><Relationship Id="rId7" Type="${REL}/aFChunk" Target="x.html"/></Relationships>`, 'word/x.html': '<script>parent.hacked=1</script><img src="http://evil.example/alt.png">' };
    const body = p('&lt;img src=x onerror=parent.hacked=1&gt;') + `<w:p>${link}</w:p>` + pic + '<w:altChunk r:id="rId7"/>';
    const frames = []; app.on('frameattached', f => frames.push(f));
    await open(app, await docx(app, body, extra), 'x.docx');
    await expect(app.locator('#toast')).toContainText(/Word/, { timeout: 30_000 });
    expect(frames.length).toBe(1);
    expect(asked).toEqual([]);
    expect(await app.evaluate(() => [window.hacked, document.querySelectorAll('iframe').length])).toEqual([undefined, 0]);
  });
  test('gets a clear message', async ({ app }) => {
    await open(app, Buffer.from('d0cf11e0a1b11ae1', 'hex'), 'old.docx');
    await expect(app.locator('#toast')).toContainText('захищено паролем');
    await open(app, Buffer.from('not a zip'), 'bad.docx');
    await expect(app.locator('#toast')).toContainText('Не вдалося прочитати документ Word', { timeout: 30_000 });
    await open(app, Buffer.from('{\\rtf1}'), 'a.doc');
    await expect(app.locator('#toast')).toContainText('не підтримується');
    await expect(app.locator('.pw')).toHaveCount(0);
    await expect(app.locator('iframe')).toHaveCount(0);
  });
});
