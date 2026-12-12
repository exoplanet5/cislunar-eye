// Ground site and topocentric geometry for the Inspector's Position card. A site is an MPC station (its parallax
// constants are its Earth-fixed position) or a longitude / latitude on the WGS-84 ellipsoid at height 0. Earth-fixed
// vectors turn to ICRF with the globe's own orientation track (core.js earth.quat: Skyfield ITRS -> ICRF in the scene
// basis (X, Z, -Y), 1 h samples, slerped), so a site clicked on the globe is the place the texture shows.
// The light-time handling that makes a direction astrometric is the caller's (ui/readout.js sight()).
import { RE_KM } from './states.js';

export const C_KMS = 299792.458;
const D2R = Math.PI / 180, R2D = 180 / Math.PI, F = 1 / 298.257223563, E2 = F * (2 - F), RP_KM = RE_KM * (1 - F);
const wrap180 = x => ((x + 540) % 360) - 180;

// WGS-84 longitude / latitude / height -> Earth-fixed km.
export function fromGeodetic(lonDeg, latDeg, hKm = 0) {
  const p = latDeg * D2R, l = lonDeg * D2R, sp = Math.sin(p), cp = Math.cos(p), N = RE_KM / Math.sqrt(1 - E2 * sp * sp);
  return [(N + hKm) * cp * Math.cos(l), (N + hKm) * cp * Math.sin(l), (N * (1 - E2) + hKm) * sp];
}

// Earth-fixed km -> {lon (east, −180..180), lat (geodetic), h (km)}; Bowring's closed form, < 1 mm near the surface.
export function toGeodetic(P) {
  const rho = Math.hypot(P[0], P[1]), ep2 = E2 / (1 - E2), th = Math.atan2(P[2] * RE_KM, rho * RP_KM);
  const lat = Math.atan2(P[2] + ep2 * RP_KM * Math.sin(th) ** 3, rho - E2 * RE_KM * Math.cos(th) ** 3), sp = Math.sin(lat);
  const N = RE_KM / Math.sqrt(1 - E2 * sp * sp), h = Math.abs(lat) < 1.4 ? rho / Math.cos(lat) - N : P[2] / sp - N * (1 - E2);
  return { lon: wrap180(Math.atan2(P[1], P[0]) * R2D), lat: lat * R2D, h };
}

// A site from its Earth-fixed position: the local east / north / up unit vectors come from its geodetic place.
export function makeSite(P, { code = '', name = '' } = {}) {
  const g = toGeodetic(P), p = g.lat * D2R, l = g.lon * D2R, sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
  return { code, name, lon: g.lon, lat: g.lat, h: g.h, P: [...P], E: [-sl, cl, 0], N: [-sp * cl, -sp * sl, cp], U: [cp * cl, cp * sl, sp] };
}
export const siteAt = (lonDeg, latDeg) => makeSite(fromGeodetic(wrap180(lonDeg), latDeg, 0));

// MPC ground stations (web/assets/mpc_stations.json: [code, east longitude deg, rho cos phi', rho sin phi', name]).
export class Stations {
  constructor(data) {
    this.list = data?.stations || []; this.meta = data?.meta || {};
    this.byCode = new Map(this.list.map(s => [s[0], s]));
  }
  site(code) {
    const s = this.byCode.get(String(code || '').toUpperCase());
    if (!s) return null;
    const l = s[1] * D2R;
    return makeSite([RE_KM * s[2] * Math.cos(l), RE_KM * s[2] * Math.sin(l), RE_KM * s[3]], { code: s[0], name: s[4] });
  }
}

// What the Site field accepts: an MPC code ("T05"), or longitude then latitude in decimal degrees, east and north
// positive ("116.33 40.0", "-70.69, -29.01", "70.69W 29.01S"). '' (or "500", geocentric) clears the site.
// Returns a site, null (clear) or undefined (not understood).
const NUM = '([-+−]?\\d+(?:\\.\\d*)?|[-+−]?\\.\\d+)\\s*°?\\s*';
const LONLAT = new RegExp(`^${NUM}([EWew])?\\s*[,;\\s]\\s*${NUM}([NSns])?$`);
export function parseSite(text, stations) {
  const s = String(text ?? '').trim();
  if (!s || s === '500') return null;
  const code = /^[0-9A-Za-z]{3}$/.test(s) && stations?.site(s);
  if (code) return code;
  const m = LONLAT.exec(s);
  if (!m) return undefined;
  let lon = parseFloat(m[1].replace('−', '-')), lat = parseFloat(m[3].replace('−', '-'));
  if (/w/i.test(m[2] || '')) lon = -Math.abs(lon);
  if (/s/i.test(m[4] || '')) lat = -Math.abs(lat);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 360)) return undefined;
  return siteAt(lon, lat);
}

// "T05", or "116.3300,40.0000" (lon,lat): what the URL and localStorage keep, and parseSite() reads back.
export const siteKey = site => (!site ? '' : site.code || `${site.lon.toFixed(4)},${site.lat.toFixed(4)}`);
export const lonLatText = site => `${Math.abs(site.lon).toFixed(3)}°${site.lon < 0 ? 'W' : 'E'} ${Math.abs(site.lat).toFixed(3)}°${site.lat < 0 ? 'S' : 'N'}`;

// Scene quaternion (xyzw) of the globe at t (ms), slerped on the core track Q = {t0, step (ms), n, xyzw}; clamped to it.
export function earthQuat(Q, t, out = [0, 0, 0, 1]) {
  const x = Math.max(0, Math.min((Q.n - 1) * Q.step, t - Q.t0)), i = Math.min(Q.n - 2, Math.floor(x / Q.step)), u = (x - i * Q.step) / Q.step;
  const a = i * 4, b = a + 4, q = Q.xyzw;
  let d = q[a] * q[b] + q[a + 1] * q[b + 1] + q[a + 2] * q[b + 2] + q[a + 3] * q[b + 3];
  const sgn = d < 0 ? -1 : 1; d = Math.min(1, Math.abs(d));
  const th = Math.acos(d), st = Math.sin(th), wa = st < 1e-9 ? 1 - u : Math.sin((1 - u) * th) / st, wb = sgn * (st < 1e-9 ? u : Math.sin(u * th) / st);
  for (let k = 0; k < 4; k++) out[k] = wa * q[a + k] + wb * q[b + k];
  return out;
}

// v' = q v q* for a unit quaternion (xyzw); sign = −1 applies the inverse rotation.
function rotate(q, v, sign, out) {
  const x = sign * q[0], y = sign * q[1], z = sign * q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  out[0] = v[0] + w * tx + y * tz - z * ty; out[1] = v[1] + w * ty + z * tx - x * tz; out[2] = v[2] + w * tz + x * ty - y * tx;
  return out;
}
// Earth-fixed <-> ICRF through the scene basis (X, Z, −Y) the quaternion lives in.
const _s = [0, 0, 0], _r = [0, 0, 0];
export function fixedToIcrf(q, p, out = [0, 0, 0]) {
  _s[0] = p[0]; _s[1] = p[2]; _s[2] = -p[1]; rotate(q, _s, 1, _r);
  out[0] = _r[0]; out[1] = -_r[2]; out[2] = _r[1]; return out;
}
export function icrfToFixed(q, v, out = [0, 0, 0]) {
  _s[0] = v[0]; _s[1] = v[2]; _s[2] = -v[1]; rotate(q, _s, -1, _r);
  out[0] = _r[0]; out[1] = -_r[2]; out[2] = _r[1]; return out;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = az => COMPASS[Math.round(az / 22.5) % 16];

// The site at t in ICRF (km, geocentric).
const _q = [0, 0, 0, 1], _f = [0, 0, 0];
export const sitePosition = (Q, site, t, out = [0, 0, 0]) => fixedToIcrf(earthQuat(Q, t, _q), site.P, out);

// Look from the site at t toward a geocentric ICRF position r (km): {range (km), ra, dec (J2000, deg), alt, az (deg,
// az from north through east), vec (site -> object, ICRF km)}.
export function look(Q, site, t, r, out = {}) {
  const q = earthQuat(Q, t, _q), s = fixedToIcrf(q, site.P, out.vec || [0, 0, 0]);
  const x = r[0] - s[0], y = r[1] - s[1], z = r[2] - s[2], range = Math.hypot(x, y, z);
  out.vec = s; s[0] = x; s[1] = y; s[2] = z;
  out.range = range; out.ra = (Math.atan2(y, x) * R2D + 360) % 360; out.dec = Math.atan2(z, Math.hypot(x, y)) * R2D;
  icrfToFixed(q, s, _f);
  const e = _f[0] * site.E[0] + _f[1] * site.E[1] + _f[2] * site.E[2], n = _f[0] * site.N[0] + _f[1] * site.N[1] + _f[2] * site.N[2];
  const u = _f[0] * site.U[0] + _f[1] * site.U[1] + _f[2] * site.U[2];
  out.alt = Math.asin(Math.max(-1, Math.min(1, u / range))) * R2D; out.az = (Math.atan2(e, n) * R2D + 360) % 360;
  return out;
}

// "below the horizon", or "up" with the sky the Sun leaves: daylight (Sun above −0.83°), twilight (to −12°), dark.
export const skyWord = (alt, sunAlt) => (alt < 0 ? 'below the horizon' : sunAlt > -0.833 ? 'up, in daylight' : sunAlt > -12 ? 'up, in twilight' : 'up, dark sky');
