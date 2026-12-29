// OWASP AI check of the editor (docs/OWASP-AI.md): what a machine can verify about the neural networks we ship.
//   npm run check     — offline part, on every pull request
//   npm run audit:ai  — plus the model on its server: weekly, on pull requests and before every release (audit.yml)
// Exit code 1 on any problem. Nothing about users or documents is sent.
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const problems = [], fail = m => problems.push(m);
const sha = b => createHash('sha256').update(b).digest('hex');
const models = JSON.parse(await readFile('scripts/ai-models.json', 'utf8'));
const html = await readFile('index.html', 'utf8');

// 1. LLM04: every neural network in the code is in the inventory, with this very version, and the inventory has nothing stale
const AI_LIB = /((?:@[\w.-]+\/)?[\w.-]*(?:background-removal|tesseract\.js|onnxruntime|transformers|tensorflow|tfjs|mediapipe|webllm|web-llm|openai|anthropic|generative-ai|langchain)[\w.-]*)@(\d+\.\d+\.\d+[\w.-]*)/g;
const shipped = { 'index.html': html };
for (const d of ['word', 'books']) for (const f of await readdir(d)) if (f.endsWith('.js')) shipped[`${d}/${f}`] = await readFile(`${d}/${f}`, 'utf8');
const known = new Set(models.flatMap(m => [m.library, ...Object.keys(m.runtime).map(u => u.match(/\/npm\/((?:@[^/]+\/)?[^/]+)/)[1])]));
for (const [f, t] of Object.entries(shipped)) for (const [lib] of t.matchAll(AI_LIB)) if (!known.has(lib)) fail(`${f}: ${lib} is not in scripts/ai-models.json; add it and review it by docs/OWASP-AI.md`);
for (const m of models) if (!html.includes(m.library)) fail(`scripts/ai-models.json: ${m.library} is no longer in index.html, remove or update it`);

// 2. LLM01/LLM02/LLM03: no chat model. The day one appears, half of the checklist («не стосується») stops being true
const CHAT = /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai|api\.mistral\.ai|api\.groq\.com|huggingface\.co|claude\.complete|claude\.use\(['"](?!downloads)|LanguageModel\.create|\/v1\/(?:messages|chat\/completions)/;
for (const [f, t] of Object.entries(shipped)) { const m = t.match(CHAT); if (m) fail(`${f}: «${m[0]}» looks like a chat model; review LLM01–LLM10 again in docs/OWASP-AI.md, add a trap-text test, then allow it here`); }

// 3. LLM05: recognition data in the repository is what was reviewed
for (const m of models) for (const [f, h] of Object.entries(m.files || {})) if (sha(await readFile(f)) !== h) fail(`${f} differs from scripts/ai-models.json`);

// 3b. LLM04: the page itself refuses a model or runtime that differs from the reviewed one
for (const m of models) for (const h of [m.sha256, ...Object.values(m.runtime)].filter(Boolean)) if (!html.includes(`'${h}'`)) fail(`index.html does not check ${m.library} against ${h.slice(0, 12)}… from scripts/ai-models.json`);

// 4. LLM01: rules for AI agents hold no invisible text (Unicode tags, text direction overrides, zero-width characters)
for (const f of ['AGENTS.md', 'CLAUDE.md', 'README.md', ...(await readdir('docs')).map(f => 'docs/' + f)]) {
  const m = (await readFile(f, 'utf8')).match(/[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069\u200B\u2060]/u);
  if (m) fail(`${f}: invisible character U+${m[0].codePointAt(0).toString(16).toUpperCase()}, it can hide instructions for AI agents`);
}

// 5. the version about to be released has a filled checklist: ten risks, each with a verdict
const ver = JSON.parse(await readFile('version.json', 'utf8')).version;
const doc = await readFile('docs/OWASP-AI.md', 'utf8');
const rec = doc.split(/^## /m).find(s => s.startsWith(`Перевірка ${ver} `));
if (!rec) fail(`docs/OWASP-AI.md: no section «## Перевірка ${ver} — дата»; do the review before the release`);
else for (let i = 1; i <= 10; i++) {
  const id = 'LLM' + String(i).padStart(2, '0');
  if (!new RegExp(`^\\| ${id} [^|]+\\| (гаразд|не стосується|є зауваження) \\| [^|]{10,} \\|\\s*$`, 'm').test(rec)) fail(`docs/OWASP-AI.md, ${ver}: ${id} has no verdict (гаразд / не стосується / є зауваження) with an explanation`);
}

// 6. LLM04/LLM05: the model on its server is byte for byte the reviewed one
if (process.argv.includes('--online')) for (const m of models) {
  const get = async u => {
    for (let i = 0; ; i++) try {
      const r = await fetch(u, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`${r.status} ${u}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { if (i === 3) throw e; await new Promise(r => setTimeout(r, 2000 * 2 ** i)); }
  };
  try {
    let n = 0, size = 0;
    if (m.source) {
      const raw = await get(m.source + m.manifest);
      if (sha(raw) !== m.sha256) { fail(`${m.library}: ${m.manifest} on ${new URL(m.source).host} has changed since the review`); continue; }
      const list = JSON.parse(raw);
      for (const k of m.check) for (const c of list[k].chunks) {
        const b = await get(m.source + c.hash); n++; size += b.length;
        if (sha(b) !== c.hash) fail(`${m.library}: ${k}, part ${c.hash.slice(0, 12)}… has other content`);
      }
    }
    for (const [u, h] of Object.entries(m.runtime)) {
      const b = await get(u); n++; size += b.length;
      if (sha(b) !== h) fail(`${m.library}: ${u} has changed since the review`);
    }
    // LLM06: the size promised on the button is the real one
    const said = Number(html.match(/AI для фото \([^)]*~(\d+) МБ\)/)?.[1]);
    if (m.source && !(Math.abs(said - size / 1e6) <= 5)) fail(`index.html promises ${said} MB for «AI для фото», the download is ${Math.round(size / 1e6)} MB`);
    console.log(`${m.library}: ${n} files, ${Math.round(size / 1e6)} MB, content as reviewed`);
  } catch (e) { fail(`${m.library}: could not check the model: ${e.message}`); }
}

if (problems.length) {
  if (process.env.GITHUB_ACTIONS) for (const p of problems) console.log('::error::' + p);
  console.error('OWASP AI check FAILED:\n- ' + problems.join('\n- ')); process.exit(1);
}
console.log(`OWASP AI check passed: ${models.length} neural networks, version ${ver}.`);
