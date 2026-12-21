/* Word (.docx) -> PDF. Runs inside an isolated frame: no access to the editor, its storage or the network (see openWord in index.html).
   docx-preview lays the document out as HTML; this file adds what it leaves out (sheets, footnotes at the bottom of the page, page
   numbers, repeated table headings, list markers as text) and copies every word, line, fill and picture into a PDF as real text. */
'use strict';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const VML = 'urn:schemas-microsoft-com:vml';
const MAX_UNPACKED = 300e6, MAX_PAGES = 2000, PX = .75; // a CSS pixel is 0.75 pt
const P_MARK = '\u27e6P\u27e7', N_MARK = '\u27e6N\u27e7', TAG = 'pdfed-', FAR = 1e6;

/* ---------- fonts: free ones with the same letter widths (word/fonts), and their natural line height, Word's «single» ---------- */
const LH = { tinos: 1.149, arimo: 1.149, carlito: 1.2207, cousine: 1.1328, cambric: 1.1724 };
const SAME = { 'times new roman': 'tinos', times: 'tinos', arial: 'arimo', helvetica: 'arimo', calibri: 'carlito', 'calibri light': 'carlito', aptos: 'carlito', 'aptos display': 'carlito', 'courier new': 'cousine', courier: 'cousine', consolas: 'cousine', cambria: 'cambric', 'cambria math': 'cambric' };
const kindOf = {}; // font name -> one of LH, filled by readFonts()
const famName = cs => cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
const kind = name => kindOf[name.toLowerCase()] || SAME[name.toLowerCase()] || 'tinos';
const SYMBOL = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0d8': '➢', '\uf0fc': '✓', '\uf0fb': '✗', '\uf02d': '–', '\uf0a8': '□', '\uf06f': '□', '\uf0fe': '☑', '\uf0e0': '→', '\uf076': '❖' };

/* fontkit halves glyph offsets but does not pad glyphs to an even length: the letters after an odd one vanish */
function fixSubset(data) {
  const p = Object.getPrototypeOf(fontkit.create(new Uint8Array(data)).createSubset());
  if (p.fixed) return;
  p.fixed = 1; const old = p._addGlyph;
  p._addGlyph = function (g) {
    const r = old.call(this, g);
    if (this.offset & 1) { const b = this.glyf[this.glyf.length - 1], n = new b.constructor(b.length + 1); n.set(b); this.glyf[this.glyf.length - 1] = n; this.offset++; }
    return r;
  };
}

/* ---------- 1. the XML, before docx-preview reads it ---------- */
const all = (e, t, ns = W) => [...e.getElementsByTagNameNS(ns, t)];
const kid = (e, t) => [...(e?.children || [])].find(c => c.localName === t && c.namespaceURI === W);
const val = (e, a = 'val') => e?.getAttributeNS(W, a) ?? null;
const on = e => !!e && !/^(0|false|off)$/.test(val(e) || '');
const mk = (x, t, a = {}) => { const e = x.createElementNS(W, 'w:' + t); for (const k in a) e.setAttributeNS(W, 'w:' + k, a[k]); return e; };
const parse = s => { const x = new DOMParser().parseFromString(s, 'text/xml'); if (x.getElementsByTagName('parsererror').length) throw new Error('damaged'); return x; };

/* free space inside a text box: «left,top,right,bottom», what is missing is Word's usual 0.1 and 0.05 inch */
function inset(box) {
  const v = (box.getAttribute('inset') || '').split(',').map(t => t.trim()), one = (t, d) => { const m = /^(-?[\d.]+)(pt|mm|cm|in|px)?$/.exec(t || ''); return m ? m[1] + (m[2] || (m[1] === '0' ? 'pt' : 'px')) : d; };
  return [one(v[1], '3.6pt'), one(v[2], '7.2pt'), one(v[3], '3.6pt'), one(v[0], '7.2pt')].join(' ');
}
/* list numbers by Word's rules: lists made from the same «abstract» one go on counting together, so 4 is followed by 4.1 */
const roman = n => { let s = ''; for (const [v, t] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (n >= v) { s += t; n -= v; } return s; };
const letter = (n, abc) => n > 0 ? abc[(n - 1) % abc.length].repeat(Math.ceil(n / abc.length)) : '';
function format(n, t) {
  const s = /Roman$/.test(t) ? roman(n) : /Letter$/.test(t) ? letter(n, 'abcdefghijklmnopqrstuvwxyz') : /^russian/.test(t) ? letter(n, 'абвгдежзиклмнопрстуфхцчшщэюя') : t === 'none' ? '' : t === 'decimalZero' ? String(n).padStart(2, '0') : String(n);
  return /^upper|Upper$/.test(t) ? s.toUpperCase() : s;
}
function numbering(x, by, dflt) {
  const lists = {}, nums = {}, cnt = {}, used = new Set(); if (!x) return () => null;
  const level = e => ({ start: +(val(kid(e, 'start')) ?? 0), fmt: val(kid(e, 'numFmt')) || 'decimal', text: val(kid(e, 'lvlText')) || '', suff: val(kid(e, 'suff')) || 'tab', legal: on(kid(e, 'isLgl')), restart: val(kid(e, 'lvlRestart')), style: val(kid(e, 'pStyle')), pr: kid(e, 'rPr'), tabs: all(e, 'tab') });
  const levels = e => Object.fromEntries([...e.children].filter(c => c.localName === 'lvl').map(c => [val(c, 'ilvl'), level(c)]));
  for (const a of all(x, 'abstractNum')) lists[val(a, 'abstractNumId')] = { lv: levels(a), link: val(kid(a, 'numStyleLink')) };
  for (const n of all(x, 'num')) {
    const o = { abs: val(kid(n, 'abstractNumId')), start: {}, lv: {} };
    for (const q of all(n, 'lvlOverride')) { const l = val(q, 'ilvl'), st = val(kid(q, 'startOverride')), v = kid(q, 'lvl'); if (st !== null) o.start[l] = +st; if (v) o.lv[l] = level(v); }
    nums[val(n, 'numId')] = o;
  }
  for (const a of Object.values(lists)) if (a.link) { const id = val(kid(kid(kid(by[a.link], 'pPr'), 'numPr'), 'numId')); if (nums[id]) a.lv = lists[nums[id].abs]?.lv || a.lv; }
  const find = p => {
    const pr = kid(p, 'pPr'), own = kid(pr, 'numPr'), id = val(kid(own, 'numId')); let l = val(kid(own, 'ilvl')); if (id !== null) return [id, l ?? '0'];
    for (let s = val(kid(pr, 'pStyle')) || dflt, n = 0; by[s] && n < 10; s = val(kid(by[s], 'basedOn')), n++) {
      const q = kid(kid(by[s], 'pPr'), 'numPr'), sid = val(kid(q, 'numId')); if (sid === null) continue;
      const lv = lists[nums[sid]?.abs]?.lv || {}; l ??= val(kid(q, 'ilvl')) ?? Object.keys(lv).find(k => lv[k].style === s) ?? '0'; return [sid, l];
    }
    return null;
  };
  return p => {
    const f = find(p), n = f && nums[f[0]], a = n && lists[n.abs]; if (!a) return null;
    const l = +f[1], at = i => n.lv[i] || a.lv[i], L = at(l); if (!L) return null; const c = cnt[n.abs] ??= [];
    if (!used.has(f[0])) { used.add(f[0]); for (const k in n.start) { c[k] = undefined; for (let i = +k + 1; i < 9; i++) c[i] = undefined; } }
    const first = i => n.start[i] ?? at(i)?.start ?? 1;
    for (let i = 0; i < l; i++) c[i] ??= first(i);
    c[l] = c[l] === undefined ? first(l) : c[l] + 1; for (let i = l + 1; i < 9; i++) if (at(i)?.restart !== '0') c[i] = undefined;
    const text = L.fmt === 'bullet' ? L.text : L.text.replace(/%(\d)/g, (_, k) => { const q = at(k - 1); return q ? format(c[k - 1] ?? first(k - 1), L.legal ? 'decimal' : q.fmt) : ''; });
    const mark = kid(kid(p, 'pPr'), 'rPr'), flag = t => { const e = kid(L.pr, t) || kid(mark, t); return e ? on(e) : null; };
    return { text: text.replace(/[\uf000-\uf0ff]/g, q => SYMBOL[q] || '•').replace(/^o$/, L.fmt === 'bullet' ? '○' : 'o'), suff: L.suff, bold: flag('b'), italic: flag('i'), strike: flag('strike'), tabs: [...all(kid(p, 'pPr') || p, 'tab'), ...L.tabs].filter(t => val(t) !== 'clear' && val(t, 'pos') !== null).map(t => val(t, 'pos') / 15) };
  };
}

async function prepare(zip, warn) {
  const read = async f => zip.file(f) ? parse(await zip.file(f).async('string')) : null;
  const write = (f, x) => zip.file(f, new XMLSerializer().serializeToString(x));
  const anchors = [];
  const styles = await read('word/styles.xml'), by = {}; let dflt = null;
  if (styles) for (const e of all(styles, 'style')) { by[val(e, 'styleId')] = e; if (val(e, 'type') === 'paragraph' && /^(1|true)$/.test(val(e, 'default') || '')) dflt = val(e, 'styleId'); }
  const ofStyle = (id, t, n = 0) => { const e = by[id]; if (!e || n > 9) return false; const k = kid(kid(e, 'pPr'), t); return k ? on(k) : ofStyle(val(kid(e, 'basedOn')), t, n + 1); };
  const has = (p, t) => { const pr = kid(p, 'pPr'), k = kid(pr, t); return k ? on(k) : ofStyle(val(kid(pr, 'pStyle')) || dflt, t); };

  const common = x => {
    for (const e of all(x, 'noBreakHyphen')) { const t = mk(x, 't'); t.textContent = '\u2011'; e.replaceWith(t); } // docx-preview loses it
    for (const e of all(x, 'softHyphen')) e.remove();
    for (const e of all(x, 'ptab')) e.replaceWith(mk(x, 'tab'));
    // pictures placed freely (stamps, signatures): their place on the sheet is remembered here and restored after the layout
    for (const a of all(x, 'anchor', WP)) {
      const child = re => [...a.children].find(c => re.test(c.localName));
      const pos = k => {
        const e = child(new RegExp('^position' + k + '$')), g = t => [...(e?.children || [])].find(c => c.localName === t)?.textContent;
        return { e, rel: e?.getAttribute('relativeFrom') || 'page', align: g('align')?.trim(), off: (+g('posOffset') || 0) / 9525 };
      };
      const set = (p, tag, t) => { const n = x.createElementNS(WP, 'wp:' + tag); n.textContent = t; p.e.replaceChildren(n); };
      const h = pos('H'), v = pos('V'), wrap = child(/^wrap/)?.localName, ext = child(/^extent$/), w = ext?.getAttribute('cx') / 9525, hh = ext?.getAttribute('cy') / 9525;
      if (wrap === 'wrapNone' && h.e && v.e) {
        set(h, 'posOffset', Math.round((FAR + anchors.length) * 12700)); set(v, 'posOffset', 0);
        anchors.push({ h, v, w, hh, behind: /^(1|true)$/.test(a.getAttribute('behindDoc') || '') });
      } else if (!h.align && h.e) set(h, 'align', h.off + w / 2 > 300 ? 'right' : 'left');
    }
    // text in a frame: docx-preview shows it only inside a «shape»; the frame and the fill travel as CSS variables and are drawn later
    for (const t of all(x, 'textbox', VML)) {
      const e = t.parentElement; if (e.namespaceURI !== VML || !/^(rect|roundrect|shape|oval)$/.test(e.localName) || !all(t, 'txbxContent').length) continue;
      const n = x.createElementNS(VML, 'v:shape'), no = a => /^(f|false)$/.test(e.getAttribute(a) || ''), color = (a, d) => (e.getAttribute(a) || d).match(/^#?\w+/)?.[0] || d;
      n.setAttribute('style', `${(e.getAttribute('style') || '').replace(/;$/, '')};--edge:${no('stroked') ? 'none' : color('strokecolor', 'black')};--fill:${no('filled') ? 'none' : color('fillcolor', 'white')};--pad:${inset(t)}`);
      n.append(...e.childNodes); e.replaceWith(n);
    }
    const ooxml = 'http://schemas.openxmlformats.org/';
    if (all(x, 'oMath', ooxml + 'officeDocument/2006/math').length) warn.add('math');
    if (all(x, 'chart', ooxml + 'drawingml/2006/chart').length || all(x, 'relIds', ooxml + 'drawingml/2006/diagram').length) warn.add('charts');
  };

  // page numbers are fields: docx-preview shows the number saved in the file, the same on every page
  const token = i => /^\s*PAGE\b/i.test(i) ? P_MARK : /^\s*(NUMPAGES|SECTIONPAGES)\b/i.test(i) ? N_MARK : null;
  for (const f of Object.keys(zip.files).filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))) {
    const x = await read(f); common(x);
    const put = (run, t) => { const r = mk(x, 'r'), rp = kid(run, 'rPr'), e = mk(x, 't'); if (rp) r.append(rp.cloneNode(true)); e.textContent = t; r.append(e); return r; };
    for (const e of all(x, 'fldSimple')) { const t = token(val(e, 'instr') || ''); if (t) e.replaceWith(put(all(e, 'r')[0], t)); }
    for (const p of all(x, 'p')) {
      let cur = null;
      for (const r of all(p, 'r')) {
        const c = val(all(r, 'fldChar')[0], 'fldCharType');
        if (c === 'begin' && !cur) cur = { runs: [], ins: '' };
        if (!cur) continue;
        cur.runs.push(r); for (const i of all(r, 'instrText')) cur.ins += i.textContent;
        if (c !== 'end') continue;
        const t = token(cur.ins);
        if (t) { cur.runs[0].before(put(cur.runs.find(q => kid(q, 'rPr')) || cur.runs[0], t)); cur.runs.forEach(q => q.remove()); }
        cur = null;
      }
      // Word puts the page number into a frame: a centred frame becomes a centred paragraph
      const fr = all(p, 'framePr')[0], al = val(fr, 'xAlign');
      if (!al) continue;
      all(p, 'jc')[0]?.remove(); fr.after(mk(x, 'jc', { val: al === 'right' || al === 'outside' ? 'right' : al === 'center' ? 'center' : 'left' }));
      const nx = p.nextElementSibling; fr.remove(); if (nx?.localName === 'p' && !nx.textContent.trim()) nx.remove();
    }
    write(f, x);
  }
  for (const f of ['word/footnotes.xml', 'word/endnotes.xml']) { const x = await read(f); if (x) { common(x); write(f, x); } }

  const x = await read('word/document.xml'), body = kid(x.documentElement, 'body'); common(x);
  for (const e of all(x, 'lastRenderedPageBreak')) e.remove();
  // a new section starts a new page unless it is «continuous»; docx-preview looks only at the paper size
  const sects = all(body, 'sectPr').filter(s => !s.closest('sectPrChange'));
  sects.forEach((s, i) => {
    for (const t of i ? ['headerReference', 'footerReference'] : []) for (const q of all(sects[i - 1], t)) if (!all(s, t).some(e => val(e, 'type') === val(q, 'type'))) s.prepend(q.cloneNode(true)); // «link to previous»
    const p = s.closest('p'), next = sects[i + 1];
    if (p && next && !/^(continuous|nextColumn)$/.test(val(kid(next, 'type')) || '')) { const r = mk(x, 'r'); r.append(mk(x, 'br', { type: 'page' })); p.append(r); }
  });
  // marks for the layout step travel as bookmarks: docx-preview turns a bookmark into <span id>
  let id = 9e6;
  const mark = t => mk(x, 'bookmarkStart', { id: id++, name: TAG + t });
  const start = (p, t) => { const r = [...p.children].find(c => c.localName !== 'pPr'); if (r) r.before(mark(t)); else p.append(mark(t)); };
  const settings = await read('word/settings.xml'), number = numbering(await read('word/numbering.xml'), by, dflt), marks = [], tables = [];
  const look = { tab: (+val(settings && all(settings, 'defaultTabStop')[0]) || 720) / 15, old: !(settings && all(settings, 'compatSetting').some(e => val(e, 'name') === 'compatibilityMode' && +val(e) >= 15)) };
  for (const p of all(body, 'p')) { if (p.closest('Choice,del')) continue; const m = number(p); if (m) start(p, 'num' + (marks.push(m) - 1)); }
  // tables: the column widths Word itself has counted, and the place of the table
  for (const t of all(body, 'tbl')) {
    const p = all(t, 'p')[0], pr = kid(t, 'tblPr'), cols = all(kid(t, 'tblGrid') || pr, 'gridCol').filter(c => c.parentElement.parentElement === t).map(c => +val(c, 'w') / 15); if (!p || t.closest('Choice')) continue;
    const fl = kid(pr, 'tblpPr'), ind = kid(pr, 'tblInd'), sum = cols.reduce((a, b) => a + b, 0), row = kid(t, 'tr'), tcw = row ? [...row.children].filter(c => c.localName === 'tc').map(c => kid(kid(c, 'tcPr'), 'tcW')) : [], own = tcw.every(w => w && val(w, 'type') === 'dxa') ? tcw.reduce((a, w) => a + val(w, 'w') / 15, 0) : sum;
    let up = 0; for (let e = p.parentElement; e !== t; e = e.parentElement) if (e.localName === 'tbl') up++;
    start(p, `tbl${tables.push({ cols: cols.every(c => c > 0) && (val(kid(pr, 'tblLayout'), 'type') === 'fixed' || Math.abs(own - sum) < sum * .1) ? cols : null, left: fl ? (+val(fl, 'tblpX') || 0) / 15 : val(ind, 'type') === 'pct' ? 0 : (+val(ind, 'w') || 0) / 15, page: val(fl, 'horzAnchor') === 'page', float: !!fl, jc: val(kid(pr, 'jc')) }) - 1}-${up}`);
  }
  for (const p of all(body, 'p')) { if (has(p, 'contextualSpacing')) start(p, 'ctx'); if (has(p, 'keepNext')) start(p, 'keep'); if (has(p, 'keepLines')) start(p, 'lines'); }
  for (const tr of all(body, 'tr')) { const pr = kid(tr, 'trPr'), p = all(tr, 'p')[0]; if (!p) continue; if (on(kid(pr, 'tblHeader'))) start(p, 'th'); if (on(kid(pr, 'cantSplit'))) start(p, 'whole'); }
  for (const t of ['footnoteReference', 'endnoteReference']) for (const e of all(body, t)) e.closest('r')?.before(mark(t === 'footnoteReference' ? 'fn' : 'en'));
  if (all(body, 'del').length || all(body, 'ins').length) warn.add('changes');

  // every letter that must reach the PDF: checked at the end, so that nothing disappears silently
  if (all(body, 'instrText').some(e => /^\s*(DATE|TIME)\b/i.test(e.textContent)) || all(body, 'fldSimple').some(e => /^\s*(DATE|TIME)\b/i.test(val(e, 'instr') || ''))) warn.add('dates');
  let letters = 0;
  for (const t of all(body, 't')) if (!t.closest('del,Choice,moveFrom') && !on(kid(kid(t.closest('r'), 'rPr'), 'vanish'))) letters += t.textContent.replace(/\s/g, '').length;
  write('word/document.xml', x);
  const save = () => zip.generateAsync({ type: 'arraybuffer' }), main = await save(); let twin = null;
  // «different first page»: the headers of the other pages come from a second layout without it
  if (sects.some(s => on(kid(s, 'titlePg')))) { for (const e of all(x, 'titlePg')) e.remove(); write('word/document.xml', x); twin = await save(); }
  // pairs of letters are drawn closer only when the document asks for it (new Word does by default)
  const rDef = styles && [all(styles, 'rPrDefault')[0], by[dflt]].map(e => kid(e, 'rPr')), kern = !!rDef && rDef.some(e => +val(kid(e, 'kern')) > 0);
  return { main, twin, anchors, letters, kern, marks, tables, look };
}

/* every font the document names gets its free relative: serif, sans or monospaced */
async function readFonts(zip, face) {
  const names = new Set(), ft = zip.file('word/fontTable.xml') && parse(await zip.file('word/fontTable.xml').async('string'));
  if (ft) for (const f of all(ft, 'font')) {
    const n = val(f, 'name'), k = n.toLowerCase(); names.add(n);
    kindOf[k] = SAME[k] || (val(kid(f, 'pitch')) === 'fixed' ? 'cousine' : /^(swiss|modern|decorative|script)$/.test(val(kid(f, 'family')) || '') || /sans|gothic|verdana|tahoma|segoe|trebuchet|roboto|inter|montserrat/i.test(k) ? 'arimo' : 'tinos');
  }
  for (const f of Object.keys(zip.files).filter(n => /^word\/(document|styles|numbering|header\d*|footer\d*|footnotes|endnotes|theme\/theme1)\.xml$/.test(n)))
    for (const m of (await zip.file(f).async('string')).matchAll(/(?:w:ascii|w:hAnsi|w:cs|w:font|latin typeface)="([^"]+)"/g)) names.add(m[1]);
  for (const n of names) for (const b of [0, 1]) for (const i of [0, 1]) {
    const d = await face(kind(n), b, i), f = new FontFace(n, d.slice(0), { weight: b ? '700' : '400', style: i ? 'italic' : 'normal' });
    await f.load(); document.fonts.add(f);
  }
}

/* ---------- 2. after docx-preview: line heights, spacing, list markers, marks ---------- */
function fixLayout(host, css, doc) {
  for (const t of host.querySelectorAll(`span[id^="${TAG}"]`)) {
    const k = t.id.slice(TAG.length), p = t.closest('p');
    if (k === 'th' || k === 'whole') { const tr = t.closest('tr'); if (tr) tr.dataset[k] = 1; }
    else if (k === 'fn' || k === 'en') { const s = t.nextElementSibling, sup = s?.tagName === 'SUP' ? s : s?.querySelector('sup'); if (sup) sup.dataset.note = k; }
    else if (/^num/.test(k)) { if (p) p.dataset.num = k.slice(3); }
    else if (/^tbl/.test(k)) { const [, i, up] = k.match(/^tbl(\d+)-(\d+)/); let e = t.closest('table'); for (let n = +up; n && e; n--) e = e.parentElement.closest('table'); if (e) e.dataset.tbl = i; }
    else if (p) p.dataset[k] = 1;
    t.remove();
  }
  const sheets = [...css.querySelectorAll('style'), ...host.querySelectorAll('style')], find = re => sheets.map(e => e.textContent.match(re)?.[1]).find(Boolean);
  const dflt = find(/\.docx p, p\.(docx_\S+?)[ ,{]/), pad = find(/\.docx table, table\.\S+ td \{([^}]*)\}/);
  // «auto» line spacing counts from the natural height of the font, CSS counts from its size
  for (const e of sheets) e.textContent = e.textContent.replace(/line-height:\s*([\d.]+)\s*(?=[;}])/g, 'line-height:calc($1 * var(--lh,1.15))');
  for (const c of host.querySelectorAll('td,th')) {
    if (pad && !c.style.paddingLeft) c.style.cssText = (pad.match(/padding-[a-z]+:[^;]+;/g) || []).join('') + c.style.cssText;
    if (/180/.test(c.style.transform) || c.style.writingMode === 'vertical-lr') { c.style.writingMode = 'sideways-lr'; c.style.transform = ''; } // text that goes up
  }
  for (const t of host.querySelectorAll('table[data-tbl]')) {
    const d = doc.tables[t.dataset.tbl], cell = t.querySelector('td'), sec = t.closest('section');
    if (d.cols) {
      const g = document.createElement('colgroup'); for (const w of d.cols) { const c = document.createElement('col'); c.style.width = w + 'px'; g.append(c); }
      t.querySelectorAll(':scope>colgroup').forEach(c => c.remove()); t.prepend(g); t.style.tableLayout = 'fixed'; t.style.width = d.cols.reduce((a, b) => a + b, 0) + 'px'; t.dataset.frozen = 1;
    }
    if (d.float) t.style.float = 'none';
    if (!/^(center|right|end)$/.test(d.jc || '')) t.style.marginLeft = d.left - (d.page ? parseFloat(getComputedStyle(sec).paddingLeft) : 0) - (doc.look.old && cell && !d.float ? parseFloat(getComputedStyle(cell).paddingLeft) || 0 : 0) + 'px';
  }
  for (const f of host.querySelectorAll('svg[style*="--edge"] foreignObject')) { const d = document.createElement('div'); d.style.padding = getComputedStyle(f.closest('svg')).getPropertyValue('--pad') || '3.6pt 7.2pt'; d.append(...f.childNodes); f.append(d); }
  for (const e of host.querySelectorAll('[style*="left"]')) if (parseFloat(e.style.left) >= FAR) e.style.position = 'absolute'; // takes no room until placeAnchors()
  const ps = [...host.querySelectorAll('p')], read = [];
  if (dflt) for (const p of ps) if (!/\bdocx_/.test(p.className)) p.classList.add(dflt);
  for (const p of ps) { let r = [...p.querySelectorAll('span')].find(s => s.textContent), tmp; if (!r) { r = tmp = document.createElement('span'); tmp.textContent = 'x'; p.append(tmp); } read.push([p, r, tmp]); }
  const got = read.map(([p, r]) => { const c = getComputedStyle(r), q = getComputedStyle(p); return [c.fontSize, c.fontFamily, LH[kind(famName(c))], p.style.lineHeight, q.lineHeight === 'normal', q.textAlign]; });
  read.forEach(([p, , tmp], i) => {
    const [size, fam, lh, own, normal, align] = got[i]; tmp?.remove();
    p.style.fontSize = size; p.style.fontFamily = fam; p.style.setProperty('--lh', lh);
    if (/^[\d.]+$/.test(own)) p.style.lineHeight = own * lh; else if (!own && normal) p.style.lineHeight = lh;
    if (align === 'justify') p.style.wordSpacing = '-0.06em'; // Word squeezes the spaces a little to fit one more word
    const n = p.nextElementSibling; if (p.dataset.ctx && n?.dataset.ctx && n.className === p.className) { p.style.marginBottom = '0'; n.style.marginTop = '0'; }
  });
  const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let n; n = w.nextNode();) if (/[\uf000-\uf0ff]/.test(n.data)) n.data = n.data.replace(/[\uf000-\uf0ff]/g, c => SYMBOL[c] || '•');
  markers(host, doc);
}

/* the numbers come from numbering(); the place after them is a tab stop, as in Word */
function markers(host, doc) {
  const todo = [...host.querySelectorAll('p[data-num],p[class*="docx-num-"]')].map(p => { const a = getComputedStyle(p), b = getComputedStyle(p, '::before'); return { p, d: doc.marks[p.dataset.num], color: b.color, weight: b.fontWeight, style: b.fontStyle, ind: a.textIndent, ml: a.marginLeft, pl: a.paddingLeft }; });
  for (const q of todo) {
    const { p, d } = q; p.className = p.className.replace(/docx-num-\S+/g, ''); p.style.textIndent = q.ind; p.style.marginLeft = q.ml; p.style.paddingLeft = q.pl; if (!d?.text) continue;
    const m = q.m = document.createElement('span'); m.textContent = d.text; m.dataset.marker = 1;
    m.style.cssText = `display:inline-block;text-indent:0;word-spacing:0;white-space:pre;color:${q.color};font-weight:${d.bold === null ? q.weight : d.bold ? 700 : 400};font-style:${d.italic === null ? q.style : d.italic ? 'italic' : 'normal'};font-size:${p.style.fontSize}`;
    m.style.fontFamily = p.style.fontFamily; if (d.strike) m.style.textDecoration = 'line-through'; p.prepend(m);
  }
  for (const q of todo) if (q.m) q.w = q.m.getBoundingClientRect().width;
  for (const { m, d, w, ind, ml, pl } of todo) {
    if (!m || d.suff === 'nothing') continue; if (d.suff === 'space') { m.style.marginRight = '.25em'; continue; }
    const left = parseFloat(ml) + parseFloat(pl), x = left + (parseFloat(ind) || 0), end = x + w + 1, T = doc.look.tab, stops = [...d.tabs, ...(parseFloat(ind) < 0 ? [left] : [])].filter(v => v > end);
    m.style.width = (stops.length ? Math.min(...stops) : Math.ceil(end / T) * T) - x + 'px';
  }
}

/* footnotes are numbered through the whole document; each note is kept with the place that refers to it */
function takeNotes(host) {
  const notes = new Map(), ends = []; let f = 0, e = 0;
  const number = (li, t) => { const s = document.createElement('sup'); s.textContent = t; s.dataset.note = 1; s.style.fontSize = '.65em'; s.style.marginRight = '.3em'; (li.querySelector('p') || li).prepend(s); };
  for (const sec of host.querySelectorAll(':scope>section')) {
    const lists = [...sec.querySelectorAll(':scope>ol')], refs = [...sec.querySelectorAll('article sup[data-note=fn]')], li = lists.length && refs.length ? [...lists.shift().children] : [];
    refs.forEach((s, i) => { s.textContent = ++f; if (li[i]) { s.dataset.n = f; notes.set(String(f), li[i]); number(li[i], f); } });
    for (const s of sec.querySelectorAll('article sup[data-note=en]')) s.textContent = roman(++e);
    for (const l of lists) ends.push(...l.children);
    sec.querySelectorAll(':scope>ol').forEach(l => l.remove());
  }
  ends.forEach((li, i) => number(li, roman(i + 1)));
  const last = [...host.querySelectorAll(':scope>section>article')].pop();
  if (last && ends.length) { const hr = document.createElement('p'); hr.style.cssText = 'border-top:.7px solid #000;width:192px;margin-top:8px;min-height:4px'; last.append(hr); for (const q of ends) { for (const p of q.children) p.dataset.extra = 1; last.append(...q.children); } }
  return notes;
}

/* ---------- 3. sheets: what does not fit goes to the next one ---------- */
const bottom = e => e.getBoundingClientRect().bottom;
/* the lines of a paragraph: bottom and the place of the first letter */
function linesOf(p) {
  const out = [], g = document.createRange(), w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  for (let n; n = w.nextNode();) for (let i = 0; i < n.length; i++) {
    g.setStart(n, i); g.setEnd(n, i + 1); const r = g.getBoundingClientRect(); if (!r.height) continue;
    const l = out[out.length - 1]; if (!l || r.top > l.b - 2) out.push({ b: r.bottom, n, i }); else l.b = Math.max(l.b, r.bottom);
  }
  return out;
}
function splitP(p, ln) {
  const r = document.createRange(), just = getComputedStyle(p).textAlign === 'justify', q = p.cloneNode(false);
  r.setStart(ln.n, ln.i); r.setEndAfter(p.lastChild); q.append(r.extractContents());
  q.style.textIndent = '0'; q.style.marginTop = '0'; p.style.marginBottom = '0'; if (just) p.style.textAlignLast = 'justify';
  return q;
}
/* the two parts of a split table must keep the same columns */
function freeze(t) {
  if (t.dataset.frozen) return;
  t.dataset.frozen = 1; const x = []; let n = 0;
  for (const r of t.rows) { let c = 0; for (const d of r.cells) { const s = d.colSpan, b = d.getBoundingClientRect(); if (b.width) { x[c] ??= b.left; x[c + s] ??= b.right; } c += s; } n = Math.max(n, c); }
  if (x[0] === undefined || x[n] === undefined) return;
  for (let i = 1; i < n; i++) if (x[i] === undefined) { let j = i; while (x[j] === undefined) j++; x[i] = x[i - 1] + (x[j] - x[i - 1]) / (j - i + 1); }
  const g = document.createElement('colgroup');
  for (let i = 0; i < n; i++) { const c = document.createElement('col'); c.style.width = Math.max(0, x[i + 1] - x[i]) + 'px'; g.append(c); }
  t.querySelectorAll(':scope>colgroup').forEach(c => c.remove()); t.prepend(g); t.style.width = x[n] - x[0] + 'px'; t.style.tableLayout = 'fixed';
}
/* can a table row begin on this sheet: at least two lines of every cell must fit */
function startsIn(cell, limit) {
  const f = [...cell.children].find(e => e.getBoundingClientRect().height);
  if (!f || bottom(f) <= limit + 1) return true;
  if (f.tagName === 'TABLE') return [...f.rows[0]?.cells || []].every(c => startsIn(c, limit));
  if (f.tagName !== 'P') return false;
  const L = linesOf(f); return L.length > 3 && L[1].b <= limit + 1;
}
/* moves what is below `limit` out of the box. null: everything fits; 'none': nothing does; force: the sheet is empty, something must stay */
function cut(box, limit, force) {
  const B = [...box.children], k = B.findIndex(e => { const r = e.getBoundingClientRect(); return r.height > 0 && r.bottom > limit + 1.5; });
  if (k < 0) return null;
  const el = B[k], first = force && k === 0; let rest = null;
  if (el.tagName === 'P') {
    const L = linesOf(el); let n = L.findIndex(l => l.b > limit + 1);
    if (n < 0 && L.length) { if (k === B.length - 1) return null; const out = B.slice(k + 1); out.forEach(e => e.remove()); return out; } // only the space under the last line does not fit
    if (n > 0 && L.length - n < 2 && !first) n = L.length - 2;
    if (first ? n > 0 : !el.dataset.lines && n >= 2 && L.length > 3) rest = splitP(el, L[n]);
  } else if (el.tagName === 'TABLE') rest = cutTable(el, limit, first);
  let from = rest ? k + 1 : k;
  if (!rest) while (from > (force ? 1 : 0) && B[from - 1].dataset.keep) from--; // a heading stays with its text
  if (!rest && from === 0) { if (!force) return 'none'; if (B.length === 1) return null; from = 1; }
  const out = [...(rest ? [rest] : []), ...B.slice(from)]; out.forEach(e => e.remove()); return out;
}
function cutTable(t, limit, force) {
  const rows = [...t.rows], n = rows.findIndex(r => bottom(r) > limit + 1.5); if (n < 0) return null;
  let heads = 0; while (heads < rows.length - 1 && rows[heads].dataset.th) heads++;
  const row = rows[n], top = n <= heads, shown = [...row.cells].filter(c => c.style.display !== 'none');
  const split = n >= heads && (force && top || !row.dataset.whole) && shown.every(c => startsIn(c, limit));
  if (!split && top && (!force || n + 1 >= rows.length)) return null;
  freeze(t);
  const at = split ? n : top ? n + 1 : n, src = [...rows[at].cells], part = split ? row.cloneNode(false) : null; // rows[at] is cut or moves
  // a cell merged down from an earlier row: docx-preview keeps a hidden cell in every row it covers
  const owner = i => {
    let c = 0; for (let j = 0; j < i; j++) c += src[j].colSpan;
    for (let q = at - 1; q >= 0; q--) { let d = 0; for (const z of rows[q].cells) { if (d === c && z.style.display !== 'none') return q + z.rowSpan > at ? [z, q] : null; d += z.colSpan; } }
    return null;
  };
  const own = src.map((c, i) => c.style.display === 'none' ? owner(i) : null);
  const move = (cell, into) => { const m = cut(cell, limit, false); if (m === 'none') into.append(...cell.childNodes); else if (m) into.append(...m); };
  src.forEach((c, i) => {
    if (own[i]) {
      const [z, q] = own[i], e = z.cloneNode(false); move(z, e); e.rowSpan = q + z.rowSpan - at; z.rowSpan = at - q + (split ? 1 : 0);
      if (split) part.append(e); else c.replaceWith(e);
    } else if (split) {
      const d = c.cloneNode(false); if (c.style.display !== 'none') { move(c, d); if (c.rowSpan > 1) { d.rowSpan = c.rowSpan; c.rowSpan = 1; } } part.append(d);
    }
  });
  if (split) { row.style.height = ''; part.style.height = ''; }
  const rest = t.cloneNode(false), body = document.createElement('tbody'), cols = t.querySelector(':scope>colgroup'); if (cols) rest.append(cols.cloneNode(true)); rest.append(body); rest.style.marginTop = '0';
  for (let i = 0; i < heads; i++) { const h = rows[i].cloneNode(true); h.dataset.repeat = 1; body.append(h); }
  if (split) body.append(part);
  rows.slice(split ? n + 1 : at).forEach(r => body.append(r)); return rest;
}
/* columns of text are balanced by the browser: as many blocks as fit */
function cutColumns(a, limit) {
  if (bottom(a) <= limit + 1.5) return null;
  const B = [...a.children]; let lo = 1, hi = B.length; if (hi < 2) return null;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; a.replaceChildren(...B.slice(0, m)); if (bottom(a) <= limit + 1.5) lo = m; else hi = m - 1; }
  a.replaceChildren(...B.slice(0, lo)); return lo < B.length ? B.slice(lo) : null;
}

const NOTE_GAP = 14; // the line above the footnotes and the space around it
function measureNotes(host, notes) {
  const sec = host.querySelector(':scope>section'), cs = getComputedStyle(sec), box = document.createElement('div'), height = new Map();
  box.style.cssText = `position:absolute;visibility:hidden;width:${sec.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)}px`; sec.append(box);
  for (const [n, li] of notes) { const d = document.createElement('div'); d.append(...li.childNodes); box.append(d); notes.set(n, d); }
  for (const [n, d] of notes) height.set(n, d.getBoundingClientRect().height);
  box.remove(); return height;
}
function paginate(host, twin, notes, step) {
  const height = notes.size ? measureNotes(host, notes) : null, twins = twin ? [...twin.querySelectorAll(':scope>section')] : []; let count = 0, over = 0;
  [...host.querySelectorAll(':scope>section')].forEach((sec, si) => {
    for (; ;) {
      if (++count > MAX_PAGES) throw new Error('too long');
      if (count % 10 === 0) step(count);
      const cs = getComputedStyle(sec), R = sec.getBoundingClientRect(), foot = sec.querySelector(':scope>footer'), H = parseFloat(cs.minHeight);
      const fh = foot ? foot.getBoundingClientRect().height + Math.min(0, parseFloat(getComputedStyle(foot).marginBottom) || 0) : 0, full = R.top + H - parseFloat(cs.paddingBottom) - Math.max(0, fh);
      let limit = full, sum = NOTE_GAP;
      const refs = () => height ? [...sec.querySelectorAll(':scope>article sup[data-n]')] : [];
      for (const s of refs()) { // a footnote stays on the sheet of its number
        const b = bottom(s) + 4, h = height.get(s.dataset.n) || 0; if (b > limit) break;
        if (b <= full - sum - h) { sum += h; limit = full - sum; } else { limit = b - 8; break; }
      }
      const arts = [...sec.querySelectorAll(':scope>article')]; let rest = null, at = -1, whole = false;
      for (let i = 0; i < arts.length && !rest; i++) {
        const m = +getComputedStyle(arts[i]).columnCount > 1 ? cutColumns(arts[i], limit) : cut(arts[i], limit, i === 0);
        if (m) { at = i; whole = m === 'none'; rest = whole ? [arts[i]] : m; }
      }
      const mine = refs().filter(s => !rest || !(rest.some(r => r.contains(s)) || arts.slice(at + 1).some(a => a.contains(s))));
      if (mine.length) {
        const d = document.createElement('div'), hr = document.createElement('div');
        d.style.cssText = `position:absolute;left:${cs.paddingLeft};right:${cs.paddingRight};bottom:${R.top + H - full}px`; hr.style.cssText = `border-top:.7px solid #000;width:192px;margin-bottom:${NOTE_GAP - 8}px`;
        d.append(hr, ...mine.map(s => notes.get(s.dataset.n)));
        if (rest) { const keep = rest; keep.forEach(e => e.remove()); }
        sec.append(d);
      }
      if (!rest) { if (arts.some(a => bottom(a) > R.top + H)) over++; break; }
      const nx = sec.cloneNode(false), T = twins[si] || sec, h = T.querySelector(':scope>header'), f = T.querySelector(':scope>footer');
      const next = whole ? arts[at] : arts[at].cloneNode(false); if (!whole) next.append(...rest);
      nx.append(...(h ? [h.cloneNode(true)] : []), next, ...arts.slice(at + 1), ...(f ? [f.cloneNode(true)] : []));
      sec.style.height = H + 'px'; sec.after(nx); sec = nx;
    }
  });
  const S = [...host.querySelectorAll(':scope>section')];
  S.forEach((s, i) => { const w = document.createTreeWalker(s, NodeFilter.SHOW_TEXT); for (let n; n = w.nextNode();) if (n.data.includes('\u27e6')) n.data = n.data.replaceAll(P_MARK, i + 1).replaceAll(N_MARK, S.length); });
  return over;
}

/* stamps and signatures go back to their place on the sheet */
function placeAnchors(host, anchors) {
  for (const e of host.querySelectorAll('[style*="left"]')) {
    const a = anchors[Math.round(parseFloat(e.style.left) - FAR)]; if (!a) continue;
    const sec = e.closest('section'), S = sec.getBoundingClientRect(), cs = getComputedStyle(sec), p = (e.closest('p') || e).getBoundingClientRect(), cell = e.closest('td'), n = k => parseFloat(cs[k]) || 0, H = n('minHeight');
    const hor = a.h.rel === 'page' ? [0, S.width]
      : cell && /column|character/.test(a.h.rel) ? [cell.getBoundingClientRect().left - S.left + parseFloat(getComputedStyle(cell).paddingLeft), cell.clientWidth]
        : [n('paddingLeft'), S.width - n('paddingLeft') - n('paddingRight')];
    const ver = a.v.rel === 'page' ? [0, H] : /margin/i.test(a.v.rel) ? [n('paddingTop'), H - n('paddingTop') - n('paddingBottom')] : [p.top - S.top, 0];
    const put = (pos, [from, size], len, max) => Math.max(Math.min(0, max - len), Math.min(max - len, from + (pos.align ? { center: (size - len) / 2, right: size - len, bottom: size - len, outside: size - len }[pos.align] || 0 : pos.off)));
    e.dataset.x = put(a.h, hor, a.w, S.width); e.dataset.y = put(a.v, ver, a.hh, H); // like Word, never outside the sheet
    if (a.behind) e.dataset.behind = 1;
    e.style.left = '0'; e.style.top = '0';
  }
  for (const e of host.querySelectorAll('svg')) {
    const raw = e.getAttribute('style') || ''; if (!/position:absolute/.test(raw)) continue;
    const get = k => raw.match(new RegExp('(?:^|;)' + k + ':([^;]+)'))?.[1].trim(), s = e.closest('section'), S = s.getBoundingClientRect(), cs = getComputedStyle(s), H = parseFloat(cs.minHeight), r = e.getBoundingClientRect(), p = (e.closest('p') || s).getBoundingClientRect(), cell = e.closest('td'), n = k => parseFloat(cs[k]) || 0, own = getComputedStyle(e);
    const rh = get('mso-position-horizontal-relative') || 'text', rv = get('mso-position-vertical-relative') || 'text', ah = get('mso-position-horizontal'), av = get('mso-position-vertical');
    const [x0, w] = rh === 'page' ? [0, S.width] : cell && rh !== 'margin' ? [cell.getBoundingClientRect().left - S.left + (parseFloat(getComputedStyle(cell).paddingLeft) || 0), cell.clientWidth] : [n('paddingLeft'), S.width - n('paddingLeft') - n('paddingRight')];
    const [y0, h] = rv === 'page' ? [0, H] : rv === 'margin' ? [n('paddingTop'), H - n('paddingTop') - n('paddingBottom')] : [p.top - S.top, 0];
    const at = (a, from, size, len, off) => a === 'center' ? from + (size - len) / 2 : /^(right|bottom|outside)$/.test(a) ? from + size - len : /^(left|top|inside)$/.test(a) ? from : from + off;
    const x = at(ah, x0, w, r.width, parseFloat(own.marginLeft) || 0), y = at(av, y0, h, r.height, parseFloat(own.marginTop) || 0), fit = (v, len, max) => Math.max(0, Math.min(max - len, v));
    e.style.marginLeft = (parseFloat(own.marginLeft) || 0) + fit(x, r.width, S.width) - (r.left - S.left) + 'px'; e.style.marginTop = (parseFloat(own.marginTop) || 0) + fit(y, r.height, H) - (r.top - S.top) + 'px';
  }
}

/* ---------- 4. the PDF ---------- */
const XHTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg';
const rawPics = new Map(); // address of a picture -> its own bytes (books/book.js)
async function draw(host, face, warn, step, finish) {
  const { PDFDocument, rgb, degrees } = PDFLib, pdf = await PDFDocument.create(), emb = {}, pics = new Map(); let letters = 0;
  pdf.registerFontkit(fontkit);
  const font = (k, b, i) => emb[k + b + i] ??= (async () => {
    const d = await face(k, b, i); fixSubset(d);
    const f = await pdf.embedFont(d, { subset: true }), s = new Set(f.getCharacterSet()), t = f.embedder.font;
    return { f, has: c => s.has(c.codePointAt(0)), asc: t.ascent / t.unitsPerEm, desc: -t.descent / t.unitsPerEm };
  })();
  const col = c => { const m = c.match(/[\d.]+/g)?.map(Number); return !m || m.length < 3 || m[3] === 0 ? null : { color: rgb(m[0] / 255, m[1] / 255, m[2] / 255), opacity: m[3] ?? 1 }; };
  const named = c => { const t = document.createElement('i'); t.style.color = c; document.body.append(t); const r = t.style.color ? col(getComputedStyle(t).color) : null; t.remove(); return r; };
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

  /* PNG and JPEG go into the PDF as they are; the other formats, cropped and turned pictures are drawn first */
  async function picture(e) {
    const cs = getComputedStyle(e), m = cs.transform !== 'none' ? new DOMMatrix(cs.transform) : null, crop = cs.clipPath !== 'none', key = [e.src, cs.transform, cs.clipPath, e.offsetWidth].join('|');
    let im = pics.get(key); if (im) return im;
    const raw = rawPics.get(e.src), t = !m && !crop && (raw ? raw.type.match(/^image\/(png|jpe?g)/) : e.src.match(/^data:image\/(png|jpe?g)/))?.[1], data = raw?.bytes || e.src;
    if (t) try { im = t === 'png' ? await pdf.embedPng(data) : await pdf.embedJpg(data); } catch { im = null; }
    if (!im) {
      const w = e.offsetWidth, h = e.offsetHeight, r = e.getBoundingClientRect(), box = crop ? { width: w, height: h } : r, s = Math.min(4, Math.max(1, e.naturalWidth / w)), c = canvas(box.width * s, box.height * s), g = c.getContext('2d');
      g.scale(s, s); g.translate(box.width / 2, box.height / 2);
      if (crop) {
        const q = (cs.clipPath.match(/-?[\d.]+(?=%)/g) || []).map(v => v / 100), T = q[0] || 0, Ri = q[1] ?? T, B = q[2] ?? T, L = q[3] ?? Ri; // browsers give back inset(), also for rect()
        g.drawImage(e, L * e.naturalWidth, T * e.naturalHeight, Math.max(.01, 1 - L - Ri) * e.naturalWidth, Math.max(.01, 1 - T - B) * e.naturalHeight, -w / 2, -h / 2, w, h);
      } else { if (m) g.transform(m.a, m.b, m.c, m.d, 0, 0); g.drawImage(e, -w / 2, -h / 2, w, h); }
      im = await pdf.embedPng(c.toDataURL('image/png')); im.cropped = crop;
    }
    pics.set(key, im); return im;
  }

  const S = [...host.querySelectorAll(':scope>section')];
  for (let si = 0; si < S.length; si++) {
    if (si % 5 === 0) { step(si + 1, S.length); await new Promise(r => setTimeout(r)); }
    const sec = S[si], R = sec.getBoundingClientRect(), H = parseFloat(getComputedStyle(sec).minHeight) || R.height, page = pdf.addPage([R.width * PX, H * PX]);
    const X = x => (x - R.left) * PX, Y = y => (H - (y - R.top)) * PX;
    const line = (x1, y1, x2, y2, w, c, dash) => { if (c) page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, thickness: w, ...c, ...(dash ? { dashArray: [2, 2] } : {}) }); };
    const fill = (r, c) => { if (c && r.width && r.height) page.drawRectangle({ x: X(r.left), y: Y(r.bottom), width: r.width * PX, height: r.height * PX, ...c }); };
    const els = [...sec.querySelectorAll('*')], st = new Map(els.map(e => [e, getComputedStyle(e)]));
    const img = async e => {
      let r = e.getBoundingClientRect();
      if (!e.naturalWidth) { if (r.width) warn.add('pictures'); return; }
      const im = await picture(e), a = e.closest('[data-x]');
      if (im.cropped) r = { left: (r.left + r.right) / 2 - e.offsetWidth / 2, top: (r.top + r.bottom) / 2 - e.offsetHeight / 2, width: e.offsetWidth, height: e.offsetHeight };
      page.drawImage(im, { x: a ? a.dataset.x * PX : X(r.left), y: a ? (H - a.dataset.y - r.height) * PX : Y(r.top + r.height), width: r.width * PX, height: r.height * PX });
    };

    for (const e of els) if (e.tagName === 'IMG' && e.closest('[data-behind]')) await img(e);
    for (const e of els) { const cs = st.get(e), c = col(cs.backgroundColor); if (c && cs.visibility !== 'hidden') for (const r of cs.display === 'inline' ? e.getClientRects() : [e.getBoundingClientRect()]) fill(r, c); }
    const drawn = new Set();
    for (const e of els) {
      const cs = st.get(e), r = e.getBoundingClientRect(); if (!r.width && !r.height) continue;
      if (e.namespaceURI === SVG) {
        const w = (parseFloat(cs.strokeWidth) || 1) * PX, edge = col(cs.stroke) || col('rgb(0,0,0)'), framed = cs.getPropertyValue('--edge').trim();
        const box = (f, c) => { fill(r, f); for (const a of [[r.left, r.top, r.right, r.top], [r.left, r.bottom, r.right, r.bottom], [r.left, r.top, r.left, r.bottom], [r.right, r.top, r.right, r.bottom]]) line(...a, w, c); };
        if (e.tagName === 'svg' && framed) box(named(cs.getPropertyValue('--fill').trim()), named(framed));
        else if (e.tagName === 'rect') box(col(cs.fill), edge);
        else if (e.tagName === 'line') { const o = e.ownerSVGElement.getBoundingClientRect(), v = k => e[k].baseVal.value; line(v('x1') + o.left, v('y1') + o.top, v('x2') + o.left, v('y2') + o.top, w, edge); }
        else if (!/^(svg|foreignObject|image)$/.test(e.tagName) && !framed) warn.add('shapes');
        continue;
      }
      if (cs.display !== 'inline') for (const [s, a] of [['Top', [r.left, r.top, r.right, r.top]], ['Bottom', [r.left, r.bottom, r.right, r.bottom]], ['Left', [r.left, r.top, r.left, r.bottom]], ['Right', [r.right, r.top, r.right, r.bottom]]]) {
        const w = parseFloat(cs[`border${s}Width`]), k = cs[`border${s}Style`]; if (!w || /none|hidden/.test(k)) continue;
        const key = a.map(v => Math.round(v * 2)).join(); if (drawn.has(key)) continue; drawn.add(key); // neighbouring cells share a line
        line(...a, Math.max(.4, w * PX * .66), col(cs[`border${s}Color`]), /dash|dot/.test(k));
      }
      if (e.tagName === 'IMG' && !e.closest('[data-behind]')) await img(e);
      if (e.localName === 'mfrac' && e.children[1]) { const y = (bottom(e.children[0]) + e.children[1].getBoundingClientRect().top) / 2; line(r.left, y, r.right, y, .5, col(cs.color)); }
    }

    /* one piece of text in its place; a letter the font does not have comes from another font, at worst as a picture */
    const put = async (text, r, cs, up) => {
      const c = col(cs.color); if (!c || !text.trim()) return;
      const b = +cs.fontWeight >= 600 ? 1 : 0, i = cs.fontStyle !== 'normal' ? 1 : 0, px = parseFloat(cs.fontSize), size = px * PX; let F = null;
      for (const q of [kind(famName(cs)), 'tinos', 'arimo']) { const f = await font(q, b, i); if ([...text].every(f.has)) { F = f; break; } }
      if (!F) {
        const s = 4, k = canvas(r.width * s + 8, r.height * s), g = k.getContext('2d'); g.scale(s, s); g.font = `${i ? 'italic ' : ''}${b ? 700 : 400} ${px}px ${cs.fontFamily}, sans-serif`; g.fillStyle = cs.color; g.textBaseline = 'middle'; g.fillText(text, 0, r.height / 2);
        page.drawImage(await pdf.embedPng(k.toDataURL('image/png')), { x: X(r.left), y: Y(r.bottom), width: k.width / s * PX, height: r.height * PX }); return;
      }
      if (up) { const mid = X((r.left + r.right) / 2), half = (F.asc - F.desc) * size / 2; page.drawText(text, { x: mid + up * half, y: Y(up > 0 ? r.bottom : r.top), size, font: F.f, rotate: degrees(90 * up), ...c }); return; }
      page.drawText(text, { x: X(r.left), y: Y(r.top) - (r.height * PX - (F.asc + F.desc) * size) / 2 - F.asc * size, size, font: F.f, ...c }); // the box of inline text is its ascent + descent
    };
    const tw = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT), g = document.createRange();
    for (let n; n = tw.nextNode();) {
      const p = n.parentElement, cs = st.get(p); if (!cs || /^(style|script)$/i.test(p.tagName) || cs.visibility === 'hidden') continue;
      const own = p.closest('article') && !p.closest('[data-marker],[data-note],[data-repeat],[data-extra]'), up = /^sideways-lr/.test(cs.writingMode) ? 1 : /^(vertical|sideways)/.test(cs.writingMode) ? -1 : 0;
      const show = s => cs.textTransform === 'uppercase' || /small-caps/.test(cs.fontVariantCaps) ? s.toUpperCase() : s, spaced = parseFloat(cs.letterSpacing) || 0;
      for (const m of n.data.matchAll(/\S+/g)) {
        const end = m.index + m[0].length; g.setStart(n, m.index); g.setEnd(n, end);
        const L = [...g.getClientRects()].filter(r => r.width && r.height); if (!L.length) continue;
        if (own && L.every(r => r.top < R.top + H && r.bottom > R.top && r.left < R.right && r.right > R.left)) letters += m[0].length;
        if (L.length === 1 && !spaced) { await put(show(m[0]), L[0], cs, up); continue; }
        // a word broken between lines goes in parts, spaced letters one by one
        let from = m.index, last = null;
        for (let i = m.index; i <= end; i++) {
          let y = null; if (i < end) { g.setStart(n, i); g.setEnd(n, i + 1); const b = g.getBoundingClientRect(); y = up ? b.left : b.top; }
          if (last !== null && (y === null || spaced || Math.abs(y - last) > 2)) { g.setStart(n, from); g.setEnd(n, i); await put(show(n.data.slice(from, i)), g.getBoundingClientRect(), cs, up); from = i; }
          last = y;
        }
      }
    }
    for (const e of els) {
      const cs = st.get(e), d = cs.textDecorationLine; if (!d || d === 'none' || e.namespaceURI !== XHTML || !e.textContent) continue;
      const c = col(cs.textDecorationColor), sz = parseFloat(cs.fontSize);
      for (const r of e.getClientRects()) for (const [k, at] of [['underline', .89], ['line-through', .56]]) if (d.includes(k) && r.width) line(r.left, r.top + r.height * at, r.right, r.top + r.height * at, sz * PX / 18, c, /dot|dash/.test(cs.textDecorationStyle));
    }
  }
  finish?.(pdf);
  return { bytes: await pdf.save(), pages: S.length, letters };
}

/* ---------- all together ---------- */
async function render(data, doc) {
  const host = document.createElement('div'), css = document.createElement('div'); host.className = 'sheet'; document.body.append(css, host);
  await docx.renderAsync(data, host, css, { inWrapper: false, renderAltChunks: false, useBase64URL: true, ignoreLastRenderedPageBreak: false, ignoreFonts: true, experimental: true });
  await Promise.all([...host.querySelectorAll('img')].map(i => i.decode().catch(() => { })));
  await new Promise(r => setTimeout(r, 700)); // tab stops are laid out in a timer
  fixLayout(host, css, doc); return host;
}
async function convert(buf, loadFont, step) {
  let zip; try { zip = await JSZip.loadAsync(buf); } catch { throw new Error('not docx'); }
  let size = 0; zip.forEach((_, f) => { size += f._data?.uncompressedSize || 0; });
  if (size > MAX_UNPACKED) throw new Error('too big');
  if (!zip.file('word/document.xml')) throw new Error('not docx');
  const warn = new Set(), files = {}, face = (k, b, i) => files[k + b + i] ??= loadFont(`${k}-${(b ? 'b' : '') + (i ? 'i' : '') || 'r'}.ttf`);
  const doc = await prepare(zip, warn); await readFonts(zip, face); step('layout');
  const base = document.createElement('style'); document.head.append(base);
  base.textContent = `body{margin:0;background:#fff}.sheet{position:absolute;left:0;top:0;width:max-content;font-kerning:${doc.kern ? 'normal' : 'none'};font-variant-ligatures:none}.sheet,.sheet *{hyphens:manual!important}.sheet sup,.sheet sub{line-height:0}.sheet>section>*{flex-shrink:0}.sheet>section>article:not(:last-of-type){margin-bottom:0!important}`;
  const host = await render(doc.main, doc), twin = doc.twin ? await render(doc.twin, doc) : null; if (twin) twin.style.visibility = 'hidden';
  const notes = takeNotes(host); if (paginate(host, twin, notes, n => step('pages', n))) warn.add('cut');
  twin?.remove(); placeAnchors(host, doc.anchors);
  const out = await draw(host, face, warn, (n, of) => step('draw', n, of)); if (out.letters < doc.letters) warn.add('text');
  return { ...out, expected: doc.letters, warn: [...warn] };
}

/* ---------- 5. talk to the editor ---------- */
if (window.parent !== window) {
  const wait = new Map(); let busy = false;
  const loadFont = name => new Promise((ok, no) => { wait.set(name, [ok, no]); parent.postMessage({ word: 'font', name }, '*'); });
  addEventListener('message', async e => {
    if (e.source !== parent) return;
    const d = e.data || {};
    if (d.font) { const w = wait.get(d.font); if (w) { if (d.data) w[0](d.data); else w[1](new Error('font')); } return; }
    if (!d.docx && !d.book || busy) return;
    busy = true;
    try { const r = await (d.book ? convertBook : convert)(d.book || d.docx, loadFont, (stage, n, of) => parent.postMessage({ word: 'step', stage, n, of }, '*'), Math.min(3, Math.max(.5, +d.size || 1))); parent.postMessage({ word: 'done', ...r }, '*', [r.bytes.buffer]); }
    catch (err) { parent.postMessage({ word: 'fail', error: String(err?.message || err), stack: String(err?.stack || '') }, '*'); }
  });
  parent.postMessage({ word: 'ready' }, '*');
}
