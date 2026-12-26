# cislunar-eye target list — decisions, watch list, open questions

Hand-maintained companion of `catalog/TARGETS.md` (which `scripts/build_master.py` regenerates from the data
on every merge). Dated entries record when a decision was taken; the generated list never repeats them.

## Decisions

### 2026-10-21

- IBEX and CAPSTONE are tier 1 on their latest orbit, with the caveat shown.
- Queqiao-1, Queqiao-2 and Tiandu-2 are listed in tier 1 but not drawn (no public ephemeris). *(superseded 2026-12-05: tier 3)*
- Natural minimoons and quasi-satellites are kept, in their own group at tier 2.
- Viewer default: Sun–Earth rotating frame, tier 1 only, window now−15 d → now+15 d.

### 2026-10-22 (review DW-07)

- Space-Track GP primaries are graded by age: ≤ 30 d covers the window; 30–120 d keeps the GP adapter but is
  marked `covers_window = stale-gp` with the caveat "stale: Space-Track GP N d old" (tier unchanged); older sets
  are unusable and the object falls back to its latest-orbit extrapolation (tier 2). The page reads this flag
  (`staleness` in `catalog.js`) instead of its own 14-day constant.

### 2026-12-05 (list review)

- Off the list (tier 3): decayed, impacted or landed objects (the tier-2 replays end: Cluster II Tango and FM7,
  the Blue Ghost Falcon 9 stage, Artemis II Orion); objects with no orbit (Queqiao-1, Queqiao-2, Tiandu-2;
  supersedes 2026-10-21); objects that left cislunar space for good.
- Heliocentric radius 0.05 AU: tier 1 while within 0.05 AU now or later in the window, tier 2 when the object
  returns within 0.05 AU by 2030 (Cert-2 Centaur, Lucy, OSIRIS-APEX), else tier 3 (MMX; ESCAPADE Blue/Gold from
  the next window). Chandrayaan-3 PM and Chimera GEO-1, whose extrapolations run beyond 0.05 AU, are tier 3 by hand.
- Tier 2 by hand (off by default): the SE-L1 fleet, the Vela fleet, SOLRAD 11, MMS-1…4, Geotail, the Prognoz-6
  Blok SO-L stage, Chandra, Astron and its Blok DM stage.
- Viewer: no SE-L1/L2 edge chevrons; the Earth and Moon chevrons carry their name only.

### 2026-12-26

- The Chang'e 6 orbiter follows the `../change6` custody solution (its 3D page's ephemeris, rebuilt by
  `scripts/custody.py`), not the neocpsat fits: the reconstruction fits its burns (21 in 2026). The neocpsat fit stays
  as the fallback for when the custody table no longer covers the window.

### 2026-12-21

- DRO-A and DRO-B follow the custody states of `../droab-dynamics` (`states/dro-X_<date>.txt` and its `.json`), the
  newest by epoch, imported on every extract. DRO-A: 2026-12-20, "BURN, EPOCH OPEN" (a burn of about 0.2 m/s near
  12-07). DRO-B: 2026-12-14, "GOOD".
- Falcon Heavy-013 stage 2 (the neocpsat row, NORAD 100533) is tier 3: it is the RST second stage, listed from
  Horizons -1100533.

### 2026-12-12

- TESS is listed with the cislunar HEOs (regime and group override; it was under Earth–Moon libration, DRO & resonant).
- The Vela 4 Titan 3C Transtage (1967-040F) and XMM-Newton take their orbit from Space-Track GP: Horizons -102770 and
  -125989 are themselves TLE-based (`ephem_skip horizons`). Their tier is unchanged (2: period under 2.4 d).

## Watch list (not launched yet)

Griffin-1 (Falcon Heavy, NET Nov–Dec 2026). Chang'e-7, IM-3, Blue Moon MK1 and Blue Ghost M2 / Lunar
Pathfinder slipped to 2027 (`work/notes/news_sources.md`). NEO Surveyor's Horizons ephemeris starts 2027-09.

## Open questions (answered items are under Decisions)

1. **2.4 d threshold.** Nine objects with a current ephemeris reach apogee ≥ 100 000 km but have P ≤ 2.4 d: SMILE
   (2.11 d), XMM-Newton (2.00 d), the Vela Titan 3C transtages, the YZ-1S stage and others. They are tier 2 now.
   *Default: keep them tier 2, but promote SMILE and XMM-Newton (active missions).*
2. **Stale but real.** IBEX (active; last ephemeris 2026-01-01), IMP-8, CAPSTONE (last fit 2026-09-12),
   Chandrayaan-3 PM (last fit 2026-08-11). Vela 6A/6B were dropped to tier 3: their last GP is 2025-06-11.
   *Default: tier 2, propagated from the last state and drawn as "extrapolated".*
3. *(answered 2026-12-05: no public ephemeris → tier 3)*
4. **Natural objects.** 2024 PT5, 2025 PN7, 2006 RH120, 2000 SG344 and 2008 UA202 are natural minimoons or
   quasi-satellites. *Default: tier 2 under a separate "natural" filter, or drop.*
5. *(answered 2026-12-05: replays of ended objects → tier 3)*
6. *(answered 2026-12-05: 0.05 AU now or later in the window; see Decisions)*
7. **Source order** when several cover the window: Horizons > Bill Gray TLE > Space-Track GP ≤ 30 d >
   neocpsat fit > pseudo-MPEC > GP ≤ 120 d. *Default: keep.*
