// A test PDF whose pages carry a watermark marked the way Acrobat and Word mark it: real documents are never committed.
import { PDFDocument, PDFName, PDFOperator, StandardFonts, rgb } from 'pdf-lib';

export const hexOf = s => Buffer.from(s, 'latin1').toString('hex').toUpperCase();

export async function makeWatermarkedPdf(pages = 2, mark = 'DRAFT') {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i + 1}`, { x: 60, y: 780, size: 24, font });
    p.pushOperators(PDFOperator.of('BDC', [PDFName.of('Artifact'), doc.context.obj({ Type: 'Pagination', Subtype: 'Watermark' })]));
    p.drawText(mark, { x: 150, y: 400, size: 90, font, color: rgb(0.8, 0.8, 0.8), opacity: 0.5 });
    p.pushOperators(PDFOperator.of('EMC'));
  }
  return Buffer.from(await doc.save());
}

// the decoded content of every page, joined
export async function pageText(buf) {
  const { decodePDFRawStream, PDFArray, PDFRawStream } = await import('pdf-lib');
  const doc = await PDFDocument.load(buf);
  return doc.getPages().map(pg => {
    const c = pg.node.get(PDFName.of('Contents')), refs = c instanceof PDFArray ? c.asArray() : [c];
    return refs.map(r => { const s = doc.context.lookup(r); return s instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(s).decode()).toString('latin1') : ''; }).join('\n');
  });
}
