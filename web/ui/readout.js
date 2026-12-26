// Inspector (ARCHITECTURE §10, design §4): the TARGET cards of the selected target, or the SITUATION overview. Both are
// rendered on change (selection, membership) and refreshed in place: updateTarget() per UI tick, updateSituation() ≤ 1 Hz.
import { equatorial, osculating, GM_EARTH, GM_MOON, RE_KM, RM_KM } from '../states.js';
import { QUALITY } from '../model.js';
import { fmt, raDecText, radiiText, utc, hm, dayText, durationText, escapeHtml, rangeText, badgeOf, glyphClass, groupName, SOURCE_LABEL, REGIME_SHORT } from './format.js';
import { STATION_COLORS } from './theme.js';
import { look, skyWord, compass, lonLatText, C_KMS } from '../site.js';

const DAY_MS = 86400000, ARCSEC = 648000 / Math.PI, R2D = 180 / Math.PI;
const EPOCH_AT = /@(\d{4}-\d\d-\d\d[T\d:.]*Z?)/;                                      // "gp:3954@2026-08-05T15:12:15Z"
const srcEpoch = src => Date.parse(EPOCH_AT.exec(src || '')?.[1]);
const primary = c => (c.sources || []).find(s => s.primary) || (c.sources || [])[0];

// Age of the data behind the current segment: Horizons retrieval, GP epoch, or end of the fitted arc (of the TLEs for a
// Bill Gray TLE extrapolation; of the state vector for hpop). Sources such as "gp+nbody:59228@2026-10-12T19:06:43Z" or
// "hpop:DRO-A.txt@2026-10-25T00:00:00Z" carry their epoch after '@'. A
// requested NEOCP object's arc ends at its last observation (fit.obs_last): its source range has dates only.
export function dataAge(T, t) {
  const seg = T.seg || T.track?.segments.at(-1), c = T.cat;
  if (!seg) return null;
  const parse = x => (x ? Date.parse(x) : NaN), prim = primary(c), gp = seg.quality === 'gp';
  if (seg.quality === 'ref' || seg.quality === 'pred') {
    const r = parse(c.data?.retrieved_utc);
    return Number.isFinite(r) ? { label: 'retrieved', ms: t - r, epoch: r } : null;
  }
  const last = T.source === 'request' ? parse(T.request?.fit?.obs_last) : NaN;
  if (Number.isFinite(last)) return { label: 'arc end', ms: t - last, epoch: last };
  const epoch = srcEpoch(seg.src) || (gp ? parse(c.elements?.epoch) || parse(prim?.end) : parse(prim?.end) || parse(c.elements?.epoch));
  const label = gp ? 'GP epoch' : /(^|:)bgtle/.test(seg.src) ? 'TLE end' : /^hpop:/.test(seg.src) ? 'state epoch' : 'arc end';
  return Number.isFinite(epoch) ? { label, ms: t - epoch, epoch } : null;
}

// Stale (§6.4): the catalog's own flag first (catalog.js `staleness.flag`: 'gp-stale' = Space-Track GP 30–120 d old,
// 'extrap' = latest-orbit extrapolation; build_master.py decides, so list, page and TARGETS.md agree), then what the
// catalog cannot know: an fo extrapolation running > 30 d past its arc at this epoch.
export function isStale(T, t) {
  if (T.cat.staleness?.flag) return true;
  if (/stale/i.test(T.caveat || '') || /^STALE/.test(T.cat.primary_ephem || '')) return true;
  if (T.seg?.quality !== 'extrap') return false;
  const age = dataAge(T, t);
  return !!age && age.ms > 30 * DAY_MS;
}

// One GP-epoch line (review V11). For a GP segment the catalog caveat ("Space-Track GP 2026-10-13 (age 9 d)", frozen at
// the master build), the build note ("Space-Track GP (SGP4/SDP4), newest epoch <= now …, age 77.9 d") and the source
// ("gp:3954@2026-08-05T15:12:15Z") all restate the epoch that dataAge() carries live: those clauses are dropped (what
// follows a ';' is kept), `src` loses its '@epoch' and `epoch` says it once.
const GP_CAVEAT = /^(stale: )?Space-Track GP [^;]*/, GP_NOTE = /^Space-Track GP \(SGP4\/SDP4\), newest epoch[^;]*/, AT = /@[^\s,;]*/;
export function notes(T, t) {
  const age = dataAge(T, t), stale = isStale(T, t), rest = (s, re) => (s || '').replace(re, '').replace(/^;\s*/, ''), src = T.seg?.src || '';
  if (T.seg?.quality !== 'gp' || !age) return { caveat: T.caveat || '', note: T.buildNote || '', epoch: '', stale, src };
  return { caveat: rest(T.caveat, GP_CAVEAT), note: rest(T.buildNote, GP_NOTE), stale, src: src.replace(AT, ''),
    epoch: `GP epoch ${utc(age.epoch).slice(0, 10)} · ${durationText(age.ms)}${age.ms < 0 ? ' ahead' : ''}${stale ? ' · stale' : ''}` };
}

const epochLine = n => (n.stale ? '⚠ ' : '') + n.epoch;

// Scene tooltip of a target (app.js tooltip()): name, regime · range · quality · source (the quality only when the source
// does not already start with it: "gp:3954", not "gp · gp:3954"), then the notes() lines.
export function targetTip(T, t) {
  const n = notes(T, t), r = T.has ? Math.hypot(T.state[0], T.state[1], T.state[2]) : NaN, q = T.seg?.quality || 'no data';
  return `<b style="color:${T.css}">${escapeHtml(T.cat.name || T.label)}</b><p class="fine">${escapeHtml([T.regime.label, rangeText(r), n.src.startsWith(q) ? '' : q, n.src].filter(Boolean).join(' · '))}</p>`
    + (n.epoch ? `<p class="fine${n.stale ? ' warn' : ''}">${escapeHtml(epochLine(n))}</p>` : '')
    + (n.caveat ? `<p class="fine warn">⚠ ${escapeHtml(n.caveat)}</p>` : '') + (n.note ? `<p class="fine">${escapeHtml(n.note)}</p>` : '')
    + (T.draw && !T.track ? `<p class="fine">no track in this build${T.why ? `: ${escapeHtml(T.why)}` : ''}</p>` : '');
}

// ---------- TARGET ----------
// Cards stack as `.card`s; a `.kv` row is label | value | unit, wrapped in a display:contents <div> so it hides as one.
const card = (title, aside, body, cls = '') => `<section class="card${cls}"><h4>${title}${aside ? `<span>${aside}</span>` : ''}</h4>${body}</section>`;
const kv = (label, id, unit = '', cls = '') => `<div><dt>${label}</dt><dd id="${id}"${cls ? ` class="${cls}"` : ''}>—</dd><dd class="u">${unit}</dd></div>`;
const txt = (label, id, html = '—') => `<div><dt>${label}</dt><dd${id ? ` id="${id}"` : ''} class="txt">${html}</dd></div>`;
const SE_POINT = { SE_L1: 0, SE_L2: 1 };
const MODE = { fo: 'find_orb', fo_daily: 'find_orb', page_sv: 'neocp2 vector', page_table: 'neocp2 table' };
let root = null;                                                  // the #readout element renderTarget() last filled
const cache = new WeakMap();                                      // innerHTML written per element, so unchanged HTML is not rewritten

function identity(T, n) {
  const c = T.cat, id = escapeHtml(T.id), name = escapeHtml(c.name || T.label), req = T.source === 'request';
  const status = c.status && c.status !== 'unknown' ? [c.status.replaceAll('_', ' '), c.status_date].filter(Boolean).join(' · ') : '';
  const type = (c.obj_type || '').toLowerCase().replaceAll('_', ' ');
  const tags = [`<span class="tag fam" style="--c:${T.css}">${escapeHtml(T.regime.label)}</span>`, ...[type !== 'other' && type, status,
    c.left_neocp && `left NEOCP ${String(c.left_neocp).slice(0, 10)}`, groupName(T.group) !== T.regime.label && T.group].filter(Boolean).map(s => `<span class="tag">${escapeHtml(s)}</span>`)];
  const ids = [['NORAD', c.norad], ['COSPAR', c.cospar], ['Horizons', c.horizons_id], ['Tier', T.tier]]
    .map(([k, v]) => `<dt>${k}</dt><dd${v == null || v === '' ? ' class="muted">—' : `>${escapeHtml(v)}`}</dd>`).join('');
  return `<section class="card ident"><div class="idrow"><i class="${glyphClass(T)}" style="--c:${T.css}"></i><h3 title="${name}">${name}</h3><span class="acts">`
    + `<button type="button" data-act="fly" data-id="${id}" title="Fly to (F)"${T.draw && T.track ? '' : ' disabled'}>⌖ Fly to</button>`
    + `<button type="button" data-act="hide" data-id="${id}" aria-label="Show ${name}" title="Show or hide"${T.draw ? '' : ' disabled'}>◉</button>`
    + `<button type="button" data-act="deselect" data-id="${id}" aria-label="Deselect" title="Deselect (Esc)">×</button></span></div>`
    + `<div class="tags">${tags.join('')}</div>${req ? '' : `<dl class="kv ids">${ids}</dl>`}`
    + `<p id="ro-epoch" class="${n.stale ? 'caveat' : 'note'}"${n.epoch ? '' : ' hidden'}>${escapeHtml(epochLine(n))}</p>`
    + (n.caveat ? `<p class="caveat">⚠ ${escapeHtml(n.caveat)}</p>` : '') + (n.note ? `<p class="note">${escapeHtml(n.note)}</p>` : '')
    + (T.qualityNote ? `<p class="note">${escapeHtml(T.qualityNote)}</p>` : '') + '</section>';
}

// Fit strength of a requested object: weak below a 1 d arc or 4 obs, good from a 3 d arc with rms < 0.5″, else fair.
function fitWord(f) {
  const n = f.n_used ?? f.n_obs;
  return !(f.arc_d >= 1) || !(n >= 4) ? 'weak' : f.arc_d >= 3 && f.rms_arcsec < .5 ? 'good' : 'fair';
}

// The object's row in MPC neocp.json at the last read (NeocpLookup.listing): "Score 97 · V 19.8 · Updated Oct. 21.52 UT ·
// not seen 2.08 d".
function listingText(L) {
  const n = (x, d) => (Number.isFinite(x) ? x.toFixed(d) : '—');
  return [`Score ${n(L.score, 0)}`, `V ${n(L.v, 1)}`, L.updated, `not seen ${n(L.seen, 2)} d`].filter(Boolean).map(escapeHtml).join(' · ');
}

function requestCard(T, w) {
  const r = T.request, f = r.fit || {}, id = escapeHtml(T.id), word = fitWord(f), n = f.n_used ?? f.n_obs ?? r.n_obs_used;
  const at = x => (x ? `${hm(Date.parse(x))} UTC` : '—'), first = Date.parse(f.obs_first), last = Date.parse(f.obs_last);
  const seen = Number.isFinite(first) && Number.isFinite(last)
    ? `${dayText(first, w.t0)} ${hm(first)} → ${utc(first).slice(0, 10) === utc(last).slice(0, 10) ? '' : `${dayText(last, w.t0)} `}${hm(last)}` : '';
  const page = /^https?:\/\//.test(f.pluto_url || '') ? `<a href="${escapeHtml(f.pluto_url)}" target="_blank" rel="noopener">neocp2 pseudo-MPEC ↗</a>` : '';
  // Requested: when the helper answered (served_utc; a result-cache hit says when MPC and neocp2 were read)
  const served = r.served_utc || r.fetched_utc, read = Date.parse(r.fetched_utc);
  const from = r.cached && Math.abs(Date.parse(served) - read) >= 60e3 ? ` · cached, read ${hm(read)}` : '';
  return card('NEOCP request', `MPC + neocp2 → ${escapeHtml(MODE[r.mode] || r.mode || 'fit')}`, `<dl class="kv">`
    + txt('Requested', '', at(served) + from)
    + txt('NEOCP', '', r.on_neocp === false ? '<span class="wn">left the NEOCP · drawn from neocp2</span>' : `listed · MPC ${escapeHtml(r.n_obs_mpc ?? '—')} obs`)
    + (r.listing ? txt('MPC listing', 'ro-listing', listingText(r.listing)) : '')
    + txt('neocp2 page', '', at(r.page_created_utc))
    + txt('Fit', '', `<b class="fit-${word}">${word}</b> · rms ${fmt(f.rms_arcsec, 2)}″`)
    + txt('Arc', '', `${fmt(f.arc_d, 2)} d · ${escapeHtml(n ?? '—')} obs${f.stations?.length ? ` · ${escapeHtml(f.stations.join(' '))}` : ''}`)
    + (seen ? txt('Observed', '', seen) : '')
    + `</dl>${page ? `<p class="note">${page}</p>` : ''}<div class="acts"><button type="button" data-act="refetch" data-id="${id}">↻ Refetch</button>`
    + `<button type="button" data-act="remove" data-id="${id}">Remove</button></div>`, ' request');
}

// Position and pointing in one card (user 2026-12-12), from Earth's centre or from the chosen ground site (web/site.js):
// true range, astrometric direction (position() below); from a site Alt · Az and the sky state appear. The site field
// takes an MPC code or "lon lat"; app.js reads it and also sets the site from a click on the globe.
function positionCard() {
  return '<section class="card pos"><h4>Position<span id="ro-from"></span></h4><div class="siterow"><label for="ro-site">Site</label>'
    + '<input id="ro-site" type="text" list="mpc-stations" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="MPC code, or lon lat" aria-describedby="ro-site-note"'
    + ' title="An MPC station code (T05), or longitude then latitude in decimal degrees, east and north positive (116.33 40.0). Empty: Earth’s centre.">'
    + '<button type="button" data-act="site-globe" title="Go to Earth; then click the globe to set the site">Globe</button>'
    + '<button type="button" data-act="site-clear" aria-label="Back to Earth’s centre" title="Back to Earth’s centre">×</button></div>'
    + '<p class="note" id="ro-site-note"></p><dl class="kv">'
    + '<div><dt>Range</dt><dd id="ro-range" class="big">—</dd><dd class="u">km</dd><dd id="ro-range-units" class="sub">—</dd></div>'
    + '<div><dt title="Astrometric J2000 right ascension (h m s) and declination (° ′ ″), as on a star chart">RA Dec</dt><dd id="ro-radec" class="txt">—</dd></div>' + txt('Alt · Az', 'ro-altaz') + txt('Sky', 'ro-sky') + txt('Sky motion', 'ro-rate')
    + kv('Range rate', 'ro-rdot', 'km/s') + kv('Speed', 'ro-speed', 'km/s') + kv('Lunar Range', 'ro-moon', 'km') + kv('Lunar Elong', 'ro-lelong', '°') + kv('Sol Elong', 'ro-elong', '°')
    + kv('Light time', 'ro-light', 's') + kv('Sky error 1σ', 'ro-sigsky', '″') + '</dl></section>';
}

// Osculating conic, or for SE-L1/L2 targets the offset from their L point in the Sun–Earth frame; none for heliocentric.
// Compact: 16 px rows, the explanation in the title's tooltip.
function orbitCard(T) {
  const c = T.cat, lunar = c.regime === 'LUNAR_ORBIT', body = lunar ? 'the Moon' : 'Earth';
  if (c.regime in SE_POINT) {
    const L = c.regime.replace('_', '-');
    return `<section class="card orbit"><h4 title="Offset from ${L} in the Sun–Earth rotating frame: x away from the Sun, z along the ecliptic normal. A two-body Earth orbit means nothing here.">From ${L}<span>x away from the Sun</span></h4>`
      + `<dl class="kv c">${kv('Distance', 'ro-ld', 'km')}${txt('x · y · z', 'ro-sxyz')}</dl></section>`;
  }
  if (c.regime === 'EARTH_NEAR_HELIO') return '';
  return `<section class="card orbit"><h4 title="Two-body orbit about ${body} through the state at this epoch; i to the equator">Osculating orbit<span>about ${body}</span></h4><div class="two">`
    + `<dl class="kv c">${kv('a', 'ro-a', 'km')}${kv(lunar ? 'Perilune alt.' : 'Perigee', 'ro-peri', 'km')}${kv(lunar ? 'Apolune alt.' : 'Apogee', 'ro-apo', 'km')}${kv('C3 km²/s²', 'ro-c3')}</dl>`
    + `<dl class="kv c">${kv('e', 'ro-e')}${kv('i', 'ro-i', '°')}${kv('Period', 'ro-p', 'd')}</dl></div></section>`;
}

function elementsNote(c, w) {
  const e = c.elements, t = Date.parse(e?.epoch || '');
  if (!e || !Number.isFinite(e.a_km)) return '';
  if (!(t > w.t0 - 365 * DAY_MS)) return `<p class="note">Elements from ${Number.isFinite(t) ? new Date(t).getUTCFullYear() : 'an unknown epoch'} predate the current orbit.</p>`;
  return `<p class="note">Last known elements (${escapeHtml(e.epoch)}, ${escapeHtml(e.center || 'earth')}-centred): a ${fmt(e.a_km)} km · e ${fmt(e.e, 3)} · i ${fmt(e.i_deg, 1)}° · P ${fmt(e.period_d, 2)} d</p>`;
}

// Coverage over the data window: one bar per segment (family colour for data, at 55 % for GP, an apricot hatch for
// extrapolation, nothing over gaps) and the epoch tick that updateTarget() moves.
const pct = (x, w) => Math.max(0, Math.min(100, (x - w.t0) / (w.t1 - w.t0) * 100));
function coverage(T, w) {
  const segs = T.track?.segments || [], age = dataAge(T, w.t);
  const span = segs.length ? `${utc(segs[0].t0_ms).slice(0, 16)} → ${utc(segs.at(-1).t1_ms).slice(0, 16)} · ${segs.length} segment${segs.length > 1 ? 's' : ''}` : 'no track';
  const mid = [age && age.epoch >= w.t0 && age.epoch <= w.t1 && `${age.label} ${dayText(age.epoch, w.t0)}`, segs.some(s => s.join === 'gap') && 'gap', segs.length ? '▮ epoch' : 'no track'];
  const bars = segs.map(s => `<i class="${s.quality === 'extrap' ? 'x' : s.quality === 'gp' ? 'd gp' : 'd'}" style="left:${pct(s.t0_ms, w).toFixed(2)}%;width:${(pct(s.t1_ms, w) - pct(s.t0_ms, w)).toFixed(2)}%"></i>`);
  return (segs.length ? `<div class="covbar" id="ro-covbar" style="--c:${T.css}" title="${escapeHtml(span)}">${bars.join('')}<i class="ep"></i></div>` : '')
    + `<div class="covlab" id="ro-cov"><span>${dayText(w.t0, w.t0)}</span><span>${escapeHtml(mid.filter(Boolean).join(' · '))}</span><span>${dayText(w.t1, w.t0)}</span></div>`;
}

// Catalog notes are the build's per-source notes, "[news] … | [lunarmission] … | …" (scripts/build_master.py, each cut
// at 180 characters): one line per source without the [source] tag, without the bookkeeping fragments (catalog.csv row
// lists, TLE line lists), "…" where the build cut it. The raw text stays the paragraph's title.
const NOTE_CUT = 180, BOOKKEEPING = [/^catalog\.csv \d+ rows? \(lines [^)]*\);?\s*/, /^tle_list L[\d,]+$/];
export function noteLines(s) {
  const blocks = [];
  for (const p of String(s || '').split(' | ')) {
    const m = /^\[[a-z_]+\] ?([\s\S]*)$/.exec(p);
    if (m) blocks.push([m[1]]); else if (blocks.length) blocks.at(-1).push(p); else blocks.push([p]);
  }
  return blocks.map(b => {
    const parts = b.map(x => BOOKKEEPING.reduce((y, re) => y.replace(re, ''), x).trim()).filter(Boolean);
    return parts.length ? parts.join(' · ') + (b.join(' | ').length >= NOTE_CUT ? '…' : '') : '';
  }).filter(Boolean);
}

function dataCard(T, w) {
  const c = T.cat, links = (c.links || []).filter(l => /^https?:\/\//.test(l.url || '')), lines = noteLines(c.notes);
  return `<section class="card data"><h4>Data<span id="ro-kind"></span></h4><dl class="kv c">${txt('Source', 'ro-src')}${txt('Quality', 'ro-q')}${txt('Age', 'ro-age')}</dl>${coverage(T, w)}`
    + (lines.length ? `<p class="note notes" title="${escapeHtml(c.notes)}">${lines.map(l => `<span>${escapeHtml(l)}</span>`).join('')}</p>` : '')
    + (links.length ? `<p class="note">${links.map(l => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener">${escapeHtml(l.label || 'link')} ↗</a>`).join(' · ')}</p>` : '') + '</section>';
}

// Station chips (review V10): the station code as text, the bead colour only as a grouping hint; the busiest station
// first (ties in first-seen order). `tracklets` is the TrackletLayer (items {id, stn, n}; stations in first-seen order,
// the same cycle the beads use).
function trackletCard(T, tracklets) {
  const items = (tracklets?.items || []).filter(x => x.id === T.id);
  if (!items.length) return '';
  const by = new Map(), color = stn => STATION_COLORS[Math.max(0, (tracklets.stations || []).indexOf(stn)) % STATION_COLORS.length];
  for (const x of items) by.set(x.stn, (by.get(x.stn) || 0) + x.n);
  return card('Tracklets', `${items.length} · ${items.reduce((s, x) => s + x.n, 0)} obs · by station`,
    `<div class="stations">${[...by].sort((a, b) => b[1] - a[1]).map(([stn, n]) => `<span class="stn" data-station="${escapeHtml(stn)}" style="--c:${color(stn)}"><i></i>${escapeHtml(stn)}<small>${n}</small></span>`).join('')}</div>`);
}

export function renderTarget(el, T, w, tracklets = null) {
  const n = notes(T, w.t), drawn = T.draw && T.track;
  el.innerHTML = identity(T, n) + (T.source === 'request' && T.request ? requestCard(T, w) : '')
    + (drawn ? positionCard() + orbitCard(T)
      : card(T.draw ? 'No track' : 'Listed, not drawn', '', `<p class="note">${T.draw ? `This build has no track for it${T.why ? `: ${escapeHtml(T.why)}` : '.'}` : 'No public ephemeris covers the window.'}</p>${elementsNote(T.cat, w)}`))
    + dataCard(T, w) + trackletCard(T, tracklets);
  root = el;
}

const $ = id => document.getElementById(id);
const signed = (v, digits) => fmt(v, digits).replace('-', '−');
const put = (e, s) => { if (e && e.textContent !== s) e.textContent = s; }, set = (id, s) => put($(id), s);
const html = (e, s) => { if (e && cache.get(e) !== s) { cache.set(e, s); e.innerHTML = s; } };
const DASH = ['ro-range', 'ro-speed', 'ro-moon', 'ro-radec', 'ro-lelong', 'ro-elong', 'ro-altaz', 'ro-sky', 'ro-a', 'ro-e', 'ro-i', 'ro-p', 'ro-peri', 'ro-apo', 'ro-c3', 'ro-ld', 'ro-sxyz',
  'ro-rate', 'ro-rdot', 'ro-light', 'ro-sigsky'];
const sep = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]))))) * R2D;
const _a = new Float64Array(6), _b = new Float64Array(6), _c = new Float64Array(6), _la = { vec: [0, 0, 0] }, _lb = { vec: [0, 0, 0] }, _l0 = { vec: [0, 0, 0] }, _ls = { vec: [0, 0, 0] }, _lm = { vec: [0, 0, 0] };

// The site row: what the numbers are measured from, the field's text (left alone while it is being edited or holds
// something app.js could not read: class "bad") and one line that names the site or says how to choose one.
function siteRow(site) {
  const inp = $('ro-site'), note = $('ro-site-note'), bad = !!inp?.classList.contains('bad');
  if (!inp) return;
  set('ro-from', site ? `from ${site.code || 'your site'}` : 'from Earth’s centre');
  if (document.activeElement !== inp && !bad) { const v = site ? site.code || `${site.lon.toFixed(4)} ${site.lat.toFixed(4)}` : ''; if (inp.value !== v) inp.value = v; }
  put(note, bad ? 'Not an MPC code or “lon lat” in decimal degrees.'
    : site ? [site.name, lonLatText(site), site.code ? `${fmt(site.h * 1000)} m` : ''].filter(Boolean).join(' · ')
      : 'Seen from Earth’s centre. For a site, type an MPC code or lon lat, or click the globe.');
  note.classList.toggle('wn', bad);
  const clear = inp.parentElement.querySelector('[data-act="site-clear"]');
  if (clear) clear.hidden = !site;
  for (const id of ['ro-altaz', 'ro-sky']) { const row = $(id)?.parentElement; if (row) row.hidden = !site; }
}

// Where the object is seen at tt from the site, or from Earth's centre without one: the astrometric J2000 place, as
// plotted on a star chart and as JPL Horizons tabulates it. The object is taken one light time tau (s) earlier, and so
// is the Earth: in that time Earth moves v⊕·tau ≈ 33 km at lunar distance (v⊕ = −the Sun's geocentric velocity), which
// shifts the direction by up to 20″. No aberration, no refraction. null outside the track's coverage.
function sight(T, w, tt, tau, site, st, out) {
  if (!w.stateAt(T, tt - tau * 1000, st)) return null;
  const sun = w.sun;
  st[0] += sun[3] * tau; st[1] += sun[4] * tau; st[2] += sun[5] * tau;
  if (site) return look(w.quat, site, tt, st, out);
  const eq = equatorial(st);
  out.vec[0] = st[0]; out.vec[1] = st[1]; out.vec[2] = st[2]; out.range = Math.hypot(st[0], st[1], st[2]); out.ra = eq.ra_deg; out.dec = eq.dec_deg;
  return out;
}

// The Position card's numbers. Range (and the light time from it) is the true distance at this epoch from the site or
// from Earth's centre; RA, Dec, Alt · Az and the lunar and solar elongations (Moon / Sun to object, seen from there) use the astrometric direction (sight()); sky motion and
// range rate come from the sights at t − 60 s and t + 60 s (one-sided at a coverage edge), so from a site they include
// the site's own rotation with the Earth.
function position(T, w, t, site) {
  const s = T.state, m = w.moon, sun = w.sun;
  const range = site ? look(w.quat, site, t, s, _l0).range : Math.hypot(s[0], s[1], s[2]), tau = range / C_KMS;
  const L = sight(T, w, t, tau, site, _c, _l0) || sight(T, w, t, 0, site, _c, _l0);
  let sunVec = sun, moonVec = m;
  if (site) {
    const S = look(w.quat, site, t, sun, _ls); sunVec = S.vec; moonVec = look(w.quat, site, t, m, _lm).vec;
    set('ro-altaz', `${L.alt < 0 ? '−' : '+'}${fmt(Math.abs(L.alt), 1)}° · ${fmt(L.az, 1)}° ${compass(L.az)}`); set('ro-sky', skyWord(L.alt, S.alt));
  }
  set('ro-range', fmt(range)); set('ro-range-units', radiiText(range));
  set('ro-radec', raDecText(L.ra, L.dec));
  set('ro-speed', fmt(Math.hypot(s[3], s[4], s[5]), 3)); set('ro-moon', fmt(Math.hypot(s[0] - m[0], s[1] - m[1], s[2] - m[2])));
  set('ro-lelong', fmt(sep(L.vec, moonVec), 1)); set('ro-elong', fmt(sep(L.vec, sunVec), 1)); set('ro-light', fmt(tau, 2));
  let t0 = t - 60e3, t1 = t + 60e3, A = sight(T, w, t0, tau, site, _a, _la), B = sight(T, w, t1, tau, site, _b, _lb);
  if (!A) { A = L; t0 = t; }
  if (!B) { B = L; t1 = t; }
  const a = A.vec, b = B.vec, ra0 = A.range, rb0 = B.range, dt = (t1 - t0) / 1000;
  const u = [a[0] / ra0, a[1] / ra0, a[2] / ra0], v = [b[0] / rb0, b[1] / rb0, b[2] / rb0], d = [v[0] - u[0], v[1] - u[1], v[2] - u[2]];
  const ang = Math.atan2(Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]), u[0] * v[0] + u[1] * v[1] + u[2] * v[2]);
  const al = Math.atan2(u[1] + v[1], u[0] + v[0]), de = Math.atan2(u[2] + v[2], Math.hypot(u[0] + v[0], u[1] + v[1]));
  const east = -Math.sin(al) * d[0] + Math.cos(al) * d[1], north = -Math.sin(de) * (Math.cos(al) * d[0] + Math.sin(al) * d[1]) + Math.cos(de) * d[2];
  const rate = dt ? ang / dt * 60 * ARCSEC : NaN, pa = (Math.atan2(east, north) * R2D + 360) % 360, rdot = dt ? (rb0 - ra0) / dt : NaN;
  set('ro-rate', !Number.isFinite(rate) ? '—' : `${rate < 3600 ? `${fmt(rate, rate < 10 ? 2 : rate < 100 ? 1 : 0)}″` : `${fmt(rate / 3600, 2)}°`}/min · PA ${fmt(pa)}°`);
  set('ro-rdot', Number.isFinite(rdot) ? `${rdot < 0 ? '−' : '+'}${fmt(Math.abs(rdot), 3)}` : '—');
  const seg = T.seg, sigma = seg?.sigma?.[Math.max(0, Math.min(seg.n - 1, Math.round((t - seg.t0_ms) / 1000 / seg.step_s)))], sky = sigma / range * ARCSEC;
  set('ro-sigsky', Number.isFinite(sky) ? fmt(sky, sky < 100 ? 1 : 0) : '—');
  const row = $('ro-sigsky')?.parentElement;
  if (row) row.hidden = !Number.isFinite(sky);
}

// Quality word in its colour, then what it rests on: the fit arc (the TLE span for a Bill Gray TLE, the epoch of a
// hand-supplied state vector, the last position of a custody solution), else QUALITY.
function qualityHtml(T, seg, w) {
  const q = escapeHtml(seg.quality), p = primary(T.cat), s = Date.parse(p?.start), e = Date.parse(p?.end);
  if (!((q === 'fit' || q === 'extrap') && Number.isFinite(s) && Number.isFinite(e))) return `<span class="q q-${q}">${q}</span>${QUALITY[q] ? ` · ${QUALITY[q]}` : ''}`;
  const short = dayText(s, w.t0).length < 6 && dayText(e, w.t0).length < 6, day = x => `<span class="nw">${short ? dayText(x, w.t0) : utc(x).slice(0, 10)}</span>`;
  if (p.kind === 'statevec') return `<span class="q q-${q}">${q}</span> · state vector of ${day(s)}`;
  const last = p.kind === 'custody_ephem' ? Date.parse(String(p.ref).split('@')[1]) : NaN;             // the table spans more than the data
  if (Number.isFinite(last)) return `<span class="q q-${q}">${q}</span> · custody solution, positions to ${day(last)}`;
  return `<span class="q q-${q}">${q}</span> · ${p.kind === 'bgtle' ? 'TLEs' : 'fit arc'} ${day(s)} → ${day(e)}`;
}

export function updateTarget(T, w, t, site = null) {
  const seg = T.seg, n = notes(T, t), age = dataAge(T, t), view = root?.isConnected ? root : null;
  const g = view?.querySelector('.idrow .g'), hide = view?.querySelector('[data-act="hide"]');
  if (g) g.className = glyphClass(T, isStale(T, t) || seg?.quality === 'extrap');
  if (hide) { hide.textContent = T.visible ? '◉' : '○'; hide.setAttribute('aria-pressed', T.visible); }
  if (T.draw && T.track) {
    siteRow(site);
    if (T.has) {
      const s = T.state, m = w.moon;
      position(T, w, t, site);
      const lunar = T.cat.regime === 'LUNAR_ORBIT', rel = lunar ? [0, 1, 2, 3, 4, 5].map(k => s[k] - m[k]) : null;
      if (T.cat.regime in SE_POINT) {
        const L = w.lagrange.out[SE_POINT[T.cat.regime]], d = [0, 1, 2].map(k => s[k] - L[k]), R = w.frames.matrix('se', t, new Float64Array(9));
        set('ro-ld', fmt(Math.hypot(...d))); set('ro-sxyz', `${[0, 1, 2].map(k => signed(R[k * 3] * d[0] + R[k * 3 + 1] * d[1] + R[k * 3 + 2] * d[2])).join(' · ')} km`);
      }
      const o = osculating(lunar ? rel : s, lunar ? GM_MOON : GM_EARTH), R0 = lunar ? RM_KM : RE_KM;
      set('ro-a', o.e < 1 ? fmt(o.a) : '—'); set('ro-e', fmt(o.e, 4)); set('ro-i', fmt(o.inclination, 2)); set('ro-p', Number.isFinite(o.period) ? fmt(o.period / 86400, 3) : '—');
      set('ro-peri', fmt(o.periapsis - (lunar ? R0 : 0))); set('ro-apo', Number.isFinite(o.apoapsis) ? fmt(o.apoapsis - (lunar ? R0 : 0)) : '—'); set('ro-c3', signed(o.c3, 3));
    } else for (const id of DASH) set(id, '—');
    if (!T.has) set('ro-range-units', 'no data at this epoch');
  }
  const epoch = $('ro-epoch');
  if (epoch) { set('ro-epoch', epochLine(n)); epoch.className = n.stale ? 'caveat' : 'note'; epoch.hidden = !n.epoch; }
  const srcs = (T.cat.sources || []).map(s => `${s.kind}:${s.ref}`), badge = seg ? badgeOf(seg.src) : '';
  set('ro-src', seg ? n.src : srcs.slice(0, 3).join(', ') + (srcs.length > 3 ? ` +${srcs.length - 3} more` : '') || '—');
  set('ro-kind', badge ? `${badge} · ${SOURCE_LABEL[badge] || 'other'}` : '');
  html($('ro-q'), seg ? qualityHtml(T, seg, w) : '—');
  const ageEl = $('ro-age');
  if (ageEl) {                                                      // "6.2 d since retrieved · ±1.2 km"; the GP-epoch line above already gives a GP's age
    const i = seg ? Math.max(0, Math.min(seg.n - 1, Math.round((t - seg.t0_ms) / 1000 / seg.step_s))) : -1, sigma = seg?.sigma?.[i];
    const parts = [age && !n.epoch ? `${durationText(age.ms)} since ${age.label}` : '', Number.isFinite(sigma) ? `±${fmt(sigma, 1)} km (1σ)` : ''].filter(Boolean);
    ageEl.parentElement.hidden = !parts.length; put(ageEl, parts.join(' · '));
  }
  const tick = $('ro-covbar')?.querySelector('.ep');
  if (tick) tick.style.left = `${pct(t, w).toFixed(2)}%`;
}

// ---------- SITUATION ----------
// Rows per regime (catalog order; on-request NEOCP objects in their own "NEOCP requested" row, always shown), the stale
// or extrapolated targets on view, and the data window with the freshness of each source. renderSituation() writes the
// HTML; updateSituation() rewrites it only when a row appears or goes, else patches the [data-v] numbers in place.
const shapes = new WeakMap();                                     // #situation → the row keys it shows

function situation(w, app, t) {
  const req = w.regimes.get('NEOCP_GEO'), rows = new Map([...w.regimes.values()].map(r => [r.key, { key: r.key, regime: r.key, label: r.label, color: r.color, order: r.order, shown: 0, live: 0, all: 0 }]));
  rows.set('request', { key: 'request', regime: 'NEOCP_GEO', label: 'NEOCP requested', color: req?.color, order: req?.order ?? 99, shown: 0, live: 0, all: 0 });
  for (const T of w.targets) {
    if (T.removed) continue;
    const r = rows.get(T.source === 'request' ? 'request' : T.regime.key);
    r.all++; if (T.has) { r.live++; if (app.isVisible(T)) r.shown++; }
  }
  const regimes = [...rows.values()].filter(r => r.all || r.key === 'request').sort((a, b) => a.order - b.order);
  const stale = w.targets.filter(T => !T.removed && T.draw && app.isVisible(T) && isStale(T, t)).map(T => ({ T, age: dataAge(T, t) }))
    .sort((a, b) => (b.age?.ms ?? -Infinity) - (a.age?.ms ?? -Infinity));
  const ending = w.targets.filter(T => !T.removed && T.track && Math.abs(T.track.t1_ms - t) < 7 * DAY_MS && T.track.t1_ms < w.t1);
  return { regimes, stale, ending, mpc: app.mpcNote?.() || '', key: [regimes.map(r => r.key), stale.map(x => x.T.id), ending.map(T => T.id)].join('|') };
}

// Newest data per source over the catalog targets: Horizons retrieval, GP epoch, end of the find_orb fit arcs.
function freshness(w) {
  let horizons = NaN, gp = NaN, fo = NaN;
  const max = (a, b) => (Number.isFinite(a) && !(a <= b) ? a : b);
  for (const T of w.targets) {
    if (T.source === 'request' || T.removed) continue;
    horizons = max(Date.parse(T.cat.data?.retrieved_utc), horizons);
    for (const s of T.track?.segments || []) {
      if (s.quality === 'gp') gp = max(srcEpoch(s.src) || Date.parse(T.cat.elements?.epoch), gp);
      else if (/^fo:/.test(s.src)) fo = max(srcEpoch(s.src) || Date.parse(primary(T.cat)?.end), fo);
    }
  }
  return { horizons, gp, fo };
}

function situationHtml(m, w) {
  const z = n => `<td data-v${n ? '' : ' class="z"'}>${n}</td>`, tot = k => m.regimes.reduce((s, r) => s + r[k], 0), f = freshness(w), day = x => utc(x).slice(0, 10);
  const name = r => (REGIME_SHORT[r.key] ? `<span class="l">${escapeHtml(r.label)}</span><span class="s">${escapeHtml(REGIME_SHORT[r.key])}</span>` : escapeHtml(r.label));
  const regimes = m.regimes.map(r => `<tr ${r.key === 'request' ? 'data-neocp' : `data-regime="${escapeHtml(r.regime)}"`}><td><button type="button" class="lnk" title="${r.key === 'request' ? 'Open the NEOCP lookup' : `${escapeHtml(r.label)}: show its group in the target list`}"><i class="swatch" style="--c:${r.color}"></i>${name(r)}</button></td>${z(r.shown)}${z(r.live)}${z(r.all)}</tr>`).join('');
  const stale = m.stale.map(({ T, age }) => `<tr data-id="${escapeHtml(T.id)}"><td><button type="button" class="lnk">${escapeHtml(T.label)}</button></td><td>${escapeHtml(age?.label || T.seg?.quality || '')}</td><td data-v>${age ? durationText(age.ms) : '—'}</td></tr>`).join('');
  const ending = m.ending.map(T => `<button type="button" class="lnk" data-id="${escapeHtml(T.id)}">${escapeHtml(T.label)} ${dayText(T.track.t1_ms, w.t0)}</button>`).join(' · ');
  const key = Object.entries(SOURCE_LABEL).filter(([k]) => k !== 'D').map(([k, v]) => `<span class="nw"><b>${k}</b> ${v}</span>`).join('');   // a wrapping flex list (inspector.css)
  return card('Regimes', 'click a row to jump to its group', `<table class="counts"><thead><tr><th>regime</th><th title="drawn now">shown</th><th title="data at this epoch">live</th><th>all</th></tr></thead>`
      + `<tbody>${regimes}<tr class="tot"><td>Total</td>${z(tot('shown'))}${z(tot('live'))}${z(tot('all'))}</tr></tbody></table>`)
    + card(`Stale or extrapolated · ${m.stale.length}`, 'basis · age', m.stale.length ? `<table class="counts stale"><tbody>${stale}</tbody></table>` : '<p class="note">None on view.</p>')
    + card('Data window', `±${fmt((w.t1 - w.t0) / 2 / DAY_MS)} d`, '<dl class="kv">' + txt('From', '', `${utc(w.t0).slice(0, 16)} UTC`) + txt('To', '', `${utc(w.t1).slice(0, 16)} UTC`)
      + txt('Build', '', `${utc(w.now).slice(0, 16)} UTC`)
      + (Number.isFinite(f.horizons) ? txt('Horizons', '', `retrieved ${day(f.horizons)}`) : '') + (Number.isFinite(f.gp) ? txt('Space-Track GP', '', `newest epoch ${day(f.gp)}`) : '')
      + (Number.isFinite(f.fo) ? txt('find_orb fits', '', `arcs to ${day(f.fo)}`) : '')
      + `<div><dt>NEOCP</dt><dd class="txt" data-v title="list: when MPC's neocp.json (the objects on the NEOCP) was last read, UTC">${escapeHtml(['on request', m.mpc].filter(Boolean).join(' · '))}</dd></div>`
      + txt('Ends soon', '', ending || 'none') + `</dl><p class="note key">${key}</p>`, ' window');
}

// The [data-v] cells in document order, as situationHtml() writes them.
const values = m => [...m.regimes.flatMap(r => [r.shown, r.live, r.all]), ...['shown', 'live', 'all'].map(k => m.regimes.reduce((s, r) => s + r[k], 0)),
  ...m.stale.map(({ age }) => (age ? durationText(age.ms) : '—')), ['on request', m.mpc].filter(Boolean).join(' · ')].map(String);

const write = (el, m, w) => { el.innerHTML = situationHtml(m, w); shapes.set(el, m.key); };

export function renderSituation(el, w, app, t) { write(el, situation(w, app, t), w); }

export function updateSituation(el, w, app, t) {
  const m = situation(w, app, t);
  if (shapes.get(el) !== m.key) { write(el, m, w); return; }
  const v = values(m), cells = el.querySelectorAll('[data-v]');
  cells.forEach((e, i) => { if (e.textContent !== v[i]) { e.textContent = v[i]; if (e.tagName === 'TD' && !e.closest('.stale')) e.classList.toggle('z', v[i] === '0'); } });
}
