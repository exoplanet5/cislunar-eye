"""scripts/extract_localfit.py: state files with a <SOURCE> glob follow the newest local Find_Orb fit, with their
manual.tsv row; the fixture is the elements block of ../Change3/mpecs/2013-070B_2026-11-30.html (Chang'e 3 R/B followed
../Change3 this way until 2026-11-30, when it moved to the ../neocpsat combined page).

    ~/.venvs/astro313/bin/python -I -m unittest discover -s tests -p 'test_*.py'
"""
import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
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

    def test_custody_states_follow_the_newest_epoch_with_their_json(self):
        # ../droab-dynamics/states (src/custody.py): dro-X_<date>.txt in hpop's paste format, a .json with the solution
        # and an _elements.txt the glob must not take; DRO-A followed them this way from 2026-12-21
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            st = d / "droab-dynamics" / "states"
            st.mkdir(parents=True)
            state = ("<EPOCH>{}T00:00:00.0000</EPOCH>\n<X>244974125.32587892</X>\n<Y>203396048.46209928</Y>\n"
                     "<Z>122733381.36086817</Z>\n<X_DOT>-634.0769346664158</X_DOT>\n<Y_DOT>918.8414003133829</Y_DOT>\n"
                     "<Z_DOT>492.4066303876298</Z_DOT>")
            (st / "dro-A_2026-11-30.txt").write_text(state.format("2026-11-30"))
            (st / "dro-A_2026-12-20.txt").write_text(state.format("2026-12-20"))
            (st / "dro-A_2026-12-20_elements.txt").write_text("Orbital elements:  DRO-A\nEpoch 2026 Dec 20.000801 TT\n")
            (st / "dro-A_2026-12-20.json").write_text(json.dumps({
                "object": "DRO-A", "status": "BURN, EPOCH OPEN", "frame": "Earth-centred ICRF", "amr_m2_kg": 0.01352796200557779,
                "sigma_pos_km": [12.96, 10.94, 6.41], "n_obs": 18, "n_used": 18, "nights": 3, "weighted_rms": 0.4155,
                "first_obs": "2026-11-30T18:06:49.730", "last_obs": "2026-12-20T11:33:53.940",
                "manoeuvre": {"burn": {"utc": "2026-12-07 23:28", "window": ["2026-11-24 08:24", "2026-12-11 06:24"], "dv_mm_s": 196.8}}}))
            sv = d / "statevec"
            sv.mkdir()
            (sv / "DRO-A.txt").write_text(f"<EPOCH>2026-10-25T00:00:00</EPOCH>\n<SOURCE>{st}/dro-A_????-??-??.txt</SOURCE>\n")
            manual = d / "manual.tsv"
            manual.write_text("\n".join([HEADER, row("statevec/DRO-A.txt", "DRO-A", "2026-10-25", "user note")]) + "\n")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(L.run(sv, manual, d), 0)
            self.assertNotIn("skipped", out.getvalue())                                        # _elements.txt not matched
            text = (sv / "DRO-A.txt").read_text()
            self.assertIn("<EPOCH>2026-12-20T00:00:00.000</EPOCH>\n<X>244974125.3259</X>", text)
            self.assertIn("<Z_DOT>492.4066</Z_DOT>\n<AMR>0.013528</AMR>\n<CR>1.0</CR>", text)
            self.assertTrue(text.rstrip().endswith("dro-A_2026-12-20.txt</FIT>"), text)
            from cle.adapters.hpop import read_state, read_force                             # what the adapter reads back
            _, epoch, rv = read_state(sv / "DRO-A.txt")
            self.assertEqual(epoch, "2026-12-20T00:00:00.000")
            self.assertLess(abs(rv[0] - 244974.12532587892), 1e-6)
            self.assertEqual(read_force(sv / "DRO-A.txt"), {"amr": 0.013528, "cr": 1.0})
            new = dict(zip(HEADER.split("\t"), manual.read_text().split("\n")[1].split("\t")))
            self.assertEqual(new["ephem_sources"], "statevec:catalog/statevec/DRO-A.txt[2026-12-20..2026-12-20]")
            self.assertEqual((new["a_km"], new["e"]), ("2", "0.5"))                            # no Earth conic for a DRO
            self.assertEqual(new["notes"], "droab-dynamics custody 2026-12-20: BURN, EPOCH OPEN; 18 obs 11-30..12-20, 3 nights, "
                             "rms 0.42″, 1σ 18 km; burn near 12-07 (11-24..12-11, 197 mm/s), earlier track is post-burn")
            self.assertLessEqual(len(new["notes"]), 180, "build_master keeps 180 characters of a source note")
            before = manual.read_text(), text
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(L.run(sv, manual, d), 0)                                     # idempotent
            self.assertEqual((manual.read_text(), (sv / "DRO-A.txt").read_text()), before)

    def test_custody_ephem_row_follows_its_file(self):
        """A manual.tsv row naming a custody ephemeris gets the file's last position date, table span and note."""
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            data = d / "change6" / "page" / "src" / "c3d" / "data"
            data.mkdir(parents=True)
            ms = lambda iso: L.Time(iso, scale="utc").unix * 1e3                                       # noqa: E731
            (data / "ce6_ephem.json").write_text(json.dumps({
                "meta": {"built_utc": "2026-12-26T06:56:46Z", "t0_ms": ms("2025-11-09T00:00:00"), "step_s": 3600.0, "n": 10777,
                         "obs_first_ms": ms("2025-11-28T00:45:15"), "obs_last_ms": ms("2026-12-25T15:48:01"), "n_obs": 254},
                "burns": [{"t_ms": ms("2026-12-05T16:07:00"), "dv_ms": 0.1}, {"t_ms": ms("2026-12-13T18:56:00"), "dv_ms": 0.1}],
                "custody": {"verdict": "held, solution needs new nodes"}}))
            ref = "change6/page/src/c3d/data/ce6_ephem.json"
            old = row("custody/change6", "Chang'e-6 orbiter", "x", "user note").replace(
                "statevec:catalog/custody/change6[x..x]", f"custody_ephem:{ref}@2026-01-01[2026-01-01..2026-01-01]")
            gone = old.replace(ref, "nowhere/ce6_ephem.json")
            manual = d / "manual.tsv"
            manual.write_text("\n".join([HEADER, old, gone]) + "\n")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(L.run(d / "no-statevec", manual, d), 0)
            lines = manual.read_text().split("\n")
            new = dict(zip(HEADER.split("\t"), lines[1].split("\t")))
            self.assertEqual(new["ephem_sources"], f"custody_ephem:{ref}@2026-12-25[2025-11-09..2027-02-01]")
            self.assertEqual(new["notes"], "change6 custody, built 2026-12-26: 254 positions 2025-11-28..2026-12-25, 2 burns "
                                           "(last 12-13); held, solution needs new nodes; no-burn prediction to 2027-02-01")
            self.assertEqual(lines[2], gone)                                                   # no file: kept as it is
            self.assertIn("not here", out.getvalue())


if __name__ == "__main__":
    unittest.main()
