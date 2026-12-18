"""The press's painting turns through merecatholicity.com's paintings (owner, 2026-11-24).

`press/src/art.ts` names each painting; a name without its two files under `press/static/art/`
(`-d` for a desktop, `-m` for a phone) would fail in silence, a blank fade every lap. Augustine
leads, because the stylesheet draws it before any script runs.
"""
import re
import unittest
from pathlib import Path

PRESS = Path(__file__).resolve().parents[2] / "press"
ART = (PRESS / "src/art.ts").read_text(encoding="utf-8")


class PressArt(unittest.TestCase):
    def test_every_still_has_both_files(self):
        """Each shelf holds one curated still painting (no slideshows, owner 2026-12-18) with both
        -d and -m WebP files drawn on body::before in press.css. America's am-sky is the sole
        left-corner accent."""
        css = (PRESS / "src/press.css").read_text(encoding="utf-8")
        block = re.search(r"const STILLS[^=]*=\s*\{(.*?)\};", ART, re.S).group(1)
        names = re.findall(r'\["([a-z-]+)",\s*(?:true|false)\]', block)
        self.assertGreaterEqual(len(names), 10)
        self.assertEqual(len(names), len(set(names)), "each shelf has its own distinct still")
        for n in names:
            for size in ("d", "m"):
                self.assertTrue((PRESS / f"static/art/{n}-{size}.webp").is_file(), f"{n}-{size}.webp")
                self.assertIn(f"/art/{n}-{size}.webp", css)
        # America's flag is the sole left-corner image
        for size in ("d", "m"):
            self.assertTrue((PRESS / f"static/art/am-sky-{size}.webp").is_file())
            self.assertIn(f"/art/am-sky-{size}.webp", css)
        expected = {f"{n}-{s}.webp" for n in (*names, "am-sky") for s in ("d", "m")}
        actual = {p.name for p in (PRESS / "static/art").glob("*.webp")}
        self.assertEqual(actual, expected, "unexpected or orphaned files in static/art/")
        for dropped in ("pt-christ", "cl-eyes"):
            self.assertNotIn(dropped, css)
            for size in ("d", "m"):
                self.assertFalse((PRESS / f"static/art/{dropped}-{size}.webp").exists())
        self.assertNotIn("html::before", css)
        self.assertNotIn("setTimeout(turn", ART)
        views = (PRESS / "src/views.ts").read_text(encoding="utf-8")
        theme = (PRESS / "src/theme.ts").read_text(encoding="utf-8")
        self.assertNotIn("CORNER_SLOT", views)
        self.assertNotIn("pt-christ", views)
        self.assertNotIn('"plain"', theme)

    def test_every_painting_keeps_its_feather(self):
        """The feather is baked into each painting's alpha, never a CSS mask (press.css), so a
        recompression that drops it fails in silence: the Deësis Christ lost its feather to one
        (2026-11-26, #97) and stood in the corner of All as a hard-edged block on every screen.
        A lossy WebP keeps its alpha in an ALPH chunk; a solid opaque plane compresses to under
        100 bytes, every feathered painting's to over 3,500. No decoder needed."""
        for p in sorted((PRESS / "static/art").glob("*.webp")):
            chunks, b, i = {}, p.read_bytes(), 12
            self.assertEqual((b[:4], b[8:12]), (b"RIFF", b"WEBP"), p.name)
            while i + 8 <= len(b):
                n = int.from_bytes(b[i + 4:i + 8], "little")
                chunks[b[i:i + 4]] = n
                i += 8 + n + (n & 1)
            if b"VP8L" in chunks:   # lossless: the alpha rides inside the image data
                continue
            self.assertGreater(chunks.get(b"ALPH", 0), 1000,
                               f"{p.name}: no feathered alpha (opaque, or its alpha dropped)")


if __name__ == "__main__":
    unittest.main()
