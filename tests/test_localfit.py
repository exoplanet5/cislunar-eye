"""scripts/extract_localfit.py: state files with a <SOURCE> glob follow the newest local Find_Orb fit, with their
manual.tsv row; the fixture is the elements block of ../Change3/mpecs/2013-070B_2026-11-30.html (Chang'e 3 R/B followed
../Change3 this way until 2026-11-30, when it moved to the ../neocpsat combined page).

    ~/.venvs/astro313/bin/python -I -m unittest discover -s tests -p 'test_*.py'
"""
import contextlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FIX = ROOT / "tests/fixtures/localfit"
spec = importlib.util.spec_from_file_location("extract_localfit", ROOT / "scripts/extract_localfit.py")
L = importlib.util.module_from_spec(spec)
spec.loader.exec_module(L)

HEADER = (ROOT / "catalog/sources/manual.tsv").read_text().split("\n", 1)[0]


def row(ref, name, date, notes):
    return "\t".join(["manual", ref, name, "", "", "", "", "rocket_body", "CISLUNAR_HEO", "unknown", "", "1", "2", "0.5", "10",
                      "3", "4", "2026-01-01T00:00:00Z", "earth", f"statevec:catalog/{ref}[{date}..{date}]", "Y", notes])


class LocalFitTest(unittest.TestCase):
    def test_parse_pseudo_mpec(self):
        f = L.parse_fit(FIX / "2013-070B_2026-11-30.html")
        self.assertEqual(f["utc"], "2026-11-28T23:58:50.816")            # Nov 29.0 TT
        self.assertEqual(f["amr"], 0.0091377)
        self.assertEqual((f["P"], f["a"], f["e"], f["i"], f["q"], f["Q"]),
                         ("16.8538", "277676.974", "0.7366696", "77.19031", "73120.7634", "482233.185"))
        self.assertEqual(f["obs"], "84 of 87 observations 2026 Nov. 10-29, mean residual 0.52 arcsec")
        # Find_Orb's own hourly vectors at Nov 29.0 TT (../Change3/fo/2026-11-30/nom_vec1h), km and km/s
        ref = [287047.5218775, -24555.4962750, -7029.3822553, -0.8127199535, 0.2432985688, 0.7817438030]
        self.assertLess(np.linalg.norm(f["rv"][:3] - ref[:3]), 0.05)
        self.assertLess(np.linalg.norm(f["rv"][3:] - ref[3:]), 1e-6)

    def test_import_newest_fit_with_its_row(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            fits = d / "fits"
            fits.mkdir()
            text = (FIX / "2013-070B_2026-11-30.html").read_text()
            (fits / "2013-070B_2026-11-30.html").write_text(text)
            (fits / "2013-070B_2026-12-31.html").write_text(text.replace("Epoch 2026 Nov 29.0 TT", "Epoch 2026 Nov 13.0 TT"))
            sv = d / "statevec"
            sv.mkdir()
            (sv / "X.txt").write_text(f"<EPOCH>2026-11-12T23:58:50.816</EPOCH>\n<SOURCE>{fits}/2013-070B_*.html</SOURCE>\n")
            (sv / "Y.txt").write_text("<EPOCH>2026-10-25T00:00:00</EPOCH>\n")              # no SOURCE: never touched
            other = row("statevec/Y.txt", "DRO-A", "2026-10-25", 'user note, "quoted"')
            manual = d / "manual.tsv"
            manual.write_text("\n".join([HEADER, other, row("statevec/X.txt", "CE3 R/B", "2026-11-12", "old")]) + "\n")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(L.run(sv, manual, d), 0)
            st = (sv / "X.txt").read_text()
            self.assertIn("<EPOCH>2026-11-28T23:58:50.816</EPOCH>", st)                     # the latest epoch, not name
            self.assertIn("<AMR>0.0091377</AMR>\n<CR>1.0</CR>", st)
            self.assertIn(f"<SOURCE>{fits}/2013-070B_*.html</SOURCE>", st)
            self.assertTrue(st.rstrip().endswith("2013-070B_2026-11-30.html</FIT>"), st)
            self.assertEqual((sv / "Y.txt").read_text(), "<EPOCH>2026-10-25T00:00:00</EPOCH>\n")
            lines = manual.read_text().split("\n")
            self.assertEqual(lines[1], other)                                                 # byte-identical
            new = dict(zip(HEADER.split("\t"), lines[2].split("\t")))
            self.assertEqual(new["ephem_sources"], "statevec:catalog/statevec/X.txt[2026-11-28..2026-11-28]")
            self.assertEqual((new["a_km"], new["e"], new["perigee_km"], new["elem_epoch"]),
                             ("277676.974", "0.7366696", "73120.7634", "2026-11-28T23:58:50Z"))
            self.assertIn("free radiation pressure AMR 0.0091377", new["notes"])
            self.assertEqual(lines[-1], "")                                                   # trailing newline kept
            before = manual.read_text(), st
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(L.run(sv, manual, d), 0)                                   # idempotent
            self.assertEqual((manual.read_text(), (sv / "X.txt").read_text()), before)
            self.assertIn("up to date", out.getvalue())

    def test_no_match_keeps_the_file_and_a_missing_row_fails(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            sv = d / "statevec"
            sv.mkdir()
            kept = "<EPOCH>2026-11-12T23:58:50.816</EPOCH>\n<SOURCE>nowhere/*.html</SOURCE>\n"
            (sv / "X.txt").write_text(kept)
            manual = d / "manual.tsv"
            manual.write_text(HEADER + "\n")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(L.run(sv, manual, d), 0)                                   # the LAN server: no ../Change3
            self.assertEqual((sv / "X.txt").read_text(), kept)
            (sv / "X.txt").write_text(f"<SOURCE>{FIX}/*.html</SOURCE>\n")
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(L.run(sv, manual, d), 1)                                   # no manual.tsv row for it


if __name__ == "__main__":
    unittest.main()
