// Collects every piece of Ukrainian interface text from index.html, the way the page shows it: one key per text node
// or translatable attribute (title, aria-label, placeholder, alt). Parts of a template that change become {0}, {1} ….
//   node scripts/i18n-keys.mjs            → list of keys (JSON) to stdout
//   node scripts/i18n-keys.mjs --check    → exit 1 if i18n/en.js or i18n/ru.js lacks a key (CI runs this)
//   node scripts/i18n-keys.mjs --missing en → keys still missing in i18n/en.js (JSON)
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import vm from 'node:vm';
import * as acorn from 'acorn';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const CYR = /[Ѐ-ӿ]/;
const keys = new Set();
const ATTR = /\b(?:title|aria-label|placeholder|alt|label)="([^"]*)"/g;
const norm = s => s.replace(/\s+/g, ' ').trim();
const add = s => { s = norm(s); if (CYR.test(s)) keys.add(s); };
// numbering of {n} restarts in every fragment; an all-placeholder fragment is skipped
function addFrag(parts) {
  let n = 0, out = '';
  for (const p of parts) out += typeof p === 'string' ? p : `{${n++}}`;
  add(out);
}
// one pass, so "&amp;lt;" becomes "&lt;" and is not decoded a second time
const ENT = { '&#39;': "'", '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
const decode = s => s.replace(/&(?:#39|quot|amp|lt|gt|nbsp);/g, e => ENT[e]);
// cut every open…close block (case-insensitive); an unclosed block runs to the end of the file
function cutBlocks(s, open, close) {
  const low = s.toLowerCase();
  let out = '', i = 0;
  for (;;) {
    const a = low.indexOf(open, i);
    if (a < 0) return out + s.slice(i);
    out += s.slice(i, a);
    const b = low.indexOf(close, a + open.length);
    if (b < 0) return out;
    i = b + close.length;
  }
}

// ---- 1. static markup (outside <script> and <style>) ----
// this only reads our own index.html to collect words for translation; nothing here is shown in a browser
const markup = cutBlocks(cutBlocks(cutBlocks(html, '<!--', '-->'), '<script', '</script'), '<style', '</style');
for (const m of markup.matchAll(ATTR)) add(decode(m[1]));
for (const m of markup.matchAll(/>([^<>]+)</g)) add(decode(m[1]));

// ---- 2. JavaScript: string literals and templates ----
const code = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');
const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
// an expression whose value is markup (an icon, a field, a list) splits text nodes just like a tag does
const HTMLISH_CALL = /^(svgI|fld|fields|opt|whereHtml|sec|updNewHtml|kb|helpHtml|chip|row|seg|radio|ico|icon)$/;
function htmlish(e) {
  if (!e) return false;
  if (e.type === 'Identifier') return /^(STAR|IC|h|html|H)$|Html$|HTML$/.test(e.name);
  if (e.type === 'CallExpression') {
    const c = e.callee;
    if (c.type === 'Identifier' && HTMLISH_CALL.test(c.name)) return true;
    if (c.type === 'MemberExpression' && c.property.name === 'join') return true;
    return false;
  }
  if (e.type === 'MemberExpression') return e.object.type === 'Identifier' && e.object.name === 'IC';
  if (e.type === 'TemplateLiteral') return e.quasis.some(q => /</.test(q.value.cooked || ''));
  if (e.type === 'ConditionalExpression') return htmlish(e.consequent) || htmlish(e.alternate);
  if (e.type === 'LogicalExpression' || e.type === 'BinaryExpression') return htmlish(e.left) || htmlish(e.right);
  if (e.type === 'Literal') return typeof e.value === 'string' && /</.test(e.value);
  return false;
}
// split a template (strings + placeholders) on tags; attribute values inside tags are fragments of their own
function splitMarkup(parts) {
  let frag = [];
  const flush = () => { if (frag.length) addFrag(frag); frag = []; };
  let inTag = false, tagBuf = [];
  const tagDone = () => {
    // attributes: rebuild the tag text with placeholders to find title="…" etc.
    const pieces = []; let n = 0; let s = '';
    for (const p of tagBuf) { if (typeof p === 'string') s += p; else { s += `\u0001${n++}\u0001`; } }
    for (const m of s.matchAll(ATTR)) {
      let k = 0; const v = decode(m[1]).replace(/\u0001\d+\u0001/g, () => `{${k++}}`);
      add(v);
    }
    tagBuf = [];
  };
  for (const p of parts) {
    if (typeof p !== 'string') { if (inTag) tagBuf.push(p); else if (p.html) flush(); else frag.push(p); continue; }
    let i = 0;
    while (i < p.length) {
      if (!inTag) {
        const j = p.indexOf('<', i);
        if (j < 0) { frag.push(decode(p.slice(i))); break; }
        frag.push(decode(p.slice(i, j))); flush(); inTag = true; i = j + 1;
      } else {
        const j = p.indexOf('>', i);
        if (j < 0) { tagBuf.push(p.slice(i)); break; }
        tagBuf.push(p.slice(i, j)); tagDone(); inTag = false; i = j + 1;
      }
    }
  }
  if (inTag) tagDone();
  flush();
}
function walk(node, parent) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'Literal' && typeof node.value === 'string' && CYR.test(node.value)) {
    if (/[<>]/.test(node.value)) splitMarkup([node.value]); else add(node.value);
  }
  // 'Папка: '+name+'…' is a template too
  if (node.type === 'BinaryExpression' && node.operator === '+' && !(parent?.type === 'BinaryExpression' && parent.operator === '+')) {
    const ops = [], flat = e => { if (e.type === 'BinaryExpression' && e.operator === '+') { flat(e.left); flat(e.right); } else ops.push(e); };
    flat(node);
    if (ops.some(e => e.type === 'Literal' && typeof e.value === 'string' && CYR.test(e.value)))
      splitMarkup(ops.map(e => e.type === 'Literal' && typeof e.value === 'string' ? e.value : { html: htmlish(e) }));
  }
  if (node.type === 'TemplateLiteral' && parent?.type !== 'TaggedTemplateExpression') {
    const parts = [];
    node.quasis.forEach((q, i) => { parts.push(q.value.cooked ?? q.value.raw); if (i < node.expressions.length) parts.push({ html: htmlish(node.expressions[i]) }); });
    if (parts.some(p => typeof p === 'string' && CYR.test(p))) splitMarkup(parts);
  }
  for (const k of Object.keys(node)) {
    if (k === 'parent') continue;
    const v = node[k];
    if (Array.isArray(v)) v.forEach(c => walk(c, node)); else if (v && typeof v.type === 'string') walk(v, node);
  }
}
walk(ast);
// pieces the page cuts out of a string at run time: R('→ / Пробіл / PgDn') puts every key into its own <kbd>
['Пробіл'].forEach(add);
// texts that only the Windows program shows (scripts/build-desktop.mjs puts them in)
['Завантажити інсталятор', 'нової версії немає' /* desktop/src-tauri/src/main.rs */].forEach(add);

// strings that are not interface text: code comments never get here; these are data, not words on screen
const NOT_UI = [/^\{0\}$/];
const list = [...keys].filter(k => !NOT_UI.some(r => r.test(k))).sort((a, b) => a.localeCompare(b, 'uk'));

function loadLang(l) {
  const f = join(ROOT, 'i18n', l + '.js');
  if (!existsSync(f)) return {};
  const ctx = { self: {} }; ctx.window = ctx.self; vm.createContext(ctx);
  vm.runInContext(readFileSync(f, 'utf8'), ctx);
  return ctx.self.PDFED_I18N?.[l] || {};
}
const arg = process.argv[2];
if (arg === '--check') {
  let bad = 0;
  for (const l of ['en', 'ru']) {
    const d = loadLang(l), miss = list.filter(k => typeof d[k] !== 'string');
    if (miss.length) { bad++; console.error(`i18n/${l}.js: ${miss.length} untranslated, e.g.:\n  ` + miss.slice(0, 15).join('\n  ')); }
    const ph = Object.entries(d).filter(([k, v]) => (k.match(/\{\d\}/g) || []).sort().join() !== (String(v).match(/\{\d\}/g) || []).sort().join());
    if (ph.length) { bad++; console.error(`i18n/${l}.js: placeholders differ in ${ph.length} entries, e.g. ${JSON.stringify(ph[0])}`); }
  }
  if (bad) process.exit(1);
  console.log(`i18n: ${list.length} interface strings translated into en and ru`);
} else if (arg === '--missing') {
  const d = loadLang(process.argv[3] || 'en');
  console.log(JSON.stringify(list.filter(k => typeof d[k] !== 'string'), null, 1));
} else console.log(JSON.stringify(list, null, 1));
