// Raise the version everywhere it lives: npm run bump -- 1.5.0
// Moves CHANGELOG "[Unreleased]" items into the new version, and updates
// version.json and APP_VERSION / APP_DATE / CHANGES in index.html.
import { readFile, writeFile } from 'node:fs/promises';

const ver = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(ver || '')) { console.error('Usage: npm run bump -- X.Y.Z'); process.exit(1); }
const date = new Date().toISOString().slice(0, 10);

let cl = await readFile('CHANGELOG.md', 'utf8');
const m = cl.match(/## \[Unreleased\]\n([\s\S]*?)(?=\n## \[)/);
if (!m) throw new Error('CHANGELOG.md has no [Unreleased] section');
if (cl.includes(`## [${ver}]`)) throw new Error(`CHANGELOG.md already has ${ver}`);
const notes = m[1].split('\n').filter(l => /^- /.test(l)).map(l => l.slice(2).trim());
if (!notes.length) throw new Error('[Unreleased] is empty: describe the changes before releasing');
cl = cl.replace(m[0], `## [Unreleased]\n\n## [${ver}] - ${date}\n${m[1].trim()}\n`);
await writeFile('CHANGELOG.md', cl);

const vj = JSON.parse(await readFile('version.json', 'utf8'));
Object.assign(vj, { version: ver, date, notes });
await writeFile('version.json', JSON.stringify(vj, null, 2) + '\n');

let html = await readFile('index.html', 'utf8');
html = html.replace(/const APP_VERSION='[^']+',APP_DATE='[^']+';/, `const APP_VERSION='${ver}',APP_DATE='${date}';`);
const entry = `  [${JSON.stringify(ver)},${JSON.stringify(date)},${JSON.stringify(notes)}],\n`;
// index.html may use CRLF line ends: keep them, and fail loudly instead of silently skipping
const eol = html.includes('const CHANGES=[\r\n') ? '\r\n' : '\n';
if (!html.includes('const CHANGES=[' + eol)) throw new Error('index.html: "const CHANGES=[" not found');
if (!html.includes(`['${ver}',`)) html = html.replace('const CHANGES=[' + eol, 'const CHANGES=[' + eol + entry.replace(/"/g, "'").replace(/\\'/g, '’').replace(/\n$/, eol));
await writeFile('index.html', html);

const pj = JSON.parse(await readFile('package.json', 'utf8'));
pj.version = ver;
await writeFile('package.json', JSON.stringify(pj, null, 2) + '\n');

// desktop app (tauri.conf.json reads its version from package.json; Cargo.toml has its own)
const cargo = 'desktop/src-tauri/Cargo.toml';
await writeFile(cargo, (await readFile(cargo, 'utf8')).replace(/^version = "[^"]+"/m, `version = "${ver}"`));
console.log(`Bumped to ${ver} (${date}): ${notes.length} notes`);
