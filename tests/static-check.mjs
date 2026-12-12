// Checks that need no browser. Exit code 1 on any problem.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import vm from 'node:vm';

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
if (!/## \[Unreleased\]/.test(cl)) fail('CHANGELOG.md has no [Unreleased] section');
const tag = process.env.RELEASE_TAG;
if (tag && tag !== 'v' + vj.version) fail(`tag ${tag} does not match version ${vj.version}`);

// 4. repository hygiene: no real documents, secrets or oversized files
const SKIP = new Set(['node_modules', '.git', '_site', 'test-results', 'playwright-report', 'blob-report']);
const FORBIDDEN_EXT = new Set(['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.heic', '.zip', '.p12', '.pfx', '.key', '.pem', '.jks', '.dat']);
const SECRET = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|xox[bap]-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9]{32,})/;
async function walk(dir) {
  for (const name of await readdir(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name), s = await stat(p);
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

// 5. tessdata must be present for offline OCR
for (const f of ['tessdata/ukr.js', 'tessdata/eng.js']) { try { if ((await stat(f)).size < 1e6) fail(`${f} is suspiciously small`); } catch { fail(`${f} is missing`); } }

if (problems.length) { console.error('Static check FAILED:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`Static check passed: ${inline.length} inline script(s), ${srcs.length} CDN script(s), version ${vj.version}.`);
