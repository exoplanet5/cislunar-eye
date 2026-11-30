#!/usr/bin/env python3
"""`make extract` step localfit: state vectors that follow a local Find_Orb fit (a project such as ../Change3).

A state file in catalog/statevec/ that carries <SOURCE>glob</SOURCE> (relative to the project root, e.g.
../Change3/mpecs/2013-070B_*.html) follows the matching Find_Orb pseudo-MPEC (or elements.txt) with the latest epoch:
  - the epoch state relative to the central body (Earth, J2000 equator, AU and mAU/day) becomes <EPOCH> (UTC) and
    <X>..<Z_DOT> (m, m/s); a fitted AMR becomes <AMR> with <CR>1</CR> (cle.adapters.hpop: cannonball radiation pressure,
    the same push as Find_Orb's); <FIT> names the file imported;
  - the manual.tsv row naming the file gets the fit's elements, the [date..date] of the new epoch and a provenance note.
Nothing is written when that fit is already imported. No match (the LAN server has no ../Change3) keeps the file as it
is, so the copy deploy.sh sends stays in use there.

    ~/.venvs/astro313/bin/python -I scripts/extract_localfit.py
"""
from __future__ import annotations

import glob
import html
import re
import sys
from datetime import datetime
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


def newest(pattern: str, root: Path = ROOT):
    """The fit with the latest epoch among the files the glob matches (None when nothing matches)."""
    fits = []
    for name in sorted(glob.glob(str(root / pattern))):
        try:
            fits.append(parse_fit(Path(name)))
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


def update_row(row: dict, name: str, fit: dict) -> dict:
    """A manual.tsv row (src_ref statevec/<name>) with the fit's elements, epoch date and provenance note."""
    date, ref = fit["utc"][:10], f"statevec:catalog/statevec/{name}"
    row["ephem_sources"] = ";".join(f"{ref}[{date}..{date}]" if x.startswith(ref + "[") else x
                                    for x in row["ephem_sources"].split(";"))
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
    if edits:
        manual.write_text("\n".join(lines))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(run())
