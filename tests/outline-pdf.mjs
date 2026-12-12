// A test PDF with a nested outline (bookmarks), built with pdf-lib: real documents are never committed.
import { PDFDocument, PDFName, PDFHexString, StandardFonts } from 'pdf-lib';

// tree: [{ title, page (0-based), top?, open?, kids? }]
export async function makeOutlinedPdf(pages, tree) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) { const p = doc.addPage([595, 842]); p.drawText(`Page ${i + 1}`, { x: 60, y: 780, size: 24, font }); }
  const ctx = doc.context, pg = doc.getPages();
  const vis = m => m.open === false ? 0 : (m.kids || []).reduce((s, k) => s + 1 + vis(k), 0);
  const build = (items, parent) => {
    const refs = items.map(() => ctx.nextRef());
    items.forEach((m, k) => {
      const d = { Title: PDFHexString.fromText(m.title), Parent: parent, Dest: ctx.obj([pg[m.page].ref, 'XYZ', null, m.top ?? null, null]) };
      if (k) d.Prev = refs[k - 1];
      if (k < items.length - 1) d.Next = refs[k + 1];
      if (m.kids?.length) { const kr = build(m.kids, refs[k]); d.First = kr[0]; d.Last = kr.at(-1); d.Count = m.open === false ? -m.kids.length : vis(m); }
      ctx.assign(refs[k], ctx.obj(d));
    });
    return refs;
  };
  const root = ctx.nextRef(), top = build(tree, root);
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: top[0], Last: top.at(-1), Count: tree.reduce((s, m) => s + 1 + vis(m), 0) }));
  doc.catalog.set(PDFName.of('Outlines'), root);
  return Buffer.from(await doc.save());
}

export const SAMPLE = [
  { title: 'Аннотация', page: 0 },
  { title: 'Введение', page: 1, kids: [
    { title: 'Урок 1', page: 2, kids: [{ title: '11 Шагов по повышению безопасности вашего компьютера', page: 3, top: 400 }] },
    { title: 'Урок 2', page: 4, open: false, kids: [{ title: '9 Мифов', page: 5 }] },
  ] },
  { title: 'Заключение', page: 6 },
];
