/* E-books (EPUB, FB2, Kindle MOBI/AZW/AZW3, DjVu) -> PDF. Runs in the same isolated frame as word/convert.js and uses its fonts and
   draw(). A book has no pages of its own: every chapter is laid out by the browser with the styles of the book, turned into a plain
   list of paragraphs, pictures and tables, and cut into A5 sheets between lines. DjVu is a scan: its pages stay as they are. */
'use strict';
const PAGE = { w: 559, h: 794, x: 57, top: 53, bottom: 66 }, TW = PAGE.w - 2 * PAGE.x, TH = PAGE.h - PAGE.top - PAGE.bottom, BASE = 14.67; // CSS pixels; 11 pt
const BOOK_PAGES = 6000;
Object.assign(kindOf, { tinos: 'tinos', arimo: 'arimo', cousine: 'cousine' });

/* ---------- 1. reading: every format gives { title, author, toc, chapters: [() => ({ doc, css })] } ---------- */
const sniff = b => b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0x47 && b[1] === 0x49 ? 'image/gif' : b[0] === 0x42 && b[1] === 0x4d ? 'image/bmp' : b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 ? 'image/webp' : '';
const picUrl = (bytes, type) => { const t = sniff(bytes) || type || '', u = URL.createObjectURL(new Blob([bytes], { type: t })); rawPics.set(u, { bytes, type: t }); return u; };
/* the declared encoding, also the old windows-1251 */
function decodeXml(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const enc = new TextDecoder('latin1').decode(b.subarray(0, 200)).match(/encoding\s*=\s*["']([\w-]+)/i)?.[1] || 'utf-8';
  try { return new TextDecoder(enc).decode(b); } catch { return new TextDecoder().decode(b); }
}
function parsePage(s) {
  const x = new DOMParser().parseFromString(s, 'application/xhtml+xml');
  return x.querySelector('parsererror') || !x.querySelector('body') ? new DOMParser().parseFromString(s, 'text/html') : x;
}
const tags = (e, n) => [...(e?.getElementsByTagNameNS('*', n) || [])];
const text = e => (e?.textContent || '').replace(/\s+/g, ' ').trim();
function resolve(base, href) {
  let h = href.split('#')[0].split('?')[0]; try { h = decodeURIComponent(h); } catch { }
  const out = []; for (const p of (h ? (h[0] === '/' ? h : base.replace(/[^/]*$/, '') + h) : base).split('/')) if (p === '..') out.pop(); else if (p && p !== '.') out.push(p);
  return out.join('/');
}

async function readEpub(zip) {
  const low = {}; zip.forEach(n => { low[n.toLowerCase()] = n; });
  const file = p => zip.file(p) || (low[p.toLowerCase()] ? zip.file(low[p.toLowerCase()]) : null), str = async p => { const f = file(p); return f ? decodeXml(await f.async('uint8array')) : null; };
  const enc = await str('META-INF/encryption.xml'); // fonts are often only «scrambled», that is not a protection of the text
  if (enc && tags(parse(enc), 'EncryptionMethod').some(e => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/i.test(e.getAttribute('Algorithm') || ''))) throw new Error('drm');
  const box = await str('META-INF/container.xml'), opfPath = box && tags(parse(box), 'rootfile')[0]?.getAttribute('full-path') || Object.values(low).find(n => /\.opf$/i.test(n)); if (!opfPath) throw new Error('damaged');
  const opf = parse(await str(opfPath) || ''), items = {}; for (const i of tags(opf, 'item')) items[i.getAttribute('id')] = { path: resolve(opfPath, i.getAttribute('href') || ''), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '' };
  const spine = tags(opf, 'itemref').map(r => items[r.getAttribute('idref')]).filter(i => i && file(i.path)), paths = spine.map(i => i.path), pics = new Map();
  if (!spine.length) throw new Error('damaged');
  const picture = async p => { if (!pics.has(p)) { const f = file(p); pics.set(p, f ? picUrl(await f.async('uint8array'), Object.values(items).find(i => i.path === p)?.type) : ''); } return pics.get(p); };
  const at = (base, href) => { const i = paths.indexOf(resolve(base, href)); return i < 0 ? null : [i, href.split('#')[1] ? decodeId(href.split('#')[1]) : '']; };
  let toc = []; const nav = Object.values(items).find(i => /\bnav\b/.test(i.props)), ncx = items[tags(opf, 'spine')[0]?.getAttribute('toc')] || Object.values(items).find(i => /dtbncx/.test(i.type));
  if (nav && file(nav.path)) {
    const d = parsePage(await str(nav.path)), list = ol => [...(ol?.children || [])].filter(e => e.localName === 'li').map(li => { const a = [...li.children].find(e => /^(a|span)$/.test(e.localName)); return { label: text(a), at: a?.getAttribute('href') ? at(nav.path, a.getAttribute('href')) : null, kids: list([...li.children].find(e => e.localName === 'ol')) }; });
    const navs = tags(d, 'nav'); toc = list(tags(navs.find(n => /toc/.test(n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || n.getAttribute('epub:type') || '')) || navs[0], 'ol')[0]);
  }
  if (!toc.length && ncx && file(ncx.path)) {
    const pts = e => [...(e?.children || [])].filter(c => c.localName === 'navPoint').map(c => ({ label: text(tags(c, 'text')[0]), at: at(ncx.path, tags(c, 'content')[0]?.getAttribute('src') || ''), kids: pts(c) }));
    toc = pts(tags(parse(await str(ncx.path)), 'navMap')[0]);
  }
  const chapter = i => async () => {
    if (/^image\//.test(i.type) && !/svg/.test(i.type)) return { doc: parsePage(`<html><body><img src="${await picture(i.path)}"/></body></html>`), css: [] };
    const doc = parsePage(await str(i.path)), css = [];
    for (const e of [...doc.querySelectorAll('link,style')]) {
      if (e.localName === 'style') css.push(e.textContent);
      else if (/stylesheet/i.test(e.getAttribute('rel') || '') && !/alternate/i.test(e.getAttribute('rel'))) {
        const p = resolve(i.path, e.getAttribute('href') || ''), s = await str(p) || '';
        for (const [, u] of s.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/g)) css.push(await str(resolve(p, u)) || '');
        css.push(s);
      }
    }
    for (const e of [...tags(doc, 'img'), ...tags(doc, 'image')]) {
      const h = e.getAttribute('src') || e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '', u = /^data:/.test(h) ? h : h && !/^[a-z]+:/i.test(h) ? await picture(resolve(i.path, h)) : '';
      e.removeAttribute('srcset'); e.setAttribute(e.localName === 'img' ? 'src' : 'href', u);
    }
    return { doc, css };
  };
  return { title: text(tags(opf, 'title')[0]), author: tags(opf, 'creator').map(text).join(', '), toc, chapters: spine.map(chapter), fixed: tags(opf, 'meta').some(m => m.getAttribute('property') === 'rendition:layout' && text(m) === 'pre-paginated') };
}
const decodeId = s => { try { return decodeURIComponent(s); } catch { return s; } };

const FB_CSS = `p{text-indent:1.5em;text-align:justify}h1,h2,h3,h4,h5,h6{text-align:center;margin:1.2em 0 .8em;line-height:1.25}h1{font-size:1.5em}h2{font-size:1.3em}h3,h4,h5,h6{font-size:1.12em}
.sub{text-align:center;font-weight:bold;text-indent:0;margin:.9em 0}.epi{margin:0 0 1em 32%;font-size:.92em}.epi p,.cite p{text-indent:0}.cite{margin:.8em 0 .8em 1.5em}.poem{margin:.9em 0 .9em 2em}.st{margin-bottom:.7em}.st p{text-indent:0;text-align:left}
.by{text-align:right!important;font-style:italic;text-indent:0;margin-bottom:.4em}.gap{height:1em}.pic{text-align:center;text-indent:0;margin:.6em 0}.name{font-size:2em}.who{text-align:center;text-indent:0;font-size:1.2em;margin-top:5em}code{font-family:monospace}td,th{border:.7px solid #666;padding:2px 5px;text-indent:0}`;
function readFb2(s) {
  const x = parse(s.replace(/^\ufeff/, '').replace(/^\s+/, '')), root = x.documentElement; if (root.localName !== 'FictionBook') throw new Error('not book');
  const kids = (e, ...n) => [...(e?.children || [])].filter(c => n.includes(c.localName)), pics = {}, esc = t => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const href = e => [...e.attributes].find(a => a.localName === 'href')?.value || '', ident = e => e.getAttribute('id') ? ` id="${esc(e.getAttribute('id'))}"` : '';
  for (const b of kids(root, 'binary')) { try { const t = atob(b.textContent.replace(/[^\w+/=]/g, '')), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); pics[b.getAttribute('id')] = picUrl(u, b.getAttribute('content-type')); } catch { } }
  const img = e => { const u = pics[href(e).replace(/^#/, '')]; return u ? `<img src="${u}">` : '<img alt="">'; };
  const T = { emphasis: 'i', strong: 'b', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code' };
  const inner = e => [...e.childNodes].map(n => n.nodeType === 3 || n.nodeType === 4 ? esc(n.data) : n.nodeType !== 1 ? '' : n.localName === 'image' ? img(n) : n.localName === 'a' ? (n.getAttribute('type') === 'note' && !tags(n, 'sup').length ? `<sup>${inner(n)}</sup>` : inner(n)) : T[n.localName] ? `<${T[n.localName]}>${inner(n)}</${T[n.localName]}>` : inner(n)).join('');
  const wrap = (t, e, c = '') => `<${t}${ident(e)}${c && ` class="${c}"`}>${inner(e)}</${t}>`;
  const head = (e, d, c = '') => `<h${Math.min(6, d)}${ident(e)}${c && ` class="${c}"`}>${kids(e, 'p', 'empty-line').map(p => p.localName === 'p' ? inner(p) : '').filter(Boolean).join('<br>')}</h${Math.min(6, d)}>`;
  const block = (e, d) => {
    const many = c => `<div${ident(e)} class="${c}">${[...e.children].map(q => block(q, d + 1)).join('')}</div>`;
    switch (e.localName) {
      case 'p': return wrap('p', e); case 'v': return wrap('p', e); case 'subtitle': return wrap('p', e, 'sub'); case 'text-author': return wrap('p', e, 'by'); case 'date': return wrap('p', e, 'by');
      case 'empty-line': return '<div class="gap">&nbsp;</div>'; case 'image': return `<p${ident(e)} class="pic">${img(e)}</p>`; case 'title': return head(e, d);
      case 'epigraph': return many('epi'); case 'cite': return many('cite'); case 'poem': return many('poem'); case 'stanza': return many('st'); case 'annotation': return many('cite');
      case 'table': return `<table${ident(e)}>${kids(e, 'tr').map(r => `<tr>${kids(r, 'td', 'th').map(c => `<${c.localName}${['colspan', 'rowspan'].map(a => +c.getAttribute(a) > 1 ? ` ${a}="${+c.getAttribute(a)}"` : '').join('')}>${inner(c)}</${c.localName}>`).join('')}</tr>`).join('')}</table>`;
      default: return many('');
    }
  };
  const chapters = [], toc = [], add = html => { const i = chapters.length; chapters.push(() => ({ doc: new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html'), css: [FB_CSS] })); return i; };
  const info = tags(root, 'title-info')[0], title = text(tags(info, 'book-title')[0]), author = kids(info, 'author').map(a => ['first-name', 'middle-name', 'last-name'].map(n => text(kids(a, n)[0])).filter(Boolean).join(' ') || text(kids(a, 'nickname')[0])).filter(Boolean).join(', ');
  for (const i of kids(kids(info, 'coverpage')[0], 'image')) if (pics[href(i).replace(/^#/, '')]) add(img(i));
  let lead = ''; // what stands before the first chapter of a part goes on its first page
  const section = (sec, d, list) => {
    const subs = kids(sec, 'section'), t = kids(sec, 'title')[0], item = { label: t ? kids(t, 'p').map(text).filter(Boolean).join('. ') : '', at: null, kids: [] }, own = [...sec.children].filter(e => e.localName !== 'section').map(e => block(e, d)).join('');
    lead += `<div${ident(sec)}></div>${own}`; if (item.label) list.push(item);
    if (subs.length) { item.at = [chapters.length, '']; for (const q of subs) section(q, d + 1, item.label ? item.kids : list); } else { item.at = [add(lead), '']; lead = ''; }
  };
  kids(root, 'body').forEach((b, i) => {
    const name = b.getAttribute('name') || '', secs = kids(b, 'section'), first = [...b.children].filter(e => e.localName !== 'section');
    if (i === 0) { lead = (author && !text(kids(b, 'title')[0]).toLowerCase().includes(author.split(' ').pop().toLowerCase()) ? `<p class="who">${esc(author)}</p>` : '') + (kids(b, 'title').length || !title ? '' : `<h1 class="name">${esc(title)}</h1>`) + first.map(e => block(e, 1)).join(''); if (lead) { add(lead); lead = ''; } }
    else if (first.length) lead = first.map(e => block(e, 1)).join('');
    if (/note|comment/i.test(name)) { // short notes follow one another
      const at = [chapters.length, ''];
      for (const q of secs) { const t = kids(q, 'title')[0], rest = [...q.children].filter(e => e !== t), f = rest[0]?.localName === 'p' ? rest.shift() : null; lead += `<div${ident(q)}><p><b>${t ? esc(text(t)) + ' ' : ''}</b>${f ? inner(f) : ''}</p>${rest.map(e => block(e, 3)).join('')}</div>`; }
      if (lead) { add(lead); lead = ''; toc.push({ label: text(kids(b, 'title')[0]) || 'Примітки', at, kids: [] }); }
    } else { for (const q of secs) section(q, 2, toc); if (lead) { add(lead); lead = ''; } }
  });
  if (!chapters.length) throw new Error('damaged');
  return { title, author, toc, chapters };
}

async function readKindle(buf) {
  let book; const lib = new Mobi.MOBI({ unzlib: async () => new Uint8Array() }); // embedded fonts are not used
  const head = new DataView(buf); if (new TextDecoder('latin1').decode(new Uint8Array(buf, 60, 8)) !== 'BOOKMOBI') throw new Error('not book');
  if (head.getUint16(head.getUint32(78) + 12)) throw new Error('drm');
  try { book = await lib.open(new Blob([buf])); } catch (e) { throw new Error('damaged: ' + e.message); }
  const pics = new Map(), local = async u => { if (!/^book-file:/.test(u || '')) return ''; if (!pics.has(u)) { const b = Mobi.files.get(u); pics.set(u, b ? picUrl(new Uint8Array(await b.arrayBuffer()), b.type) : ''); } return pics.get(u); };
  const used = book.sections.map((s, i) => ({ s, i })).filter(q => q.s.load), docs = new Map(), ncx = book.toc || [];
  const at = async href => { try { const r = await book.resolveHref(href), i = used.findIndex(q => q.i === r?.index); return i < 0 ? null : [i, r.anchor]; } catch { return null; } };
  const list = async l => { const out = []; for (const t of l || []) out.push({ label: (t.label || '').trim(), at: await at(t.href), kids: await list(t.subitems) }); return out; };
  const chapters = used.map(({ s }) => async () => {
    const doc = parsePage(await Mobi.files.get(await s.load()).text()), css = ['blockquote{margin:0 0 0 1em}p{margin:0}'];
    for (const e of [...doc.querySelectorAll('link,style')]) if (e.localName === 'style') css.push(e.textContent); else { const f = Mobi.files.get(e.getAttribute('href')); if (f && /stylesheet/i.test(e.getAttribute('rel') || '')) css.push(await f.text()); }
    for (const e of [...tags(doc, 'img'), ...tags(doc, 'image')]) e.setAttribute(e.localName === 'img' ? 'src' : 'href', await local(e.getAttribute('src') || e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href')));
    return { doc, css };
  });
  const m = book.metadata || {}; let cover = null;
  try { const c = await book.getCover(); if (c) cover = picUrl(new Uint8Array(await c.arrayBuffer())); } catch { }
  return { title: m.title || '', author: [m.author || []].flat().join(', '), toc: await list(ncx), chapters, cover, fixed: book.rendition?.layout === 'pre-paginated' };
}

/* ---------- 2. a chapter as the browser shows it -> a plain list of blocks with their own styles ---------- */
const SANS = /sans|arial|helvetica|verdana|tahoma|calibri|segoe|roboto|gothic|trebuchet|futura|gill|open|lato|ubuntu|bookerly display/i, MONO = /mono|courier|consol|menlo|code/i;
const family = f => { for (const n of f.split(',')) { const k = n.toLowerCase(); if (MONO.test(k)) return 'cousine'; if (SANS.test(k)) return 'arimo'; if (/serif|times|georgia|garamond|palatino|cambria|charis|minion|bookerly/.test(k)) return 'tinos'; } return 'tinos'; };
const dark = c => { const m = c.match(/[\d.]+/g)?.map(Number); return !m || (m[0] * .3 + m[1] * .59 + m[2] * .11) > 150 || m[3] === 0 ? '#000' : c; }; // the colour behind the text is not kept, so pale letters turn black
const BLOCK = /^(block|list-item|flex|grid|flow-root|table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|table-caption|inline-table)$/;
const INLINE = [['fontWeight', 'font-weight'], ['fontStyle', 'font-style'], ['textTransform', 'text-transform'], ['fontVariantCaps', 'font-variant-caps'], ['letterSpacing', 'letter-spacing']];

function chapterBox(page) {
  const box = document.createElement('div'); box.style.cssText = `position:absolute;left:0;top:0;width:${TW}px;opacity:0`; document.body.append(box);
  const root = box.attachShadow({ mode: 'open' }), css = t => { const s = document.createElement('style'); s.textContent = t; root.append(s); };
  css(`html{display:block;font:${BASE}px/1.35 tinos,serif;color:#000}body{display:block;margin:0}a{color:inherit;text-decoration:none}`);
  for (const c of page.css) css(c.replace(/@import[^;]+;|@charset[^;]+;/g, '').replace(/url\([^)]*\)/gi, 'none'));
  css(`*{float:none!important;position:static!important;columns:auto!important;writing-mode:horizontal-tb!important;transform:none!important;hyphens:manual!important;content-visibility:visible!important}*:not(img):not(svg){max-height:none!important;overflow:visible!important}img{max-width:100%!important;max-height:${TH - 24}px!important}html,body{height:auto!important}rt,rp,script,style,title,head,template,audio,video,iframe,object,embed,form>input,button,select{display:none!important}`);
  const src = page.doc; for (const e of src.querySelectorAll('script,style,link,iframe,object,embed,audio,video,base,meta')) e.remove();
  const html = document.createElement('html'), body = document.importNode(src.querySelector('body') || src.documentElement, true);
  for (const a of src.documentElement.attributes) if (/^(class|lang|dir|style)$/.test(a.name)) html.setAttribute(a.name, a.value);
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); for (let n; n = w.nextNode();) if (n.data.includes('\u00ad')) n.data = n.data.replaceAll('\u00ad', ''); // «soft» hyphens show up only at the end of a line
  html.append(body); root.append(html); return { box, body };
}
/* drawings: a cover in <svg><image> becomes the picture itself, the others are drawn by the browser */
async function pictures(body, warn) {
  for (const s of body.querySelectorAll('svg')) {
    const im = s.querySelectorAll('image'), i = document.createElement('img');
    if (im.length === 1 && !s.querySelector('path,text,rect,circle,polygon')) i.src = im[0].getAttribute('href') || '';
    else { const r = s.getBoundingClientRect(), c = s.cloneNode(true); if (im.length) warn.add('pictures'); c.setAttribute('xmlns', SVG); c.setAttribute('width', r.width || 300); c.setAttribute('height', r.height || 150); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c)); i.style.width = (r.width || 300) + 'px'; }
    s.replaceWith(i);
  }
  const all = [...body.querySelectorAll('img')]; await Promise.all(all.map(i => i.getAttribute('src') ? i.decode().catch(() => { }) : 0));
  for (const i of all) {
    if (!i.naturalWidth) { warn.add('pictures'); i.remove(); continue; }
    const r = i.getBoundingClientRect(), s = r.width > 1 && r.height > 1 ? Math.min(r.width / i.naturalWidth, r.height / i.naturalHeight) : 1, k = Math.min(s, TW / i.naturalWidth, (TH - 24) / i.naturalHeight); i.dataset.w = i.naturalWidth * k; i.dataset.h = i.naturalHeight * k;
  }
}
/* k: how much the letters of the book must grow or shrink to be 11 pt */
function flatten(body, k, ids, warn) {
  const O = body.getBoundingClientRect(), B0 = getComputedStyle(body), L0 = O.left + parseFloat(B0.paddingLeft), R0 = O.right - parseFloat(B0.paddingRight), st = new Map(), cs = e => { let c = st.get(e); if (!c) st.set(e, c = getComputedStyle(e)); return c; };
  const deep = new Map(), hasBlock = e => { let r = deep.get(e); if (r === undefined) deep.set(e, r = [...e.children].some(c => cs(c).display !== 'none' && (BLOCK.test(cs(c).display) || hasBlock(c)))); return r; };
  const own = c => `font-family:${family(c.fontFamily)};font-size:${Math.max(8, parseFloat(c.fontSize) * k)}px;color:${dark(c.color)}`;
  const mark = (e, n) => { const i = e.id || e.getAttribute('name'); if (i && !ids.has(i)) ids.set(i, n); if (!ids.has(e)) ids.set(e, n); };
  const inline = (n, up, n0) => {
    if (n.nodeType === 3) return document.createTextNode(n.data); if (n.nodeType !== 1) return null;
    const c = cs(n); mark(n, n0); if (c.display === 'none' || c.visibility === 'hidden') return null;
    if (n.localName === 'br') return document.createElement('br');
    if (n.localName === 'img') { const i = document.createElement('img'); i.src = n.src; i.style.cssText = `width:${n.dataset.w}px;height:${n.dataset.h}px;vertical-align:${n.dataset.h > 40 ? 'bottom' : 'middle'}`; return i; }
    if (n.namespaceURI !== XHTML) { warn.add('math'); return document.importNode(n, true); }
    const p = cs(up), s = document.createElement('span'); let t = '';
    if (c.fontSize !== p.fontSize || c.fontFamily !== p.fontFamily || c.color !== p.color) t += own(c) + ';';
    if (parseFloat(c.fontSize) > parseFloat(p.fontSize) * 1.6) t += `font-size:${parseFloat(p.fontSize) * k * 1.6}px;`; // a dropped capital stands in the line
    for (const [a, b] of INLINE) if (c[a] !== p[a]) t += `${b}:${c[a]};`;
    if (/super|sub/.test(c.verticalAlign)) t += `vertical-align:${c.verticalAlign};line-height:0;`;
    if (c.textDecorationLine !== 'none') t += `text-decoration:${c.textDecorationLine};`;
    const kids = [...n.childNodes].map(q => inline(q, n, n0)).filter(Boolean); if (n.localName === 'q') { kids.unshift('«'); kids.push('»'); s.dataset.q = 1; }
    if (!t && !s.dataset.q) { const f = document.createDocumentFragment(); f.append(...kids); return f; }
    s.style.cssText = t; s.append(...kids); return s;
  };
  const flow = (el, out, cell) => { // cell: in a table, the number of the table + 1
    const now = () => cell ? cell - 1 : out.length;
    let prev = null, brk = false, item = null; const C = cell ? el.getBoundingClientRect() : null, l0 = cell ? C.left + parseFloat(cs(el).paddingLeft) : L0, r0 = cell ? C.right - parseFloat(cs(el).paddingRight) : R0;
    const emit = (e, nodes, r) => { // r: the box of the text
      const p = document.createElement('p'), c = cs(e), W = r0 - l0; p.append(...nodes.map(n => inline(n, e, now())).filter(Boolean));
      if (!/\S/.test(p.textContent) && !p.querySelector('img,math')) { if (!r.height || !p.textContent && !p.firstChild) return; }
      let l = Math.max(0, r.left - l0) * k, q = Math.max(0, r0 - r.right) * k; if (W * k - l - q < W * .4) { l *= .4; q *= .4; }
      const gap = prev === null ? 0 : Math.min(Math.max(0, r.top - prev) * k, TH * .4), fs = Math.max(8, parseFloat(c.fontSize) * k), lh = Math.max(1.1, parseFloat(c.lineHeight) / parseFloat(c.fontSize) || 1.35);
      let t = `margin:${gap}px ${q}px 0 ${l}px;${own(c)};line-height:${Math.min(2.2, lh)};text-align:${/center|right|justify|end/.test(c.textAlign) ? c.textAlign.replace('-webkit-', '').replace('-moz-', '') : 'left'};text-indent:${/%/.test(c.textIndent) ? c.textIndent : parseFloat(c.textIndent) * k + 'px'}`;
      for (const [a, b] of INLINE) if (!/^(normal|none)$/.test(c[a])) t += `;${b}:${c[a]}`;
      if (/^(pre|break-spaces)/.test(c.whiteSpace)) t += ';white-space:pre-wrap;text-align:left';
      if (c.direction === 'rtl') t += ';direction:rtl';
      p.style.cssText = t; if (c.textDecorationLine !== 'none') p.style.textDecoration = c.textDecorationLine;
      if (/^H[1-6]$/.test(e.tagName) || /avoid/.test(c.breakAfter)) p.dataset.keep = 1; if (brk) { p.dataset.brk = 1; brk = false; }
      if (item) { const m = document.createElement('span'); m.dataset.marker = 1; m.textContent = item; m.style.cssText = `display:inline-block;width:1.7em;margin-left:-1.7em;text-indent:0;text-align:left`; if (l < fs * 1.7) p.style.marginLeft = fs * 1.7 + 'px'; p.style.textIndent = '0'; p.prepend(m); item = null; }
      prev = r.bottom; out.push(p);
    };
    const inner = e => { const r = e.getBoundingClientRect(), c = cs(e), n = a => parseFloat(c[a]) || 0; return { left: r.left + n('paddingLeft') + n('borderLeftWidth'), right: r.right - n('paddingRight') - n('borderRightWidth'), top: r.top + n('paddingTop') + n('borderTopWidth'), bottom: r.bottom - n('paddingBottom') - n('borderBottomWidth'), height: r.height }; };
    const walk = e => {
      const c = cs(e); mark(e, now()); if (c.display === 'none' || c.visibility === 'hidden') return;
      if (/page|always|left|right|recto|verso/.test(c.breakBefore)) brk = true;
      if (e.tagName === 'HR') { const r = e.getBoundingClientRect(), p = document.createElement('p'); p.style.cssText = `margin:${Math.max(6, (r.top - (prev ?? r.top)) * k)}px 30% 8px;border-top:.8px solid #555;height:1px`; out.push(p); prev = r.bottom; return; }
      if (e.tagName === 'TABLE' && !cell) { const t = table(e, out.length + 1); if (t) { t.style.marginTop = (prev === null ? 0 : Math.max(0, e.getBoundingClientRect().top - prev) * k) + 'px'; if (brk) { t.dataset.brk = 1; brk = false; } out.push(t); prev = e.getBoundingClientRect().bottom; } return; }
      if (c.display === 'list-item' && c.listStyleType !== 'none') item = bullet(e, c);
      if (!hasBlock(e)) emit(e, [...e.childNodes], inner(e));
      else {
        let run = []; const flush = () => { if (run.some(n => n.nodeType === 1 || /\S/.test(n.data))) { const g = document.createRange(); g.setStartBefore(run[0]); g.setEndAfter(run[run.length - 1]); const r = g.getBoundingClientRect(), b = inner(e); emit(e, run, { left: b.left, right: b.right, top: r.top, bottom: r.bottom, height: r.height }); } run = []; };
        for (const n of e.childNodes) if (n.nodeType === 1 && cs(n).display !== 'none' && (BLOCK.test(cs(n).display) || hasBlock(n))) { flush(); walk(n); } else if (n.nodeType === 1 || n.nodeType === 3) run.push(n);
        flush();
      }
      if (/page|always|left|right/.test(c.breakAfter)) brk = true;
    };
    walk(el); return out;
  };
  const bullet = (e, c) => {
    const t = c.listStyleType, ol = e.parentElement; if (/^(disc|circle|square)$/.test(t)) return { disc: '•', circle: '○', square: '▪' }[t];
    const li = [...ol.children].filter(q => q.localName === 'li'); let n = +(ol.getAttribute('start') || 1) - 1; for (const q of li) { n = q.getAttribute('value') ? +q.getAttribute('value') : n + 1; if (q === e) break; }
    const [a, b] = t.split('-'); return format(n, /roman/.test(t) ? a + 'Roman' : /alpha|latin/.test(t) ? a + 'Letter' : 'decimal') + '.';
  };
  const table = (e, at) => {
    const t = document.createElement('table'); t.style.cssText = `border-collapse:collapse;${own(cs(e))};line-height:1.25`;
    const cap = [...e.children].find(c => c.localName === 'caption'); if (cap) { const r = t.insertRow(), d = r.insertCell(); d.colSpan = 99; d.append(...flow(cap, [], at)); d.style.cssText = 'padding:0 0 4px;text-align:center'; }
    for (const r of e.rows) {
      const q = t.insertRow(); if (r.parentElement.localName === 'thead') q.dataset.th = 1;
      for (const c of r.cells) {
        const d = q.insertCell(), s = cs(c); d.colSpan = c.colSpan; d.rowSpan = c.rowSpan; d.append(...flow(c, [], at));
        let x = `padding:${Math.min(6, parseFloat(s.paddingTop) || 0)}px ${Math.min(8, Math.max(2, parseFloat(s.paddingLeft) || 0))}px;vertical-align:${/middle|bottom/.exec(s.verticalAlign)?.[0] || 'top'}`;
        for (const b of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(s[`border${b}Width`]) && !/none|hidden/.test(s[`border${b}Style`])) x += `;border-${b.toLowerCase()}:.8px solid #555`;
        d.style.cssText = x;
      }
    }
    if (cap && t.rows[1]) t.rows[0].cells[0].colSpan = [...t.rows[1].cells].reduce((a, c) => a + c.colSpan, 0);
    return t.rows.length ? t : null;
  };
  return flow(body, []);
}
/* letters of the chapter that must reach the PDF, counted apart from flatten() */
function countLetters(body) {
  let n = 0; const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), seen = new Map(), hidden = e => { if (e === body) return false; let r = seen.get(e); if (r === undefined) { const c = getComputedStyle(e); seen.set(e, r = c.display === 'none' || c.visibility === 'hidden' || hidden(e.parentElement)); } return r; };
  for (let t; t = w.nextNode();) if (!hidden(t.parentElement) && t.parentElement.namespaceURI === XHTML) n += t.data.replace(/\s/g, '').length; return n;
}

/* ---------- 3. sheets: first all places of the breaks are found, then the blocks move; nothing is laid out twice ---------- */
function lines(p) {
  const out = [], g = document.createRange(), w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  for (let n; n = w.nextNode();) for (const m of n.data.matchAll(/\S+/g)) {
    g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const R = [...g.getClientRects()].filter(r => r.height); if (!R.length) continue;
    const put = (r, i) => { const l = out[out.length - 1]; if (!l || r.top > l.b - 3) out.push({ t: r.top, b: r.bottom, n, i }); else { l.b = Math.max(l.b, r.bottom); l.t = Math.min(l.t, r.top); } };
    if (R.length === 1) put(R[0], m.index); else for (let i = m.index; i < m.index + m[0].length; i++) { g.setStart(n, i); g.setEnd(n, i + 1); const r = g.getBoundingClientRect(); if (r.height) put(r, i); }
  }
  return out;
}
function newSheet(host) {
  const s = document.createElement('section'), a = document.createElement('article'); s.style.cssText = `position:relative;width:${PAGE.w}px;min-height:${PAGE.h}px;height:${PAGE.h}px;overflow:hidden;contain:strict;background:#fff`; a.style.cssText = `position:absolute;left:${PAGE.x}px;top:${PAGE.top}px;width:${TW}px`; s.append(a); host.append(s); return a;
}
function sheets(host, blocks) {
  const flat = document.createElement('article'); flat.style.cssText = `position:absolute;left:0;top:0;width:${TW}px;visibility:hidden`; flat.append(...blocks); host.append(flat);
  for (const t of flat.querySelectorAll(':scope>table')) if (t.offsetWidth > TW + 1) { t.style.fontSize = '10.5px'; for (const e of t.querySelectorAll('p,span')) if (parseFloat(e.style.fontSize) > 10.5) e.style.fontSize = '10.5px'; if (t.offsetWidth > TW + 1) { t.style.tableLayout = 'fixed'; t.style.width = TW + 'px'; } }
  // a row taller than a sheet cannot be split here: such a table (usually only a frame for the text) becomes plain paragraphs
  let B = []; for (const e of [...flat.children]) if (e.tagName === 'TABLE' && [...e.rows].some(r => r.offsetHeight > TH)) { const ps = [...e.querySelectorAll('p')]; e.replaceWith(...ps); B.push(...ps); } else B.push(e);
  const box = B.map(e => e.getBoundingClientRect()), pages = [[]], cuts = B.map(() => []), O = flat.getBoundingClientRect().top; let top = O, page = pages[0];
  const next = y => { pages.push(page = []); top = y; };
  for (let i = 0; i < B.length; i++) {
    const e = B[i], r = box[i]; if (e.dataset.brk && page.length) next(r.top); if (!page.length) top = r.top;
    if (r.bottom <= top + TH + 1) { page.push([i, 0]); continue; }
    const table = e.tagName === 'TABLE', big = !table && e.querySelector('img') && r.height <= TH, L = table ? [...e.rows].map(q => { const b = q.getBoundingClientRect(); return { t: b.top, b: b.bottom, span: [...q.cells].some(c => c.rowSpan > 1) }; }) : big ? [] : lines(e);
    let from = 0, part = 0; // from: the first line on this sheet
    for (; ;) {
      let n = L.findIndex((l, q) => q >= from && l.b > top + TH + 1); if (n < 0) { if (L.length || page.length === 0) { page.push([i, part]); break; } n = 0; }
      if (table) { if (n > 0 && L[n - 1].span) { let q = n; while (q > from && L[q - 1].span) q--; if (q > from) n = q; } }
      else { if (L.length - n < 2 && n - from > 2) n = L.length - 2; if (n - from < 2 && page.length) n = from; }
      if (n <= from && page.length && part === 0) { // the whole block goes to the next sheet, together with the heading above it
        const back = []; while (page.length > 1 && B[page[page.length - 1][0]].dataset.keep && !page[page.length - 1][1]) back.unshift(page.pop());
        if (back.length) { next(box[back[0][0]].top); page.push(...back); } else next(r.top);
        if (r.bottom <= top + TH + 1) { page.push([i, 0]); break; } if (!L.length) { page.push([i, 0]); break; } continue;
      }
      if (n <= from) n = from + 1; if (n >= L.length) { page.push([i, part]); break; }
      page.push([i, part++]); cuts[i].push(L[n]); L[n].at = n; from = n; next(L[n].t);
    }
    if (pages.length > BOOK_PAGES) throw new Error('too long');
  }
  // from the end: the places of the earlier breaks stay right
  const parts = B.map((e, i) => {
    const out = []; if (e.tagName === 'TABLE' && cuts[i].length) freeze(e); const rows = e.tagName === 'TABLE' ? [...e.rows] : null;
    for (const c of cuts[i].reverse()) if (rows) { const t = e.cloneNode(false), g = e.querySelector(':scope>colgroup'), b = document.createElement('tbody'); if (g) t.append(g.cloneNode(true)); t.style.marginTop = '0'; if (rows[0].dataset.th) { const h = rows[0].cloneNode(true); h.dataset.repeat = 1; b.append(h); } b.append(...rows.splice(c.at)); t.append(b); out.unshift(t); } else out.unshift(splitP(e, c));
    return [e, ...out];
  });
  const where = B.map(() => null);
  for (const p of pages) if (p.length) { const a = newSheet(host); p.forEach(([i, k], q) => { const e = parts[i][k]; if (!q) e.style.marginTop = '0'; where[i] ??= a.parentElement; a.append(e); }); }
  flat.remove(); return new Map(B.map((e, i) => [e, where[i]]));
}
/* a picture that is a whole chapter (the cover) takes the whole sheet */
function coverSheet(host, img) {
  const a = newSheet(host), k = Math.min(PAGE.w / img.naturalWidth, PAGE.h / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k; a.style.cssText = 'position:absolute;left:0;top:0'; a.parentElement.dataset.cover = 1;
  const i = document.createElement('img'); i.src = img.src; i.style.cssText = `position:absolute;left:${(PAGE.w - w) / 2}px;top:${(PAGE.h - h) / 2}px;width:${w}px;height:${h}px`; a.append(i); return a.parentElement;
}

/* ---------- 4. the contents of the book become the bookmarks of the PDF ---------- */
function outline(pdf, items) {
  const { PDFName: N, PDFHexString, PDFNumber } = PDFLib, ctx = pdf.context, count = l => l.reduce((s, i) => s + 1 + count(i.kids), 0);
  const level = (list, parent) => {
    const refs = list.map(() => ctx.nextRef());
    list.forEach((it, i) => {
      const d = ctx.obj({ Title: PDFHexString.fromText(it.label), Parent: parent, Dest: [pdf.getPage(it.page).ref, 'XYZ', null, null, null] });
      if (i) d.set(N.of('Prev'), refs[i - 1]); if (i < list.length - 1) d.set(N.of('Next'), refs[i + 1]);
      if (it.kids.length) { const [a, b] = level(it.kids, refs[i]); d.set(N.of('First'), a); d.set(N.of('Last'), b); d.set(N.of('Count'), PDFNumber.of(-count(it.kids))); }
      ctx.assign(refs[i], d);
    });
    return [refs[0], refs[refs.length - 1]];
  };
  if (!items.length) return; const root = ctx.nextRef(), [a, b] = level(items, root); ctx.assign(root, ctx.obj({ Type: 'Outlines', First: a, Last: b, Count: items.length })); pdf.catalog.set(N.of('Outlines'), root);
}

async function bookToPdf(book, face, step, size) {
  const warn = new Set(); if (book.fixed) warn.add('layout');
  for (const [k, b, i] of ['tinos', 'arimo', 'cousine'].flatMap(k => [[k, 0, 0], [k, 1, 0], [k, 0, 1], [k, 1, 1]])) { const f = new FontFace(k, (await face(k, b, i)).slice(0), { weight: b ? '700' : '400', style: i ? 'italic' : 'normal' }); await f.load(); document.fonts.add(f); }
  document.documentElement.style.fontSize = BASE + 'px';
  // geometricPrecision: Linux otherwise rounds letter widths to whole pixels, and in the PDF the words come too close
  const css = document.createElement('style'); css.textContent = 'body{margin:0;background:#fff;font-kerning:none;font-variant-ligatures:none;text-rendering:geometricPrecision}.book p{margin:0;overflow-wrap:anywhere}.book td p{overflow-wrap:break-word}'; document.head.append(css);
  const host = document.createElement('div'); host.className = 'book'; host.style.cssText = 'position:absolute;left:0;top:0'; document.body.append(host);
  let expected = 0, scale = 0, coverDone = false; const places = [];
  if (book.cover) { const i = new Image(); i.src = book.cover; await i.decode().catch(() => { }); if (i.naturalWidth) { coverSheet(host, i); coverDone = true; } }
  const N = book.chapters.length, open = async n => { const c = chapterBox(await book.chapters[n]()); await pictures(c.body, warn); return c; };
  // the usual size of the letters is taken from the longest of the first chapters
  let best = null; for (let n = 0, sum = 0; n < N && n < 12 && sum < 40000; n++) { const { box, body } = await open(n), by = new Map(), w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); let all = 0; for (let t; t = w.nextNode();) { const l = t.data.trim().length; if (!l) continue; const s = parseFloat(getComputedStyle(t.parentElement).fontSize); by.set(s, (by.get(s) || 0) + l); all += l; } sum += all; if (all > (best?.all || 0)) best = { all, size: [...by].sort((a, b) => b[1] - a[1])[0][0] }; box.remove(); }
  scale = best && (best.size < 13.4 || best.size > 16.2) ? BASE / best.size : 1; scale *= size; // the reader's own letter size (A−, A+)
  for (let n = 0; n < N; n++) {
    step('pages', host.childElementCount); if (n % 4 === 0) await new Promise(r => setTimeout(r));
    const { box, body } = await open(n), ids = new Map(), only = body.querySelectorAll('img'), letters = countLetters(body);
    if (!letters && only.length === 1 && only[0].naturalHeight > 200) { places[n] = { first: coverDone && n === 0 ? host.firstElementChild : coverSheet(host, only[0]) }; box.remove(); continue; }
    const blocks = flatten(body, scale, ids, warn); expected += letters;
    if (blocks.length) { const from = host.lastElementChild, at = sheets(host, blocks), first = from ? from.nextElementSibling : host.firstElementChild; places[n] = { first, body, find: a => { const e = typeof a === 'function' ? a(body) : a, i = ids.get(e); if (i === undefined) return first; for (let q = i; q < blocks.length; q++) { const s = at.get(blocks[q]); if (s) return s; } return first; } }; }
    box.remove(); if (host.childElementCount > BOOK_PAGES) throw new Error('too long');
  }
  const S = [...host.children]; if (!S.length) throw new Error('damaged');
  S.forEach((s, i) => { if (s.dataset.cover) return; const f = document.createElement('div'); f.textContent = i + 1; f.style.cssText = `position:absolute;left:0;right:0;bottom:30px;text-align:center;font:12px/1.2 tinos`; s.append(f); if (s.firstChild.offsetHeight > TH + 24) warn.add('cut'); });
  const order = new Map(S.map((s, i) => [s, i])), map = l => l.flatMap(t => { const kids = map(t.kids); let c = null; if (t.at) for (let q = t.at[0]; q < N && !c; q++) c = places[q] && { p: places[q], same: q === t.at[0] }; const s = c && (c.same && t.at[1] && c.p.find ? c.p.find(t.at[1]) : c.p.first), page = s ? order.get(s) : kids[0]?.page; return !t.label || page === undefined ? kids : [{ label: t.label.slice(0, 200), page, kids }]; });
  const marks = map(book.toc);
  const out = await draw(host, face, warn, (n, of) => step('draw', n, of), pdf => { outline(pdf, marks); if (book.title) pdf.setTitle(book.title); if (book.author) pdf.setAuthor(book.author); });
  if (out.letters < expected) warn.add('text'); return { ...out, expected, warn: [...warn] };
}

/* ---------- 5. DjVu: every page is a picture, with the recognised text (if there is any) invisible over it ---------- */
async function djvuToPdf(buf, wasm, face, step) {
  Djvu.initSync({ module: wasm }); let doc; try { doc = Djvu.WasmDocument.from_bytes(new Uint8Array(buf)); } catch (e) { throw new Error('damaged: ' + e); }
  const { PDFDocument, PDFName, PDFRawStream, pushGraphicsState: push, popGraphicsState: pop, setTextRenderingMode: mode } = PDFLib, pdf = await PDFDocument.create(), warn = new Set(), N = doc.page_count(), ctx = pdf.context; pdf.registerFontkit(fontkit);
  if (N > BOOK_PAGES) throw new Error('too long'); let F = null, has = null, letters = 0;
  for (let n = 0; n < N; n++) {
    step('draw', n + 1, N); if (n % 2 === 0) await new Promise(r => setTimeout(r));
    let p, W, H; try { p = doc.page(n); } catch { warn.add('pages'); pdf.addPage([595, 842]); continue; }
    const own = p.dpi() || 300, wp = p.width_at(own) / own * 72, hp = p.height_at(own) / own * 72, page = pdf.addPage([wp, hp]);
    try {
      let dpi = Math.min(own, 600); const big = Math.sqrt(4e7 / (p.width_at(dpi) * p.height_at(dpi))); if (big < 1) dpi = Math.floor(dpi * big);
      let px = new ImageData(new Uint8ClampedArray(p.render(dpi)), p.width_at(dpi), p.height_at(dpi)), bits = bwBits(px), im; W = px.width; H = px.height;
      if (bits) im = ctx.register(PDFRawStream.of(ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: W, Rows: H } }), ccittG4(bits, W, H)));
      else {
        const k = Math.min(1, 200 / dpi), a = document.createElement('canvas'), c = document.createElement('canvas'); a.width = W; a.height = H; a.getContext('2d').putImageData(px, 0, 0); c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, c.width, c.height); const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .82)); im = (await pdf.embedJpg(await b.arrayBuffer())).ref; a.width = c.width = 0;
      }
      px = bits = null; const name = page.node.newXObject('Im', im); page.pushOperators(push(), PDFLib.concatTransformationMatrix(wp, 0, 0, hp, 0, 0), PDFLib.drawObject(name), pop());
    } catch (e) { console.warn('djvu page', n + 1, e); warn.add('pages'); }
    let zones = null; try { zones = JSON.parse(p.text_zones_json(own) || 'null'); } catch { }
    if (zones) {
      if (!F) { const d = await face('tinos', 0, 0); fixSubset(d); F = await pdf.embedFont(d, { subset: true }); has = new Set(F.getCharacterSet()); }
      page.pushOperators(push(), mode(3));
      const u = 72 / own; for (const q of zones) { const z = { t: q.t, x: q.x * u, y: q.y * u, w: q.w * u, h: q.h * u }, s = [...z.t].filter(c => has.has(c.codePointAt(0))).join('').trim(); if (!s) continue; const w = F.widthOfTextAtSize(s, 1); if (!w || !(z.w > 0)) continue; const size = Math.max(1, Math.min(z.w / w, z.h * 1.5)); page.drawText(s, { x: z.x, y: hp - z.y - z.h * .8, size, font: F }); letters += s.length; }
      page.pushOperators(pop());
    }
    p.free();
  }
  doc.free(); return { bytes: await pdf.save(), pages: N, letters, expected: letters, warn: [...warn] };
}
async function convertBook(buf, load, step, size = 1) {
  const files = {}, face = (k, b, i) => files[k + b + i] ??= load(`${k}-${(b ? 'b' : '') + (i ? 'i' : '') || 'r'}.ttf`), b = new Uint8Array(buf), sig = new TextDecoder('latin1').decode(b.subarray(0, 68));
  if (sig.startsWith('AT&TFORM')) return djvuToPdf(buf, await load('djvu.wasm'), face, step);
  let book;
  if (sig.startsWith('PK')) {
    let zip; try { zip = await JSZip.loadAsync(buf); } catch { throw new Error('damaged'); }
    let size = 0; zip.forEach((_, f) => { size += f._data?.uncompressedSize || 0; }); if (size > MAX_UNPACKED * 2) throw new Error('too big');
    const fb = Object.keys(zip.files).find(n => /\.fb2$/i.test(n)); book = fb ? readFb2(decodeXml(await zip.file(fb).async('uint8array'))) : await readEpub(zip);
  } else if (sig.slice(60) === 'BOOKMOBI') book = await readKindle(buf);
  else if (/^TPZ|^\xeaDRMION|^CONT/.test(sig)) throw new Error('drm'); // Topaz and KFX: only Kindle itself opens them
  else book = readFb2(decodeXml(b));
  return bookToPdf(book, face, step, size);
}
