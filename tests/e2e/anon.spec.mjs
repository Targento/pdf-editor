import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();

// A PDF that tells a lot about who made it: author, program, XMP, page PieceInfo, a comment with its author,
// and a photo whose JPEG carries an EXIF segment with GPS.
async function makeTelltale(app) {
  const jpg = Buffer.from(await app.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d');
    x.fillStyle = '#c33'; x.fillRect(0, 0, 64, 64);
    return new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .9))).arrayBuffer()).join(',');
  }).then(s => s.split(',').map(Number)));
  const exifBody = Buffer.from('Exif\0\0GPS-SECRET-50.45N-30.52E', 'latin1');
  const app1 = Buffer.concat([Buffer.from([0xFF, 0xE1, (exifBody.length + 2) >> 8, (exifBody.length + 2) & 255]), exifBody]);
  const photo = Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
  const doc = await PDFDocument.create();
  doc.setAuthor('Secret Person'); doc.setProducer('SecretScanner 9'); doc.setTitle('Secret title');
  const p = doc.addPage([595, 842]);
  p.drawText('Telltale', { x: 60, y: 780, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
  p.drawImage(await doc.embedJpg(new Uint8Array(photo)) /* a copy: pdf-lib reads the whole ArrayBuffer of a pooled Buffer */, { x: 60, y: 600, width: 128, height: 128 });
  const ctx = doc.context;
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(ctx.stream('<x:xmpmeta>Secret Person XMP</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' })));
  p.node.set(PDFName.of('PieceInfo'), ctx.obj({ App: { Private: 'Secret Person piece' } }));
  p.node.set(PDFName.of('Annots'), ctx.obj([ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 700, 320, 720], Contents: 'note', T: 'Secret Person comment' }))]));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
const save = async (app) => { await app.locator('#bSave').click(); return (await download(app, () => app.locator('#exGo').click())).data; };

test('anonymous saving (default): nothing about the author, the program, dates or the photo’s EXIF', async ({ app }) => {
  await openPdf(app, await makeTelltale(app), 'secret.pdf');
  await app.locator('#bSave').click();
  await expect(app.locator('#exAnon')).toBeChecked();
  const { data } = await download(app, () => app.locator('#exGo').click());
  const s = data.toString('latin1');
  if (hasQpdf) { const f = test.info().outputPath('anon.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); } // the cleaned JPEG and dictionaries are valid (CI has qpdf)
  for (const bad of ['Secret Person', 'SecretScanner', 'Secret title', 'GPS-SECRET', 'pdf-lib', '/Producer', '/Author', '/CreationDate', '/Metadata', '/PieceInfo'])
    expect(s, bad).not.toContain(bad);
  const out = await PDFDocument.load(data, { updateMetadata: false }); // (load would write its own producer otherwise)
  expect(out.getAuthor()).toBeUndefined();
  expect(out.getProducer()).toBeUndefined();
  expect(s).toContain('/DCTDecode'); // the photo itself is still there
  expect(out.getPage(0).node.Annots()?.size()).toBe(1); // and the comment, without its author
});

test('not anonymous: the title and author from the window go into the file', async ({ app }) => {
  await openPdf(app, await makeTelltale(app), 'secret.pdf');
  await app.locator('#bSave').click();
  await app.locator('#exAnon').uncheck();
  await expect(app.locator('#exTitle')).toBeVisible();
  await app.locator('#exTitle').fill('Договір оренди');
  await app.locator('#exAuthor').fill('ТОВ «Приклад»');
  const { data } = await download(app, () => app.locator('#exGo').click());
  const out = await PDFDocument.load(data, { updateMetadata: false }); // (load would write its own producer otherwise)
  expect(out.getTitle()).toBe('Договір оренди');
  expect(out.getAuthor()).toBe('ТОВ «Приклад»');
  expect(out.getProducer()).toBe('Редактор PDF');
  expect(data.toString('latin1')).not.toContain('Secret Person'); // the old author is never carried over
  // the choice is remembered
  await app.locator('#bSave').click();
  await expect(app.locator('#exAnon')).not.toBeChecked();
});
