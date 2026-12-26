#!/usr/bin/env python3
"""`make extract` step localfit: state vectors that follow a local fit or a custody solution in a sibling project.

A state file in catalog/statevec/ that carries <SOURCE>glob</SOURCE> (relative to the project root) follows the matching
file with the latest epoch. Two kinds of file are read:
  - a Find_Orb pseudo-MPEC or elements.txt (e.g. ../Change3/mpecs/2013-070B_*.html): the epoch state relative to the
    central body (Earth, J2000 equator, AU and mAU/day) becomes <EPOCH> (UTC) and <X>..<Z_DOT> (m, m/s); a fitted AMR
    becomes <AMR> with <CR>1</CR> (cle.adapters.hpop: cannonball radiation pressure, the same push as Find_Orb's);
  - a custody state in hpop's paste format (e.g. ../droab-dynamics/states/dro-A_????-??-??.txt: m, m/s, Earth-centred
    ICRF, UTC), taken as it is, with its .json beside it when there is one (droab-dynamics src/custody.py: status,
    AMR, 1σ, positions and nights, a fitted burn) for <AMR>/<CR>1 and the note. The custody fits use cannonball radiation
    pressure with Cr 1 and check their state with hpop, so hpop with the same AMR reproduces their orbit.
<FIT> names the file imported. The manual.tsv row naming the state file gets the [date..date] of the new epoch and a
provenance note (a Find_Orb fit also its elements). Nothing is written when that file is already imported. No match
(the LAN server has no ../Change3 or ../droab-dynamics) keeps the file as it is, so the copy deploy.sh sends stays in
use there.

A manual.tsv row whose ephem_sources holds `custody_ephem:<file>@<date>[<date>..<date>]` (a custody project's state
table, e.g. ../change6/page/src/c3d/data/ce6_ephem.json; cle.adapters.custody) gets the file's last observation
date after the @, its table span in the brackets and a note on the solution, read from the file's meta. A missing
file keeps the row (deploy.sh mirrors ../change6's data folder to the LAN server).

    ~/.venvs/astro313/bin/python -I scripts/extract_localfit.py
"""
from __future__ import annotations

import glob
import html
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from astropy.time import Time, TimeDelta

ROOT = Path(__file__).resolve().parents[1]
STATEVEC = ROOT / "catalog/statevec"
MANUAL = ROOT / "catalog/sources/manual.tsv"
AU_KM = 149597870.7
TAGS = ("X", "Y", "Z", "X_DOT", "Y_DOT", "Z_DOT")
MONTHS = {m: i for i, m in enumerate(("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), 1)}


def tag(text, name):
    m = re.search(rf"<{name}>\s*([^<]+?)\s*</{name}>", text, re.IGNORECASE)
    return m[1] if m else None


def parse_fit(path: Path) -> dict:
    """Epoch (TT and UTC), geocentric state (km, km/s), AMR, elements and arc of a Find_Orb pseudo-MPEC / elements.txt."""
    text = html.unescape(re.sub(r"<[^>]+>", "", path.read_text(errors="replace")))
    m = re.search(r"Epoch (\d{4}) ([A-Z][a-z]{2}) +([\d.]+) TT(?:; AMR ([\d.eE+-]+))?", text)
    if not m:
        raise ValueError(f"{path.name}: no Find_Orb 'Epoch ... TT' line")
    day = float(m[3])
    tt = Time(datetime(int(m[1]), MONTHS[m[2]], 1), scale="tt") + TimeDelta(day - 1, format="jd")
    s = re.search(r"State vector relative to central body:\s*#?\s*([-+\d.\s]+?)\s*AU\s*#?\s*([-+\d.\s]+?)\s*mAU/day", text)
    if not s:
        raise ValueError(f"{path.name}: no 'State vector relative to central body'")
    r = np.array(s[1].split(), dtype=float) * AU_KM
    v = np.array(s[2].split(), dtype=float) * 1e-3 * AU_KM / 86400
    if r.shape != (3,) or v.shape != (3,) or not 1e4 < np.linalg.norm(r) < 3e6:
        raise ValueError(f"{path.name}: |r| {np.linalg.norm(r):.4g} km is not an Earth-centred cislunar state")

    def num(pattern):
        x = re.search(pattern, text, re.MULTILINE)
        return x[1] if x else ""
    obs = re.search(r"(\d+) of (\d+) observations (.+?); mean residual (\d*)\"\.?(\d+)", text)
    return {"file": path, "tt": tt, "utc": tt.utc.isot, "rv": np.concatenate([r, v]), "amr": float(m[4]) if m[4] else None,
            "epoch_text": f"{m[1]} {m[2]} {m[3]} TT", "P": num(r"^P\s+([\d.]+)d"), "a": num(r"^a\s*([\d.]+)"),
            "e": num(r"^e\s+([\d.]+)"), "i": num(r"Incl\.\s+([\d.]+)"), "q": num(r"^q\s+([\d.]+)"), "Q": num(r"\bQ\s+([\d.]+)"),
            "obs": f"{obs[1]} of {obs[2]} observations {obs[3]}, mean residual {obs[4] or 0}.{obs[5]} arcsec" if obs else ""}


def parse_state(path: Path) -> dict:
    """A custody state in hpop's paste format (m, m/s, Earth-centred ICRF, UTC epoch) and its .json sidecar, if any."""
    text = path.read_text(errors="replace")
    epoch = tag(text, "EPOCH")
    if not epoch:
        raise ValueError(f"{path.name}: no <EPOCH> tag")
    try:
        rv = np.array([float(tag(text, k)) for k in TAGS]) / 1e3
    except (TypeError, ValueError):
        raise ValueError(f"{path.name}: <X>..<Z_DOT> missing or not numbers") from None
    if not (np.isfinite(rv).all() and 1e4 < np.linalg.norm(rv[:3]) < 3e6 and np.linalg.norm(rv[3:]) < 20):
        raise ValueError(f"{path.name}: |r| {np.linalg.norm(rv[:3]):.4g} km is not an Earth-centred cislunar state in m")
    utc = Time(epoch.rstrip("Zz"), scale="utc")
    side = path.with_suffix(".json")
    meta = json.loads(side.read_text()) if side.exists() else {}
    if meta.get("frame") not in (None, "Earth-centred ICRF"):
        raise ValueError(f"{side.name}: frame {meta['frame']!r}, not Earth-centred ICRF")
    amr = meta.get("amr_m2_kg")
    return {"file": path, "tt": utc.tt, "utc": utc.isot, "rv": rv, "amr": float(amr) if amr else None, "kind": "state",
            "meta": meta}


def parse_any(path: Path) -> dict:
    """A paste-format state (it has an <EPOCH> tag) or a Find_Orb fit."""
    return parse_state(path) if tag(path.read_text(errors="replace"), "EPOCH") else parse_fit(path)


def newest(pattern: str, root: Path = ROOT):
    """The fit with the latest epoch among the files the glob matches (None when nothing matches)."""
    fits = []
    for name in sorted(glob.glob(str(root / pattern))):
        try:
            fits.append(parse_any(Path(name)))
        except ValueError as e:
            print(f"  skipped {name}: {e}")
    return max(fits, key=lambda f: (f["tt"].jd, f["file"].stat().st_mtime)) if fits else None


def shown(path) -> str:
    """A fit's path as the notes give it: ../<project>/... from this project, else absolute."""
    try:
        return "../" + str(Path(path).resolve().relative_to(ROOT.resolve().parent))
    except ValueError:
        return str(path)


def state_text(fit: dict, source: str) -> str:
    rv = fit["rv"] * 1e3
    lines = [f"<EPOCH>{fit['utc']}</EPOCH>"] + [f"<{k}>{x:.4f}</{k}>" for k, x in zip(TAGS, rv)]
    if fit["amr"]:
        lines += [f"<AMR>{fit['amr']:g}</AMR>", "<CR>1.0</CR>"]
    return "\n".join(lines + [f"<SOURCE>{source}</SOURCE>", f"<FIT>{shown(fit['file'])}</FIT>"]) + "\n"


def custody_note(fit: dict) -> str:
    """The provenance note of a custody state, within the 180 characters the catalog keeps of a source note
    (build_master.py): status, arc and 1-sigma, and a fitted burn. The radiation pressure and the propagation are the
    adapter's caveat (cle.adapters.hpop)."""
    m, day = fit["meta"], fit["utc"][:10]
    if not m:
        return f"state vector {shown(fit['file'])} (no custody .json beside it)"
    md = lambda x: str(x or "?")[5:10]
    parts = [f"{fit['file'].parent.parent.name} custody {day}: {m.get('status') or 'status ?'}"]
    if m.get("n_used") is not None:
        n = m["n_used"] if m.get("n_obs") in (None, m["n_used"]) else f"{m['n_used']} of {m['n_obs']}"
        parts.append(f"{n} obs {md(m.get('first_obs'))}..{md(m.get('last_obs'))}, {m.get('nights', '?')} nights, "
                     f"rms {m.get('weighted_rms', 0):.2f}″"
                     + (f", 1σ {float(np.linalg.norm(m['sigma_pos_km'])):.{0 if np.linalg.norm(m['sigma_pos_km']) >= 10 else 1}f} km"
                        if m.get("sigma_pos_km") else ""))
    burn = (m.get("manoeuvre") or {}).get("burn")
    if burn:
        win = burn.get("window") or ["?", "?"]
        parts.append(f"burn near {md(burn.get('utc'))} ({md(win[0])}..{md(win[-1])}, {burn.get('dv_mm_s', 0):.0f} mm/s), "
                     "earlier track is post-burn")
    return "; ".join(parts)


def update_row(row: dict, name: str, fit: dict) -> dict:
    """A manual.tsv row (src_ref statevec/<name>) with the fit's elements, epoch date and provenance note."""
    date, ref = fit["utc"][:10], f"statevec:catalog/statevec/{name}"
    row["ephem_sources"] = ";".join(f"{ref}[{date}..{date}]" if x.startswith(ref + "[") else x
                                    for x in row["ephem_sources"].split(";"))
    if fit.get("kind") == "state":            # Earth-centred conic elements mean nothing for a DRO: left as they are
        row["notes"] = custody_note(fit)
        return row
    for col, key in (("period_d", "P"), ("a_km", "a"), ("e", "e"), ("incl_deg", "i"), ("perigee_km", "q"), ("apogee_km", "Q")):
        if fit[key]:
            row[col] = fit[key]
    row["elem_epoch"] = fit["utc"][:19] + "Z"
    srp = f", free radiation pressure AMR {fit['amr']:g} m^2/kg" if fit["amr"] else ""
    row["notes"] = (f"local Find_Orb fit {shown(fit['file'])}: epoch state ({fit['epoch_text']}, geocentric J2000), "
                    f"{fit['obs']}{srp}; propagated with ../hpop"
                    + (" with cannonball radiation pressure (Cr 1, the same AMR)" if fit["amr"] else "")
                    + "; imported by scripts/extract_localfit.py")
    return row


CUSTODY_REF = re.compile(r"custody_ephem:([^@\[;]+)(@[^\[;]*)?\[[^\]]*\]")


def custody_meta(path: Path) -> dict:
    """What a custody ephemeris says about itself: meta, burns and the custody block (not the state grid)."""
    doc = json.loads(path.read_text())
    m = doc["meta"]
    day = lambda ms: datetime.fromtimestamp(ms / 1e3, timezone.utc).strftime("%Y-%m-%d")      # noqa: E731
    t1 = m["t0_ms"] + float(m["step_s"]) * 1e3 * (int(m["n"]) - 1)
    return {"t0": day(m["t0_ms"]), "t1": day(t1), "first": day(m["obs_first_ms"]), "last": day(m["obs_last_ms"]),
            "built": str(m.get("built_utc", ""))[:10], "n_obs": m.get("n_obs"), "burns": doc.get("burns") or [],
            "verdict": (doc.get("custody") or {}).get("verdict", "")}


def ephem_note(c: dict, path: Path) -> str:
    """At most 180 characters (build_master keeps that much of a source note)."""
    last_burn = max((b["t_ms"] for b in c["burns"]), default=None)
    rel = Path(shown(path)).parts
    project = rel[1] if rel[0] == ".." else path.parents[4].name if path.parent.match("page/src/c3d/data") else path.parent.name
    parts = [f"{project} custody, built {c['built']}: "
             f"{c['n_obs']} positions {c['first']}..{c['last']}, {len(c['burns'])} burns"
             + (f" (last {datetime.fromtimestamp(last_burn / 1e3, timezone.utc):%m-%d})" if last_burn else ""),
             c["verdict"], f"no-burn prediction to {c['t1']}"]
    note = "; ".join(p for p in parts if p)
    return note if len(note) <= 180 else note[:179] + "…"


def run_custody(lines: list, header: list, root: Path = ROOT) -> int:
    """Refresh the manual.tsv rows that name a custody ephemeris, in place; returns the number of rows changed."""
    col_src, col_notes, edits = header.index("ephem_sources"), header.index("notes"), 0
    for k in range(1, len(lines)):
        f = lines[k].split("\t")
        if len(f) != len(header) or not CUSTODY_REF.search(f[col_src]):
            continue
        ref = CUSTODY_REF.search(f[col_src])[1]
        path = root / ref
        if not path.exists():
            print(f"  {ref}: not here; kept {f[col_src]}")
            continue
        c = custody_meta(path)
        f[col_src] = CUSTODY_REF.sub(f"custody_ephem:{ref}@{c['last']}[{c['t0']}..{c['t1']}]", f[col_src])
        f[col_notes] = ephem_note(c, path)
        line = "\t".join(f)
        if line == lines[k]:
            print(f"  {ref}: up to date (positions to {c['last']})")
            continue
        lines[k] = line
        edits += 1
        print(f"  {ref}: positions to {c['last']}, table {c['t0']}..{c['t1']}, built {c['built']}")
    return edits


def run(statevec: Path = STATEVEC, manual: Path = MANUAL, root: Path = ROOT) -> int:
    """Import every <SOURCE>-tagged state file; manual.tsv is edited line by line (other rows stay byte-identical)."""
    lines = manual.read_text().split("\n")
    header = lines[0].split("\t")
    col = header.index("src_ref")
    edits, bad = 0, 0
    for path in sorted(statevec.glob("*.txt")):
        old = path.read_text()
        source = tag(old, "SOURCE")
        if not source:
            continue
        fit = newest(source, root)
        if fit is None:
            print(f"  {path.name}: no file matches {source}; kept {tag(old, 'FIT') or 'the current state'}")
            continue
        k = next((n for n, line in enumerate(lines) if n and line.split("\t")[col:col + 1] == [f"statevec/{path.name}"]), None)
        if k is None:
            print(f"  {path.name}: no manual.tsv row with src_ref statevec/{path.name}")
            bad += 1
            continue
        new = state_text(fit, source)
        row = update_row(dict(zip(header, lines[k].split("\t"))), path.name, fit)
        line = "\t".join(row[h] for h in header)
        if new == old and line == lines[k]:
            print(f"  {path.name}: up to date ({tag(new, 'FIT')})")
            continue
        path.write_text(new)
        lines[k] = line
        edits += 1
        print(f"  {path.name}: {tag(old, 'FIT') or 'state'} -> {tag(new, 'FIT')} (epoch {fit['utc']} UTC)")
    edits += run_custody(lines, header, root)
    if edits:
        manual.write_text("\n".join(lines))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(run())
