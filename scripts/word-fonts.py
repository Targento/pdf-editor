"""Fonts for opening Word documents (word/fonts): free fonts with the same letter widths as the Microsoft ones.

Microsoft fonts must not be redistributed. The sources are npm packages @expo-google-fonts/* (SIL Open Font License):
tinos = Times New Roman, arimo = Arial, carlito = Calibri, cousine = Courier New.
There is no free twin of Cambria with Cyrillic letters, so cambric is tinos with every letter stretched to the width
that Cambria gives it (word-fonts-widths.json: only the numbers, no outlines).
Only the letters that documents need are kept. A changed font must not use its reserved name, so it gets a new one.

Usage: pip install fonttools; npm i @expo-google-fonts/{tinos,arimo,carlito,cousine}
       python scripts/word-fonts.py <node_modules> word/fonts
"""
import json, sys
from pathlib import Path
from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

SRC, OUT = Path(sys.argv[1]) / '@expo-google-fonts', Path(sys.argv[2])
NAMES = {'tinos': 'PDFed Serif T', 'arimo': 'PDFed Sans A', 'carlito': 'PDFed Sans C', 'cousine': 'PDFed Mono C', 'cambric': 'PDFed Serif C'}
FACES = {'': '400Regular', 'b': '700Bold', 'i': '400Regular_Italic', 'bi': '700Bold_Italic'}
KEEP = [(0x20, 0x24F), (0x2B0, 0x52F), (0x1E00, 0x1EFF), (0x2000, 0x22FF), (0x2500, 0x27BF), (0xFB01, 0xFB02)]

WIDTHS = json.loads(Path(__file__).with_name('word-fonts-widths.json').read_text())


def stretch(f, packed):
    glyf, hmtx, k = f['glyf'], f['hmtx'], f['head'].unitsPerEm / 2048
    for g in f.getGlyphOrder():  # accented letters become plain outlines: their parts are stretched differently
        if glyf[g].isComposite():
            pen = TTGlyphPen(None)
            rec = DecomposingRecordingPen(f.getGlyphSet())
            f.getGlyphSet()[g].draw(rec)
            rec.replay(pen)
            glyf[g] = pen.glyph()
    cmap, done = f.getBestCmap(), set()
    for run in packed.split(';'):
        start, ws = run.split(':')
        for i, w in enumerate(ws.split(',')):
            g = cmap.get(int(start, 16) + i)
            if not g or g in done or not hmtx[g][0]:
                continue
            done.add(g)
            x = round(int(w) * k) / hmtx[g][0]
            if glyf[g].numberOfContours > 0:
                glyf[g].coordinates.scale((x, 1))
                glyf[g].coordinates.toInt()
                glyf[g].recalcBounds(glyf)
            hmtx[g] = (round(int(w) * k), getattr(glyf[g], 'xMin', 0) or 0)
    for t in ('GPOS', 'kern'):  # the pairs belong to the old widths
        if t in f:
            del f[t]


OUT.mkdir(parents=True, exist_ok=True)
for fam, name in NAMES.items():
    for tag, face in FACES.items():
        src = 'tinos' if fam == 'cambric' else fam
        f = TTFont(SRC / src / face / f'{src.capitalize()}_{face}.ttf')
        o = subset.Options(hinting=False, layout_features=['kern', 'mark', 'mkmk', 'ccmp', 'locl'], notdef_outline=True, name_IDs=[0, 1, 2, 13, 14], glyph_names=False)
        s = subset.Subsetter(o)
        s.populate(unicodes=[u for a, b in KEEP for u in range(a, b + 1)])
        s.subset(f)
        if fam == 'cambric':
            stretch(f, WIDTHS[tag])
        style = {'': 'Regular', 'b': 'Bold', 'i': 'Italic', 'bi': 'Bold Italic'}[tag]
        f['name'].names = [n for n in f['name'].names if n.nameID in (0, 13, 14)]
        for i, v in {1: name, 2: style, 4: f'{name} {style}', 6: f'{name} {style}'.replace(' ', '')}.items():
            f['name'].setName(v, i, 3, 1, 0x409)
        if 'STAT' in f:  # style names of a variable family: useless here, and Firefox reports it as broken
            del f['STAT']
        f['glyf'].padding = 4  # fontkit loses letters after a glyph of odd length
        f.save(OUT / f'{fam}-{tag or "r"}.ttf')
    text = (SRC / ('tinos' if fam == 'cambric' else fam) / 'LICENSE_FONT').read_text('utf8')
    (OUT / f'{fam}-OFL.txt').write_text(text, 'utf8', newline='\n')
