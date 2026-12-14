import { test, expect, openPdf, download } from '../fixtures.mjs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();

// A form like the ones that come from offices: text, a multi-line note, a check box, a radio group, a drop-down.
async function makeForm() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Application form', { x: 60, y: 780, size: 20, font });
  const f = doc.getForm();
  f.createTextField('name').addToPage(p, { x: 60, y: 700, width: 300, height: 24 });
  const note = f.createTextField('note'); note.enableMultiline(); note.addToPage(p, { x: 60, y: 560, width: 300, height: 100 });
  f.createCheckBox('agree').addToPage(p, { x: 60, y: 500, width: 18, height: 18 });
  const rg = f.createRadioGroup('kind');
  rg.addOptionToPage('person', p, { x: 60, y: 450, width: 16, height: 16 });
  rg.addOptionToPage('company', p, { x: 120, y: 450, width: 16, height: 16 });
  const dd = f.createDropdown('city'); dd.addOptions(['Kyiv', 'Lviv', 'Odesa']); dd.addToPage(p, { x: 60, y: 390, width: 200, height: 24 });
  return Buffer.from(await doc.save());
}
const field = (app, n) => app.locator(`.ff[data-fn="${n}"]`);

test('PDF form: fill the fields on the page, undo, save — the values are in the saved form', async ({ app }) => {
  await openPdf(app, await makeForm(), 'form.pdf');
  await expect(field(app, 'name')).toBeVisible();
  await field(app, 'name').fill('Іван Петренко');
  await field(app, 'note').fill('Прошу розглянути заяву.\nДругий рядок');
  await field(app, 'agree').check();
  await field(app, 'kind').nth(1).check(); // pdf-lib names the radio states 0, 1… and keeps the option names in /Opt
  await field(app, 'city').selectOption('Lviv');
  await app.locator('#bUndo').click(); // the last change (the drop-down) goes back
  await expect(field(app, 'city')).toHaveValue('');
  await app.locator('#bRedo').click();
  await expect(field(app, 'city')).toHaveValue('Lviv');
  // a click in a field must not create a text object
  expect(await app.locator('.obj').count()).toBe(0);

  await app.locator('#bSave').click();
  const { data } = await download(app, () => app.locator('#exGo').click());
  if (hasQpdf) { const f = test.info().outputPath('form-filled.pdf'); writeFileSync(f, data); execFileSync('qpdf', ['--check', f]); } // structure (CI has qpdf)
  const out = await PDFDocument.load(data);
  const form = out.getForm();
  expect(form.getTextField('name').getText()).toBe('Іван Петренко');
  expect(form.getTextField('note').getText()).toBe('Прошу розглянути заяву.\nДругий рядок');
  expect(form.getCheckBox('agree').isChecked()).toBe(true);
  expect(form.getRadioGroup('kind').getSelected()).toBe('company');
  expect(form.getDropdown('city').getSelected()).toEqual(['Lviv']);

  // the saved file opens with the values in the fields again
  await openPdf(app, data, 'form2.pdf');
  await expect(field(app, 'name')).toHaveValue('Іван Петренко');
  await expect(field(app, 'agree')).toBeChecked();
  await expect(field(app, 'kind').nth(1)).toBeChecked();
  await expect(field(app, 'kind').nth(0)).not.toBeChecked();
});

test('PDF form: the filled text is in the picture of the page (PNG export)', async ({ app }) => {
  await openPdf(app, await makeForm(), 'form.pdf');
  await field(app, 'name').fill('ЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖ');
  await app.locator('#bSave').click();
  await app.locator('#exm input[name=fmt][value=png]').check();
  const { data } = await download(app, () => app.locator('#exGo').click());
  const dark = await app.evaluate(async b64 => {
    const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    const s = im.width / 595, d = x.getImageData(62 * s, (842 - 724) * s, 296 * s, 24 * s).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100) n++; return n;
  }, data.toString('base64'));
  expect(dark).toBeGreaterThan(200);
});
