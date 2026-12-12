"""scripts/extract_spacetrack_gp.py: which master-list objects are asked from Space-Track."""
from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
spec = importlib.util.spec_from_file_location("extract_spacetrack_gp", ROOT / "scripts/extract_spacetrack_gp.py")
ex = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ex)


def row(norad, covers, primary, status="derelict", regime="CISLUNAR_HEO"):
    return {"norad": norad, "covers_window": covers, "primary_ephem": primary, "status": status, "regime": regime}


class WantedTest(unittest.TestCase):
    def test_gp_objects_are_asked_every_run(self):
        # 2026-12-05: XMM-Newton's Ariane 5 stage had a fresh GP in the previous master list, was therefore not asked,
        # dropped out of spacetrack.tsv and came back flagged "stale-gp; GP 2026-10-21, 45 d old" from an older source
        master = [
            row("25990", "Y", "spacetrack_gp:25990[2026-11-21..2026-11-21] (window; GP 2026-11-21)"),      # fresh GP: still asked
            row("25989", "Y", "horizons:-125989[1999-12-10..2027-01-03] (window)", status="active"),       # Horizons covers it
            row("3954", "", "STALE spacetrack_gp:3954[2026-08-05..2026-08-05]"),                            # nothing covers it
            row("2765", "stale-gp", "spacetrack_gp:2765[2026-10-15..2026-10-15] (stale-gp; GP 2026-10-15, 51 d old)"),
            row("1234", "", "", status="decayed"), row("80001", "", ""), row("", "", ""),                    # ended, analyst id, no id
            row("4321", "", "", regime="OTHER"),
        ]
        self.assertEqual(sorted(ex.wanted(master)), ["25990", "2765", "3954"])


if __name__ == "__main__":
    unittest.main()
