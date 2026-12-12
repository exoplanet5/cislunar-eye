"""MPC observatory codes for the page's ground-site choice: ~/.find_orb/ObsCodes.htm -> web/assets/mpc_stations.json.

The MPC list gives each ground station its east longitude (deg) and the parallax constants rho cos phi', rho sin phi'
(Earth equatorial radii), which are the station's Earth-fixed position. Space-based and roving codes (no coordinates)
and 500 Geocentric are left out. The file is committed: the page builds without ~/.find_orb, and the list changes by a
few stations a month.   make stations
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = Path.home() / ".find_orb/ObsCodes.htm"
OUT = ROOT / "web/assets/mpc_stations.json"


def parse(text: str) -> list[list]:
    """[[code, east longitude deg, rho cos phi', rho sin phi', name], ...] in code order."""
    out = []
    for ln in text.splitlines():
        if not re.match(r"^[0-9A-Z]{3} ", ln):
            continue
        try:
            lon, c, s = float(ln[4:13]), float(ln[13:21]), float(ln[21:30])
        except ValueError:
            continue                                  # space-based or roving: no fixed coordinates
        if c == 0 and s == 0:
            continue                                  # 500 Geocentric
        out.append([ln[:3], round(lon, 5), round(c, 6), round(s, 6), " ".join(ln[30:].split())])
    return out


def main(argv=None) -> int:
    src = Path((argv or sys.argv[1:] or [SRC])[0])
    stations = parse(src.read_text(errors="replace"))
    if len(stations) < 2000:
        raise SystemExit(f"{src}: only {len(stations)} ground stations parsed; refusing to write {OUT.name}")
    meta = {"source": "Minor Planet Center ObsCodes (find_orb copy)", "n": len(stations),
            "list_date": datetime.fromtimestamp(src.stat().st_mtime, timezone.utc).strftime("%Y-%m-%d"),
            "columns": ["code", "east_lon_deg", "rho_cos_phi", "rho_sin_phi", "name"]}
    OUT.write_text(json.dumps({"meta": meta, "stations": stations}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(stations)} ground stations ({OUT.stat().st_size / 1024:.0f} kB), list of {meta['list_date']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
