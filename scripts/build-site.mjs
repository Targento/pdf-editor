// Assemble one deployable copy of the app.
// node scripts/build-site.mjs --src <checkout> --out <dir> --channel prod|staging [--ref <label>]
import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const src = resolve(arg('src', '.'));
const out = resolve(arg('out', '_site'));
const channel = arg('channel', 'prod');
const ref = arg('ref', '');
if (!['prod', 'staging'].includes(channel)) throw new Error('channel must be prod or staging');

const FILES = ['index.html', 'version.json'];
const DIRS = ['tessdata', 'i18n', 'word', 'books'];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const f of FILES) await cp(join(src, f), join(out, f));
// the prod copy is built from an older tag, which may not have every folder yet (i18n appeared after 1.4.0)
for (const d of DIRS) if (existsSync(join(src, d))) await cp(join(src, d), join(out, d), { recursive: true });

if (channel === 'staging') {
  const p = join(out, 'index.html');
  let html = await readFile(p, 'utf8');
  const label = ('Staging' + (ref ? ' · ' + ref : '')).replace(/[<>&"]/g, '');
  html = html.replace('<head>', '<head>\n<meta name="robots" content="noindex,nofollow">');
  html = html.replace('</body>', `<div id="envBanner" style="position:fixed;left:8px;bottom:8px;z-index:30;padding:3px 9px;border-radius:6px;background:#f0b44c;color:#1b1406;font:600 12px/1.4 Inter,sans-serif;pointer-events:none;opacity:.9">${label} — тестова версія</div>\n</body>`);
  await writeFile(p, html);
}
const v = JSON.parse(await readFile(join(out, 'version.json'), 'utf8'));
console.log(`Built ${channel} ${v.version}${ref ? ' (' + ref + ')' : ''} → ${out}`);
