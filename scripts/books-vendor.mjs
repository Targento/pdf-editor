// Fixed copies of the two e-book decoders, made into plain scripts for the isolated frame: node scripts/books-vendor.mjs
// The frame has no network, so it cannot import modules itself. npm run audit:libs reads the versions from the first line of each copy.
import { writeFile } from 'node:fs/promises';
const get = async u => { const r = await fetch('https://cdn.jsdelivr.net/npm/' + u); if (!r.ok) throw new Error(u + ' ' + r.status); return Buffer.from(await r.arrayBuffer()); };
const rep = (s, a, b) => { if (!s.includes(a)) throw new Error('not found: ' + a); return s.replace(a, () => b); };
const F = 'foliate-js@1.0.1', D = 'djvu-rs@0.46.0';

let m = (await get(F + '/mobi.js')).toString().replace(/\r\n/g, '\n').replace(/^export /gm, '');
await writeFile('books/mobi.js', `// https://cdn.jsdelivr.net/npm/${F}/mobi.js (MIT, books/mobi-LICENSE.txt), wrapped by scripts/books-vendor.mjs: do not edit
const Mobi = (() => {
// files of the book stay here instead of blob: addresses, which the frame could not read back
const files = new Map(), URL = { createObjectURL: b => { const u = 'book-file:' + files.size; files.set(u, b); return u; }, revokeObjectURL() { } };
${m}
return { MOBI, files };
})();
`);
await writeFile('books/mobi-LICENSE.txt', await get(F + '/LICENSE'));

let d = (await get(D + '/scalar/djvu_rs.js')).toString().replace(/\r\n/g, '\n').replace(/^export class /gm, 'class ');
d = rep(d, "module_or_path = new URL('djvu_rs_bg.wasm', import.meta.url);", "throw new Error('no wasm');");
d = rep(d, 'export { initSync, __wbg_init as default };', 'return { initSync, WasmDocument, WasmPixmap };');
await writeFile('books/djvu.js', `// https://cdn.jsdelivr.net/npm/${D}/scalar/djvu_rs.js (MIT, books/djvu-LICENSE.txt), wrapped by scripts/books-vendor.mjs: do not edit
const Djvu = (() => {
${d}
})();
`);
await writeFile('books/djvu.wasm', await get(D + '/scalar/djvu_rs_bg.wasm'));
await writeFile('books/djvu-LICENSE.txt', Buffer.concat([await get(D + '/LICENSE'), Buffer.from('\n\n'), await get(D + '/THIRD_PARTY_NOTICES')]));
console.log('books/: mobi.js, djvu.js, djvu.wasm');
