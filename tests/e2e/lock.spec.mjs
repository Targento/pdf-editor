import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { test, expect, makePdf, openPdf, download } from '../fixtures.mjs';

const PASS = 'test-pass-123';
const hasQpdf = (() => { try { execFileSync('qpdf', ['--version']); return true; } catch { return false; } })();

test('protect with a password, verify the file, reopen it in the editor', async ({ app }) => {
  await openPdf(app, await makePdf(2));
  await app.locator('#bLock').click();
  await app.locator('#lkP1').fill(PASS);
  await app.locator('#lkP2').fill(PASS);
  await app.locator('#lkCopy').uncheck();
  const { name, data } = await download(app, () => app.locator('#lockm [data-l=go]').click());
  expect(name).toMatch(/захищено\.pdf$/);

  // encrypted: pdf-lib refuses to load it without ignoreEncryption
  await expect(PDFDocument.load(data)).rejects.toThrow(/encrypted/i);

  if (hasQpdf) {
    const f = join(mkdtempSync(join(tmpdir(), 'pdfed-')), 'locked.pdf');
    writeFileSync(f, data);
    const info = execFileSync('qpdf', ['--show-encryption', `--password=${PASS}`, f]).toString();
    expect(info).toMatch(/R = 6/);
    expect(info).toMatch(/AESv3/i);
    expect(info).toMatch(/extract for any purpose: not allowed/);
    execFileSync('qpdf', ['--check', `--password=${PASS}`, f]); // throws on structural errors
  } else test.info().annotations.push({ type: 'note', description: 'qpdf not installed: structural check skipped' });

  // reopen: wrong password first, then the right one
  await app.locator('#fOpen').setInputFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: data });
  await expect(app.locator('#pwm')).toBeVisible();
  await app.locator('#pwIn').fill('wrong-password');
  await app.locator('#pwm [type=submit]').click();
  await expect(app.locator('#pwMsg')).not.toBeEmpty();
  await app.locator('#pwIn').fill(PASS);
  await app.locator('#pwm [type=submit]').click();
  await expect(app.locator('#pwm')).toBeHidden();
  await expect(app.locator('.pw')).toHaveCount(2);
});

test('PIN must be 6–12 digits', async ({ app }) => {
  await openPdf(app, await makePdf(1));
  await app.locator('#bLock').click();
  await app.locator('#lockm input[name=lkType][value=pin]').check({ force: true });
  await app.locator('#lkP1').fill('12ab');
  await app.locator('#lkP2').fill('12ab');
  await app.locator('#lockm [data-l=go]').click();
  await expect(app.locator('#lkMsg')).not.toBeEmpty();
  await expect(app.locator('#lockm')).toBeVisible();
});
