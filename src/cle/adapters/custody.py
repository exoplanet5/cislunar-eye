"""Custody-ephemeris adapter: a geocentric state table that a sibling custody project writes (ARCHITECTURE.md AM18).

A `custody_ephem:<path>@<last obs date>[<table start>..<table end>]` reference (catalog/sources/manual.tsv, kept
current by scripts/extract_localfit.py; path from the project root)
names the ephemeris JSON of ../change6's 3D page (page/src/c3d/data/ce6_ephem.json), which `scripts/custody.py page`
rewrites after every custody run:
  meta     {t0_ms, step_s, n, frame "geocentric ICRF, km and km/s", ephemeris, amr_m2kg, obs_first_ms, obs_last_ms, ...}
  grid     {<object>: base64 little-endian float32 (n, 6) x y z vx vy vz, moon: ..., sun: ...} on t0 + k step (UTC)
  dense    {t0_ms, step_s, n, <object>}: a finer grid round a close lunar pass (2 min round the 2025 Dec 12 flyby, where
           the hourly states alone give a 96 km Hermite error), merged into the table
  quality  [{key back | fit | pred, label, t0_ms, t1_ms}]: back-propagated, reconstruction, prediction with no burn
  burns    [{t_ms, dv_ms, fit}]: the impulsive burns of the reconstruction
The object's columns are taken as they are (they are the custody solution: every burn, the solution's force model
and AMR) and Hermite-interpolated on the regime grid (cle.nbody.segments). float32 keeps about 0.03 km at lunar
distance. quality=fit over [first obs - 2 d, last obs + 2 d], extrap elsewhere, as for a find_orb fit; a burn inside
an hourly interval is smoothed over that hour (0.1-0.6 m/s burns: metres). The window must lie inside the table.

    python -I src/cle/adapters/custody.py <cid> ...      build (and save) targets
"""
from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import numpy as np

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from cle import nbody
from cle.adapters import primary
from cle.statetable import StateTable
from cle.timeutil import iso

ROOT = nbody.ROOT
PAD = 2 * 86400                 # fit over the observed arc +- 2 d, as cle.adapters.fo
BODIES = ("moon", "sun")        # the other grid columns of the page file


def load(path) -> dict:
    """The table: t_s (UTC POSIX s), rv (n, 6) km and km/s, and the file's meta, quality, burns and custody blocks."""
    path = Path(path)
    doc = json.loads(path.read_text())
    m = doc["meta"]
    if "geocentric ICRF" not in m.get("frame", "") or "km" not in m.get("frame", ""):
        raise ValueError(f"{path.name}: frame {m.get('frame')!r}, not geocentric ICRF km, km/s")
    names = [k for k in doc["grid"] if k not in BODIES]
    if len(names) != 1:
        raise ValueError(f"{path.name}: grid columns {list(doc['grid'])}: expected one object besides {BODIES}")
    rv = np.frombuffer(base64.b64decode(doc["grid"][names[0]]), dtype="<f4").astype(float)
    n = int(m["n"])
    if rv.size != 6 * n:
        raise ValueError(f"{path.name}: {rv.size} values for n = {n} states")
    rv = rv.reshape(n, 6)
    r = np.linalg.norm(rv[:, :3], axis=1)
    if not (np.isfinite(rv).all() and (r > 6378).all() and (r < 3e6).all()):
        raise ValueError(f"{path.name}: states are not geocentric cislunar positions in km")
    t = m["t0_ms"] / 1e3 + float(m["step_s"]) * np.arange(n)
    d = doc.get("dense") or {}
    if d.get(names[0]):
        yd = np.frombuffer(base64.b64decode(d[names[0]]), dtype="<f4").astype(float).reshape(int(d["n"]), 6)
        td = d["t0_ms"] / 1e3 + float(d["step_s"]) * np.arange(int(d["n"]))
        keep = (t < td[0] - 1e-3) | (t > td[-1] + 1e-3)                  # the dense samples replace the hourly ones there
        t, rv = np.concatenate([t[keep], td]), np.vstack([rv[keep], yd])
        order = np.argsort(t)
        t, rv = t[order], rv[order]
    return {"name": names[0], "t_s": t, "rv": rv, "meta": m, "quality": doc.get("quality", []),
            "burns": doc.get("burns", []), "custody": doc.get("custody") or {}}


def interpolator(tab):
    """rv(t): cubic Hermite through the table's positions and velocities; refuses times outside it."""
    t, rv = tab["t_s"], tab["rv"]

    def at(x):
        x = np.atleast_1d(np.asarray(x, dtype=float))
        if x.size and (x.min() < t[0] - 1e-6 or x.max() > t[-1] + 1e-6):
            raise ValueError(f"time outside the custody table {iso(t[0])}..{iso(t[-1])}")
        i = np.clip(np.searchsorted(t, x, side="right") - 1, 0, len(t) - 2)
        h = t[i + 1] - t[i]
        u = ((x - t[i]) / h)[:, None]
        a, b = rv[i], rv[i + 1]
        u2, u3 = u * u, u * u * u
        r = ((2 * u3 - 3 * u2 + 1) * a[:, :3] + (u3 - 2 * u2 + u) * h[:, None] * a[:, 3:]
             + (-2 * u3 + 3 * u2) * b[:, :3] + (u3 - u2) * h[:, None] * b[:, 3:])
        v = (((6 * u2 - 6 * u) * a[:, :3] + (3 * u2 - 4 * u + 1) * h[:, None] * a[:, 3:]
              + (-6 * u2 + 6 * u) * b[:, :3] + (3 * u2 - 2 * u) * h[:, None] * b[:, 3:]) / h[:, None])
        return np.hstack([r, v])
    return at


def build(target, win, ctx):
    _, ref, _ = primary(target)
    ref = ref.split("@")[0]
    path = ROOT / ref
    tab = load(path)
    t, m = tab["t_s"], tab["meta"]
    if win.t0_s < t[0] or win.t1_s > t[-1]:
        raise ValueError(f"{path.name} covers {iso(t[0])}..{iso(t[-1])}, not the window {iso(win.t0_s)}..{iso(win.t1_s)}"
                         " (run the custody routine again)")
    traj = interpolator(tab)
    first, last = m["obs_first_ms"] / 1e3, m["obs_last_ms"] / 1e3
    step = nbody.step_for(target["regime"])
    fa, fb = first - PAD, last + PAD
    starts = [win.t0_s] + [s for s in (fa, fb) if win.t0_s < s < win.t1_s]
    qual = ["fit" if fa <= s < fb or (s == win.t0_s and fa <= s <= fb) else "extrap" for s in starts]
    src = f"custody:{path.name}@{iso(last)}"
    segs, mid = [], 0.0
    for k, a, b in nbody.pieces(starts, win.grid(step)):
        out, e = nbody.segments(traj, win, step, a, b, src, qual[k], "start" if not segs else "continuous", ctx)
        segs += out
        mid = max(mid, e)
    burns = [b for b in tab["burns"] if win.t0_s <= b["t_ms"] / 1e3 <= win.t1_s]
    g = win.grid(3600.0)
    moon = np.linalg.norm(traj(g)[:, :3] - ctx.moon_rv(g)[:, :3], axis=1)
    cust = tab["custody"]
    validation = {"midpoint_max_km": mid, "table": ref, "table_built_utc": m.get("built_utc", ""),
                  "table_span_utc": [iso(t[0]), iso(t[-1])], "step_s": float(m["step_s"]), "ephemeris": m.get("ephemeris", ""),
                  "amr_m2_kg": m.get("amr_m2kg"), "obs_first_utc": iso(first), "obs_last_utc": iso(last),
                  "n_obs": m.get("n_obs"), "n_burns": len(tab["burns"]),
                  "burns_in_window": [{"utc": iso(b["t_ms"] / 1e3), "dv_ms": round(float(b["dv_ms"]), 3)} for b in burns],
                  "moon_km_window": [round(float(moon.min())), round(float(moon.max()))],
                  "custody_verdict": cust.get("verdict", "")}
    age = (win.now_s - last) / 86400
    parts = Path(ref).parts
    project = parts[1] if len(parts) > 1 and parts[0] == ".." else path.parent.name     # ../change6/... -> change6
    caveat = (f"custody solution of ../{project} "
              f"(built {m.get('built_utc', '?')[:10]}): reconstruction through {len(tab['burns'])} burns, positions to "
              f"{iso(last)[:16]}Z ({abs(age):.0f} d {'before' if age >= 0 else 'after'} now); a prediction with no burn beyond"
              + (f"; {len(burns)} burn{'s' if len(burns) > 1 else ''} in the window" if burns else ""))
    prov = [nbody.raw(path, format=f"custody ephemeris JSON: {m.get('frame')}, {m.get('step_s')} s, float32",
                      built_utc=m.get("built_utc", ""))]
    return StateTable(cle_id=target["cid"], centre="earth", segments=segs, provenance=prov, validation=validation,
                      caveat=caveat)


if __name__ == "__main__":
    nbody.run(build)
