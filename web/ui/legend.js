// Legend (ARCHITECTURE §10; review V4, V10; design §6): two rows in the time dock's legend strip, rendered once into
// #legend. Colour is the regime (list glyphs, help); shape is the object type; hollow means the position is not from a
// current ephemeris (extrapolated or stale); derelicts are dimmed (the same dot at full and reduced alpha). A trail has
// two line styles only (user 2026-12-12): solid behind the object, dashed ahead; where the orbit comes from (Horizons,
// GP, fit, extrapolation) is on the timeline and in the Data card. Entries keyed by data-legend show only while
// something uses them: the derelict dot while a dimmed derelict is on view, tracklets (beads on their hairline), sight
// line and GEO · Moon distance rings with their layers. Long labels have a short form (.l / .s) for ≤ 1280 px.
const ls = (long, short) => `<span class="l">${long}</span><span class="s">${short}</span>`;
const ROWS = [
  `<span><b>●</b>payload</span><span><b>■</b>${ls('rocket body', 'R/B')}</span><span><b>◆</b>debris</span>`
    + `<span><b>○</b>${ls('extrap / stale', 'stale')}</span><span data-legend="derelict"><b>●<i class="dimb">●</i></b>derelict</span><span><i class="lg-lp" aria-hidden="true"></i>Lagrange</span>`,
  '<span><i class="lg-line"></i>past</span><span><i class="lg-line dash"></i>future</span>'
    + '<span data-legend="tracklets"><i class="lg-trk" aria-hidden="true"></i>tracklets</span><span data-legend="sightlines"><i class="lg-line sight"></i>sight line</span>'
    + `<span data-legend="rings"><i class="lg-ring" aria-hidden="true"></i>${ls('GEO · Moon dist.', 'GEO·LD')}</span>`,
];

export function renderLegend(el) {
  el.innerHTML = ROWS.map(html => `<div class="row">${html}</div>`).join('');
}

// Show or hide the keyed entries: `used` maps a data-legend key to whether something on view uses it (the layers, and
// derelict from app.js).
export function legendUI(el, used) {
  for (const e of el.querySelectorAll('[data-legend]')) { const hide = !used[e.dataset.legend]; if (e.hidden !== hide) e.hidden = hide; }
}
