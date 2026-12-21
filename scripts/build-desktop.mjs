// Prepares the page for the desktop app (desktop/dist): every library is downloaded once,
// checked and served from the app itself, so the program works without the internet.
// Online-only on purpose: the update check (version.json) and the optional AI background removal (~40 MB model).
// Usage: node scripts/build-desktop.mjs [--out desktop/dist]
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const OUT = resolve(arg('--out') || join(ROOT, 'desktop/dist'));
const fail = m => { console.error('build-desktop: ' + m); process.exit(1); };

const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/';
const CORE = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/';
const CORE_FILES = ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js', 'tesseract-core-simd.wasm.js', 'tesseract-core.wasm.js'];

async function get(url) {
  // CI runners sometimes lose DNS for a while (getaddrinfo ENOTFOUND): retry for about a minute
  for (let i = 0; i < 6; i++) {
    try { const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url); return Buffer.from(await r.arrayBuffer()); }
    catch (e) { if (i === 5) throw e; console.log(`  retry ${i + 1} ${url}: ${e.cause?.code || e.message}`); await new Promise(r => setTimeout(r, 2000 * 2 ** i)); }
  }
}
async function vendor(url, rel, integrity) {
  const b = await get(url);
  if (integrity) {
    const [alg, want] = integrity.split(/-(.*)/s);
    const got = createHash(alg).update(b).digest('base64');
    if (got !== want) fail(`integrity mismatch for ${url}`);
  }
  const p = join(OUT, 'vendor', rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, b);
  console.log(`  ${rel}  ${(b.length / 1024).toFixed(0)} KB`);
  return 'vendor/' + rel;
}

if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });
let html = readFileSync(join(ROOT, 'index.html'), 'utf8');

// 1. <script src="CDN" integrity="..."> → local copy, same integrity check in the app
for (const m of [...html.matchAll(/<script( type="module")? src="(https:\/\/[^"]+)" integrity="([^"]+)" crossorigin="anonymous"><\/script>/g)]) {
  const rel = new URL(m[2]).pathname.replace(/^\/ajax\/libs\//, '').replace(/^\/npm\//, '')
    .replace(/\.mjs$/, '.js'); // modules run only with a JavaScript MIME type, and .js has it everywhere
  const local = await vendor(m[2], rel, m[3]);
  html = html.replace(m[0], `<script${m[1] || ''} src="${local}" integrity="${m[3]}"></script>`);
}

// 2. OCR engine: main script, worker and the WebAssembly core
const rep = (a, b) => { if (!html.includes(a)) fail('pattern not found: ' + a); html = html.split(a).join(b); };
await vendor(TESS + 'tesseract.min.js', 'tesseract/tesseract.min.js');
await vendor(TESS + 'worker.min.js', 'tesseract/worker.min.js');
for (const f of CORE_FILES) await vendor(CORE + f, 'tesseract-core/' + f);
rep(`loadScript('${TESS}tesseract.min.js')`, `loadScript('vendor/tesseract/tesseract.min.js')`);
rep(`importScripts('${TESS}worker.min.js');`, "importScripts(${JSON.stringify(new URL('vendor/tesseract/worker.min.js',document.baseURI).href)});");
rep(`cacheMethod:'none',`, `cacheMethod:'none',corePath:new URL('vendor/tesseract-core',document.baseURI).href,`);

// 2b. spelling: the Hunspell engine and the three default dictionaries (with their licenses) go inside;
//     the other dictionaries of the catalog stay downloadable on demand, as on the web
const HUN = html.match(/const HUN_JS='(https:\/\/cdn\.jsdelivr\.net\/npm\/hunspell-asm@[^']+)'/)?.[1] || fail('HUN_JS not found');
rep(`const HUN_JS='${HUN}'`, `const HUN_JS='${await vendor(HUN, 'hunspell/hunspell.js')}'`);
await vendor(HUN.replace(/dist\/.*$/, 'LICENSE'), 'hunspell/LICENSE');
const SHIP = ['uk', 'en', 'ru'];
for (const id of SHIP) {
  const pkg = html.match(new RegExp(`\\b${id}:\\['[^']+','(dictionary-${id}@[\\d.]+)'\\]`))?.[1] || fail('dictionary not in DICTS: ' + id);
  for (const f of ['index.aff', 'index.dic', 'license']) await vendor(`https://cdn.jsdelivr.net/npm/${pkg}/${f}`, `dict/${id}/${f}`);
}
rep('const DICT_LOCAL={};', `const DICT_LOCAL={${SHIP.map(id => id + ':1').join(',')}};`);

// 2c. Word documents: the converter with its fonts, and its two libraries (checked here: the isolated frame cannot check a local copy)
for (const d of ['word', 'books']) cpSync(join(ROOT, d), join(OUT, d), { recursive: true });
const wordLibs = html.match(/const WORD_LIBS=(\[\[.*?\]\]);/)?.[1] || fail('WORD_LIBS not found');
let localLibs = wordLibs;
for (const [, u, sri] of wordLibs.matchAll(/\['([^']+)','([^']+)'\]/g)) localLibs = localLibs.replace(`['${u}','${sri}']`, `['${await vendor(u, 'word/' + u.split('/').pop(), sri)}','']`);
rep(wordLibs, localLibs);
rep('script-src https://cdnjs.cloudflare.com https://cdn.jsdelivr.net ', 'script-src ');

// 2d. interface translations
cpSync(join(ROOT, 'i18n'), join(OUT, 'i18n'), { recursive: true });

// 3. Google Fonts → local woff2 (only the Cyrillic and Latin subsets: everything the documents need)
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };
const KEEP = new Set(['cyrillic', 'cyrillic-ext', 'latin', 'latin-ext']);
let css = '', nFonts = 0, fontBytes = 0;
const fontLinks = [...html.matchAll(/<link rel="stylesheet" href="(https:\/\/fonts\.googleapis\.com\/[^"]+)">\n?/g)];
if (!fontLinks.length) fail('no Google Fonts links found');
for (const m of fontLinks) {
  const src = (await (await fetch(m[1].replace(/&amp;/g, '&'), { headers: UA })).text());
  for (const block of src.split(/(?=\/\* [\w-]+ \*\/)/)) {
    const sub = block.match(/^\/\* ([\w-]+) \*\//)?.[1];
    if (!sub || !KEEP.has(sub)) continue;
    let b = block;
    for (const u of [...new Set([...block.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(x => x[1]))]) {
      const rel = 'fonts/' + new URL(u).pathname.replace(/^\/s\//, '').replace(/\//g, '_');
      const p = join(OUT, 'vendor', rel);
      if (!existsSync(p)) { const f = await get(u); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f); nFonts++; fontBytes += f.length; }
      b = b.split(u).join(rel.replace(/^fonts\//, ''));
    }
    css += b;
  }
  html = html.replace(m[0], '');
}
writeFileSync(join(OUT, 'vendor/fonts/fonts.css'), css);
rep('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', '<link rel="stylesheet" href="vendor/fonts/fonts.css">');
console.log(`  fonts: ${nFonts} files, ${(fontBytes / 1048576).toFixed(1)} MB`);

// 4. mark the build; a newer version is installed from GitHub Releases, not by reloading the page
rep('<head>', '<head>\n<meta name="pdfed-channel" content="desktop">');
rep("url:/^https:\\/\\//.test(j.url||'')?j.url:HOME_URL}", "url:'https://github.com/'+REPO+'/releases/latest'}");
rep('rel="noopener">Відкрити нову версію</a>', 'rel="noopener">Завантажити інсталятор</a>');

// 5. nothing else may still come from a CDN
const left = [...html.matchAll(/https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)[^'"`\s)]*/g)].map(m => m[0])
  .filter(u => !/version\.json|@imgly\/background-removal/.test(u))
  .filter(u => !u.startsWith('https://cdn.jsdelivr.net/npm/${DICTS[id][1]}/')); /* dictUrl(): extra dictionaries the user adds from the catalog */
if (left.length) fail('still loaded from a CDN: ' + left.join(', '));

writeFileSync(join(OUT, 'index.html'), html);
cpSync(join(ROOT, 'tessdata'), join(OUT, 'tessdata'), { recursive: true });
console.log(`desktop page ready in ${OUT}`);
