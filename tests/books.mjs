// Small e-books made from scratch for the tests: real books are never committed.
const u8 = s => Buffer.from(s, 'utf8'), u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; }, u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
export const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CABzGMSjMAAGHOAf8GOAF6AAAAAElFTkSuQmCC';

/* files of an EPUB: the test packs them with the JSZip of the page */
export function epubFiles(chapters, { css = '', extra = {}, nav, encryption } = {}) {
  const page = b => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title><link rel="stylesheet" href="../css/a.css"/></head><body>${b}</body></html>`;
  return {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ...(encryption ? { 'META-INF/encryption.xml': `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${encryption}"/></enc:EncryptedData></encryption>` } : {}),
    'OPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Проба пера</dc:title><dc:creator>Олена Зразок</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="css" href="css/a.css" media-type="text/css"/><item id="p" href="img/%D1%84%D0%BE%D1%82%D0%BE.png" media-type="image/png"/>${chapters.map((_, i) => `<item id="c${i}" href="text/c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`,
    'OPS/nav.xhtml': page(`<nav epub:type="toc"><ol>${nav || chapters.map((_, i) => `<li><a href="text/c${i}.xhtml">Розділ ${i + 1}</a></li>`).join('')}</ol></nav>`),
    'OPS/css/a.css': css, ...Object.fromEntries(chapters.map((b, i) => [`OPS/text/c${i}.xhtml`, page(b)])), ...extra,
  };
}

/* PalmDB: the box of every Kindle book */
function palm(records) {
  const head = Buffer.alloc(78); head.write('Test', 0); head.write('BOOKMOBI', 60); head.writeUInt16BE(records.length, 76);
  let at = 78 + records.length * 8 + 2; const list = records.map((r, i) => { const b = Buffer.concat([u32(at), u32(i * 2)]); at += r.length; return b; });
  return Buffer.concat([head, ...list, Buffer.alloc(2), ...records]);
}
const split = b => { const out = []; for (let i = 0; i < b.length; i += 4096) out.push(b.subarray(i, i + 4096)); return out; };
/* PalmDOC packing, only with plain letters: enough to check that the text is really unpacked */
const pack = b => { const out = []; for (let i = 0; i < b.length; i += 8) { const p = b.subarray(i, i + 8); out.push(p.length, ...p); } return Buffer.from(out); };
function header({ version, texts, res, title, encryption = 0, set = {} }) {
  const exth = Buffer.concat([u32(100), u32(8 + u8('Олена Зразок').length), u8('Олена Зразок')]), pad = Buffer.alloc(3), t = u8(title), b = Buffer.alloc(16 + 264);
  b.writeUInt16BE(2, 0); b.writeUInt16BE(texts, 8); b.writeUInt16BE(4096, 10); b.writeUInt16BE(encryption, 12); b.write('MOBI', 16);
  const w = (o, n) => b.writeUInt32BE(n >>> 0, o); w(20, 264); w(24, 2); w(28, 65001); w(36, version); w(84, b.length + 12 + exth.length + 3); w(88, t.length); w(108, res); w(128, 0x40); w(240, 0); w(244, 0xffffffff);
  for (const o in set) w(+o, set[o]);
  return Buffer.concat([b, Buffer.from('EXTH'), u32(12 + exth.length), u32(1), exth, pad, t]);
}
/* an old MOBI: one HTML text; pictures by number, places by byte offset */
export function mobi(html, { encryption = 0 } = {}) {
  const T = split(u8(html)).map(pack); return palm([header({ version: 6, texts: T.length, res: T.length + 1, title: 'Стара книга', encryption }), ...T, Buffer.from(PNG, 'base64')]);
}
/* AZW3 (KF8): chapters are a «skeleton» with the text put in, the styles are a separate flow */
export function azw3(chapters, css) {
  const vl = n => { const o = [n & 127 | 128]; while (n >>= 7) o.unshift(n & 127); return Buffer.from(o); };
  const index = (tags, rows, words = []) => { // rows: [name, control byte, values]
    const tagx = Buffer.concat([Buffer.from('TAGX'), u32(12 + (tags.length + 1) * 4), u32(1), ...tags.map(t => Buffer.from([...t, 0])), Buffer.from([0, 0, 0, 1])]);
    const h = (n, idxt, cncx) => { const b = Buffer.alloc(192); b.write('INDX', 0); b.writeUInt32BE(192, 4); b.writeUInt32BE(idxt, 20); b.writeUInt32BE(n, 24); b.writeUInt32BE(65001, 28); b.writeUInt32BE(cncx, 52); return b; };
    let at = 192; const pos = [], body = rows.map(([name, c, v]) => { const b = Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([c]), ...v.map(vl)]); pos.push(u16(at)); at += b.length; return b; });
    return [Buffer.concat([h(1, 0, words.length ? 1 : 0), tagx]), Buffer.concat([h(rows.length, at, 0), ...body, Buffer.from('IDXT'), ...pos]), ...(words.length ? [Buffer.concat(words.map(w => Buffer.concat([vl(u8(w).length), u8(w)])))] : [])];
  };
  const place = words => { let o = 0; return words.map(w => { const p = o, n = u8(w).length; o += n + (n > 127 ? 2 : 1); return p; }); };
  const A = u8('<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" type="text/css" href="kindle:flow:0001?mime=text/css"/></head><body aid="0">'), Z = u8('</body></html>');
  let off = 0; const skel = [], frag = [], sel = chapters.map((_, i) => `P-//*[@aid='${i}']`), selAt = place(sel), body = chapters.map((c, i) => { const f = u8(c); skel.push([`SKEL${i}`, 3, [1, off, A.length + Z.length]]); frag.push([String(off + A.length).padStart(10, '0'), 15, [selAt[i], i, i, 0, f.length]]); off += A.length + Z.length + f.length; return Buffer.concat([A, Z, f]); });
  const flow = Buffer.concat(body), style = u8(css), T = split(Buffer.concat([flow, style])).map(pack), names = chapters.map((_, i) => `Глава ${i + 1}`), nameAt = place(names);
  const F = index([[2, 1, 1], [3, 1, 2], [4, 1, 4], [6, 2, 8]], frag, sel), S = index([[1, 1, 1], [6, 2, 2]], skel), N = index([[3, 1, 1], [4, 1, 2], [6, 2, 4]], names.map((_, i) => [String(i), 7, [nameAt[i], 0, i, 0]]), names);
  const fdst = Buffer.concat([Buffer.from('FDST'), u32(12), u32(2), u32(0), u32(flow.length), u32(flow.length), u32(flow.length + style.length)]), at = [T.length + 1]; at.push(at[0] + F.length); at.push(at[1] + S.length); at.push(at[2] + N.length); const res = at[3] + 1;
  return palm([header({ version: 8, texts: T.length, res, title: 'Нова книга', set: { 192: at[3], 196: 2, 244: at[2], 248: at[0], 252: at[1], 260: 0xffffffff } }), ...T, ...F, ...S, ...N, fdst, Buffer.from(PNG, 'base64')]);
}

/* DjVu, one page: a black rectangle (64..128, 20..60) on a sheet of 256×128 dots, and a hidden word over it */
export function djvu() {
  const W = 256, H = 128, chunk = (id, d) => Buffer.concat([Buffer.from(id), u32(d.length), d, d.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  let bits = ''; for (let y = 0; y < H; y++) bits += y < 20 || y > 60 ? '1' : y === 20 ? '001' + '11011' + '00110101' + '0000001111' + '0000110111' + '1' : y === 60 ? '0001' + '1' : '111';
  bits += '000000000001000000000001'; while (bits.length % 8) bits += '0'; const mmr = Buffer.concat([Buffer.from('MMR\0'), u16(W), u16(H), Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))]);
  const info = Buffer.concat([u16(W), u16(H), Buffer.from([24, 0, 72, 0, 22, 1])]), i24 = n => Buffer.from([n >> 16 & 255, n >> 8 & 255, n & 255]), s16 = n => u16(n + 0x8000);
  const page = n => {
    const t = u8(`Слово${n}`), zone = (k, kids) => Buffer.concat([Buffer.from([k]), s16(k === 1 ? 0 : 64), s16(k === 1 ? 0 : 68), s16(k === 1 ? W : 64), s16(k === 1 ? H : 40), s16(0), i24(t.length), i24(kids)]);
    return Buffer.concat([Buffer.from('DJVU'), chunk('INFO', info), chunk('Smmr', mmr), chunk('TXTa', Buffer.concat([i24(t.length), t, Buffer.from([1]), zone(1, 1), zone(6, 0)]))]);
  };
  return Buffer.concat([Buffer.from('AT&T'), chunk('FORM', page(1))]);
}
