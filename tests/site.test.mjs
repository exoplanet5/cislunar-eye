// Node tests of the ground-site geometry (web/site.js): WGS-84 and MPC parallax constants, the Site field's parser,
// Earth-fixed <-> ICRF through the globe's quaternion track, and the topocentric look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromGeodetic, toGeodetic, makeSite, siteAt, Stations, parseSite, siteKey, lonLatText, earthQuat, fixedToIcrf, icrfToFixed, look, sitePosition, skyWord, compass } from '../web/site.js';
import { raDecText } from '../web/ui/format.js';

const RE = 6378.137, D2R = Math.PI / 180;
const stations = new Stations(JSON.parse(readFileSync(new URL('../web/assets/mpc_stations.json', import.meta.url), 'utf8')));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b} (tol ${tol})`);

// Scene quaternion (basis X, Z, −Y) of an Earth turned by `deg` about its pole: Earth-fixed +X at ICRF longitude deg.
const spin = deg => [0, Math.sin(deg * D2R / 2), 0, Math.cos(deg * D2R / 2)];
const track = (degs, step = 3600e3) => ({ t0: 0, step, n: degs.length, xyzw: Float64Array.from(degs.flatMap(spin)) });

test('WGS-84: geodetic <-> Earth-fixed round trip; the pole and the equator', () => {
  for (const [lon, lat, h] of [[116.33, 40, 0], [-70.69, -29.01, 2.38], [0, 0, 0], [179.9, 89.5, 0.1], [-156.257, 20.7076, 3.047]]) {
    const g = toGeodetic(fromGeodetic(lon, lat, h));
    near(g.lon, lon, 1e-9, 'lon'); near(g.lat, lat, 1e-8, 'lat'); near(g.h, h, 1e-6, 'h');
  }
  assert.deepEqual(fromGeodetic(0, 0).map(x => +x.toFixed(6)), [RE, 0, 0]);
  near(fromGeodetic(0, 90)[2], 6356.752314, 1e-5, 'polar radius');
});

test('MPC stations: parallax constants give the place and the height; the committed list is whole', () => {
  assert.ok(stations.list.length > 2500 && stations.byCode.size === stations.list.length, `${stations.list.length} stations`);
  const t05 = stations.site('t05'), mk = stations.site('568');
  assert.equal(t05.code, 'T05'); assert.match(t05.name, /Haleakala/);
  near(t05.lon, -156.257, 1e-3, 'T05 lon'); near(t05.lat, 20.7076, 1e-3, 'T05 lat'); near(t05.h, 3.05, .05, 'T05 height km');
  near(mk.lat, 19.826, 2e-3, 'Maunakea lat'); near(mk.h, 4.2, .1, 'Maunakea height km');
  assert.equal(stations.site('500'), null, 'geocentric is not a ground site'); assert.equal(stations.site('C51'), null, 'space-based codes are left out');
  for (const s of stations.list) assert.ok(/^[0-9A-Z]{3}$/.test(s[0]) && s[1] >= 0 && s[1] < 360 && Math.hypot(s[2], s[3]) > .99 && Math.hypot(s[2], s[3]) < 1.002, JSON.stringify(s));
});

test('the Site field: MPC code, or longitude then latitude; empty clears; anything else is refused', () => {
  assert.equal(parseSite('  T05 ', stations).code, 'T05');
  const a = parseSite('116.33 40.0', stations); near(a.lon, 116.33, 1e-12, 'lon first'); near(a.lat, 40, 1e-12, 'lat second'); assert.equal(a.code, '');
  for (const [text, lon, lat] of [['-70.69, -29.01', -70.69, -29.01], ['70.69W 29.01S', -70.69, -29.01], ['203.743; 20.7', -156.257, 20.7], ['−70.5 −30', -70.5, -30], ['116.3300,40.0000', 116.33, 40]]) {
    const s = parseSite(text, stations); near(s.lon, lon, 1e-9, text); near(s.lat, lat, 1e-9, text);
  }
  assert.equal(parseSite('', stations), null); assert.equal(parseSite('500', stations), null);
  for (const bad of ['nowhere', '116.33', '10 95', '400 10', 'ZZZ', '12 34 56']) assert.equal(parseSite(bad, stations), undefined, bad);
  assert.equal(siteKey(parseSite('T05', stations)), 'T05'); assert.equal(siteKey(a), '116.3300,40.0000'); assert.equal(siteKey(null), '');
  near(parseSite(siteKey(a).replace(',', ' '), stations).lon, a.lon, 1e-9, 'the URL key reads back');
  assert.equal(lonLatText(a), '116.330°E 40.000°N'); assert.equal(lonLatText(siteAt(-70.69, -29.01)), '70.690°W 29.010°S');
});

test('Earth-fixed <-> ICRF through the globe quaternion; slerp between hourly samples', () => {
  const q90 = spin(90);
  assert.deepEqual(fixedToIcrf(q90, [1, 0, 0]).map(x => +x.toFixed(12) + 0), [0, 1, 0], 'Greenwich at ICRF +Y after a quarter turn');
  assert.deepEqual(fixedToIcrf(q90, [0, 0, 1]).map(x => +x.toFixed(12) + 0), [0, 0, 1], 'the pole stays');
  const v = [.3, -.5, .8], back = icrfToFixed(q90, fixedToIcrf(q90, v));
  v.forEach((x, k) => near(back[k], x, 1e-14, 'round trip'));
  const Q = track([0, 15, 30]);
  const mid = fixedToIcrf(earthQuat(Q, 1800e3), [1, 0, 0]);
  near(Math.atan2(mid[1], mid[0]) / D2R, 7.5, 1e-9, 'half an hour on: 7.5°');
  near(Math.atan2(...[1, 0].map(k => fixedToIcrf(earthQuat(Q, 9e9), [1, 0, 0])[k])) / D2R, 30, 1e-9, 'clamped to the track end');
  const p = sitePosition(Q, siteAt(0, 0), 3600e3);
  near(p[0], RE * Math.cos(15 * D2R), 1e-9, 'site x'); near(p[1], RE * Math.sin(15 * D2R), 1e-9, 'site y');
});

test('look: zenith, horizon and compass directions; range and J2000 RA/Dec from the site', () => {
  const Q = track([0, 15]), site = siteAt(0, 0), up = look(Q, site, 0, [RE + 1000, 0, 0]);
  near(up.alt, 90, 1e-6, 'overhead'); near(up.range, 1000, 1e-9, 'range'); near(up.ra, 0, 1e-9, 'RA'); near(up.dec, 0, 1e-9, 'Dec');
  const east = look(Q, site, 0, [RE, 5000, 0]), north = look(Q, site, 0, [RE, 0, 5000]);
  near(east.alt, 0, 1e-9, 'east horizon'); near(east.az, 90, 1e-9, 'east'); near(north.az, 0, 1e-9, 'north'); near(north.dec, 90, 1e-9, 'toward the pole');
  // an hour later the same inertial point has moved 15° west of the meridian: azimuth 270, altitude dropping
  const later = look(Q, site, 3600e3, [RE + 1e6, 0, 0]);
  near(later.az, 270, 1e-6, 'west after an hour'); assert.ok(later.alt < 90 - 14 && later.alt > 90 - 16, `alt ${later.alt}`);
  // parallax: the Moon-distance point seen from the equator at the limb is displaced by ≈ asin(R⊕ / r)
  const limb = look(Q, siteAt(90, 0), 0, [384400, 0, 0]);
  near(limb.ra > 180 ? limb.ra - 360 : limb.ra, -Math.atan2(RE, 384400) / D2R, 1e-9, 'horizontal parallax');
  const m = makeSite(fromGeodetic(116.33, 40, 0));
  assert.ok(Math.abs(Math.hypot(...m.U) - 1) < 1e-12 && Math.abs(m.E[0] * m.U[0] + m.E[1] * m.U[1]) < 1e-12);
});

test('sky words, compass points and the one-line RA Dec', () => {
  assert.equal(skyWord(-1, -30), 'below the horizon'); assert.equal(skyWord(20, 5), 'up, in daylight');
  assert.equal(skyWord(20, -6), 'up, in twilight'); assert.equal(skyWord(20, -12.1), 'up, dark sky');
  assert.deepEqual([0, 44, 195.1, 359].map(compass), ['N', 'NE', 'SSW', 'N']);
  assert.equal(raDecText(294.578713, -56.759112), '19 38 18.9 −56 45 33');
  assert.equal(raDecText(359.99999, 0.0001), '00 00 00.0 +00 00 00'); assert.equal(raDecText(NaN, 1), '—');
});
