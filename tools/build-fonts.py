"""Trims Archivo (SIL Open Font License 1.1) to what the game shows.

  npm pack @fontsource-variable/archivo   (and unpack it)
  pip install fonttools brotli
  python3 tools/build-fonts.py <unpacked package>/files src/ui/fonts

Upright: weights 400 to 800, for reading. Italic: the widest and heaviest cut only, for the title, the score and the calls.
"""
import sys
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

source, out = sys.argv[1:3]
TEXT = "".join(map(chr, range(0x20, 0x7F))) + "\u00a0\u00b7\u00d7\u2013\u2018\u2019\u201c\u201d\u2026\u2032\u2033"
for name, file, axes in (
    ("archivo", "archivo-latin-wght-normal.woff2", {"wght": (400, 800)}),
    ("archivo-wide-italic", "archivo-latin-wdth-italic.woff2", {"wght": 800, "wdth": 125}),
):
    font = instantiateVariableFont(TTFont(f"{source}/{file}"), axes)
    options = Options(flavor="woff2", layout_features=["kern", "liga", "tnum", "ccmp", "mark"])
    cut = Subsetter(options)
    cut.populate(text=TEXT)
    cut.subset(font)
    font.flavor = "woff2"
    font.save(f"{out}/{name}.woff2")
    print(name, sorted({f.FeatureTag for f in font["GSUB"].table.FeatureList.FeatureRecord}), [hex(ord(c)) for c in TEXT if ord(c) not in font.getBestCmap()])
