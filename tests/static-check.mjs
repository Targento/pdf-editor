// Checks that need no browser. Exit code 1 on any problem.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const problems = [];
const fail = m => problems.push(m);
const html = await readFile('index.html', 'utf8');

// 1. inline JavaScript must parse
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (!inline.length) fail('no inline <script> found in index.html');
inline.forEach((code, i) => { try { new vm.Script(code, { filename: `index.html#script${i + 1}` }); } catch (e) { fail(`inline script ${i + 1}: ${e.message}`); } });

// 2. external scripts: only CDNs the Claude artifact CSP allows, with a pinned version
const ALLOWED = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com'];
const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
// ... and with Subresource Integrity, so a changed file on the CDN is refused by the browser
for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"[^>]*>/g))
  if (!/\bintegrity="sha(256|384|512)-[A-Za-z0-9+/=]+"/.test(m[0]) || !/\bcrossorigin="anonymous"/.test(m[0])) fail(`script without integrity/crossorigin: ${m[1]}`);
const urls = [...srcs, ...[...html.matchAll(/['"`](https:\/\/(?:cdnjs|cdn\.jsdelivr|unpkg)[^'"`\s]+)['"`]/g)].map(m => m[1])];
for (const u of srcs) {
  if (!/^https:\/\//.test(u)) continue;
  const host = new URL(u).host;
  if (!ALLOWED.includes(host)) fail(`script from a host the artifact CSP blocks: ${u}`);
}
for (const u of urls) {
  if (u.includes('${')) continue; // built at runtime (update check)
  if (/@(latest|main|master)\b/.test(u) || (/cdnjs/.test(u) && !/\/\d+\.\d+(\.\d+)?\//.test(u)) || (/jsdelivr|unpkg/.test(u) && !/@\d+\.\d+/.test(u))) fail(`library version is not pinned: ${u}`);
}

// 2b. spelling dictionaries are built into URLs at run time, so check the catalog itself: every package pinned
const dictCat = html.match(/const DICTS=\{([\s\S]*?)\};/)?.[1];
if (!dictCat) fail('index.html: DICTS (spelling dictionaries) not found');
const dictPkgs = [...dictCat.matchAll(/'(dictionary-[a-z-]+@[^']*)'/g)].map(m => m[1]);
if (dictPkgs.length < 3) fail('DICTS: expected at least uk, en, ru');
for (const p of dictPkgs) if (!/^dictionary-[a-z-]+@\d+\.\d+\.\d+$/.test(p)) fail(`dictionary version is not pinned: ${p}`);
for (const id of ['uk', 'en', 'ru']) if (!new RegExp(`\\b${id}:\\['[^']+','dictionary-${id}@`).test(dictCat)) fail(`DICTS: default dictionary ${id} missing`);

// 2c. every interface text has an English and a Russian translation
try { execFileSync(process.execPath, ['scripts/i18n-keys.mjs', '--check'], { stdio: 'pipe' }); }
catch (e) { fail('translations: ' + (e.stderr || e.stdout || e.message).toString().trim()); }

// 2d. PDFs are opened only through openDoc(), which forbids pdf.js to generate code (CVE-2024-4367)
if ((html.match(/getDocument/g) || []).length !== 1 || !html.includes('return PJ.getDocument({...o,isEvalSupported:false}).promise};')) fail('index.html: open PDFs only with openDoc(), it turns off code generation in pdf.js');

// 2e. after a release the deploy refreshes the cache of the very address the page reads for updates
const feedRef = html.match(/const UPDATE_URL=`https:\/\/cdn\.jsdelivr\.net\/gh\/\$\{REPO\}@([\w.-]+)\/version\.json`/)?.[1];
const purged = (await readFile('.github/workflows/deploy.yml', 'utf8')).match(/FEED: gh\/\$\{\{ github\.repository \}\}@([\w.-]+)\/version\.json/)?.[1];
if (!feedRef || feedRef !== purged) fail(`deploy.yml refreshes the update feed @${purged}, but index.html reads @${feedRef}`);

// 3. versions agree everywhere
const vj = JSON.parse(await readFile('version.json', 'utf8'));
const pj = JSON.parse(await readFile('package.json', 'utf8'));
const cl = await readFile('CHANGELOG.md', 'utf8');
const av = html.match(/const APP_VERSION='([^']+)',APP_DATE='([^']+)'/);
const ch = html.match(/const CHANGES=\[\s*\['([^']+)','([^']+)'/);
const top = cl.match(/## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})/);
if (!/^\d+\.\d+\.\d+$/.test(vj.version)) fail('version.json: bad version');
if (!Array.isArray(vj.notes) || !vj.notes.length) fail('version.json: notes are empty');
if (!/^https:\/\//.test(vj.url || '')) fail('version.json: url must be https');
if (!av) fail('index.html: APP_VERSION not found');
else {
  if (av[1] !== vj.version) fail(`APP_VERSION ${av[1]} ≠ version.json ${vj.version}`);
  if (av[2] !== vj.date) fail(`APP_DATE ${av[2]} ≠ version.json ${vj.date}`);
}
if (!ch || ch[1] !== vj.version) fail(`index.html CHANGES does not start with ${vj.version}`);
if (!top || top[1] !== vj.version || top[2] !== vj.date) fail(`CHANGELOG.md top release must be [${vj.version}] - ${vj.date}`);
if (pj.version !== vj.version) fail(`package.json version ${pj.version} ≠ ${vj.version}`);
const cargoVer = (await readFile('desktop/src-tauri/Cargo.toml', 'utf8')).match(/^version = "([^"]+)"/m)?.[1];
if (cargoVer !== vj.version) fail(`desktop/src-tauri/Cargo.toml version ${cargoVer} ≠ ${vj.version}`);
const tconf = JSON.parse(await readFile('desktop/src-tauri/tauri.conf.json', 'utf8'));
if (tconf.version !== '../../package.json') fail('tauri.conf.json must take its version from package.json');
if (tconf.app?.windows?.[0]?.dragDropEnabled !== false) fail('tauri.conf.json: dragDropEnabled must be false, or dropping a PDF on the window stops working');
// self-update: only the newest GitHub Release of this repository; the public key is base64 (minisign) or not set yet
const updc = tconf.plugins?.updater;
if (!updc) fail('tauri.conf.json: plugins.updater is missing');
else {
  if (JSON.stringify(updc.endpoints) !== JSON.stringify(['https://github.com/Targento/pdf-editor/releases/latest/download/latest.json'])) fail('tauri.conf.json: updater endpoint must be the latest GitHub Release of Targento/pdf-editor');
  if (updc.pubkey && !/^[A-Za-z0-9+/]+=*$/.test(updc.pubkey)) fail('tauri.conf.json: plugins.updater.pubkey must be the base64 text of the .key.pub file');
  if (updc.windows?.installMode !== 'passive') fail('tauri.conf.json: updater installMode must be passive');
}
if (process.env.RELEASE_TAG && !updc?.pubkey) fail(`release ${process.env.RELEASE_TAG}: set plugins.updater.pubkey in tauri.conf.json, or installed programs cannot update (desktop/README.md → «Автооновлення»)`);
if (tconf.bundle?.createUpdaterArtifacts) fail('tauri.conf.json: keep createUpdaterArtifacts off; CI turns it on only when the signing key is there');
if (!/## \[Unreleased\]/.test(cl)) fail('CHANGELOG.md has no [Unreleased] section');
const tag = process.env.RELEASE_TAG;
if (tag && tag !== 'v' + vj.version) fail(`tag ${tag} does not match version ${vj.version}`);

// 4. repository hygiene: no real documents, secrets or oversized files
const SKIP = new Set(['node_modules', '.git', '_site', 'test-results', 'playwright-report', 'blob-report']);
// desktop build output, generated by scripts/build-desktop.mjs and `npm run icon` from desktop/app-icon.svg (all in .gitignore, never committed)
const BUILT = new Set(['desktop/dist', 'desktop/src-tauri/icons', 'desktop/src-tauri/target', 'desktop/src-tauri/gen']);
const FORBIDDEN_EXT = new Set(['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.heic', '.zip', '.p12', '.pfx', '.key', '.pem', '.jks', '.dat']);
const SECRET = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|xox[bap]-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9]{32,})/;
async function walk(dir) {
  for (const name of await readdir(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name), s = await stat(p);
    if (BUILT.has(p.replace(/\\/g, '/'))) continue;
    if (s.isDirectory()) { await walk(p); continue; }
    const rel = p.replace(/\\/g, '/');
    if (/^\.env/.test(name)) fail(`secret file must not be committed: ${rel}`);
    if (FORBIDDEN_EXT.has(extname(name).toLowerCase())) fail(`document/image/key file must not be committed: ${rel} (generate test files in tests instead)`);
    if (s.size > 8 * 1024 * 1024) fail(`file larger than 8 MB: ${rel}`);
    if (s.size < 2 * 1024 * 1024 && /\.(html|js|mjs|json|md|yml|yaml|txt)$/.test(name)) {
      const t = await readFile(p, 'utf8');
      if (SECRET.test(t)) fail(`looks like a secret in ${rel}`);
    }
  }
}
await walk('.');

// 4b. Word documents: the frame that reads them stays isolated, and every font is in place with its license
if (!html.includes("fr.setAttribute('sandbox','allow-scripts');") || !html.includes("default-src 'none'; script-src https://cdnjs.cloudflare.com https://cdn.jsdelivr.net ")) fail('index.html: the Word frame must stay sandboxed (allow-scripts only) and without network');
try { new vm.Script(await readFile('word/convert.js', 'utf8'), { filename: 'word/convert.js' }); } catch (e) { fail(`word/convert.js: ${e.message}`); }
for (const f of ['book.js', 'mobi.js', 'djvu.js']) { try { new vm.Script(await readFile(`books/${f}`, 'utf8'), { filename: f }); } catch (e) { fail(`books/${f}: ${e.message}`); } }
for (const f of ['djvu.wasm', 'djvu-LICENSE.txt', 'mobi-LICENSE.txt']) { try { await stat(`books/${f}`); } catch { fail(`books/${f} is missing`); } }
for (const k of ['tinos', 'arimo', 'carlito', 'cousine', 'cambric']) for (const f of ['r.ttf', 'b.ttf', 'i.ttf', 'bi.ttf', 'OFL.txt']) { try { await stat(`word/fonts/${k}-${f}`); } catch { fail(`word/fonts/${k}-${f} is missing`); } }

// 5. tessdata must be present for offline OCR
for (const f of ['tessdata/ukr.js', 'tessdata/eng.js']) { try { if ((await stat(f)).size < 1e6) fail(`${f} is suspiciously small`); } catch { fail(`${f} is missing`); } }

if (problems.length) { console.error('Static check FAILED:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`Static check passed: ${inline.length} inline script(s), ${srcs.length} CDN script(s), version ${vj.version}.`);
