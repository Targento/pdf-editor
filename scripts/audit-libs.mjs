// Checks every library that reaches the user against the OSV vulnerability database (https://osv.dev).
// Dependabot and CodeQL do not see scripts loaded from a CDN, so the list is read from the code itself:
//   index.html and scripts/build-desktop.mjs — CDN addresses, then everything those "+esm" modules import;
//   --crates <file>                          — output of `cargo tree` for the Windows program.
// Only library names and versions are sent. Exit code 1: a known vulnerability, or the check could not be completed.
// A finding that cannot hurt the editor goes to scripts/libs-accepted.json with the reason.
import { readFile } from 'node:fs/promises';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const index = arg('--index') || 'index.html'; // another page: to try the check out
// cdnjs has its own library names; OSV knows the npm ones
const CDNJS = { 'pdf.js': 'pdfjs-dist', 'pdf-lib': 'pdf-lib', jszip: 'jszip' };
const problems = [], notes = [], libs = new Map();
const add = (eco, name, version, from) => { const k = `${eco}:${name}@${version}`; if (!libs.has(k)) libs.set(k, { eco, name, version, from }); };

async function http(url, opt) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r;
    } catch (e) { if (i === 4) throw e; await new Promise(r => setTimeout(r, 2000 * 2 ** i)); }
  }
}

// 1. what the page and the desktop build load
const NPM = /(?:cdn\.jsdelivr\.net\/npm|unpkg\.com)\/((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+[\w.-]*)([^'"`\s)]*)/g;
const esm = [];
for (const file of [index, 'scripts/build-desktop.mjs', 'books/mobi.js', 'books/djvu.js']) {
  const t = await readFile(file, 'utf8');
  for (const [, name, v] of t.matchAll(/cdnjs\.cloudflare\.com\/ajax\/libs\/([^/'"`\s]+)\/([^/'"`\s]+)\//g)) {
    if (CDNJS[name]) add('npm', CDNJS[name], v, file); else problems.push(`${file}: cdnjs library «${name}» is not in CDNJS (scripts/audit-libs.mjs): add its npm name`);
  }
  for (const [, name, v, path] of t.matchAll(NPM)) { add('npm', name, v, file); if (path === '/+esm') esm.push(`https://cdn.jsdelivr.net/npm/${name}@${v}/+esm`); }
  for (const [, name, v] of t.matchAll(/'(dictionary-[a-z-]+)@(\d+\.\d+\.\d+)'/g)) add('npm', name, v, file);
}
if (![...libs.keys()].some(k => k.startsWith('npm:pdfjs-dist@'))) problems.push(`${index}: pdf.js not found, the list of libraries cannot be trusted`);

// 2. modules bring their own libraries from the same CDN
for (const seen = new Set(); esm.length;) {
  const url = esm.pop(); if (seen.has(url)) continue; seen.add(url);
  const t = await (await http(url)).text();
  for (const [, name, v] of t.matchAll(/["'](?:https:\/\/cdn\.jsdelivr\.net)?\/npm\/((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+[\w.-]*)[^"']*\/\+esm["']/g)) {
    add('npm', name, v, url); esm.push(`https://cdn.jsdelivr.net/npm/${name}@${v}/+esm`);
  }
}

// 3. the Windows program: "name v1.2.3 ..." per line
const crates = arg('--crates');
if (crates) {
  const found = [...(await readFile(crates, 'utf8')).matchAll(/^([\w-]+) v(\d+\.\d+\.\d+\S*)/gm)].filter(m => m[1] !== 'pdf-editor');
  if (found.length < 50) problems.push(`${crates}: only ${found.length} crates, the list is not complete`);
  for (const [, name, v] of found) add('crates.io', name, v, 'desktop');
}

// 4. ask OSV, then read each finding
const list = [...libs.values()];
const res = await (await http('https://api.osv.dev/v1/querybatch', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ queries: list.map(l => ({ version: l.version, package: { name: l.name, ecosystem: l.eco } })) }),
})).json();
if (res.results?.length !== list.length) throw new Error('OSV: unexpected answer');

const accepted = JSON.parse(await readFile('scripts/libs-accepted.json', 'utf8')), used = new Set();
for (const [i, r] of res.results.entries()) for (const { id } of r.vulns || []) {
  const l = list[i], v = await (await http('https://api.osv.dev/v1/vulns/' + id)).json();
  if (v.withdrawn) continue;
  const line = `${l.name} ${l.version}: ${id}${v.aliases?.length ? ` (${v.aliases.join(', ')})` : ''} — ${v.summary || 'no summary'} https://osv.dev/${id}`;
  // "no longer maintained" and the like are advice, not a vulnerability
  if (v.affected?.some(a => a.package?.name === l.name && a.database_specific?.informational)) { notes.push('advice: ' + line); continue; }
  const ok = accepted.find(a => a.id === id && a.package === l.name && a.version === l.version);
  if (ok?.reason) { used.add(ok); notes.push(`accepted: ${line}\n    ${ok.reason}`); } else problems.push(line);
}
// an exception outlives its library unless somebody is told
for (const a of accepted) if (!used.has(a) && (crates || a.ecosystem !== 'crates.io')) problems.push(`scripts/libs-accepted.json: ${a.id} for ${a.package} ${a.version} is no longer needed, remove it`);

if (process.argv.includes('--list')) for (const l of list) console.log(`  ${l.name} ${l.version}`);
for (const n of notes) console.log('- ' + n);
if (problems.length) {
  if (process.env.GITHUB_ACTIONS) for (const p of problems) console.log('::error::' + p);
  console.error('Library audit FAILED:\n- ' + problems.join('\n- ')); process.exit(1);
}
console.log(`Library audit passed: ${list.length} libraries checked against osv.dev.`);
