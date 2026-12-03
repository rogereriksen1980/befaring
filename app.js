/* Befaring – eiendomsgrenser, koordinater og høyde
 * Kart: Kartverket (WMTS topo + WMS matrikkelkart). Høyde: Kartverket høydedata-API (NN2000).
 */
'use strict';
const $ = id => document.getElementById(id);
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Klarte ikke å lagre: ' + e.message); } }
};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseNum = s => parseFloat(String(s || '').replace(/\s/g, '').replace(',', '.'));
const nf = (v, d) => (v == null || isNaN(v)) ? '–' : v.toFixed(d);
const nfc = (v, d) => (v == null || isNaN(v)) ? '' : v.toFixed(d).replace('.', ','); // komma-desimal for Excel

// ------------------------------------------------------------------ Koordinatsystemer
const SYSTEMS = [], SYS = {};
function addSys(s) { SYSTEMS.push(s); SYS[s.code] = s; }
[32, 33, 35, 31, 34, 36].forEach(z => {
  const code = 'EPSG:' + (25800 + z);
  proj4.defs(code, `+proj=utm +zone=${z} +ellps=GRS80 +towgs84=0,0,0 +units=m +no_defs`);
  addSys({ code, name: `EUREF89 UTM sone ${z}`, short: `UTM${z}`, sosi: z - 10, main: [32, 33, 35].includes(z) });
});
for (let z = 5; z <= 30; z++) {
  const code = 'EPSG:' + (5100 + z);
  proj4.defs(code, `+proj=tmerc +lat_0=58 +lon_0=${z}.5 +k=1 +x_0=100000 +y_0=1000000 +ellps=GRS80 +towgs84=0,0,0 +units=m +no_defs`);
  // SOSI KOORDSYS for NTM: 205–230 (brukt av Kartverket, f.eks. 210 = NTM10). 105–130 godtas også ved innlesing.
  addSys({ code, name: `EUREF89 NTM sone ${z}`, short: `NTM${z}`, sosi: 200 + z, sosiAlt: 100 + z, main: true });
}
addSys({ code: 'EPSG:4258', name: 'EUREF89 geografisk (grader)', short: 'Geo', sosi: 84, geo: true, main: true });
const SYS_BY_SOSI = {}; SYSTEMS.forEach(s => { SYS_BY_SOSI[s.sosi] = s.code; if (s.sosiAlt) SYS_BY_SOSI[s.sosiAlt] = s.code; });

function toSys(lat, lon, code) {
  if (SYS[code].geo) return { n: lat, e: lon };
  const r = proj4('WGS84', code, [lon, lat]); return { n: r[1], e: r[0] };
}
function fromSys(n, e, code) {
  if (SYS[code].geo) return { lat: n, lon: e };
  const r = proj4(code, 'WGS84', [e, n]); return { lat: r[1], lon: r[0] };
}
const fmtC = (v, code) => SYS[code].geo ? v.toFixed(8) : v.toFixed(2);
const metricCode = () => SYS[S.sys].geo ? 'EPSG:25833' : S.sys;
function distM(a, b) {
  const R = 6371008, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ------------------------------------------------------------------ Tilstand
const S = {
  sys: LS.get('sys', 'EPSG:25832'),
  calib: LS.get('calib', null),      // {dLat,dLon,dH,t,name}
  points: LS.get('points', []),
  raw: null, pos: null, dtm: null,
  follow: true, target: null, samplers: [],
  heading: null, compass: false
};
if (!SYS[S.sys]) S.sys = 'EPSG:25832';

// ------------------------------------------------------------------ Kartverket-tjenester
async function hoyde(lat, lon) {
  const u = `https://ws.geonorge.no/hoydedata/v1/punkt?koordsys=4258&nord=${lat.toFixed(8)}&ost=${lon.toFixed(8)}&geojson=false`;
  const r = await fetch(u); if (!r.ok) throw new Error('Høyde-API ' + r.status);
  const j = await r.json(); const p = j.punkter && j.punkter[0];
  return p ? { z: p.z, terreng: p.terreng, kilde: p.datakilde } : null;
}
async function eiendom(lat, lon) {
  const u = `https://ws.geonorge.no/eiendom/v1/punkt?koordsys=4258&nord=${lat.toFixed(8)}&ost=${lon.toFixed(8)}&radius=1&treffPerSide=10`;
  const r = await fetch(u); if (!r.ok) throw new Error('Eiendom-API ' + r.status);
  const j = await r.json(); return j.eiendom || [];
}
function eiendomHTML(list) {
  if (!list.length) return 'Ingen treff';
  const seen = new Set(), out = [];
  list.forEach(e => {
    const k = e.kommunenummer + ' ' + (e.matrikkelnummertekst || '');
    if (seen.has(k)) return; seen.add(k);
    out.push(`<b>${esc(e.matrikkelnummertekst || '?')}</b> (knr ${esc(e.kommunenummer)})` +
      (e.nøyaktighetsklasseteig ? ` <span class="muted">· nøyaktighet: ${esc(e.nøyaktighetsklasseteig)}</span>` : ''));
  });
  return out.join('<br>');
}
const dtmText = r => !r ? '–' : (r.z != null ? r.z.toFixed(2) + ' m' : (r.terreng ? 'ingen (' + r.terreng + ')' : 'ingen data'));

// ------------------------------------------------------------------ Kart
const lastView = LS.get('view', { c: [63.4305, 10.3951], z: 15 });
const map = L.map('map', { zoomControl: false, maxZoom: 22, preferCanvas: true }).setView(lastView.c, lastView.z);
map.on('moveend', () => LS.set('view', { c: [map.getCenter().lat, map.getCenter().lng], z: map.getZoom() }));
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

const wmts = id => L.tileLayer(`https://cache.kartverket.no/v1/wmts/1.0.0/${id}/default/webmercator/{z}/{y}/{x}.png`,
  { maxZoom: 22, maxNativeZoom: 18, attribution: '© Kartverket' });
const BASES = {
  topo: wmts('topo'), topograatone: wmts('topograatone'), toporaster: wmts('toporaster'),
  foto: L.tileLayer.wms('https://wms.geonorge.no/skwms1/wms.nib', { layers: 'ortofoto', format: 'image/jpeg', maxZoom: 22, tileSize: 512, attribution: '© Norge i bilder' })
};
let baseKey = LS.get('base', 'topo'); if (!BASES[baseKey]) baseKey = 'topo';
BASES[baseKey].addTo(map);

const matrOpts = { format: 'image/png', transparent: true, version: '1.3.0', maxZoom: 22, tileSize: 512, attribution: 'Matrikkel © Kartverket' };
const matrLayer = L.tileLayer.wms('https://wms.geonorge.no/skwms1/wms.matrikkelkart', { ...matrOpts, layers: 'eiendomsgrense,grensepunkt,teig' });
const byggLayer = L.tileLayer.wms('https://wms.geonorge.no/skwms1/wms.matrikkelkart', { ...matrOpts, layers: 'bygninger' });
const MATR_MINZOOM = 14;
function syncMatr() {
  const ok = map.getZoom() >= MATR_MINZOOM;
  [[matrLayer, 'optMatr'], [byggLayer, 'optBygg']].forEach(([l, id]) => {
    const want = ok && $(id).checked;
    if (want && !map.hasLayer(l)) l.addTo(map); else if (!want && map.hasLayer(l)) map.removeLayer(l);
  });
}
map.on('zoomend', syncMatr);

const fileGroup = L.layerGroup().addTo(map);
const ptsGroup = L.layerGroup().addTo(map);
const meIcon = cal => L.divIcon({ className: '', html: `<div class="me-dot${cal ? ' cal' : ''}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
const meMarker = L.marker([0, 0], { icon: meIcon(false), interactive: false, zIndexOffset: 1000 });
const accCircle = L.circle([0, 0], { radius: 1, weight: 1, color: '#1a73e8', fillOpacity: .12, interactive: false });
const tgtLine = L.polyline([], { color: '#6b3fa0', weight: 3, dashArray: '6 6', interactive: false });

// ------------------------------------------------------------------ GPS
let firstFix = true;
function startGPS() {
  if (!navigator.geolocation) return setGps('GPS ikke støttet', 'bad');
  if (!window.isSecureContext) setGps('GPS krever https', 'bad');
  navigator.geolocation.watchPosition(onPos, onGpsErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function onGpsErr(e) {
  setGps(e.code === 1 ? 'GPS avslått – tillat Posisjon for Safari i Innstillinger' : 'GPS: ' + e.message, 'bad');
}
function setGps(t, cls) { const el = $('gpsStatus'); el.textContent = t; el.className = cls; }
function applyCalib(r) {
  const c = S.calib;
  if (!c) return { ...r, h: null };
  return { ...r, lat: r.lat + (c.dLat || 0), lon: r.lon + (c.dLon || 0), h: (r.alt != null && c.dH != null) ? r.alt + c.dH : null };
}
function onPos(p) {
  const c = p.coords;
  S.raw = { lat: c.latitude, lon: c.longitude, alt: c.altitude, acc: c.accuracy, altAcc: c.altitudeAccuracy, t: p.timestamp };
  S.samplers.forEach(f => f(S.raw));
  S.pos = applyCalib(S.raw);
  const ll = [S.pos.lat, S.pos.lon];
  meMarker.setLatLng(ll); accCircle.setLatLng(ll).setRadius(c.accuracy);
  if (firstFix) { meMarker.addTo(map); accCircle.addTo(map); map.setView(ll, Math.max(map.getZoom(), 18)); firstFix = false; }
  else if (S.follow) map.panTo(ll, { animate: true, duration: .3 });
  const a = c.accuracy;
  setGps(`GPS ±${a.toFixed(1)} m`, a <= 5 ? 'ok' : a <= 15 ? 'mid' : 'bad');
  updatePanel(); maybeDTM();
}

let dtmBusy = false, dtmAt = null, dtmTime = 0;
function maybeDTM() {
  const p = S.pos; if (!p || dtmBusy) return;
  const now = Date.now();
  if (now - dtmTime < 2500) return;
  if (dtmAt && distM(dtmAt, p) < 1.5 && now - dtmTime < 60000) return;
  dtmBusy = true; dtmTime = now; const at = { lat: p.lat, lon: p.lon };
  hoyde(at.lat, at.lon).then(r => { S.dtm = r; dtmAt = at; updatePanel(); }).catch(() => { }).finally(() => dtmBusy = false);
}

// ------------------------------------------------------------------ Panel
function fillSysSelect(sel, withAuto) {
  sel.innerHTML = (withAuto ? '<option value="auto">Fra filen (KOORDSYS)</option>' : '') +
    SYSTEMS.filter(s => withAuto || s.main).map(s => `<option value="${s.code}">${s.name}</option>`).join('');
}
fillSysSelect($('sys'), false); $('sys').value = S.sys;
fillSysSelect($('fileSys'), true);
$('sys').onchange = () => { S.sys = $('sys').value; LS.set('sys', S.sys); updateLabels(); updatePanel(); renderPoints(); };
function updateLabels() {
  const g = SYS[S.sys].geo;
  $('lblN').textContent = $('calLblN').textContent = g ? 'Breddegrad' : 'N (nord)';
  $('lblE').textContent = $('calLblE').textContent = g ? 'Lengdegrad' : 'Ø (øst)';
}
function updatePanel() {
  const p = S.pos;
  if (p) {
    const c = toSys(p.lat, p.lon, S.sys);
    $('cn').textContent = fmtC(c.n, S.sys); $('ce').textContent = fmtC(c.e, S.sys);
    $('acc').textContent = 'GPS ±' + p.acc.toFixed(1) + ' m';
    if (S.calib && S.calib.dH != null) { $('lblHgps').textContent = 'Kalibrert høyde'; $('hgps').textContent = nf(p.h, 2) + ' m'; }
    else {
      $('lblHgps').textContent = IS_IOS ? 'GPS-høyde (≈ moh)' : 'GPS-høyde (rå)';
      $('hgps').textContent = p.alt == null ? 'ikke tilgj.' : p.alt.toFixed(1) + ' m' + (p.altAcc ? ' ±' + p.altAcc.toFixed(0) : '');
    }
  }
  $('hdtm').textContent = dtmText(S.dtm);
  updateCalStatus(); updateTarget();
}
$('coords').onclick = () => {
  if (!S.pos) return;
  const c = toSys(S.pos.lat, S.pos.lon, S.sys);
  copyText(`${SYS[S.sys].name}: N ${fmtC(c.n, S.sys)}  Ø ${fmtC(c.e, S.sys)}`);
};
function copyText(t) {
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Kopiert: ' + t), () => toast(t));
}
new ResizeObserver(() => document.documentElement.style.setProperty('--panelH', $('panel').offsetHeight + 'px')).observe($('panel'));

// Følg / zoom
function setFollow(on) { S.follow = on; $('btnFollow').classList.toggle('on', on); if (on && S.pos) map.setView([S.pos.lat, S.pos.lon], Math.max(map.getZoom(), 17)); }
$('btnFollow').onclick = () => setFollow(!S.follow);
map.on('dragstart', () => setFollow(false));
$('btnZoomIn').onclick = () => map.zoomIn();
$('btnZoomOut').onclick = () => map.zoomOut();

// ------------------------------------------------------------------ Mål / utsetting
function setTarget(t) { S.target = t; updateTarget(); if (t) { closeSheets(); map.closePopup(); toast('Mål satt: ' + t.name); } }
$('btnTgtClear').onclick = () => setTarget(null);
function updateTarget() {
  const t = S.target; $('tgt').hidden = !t;
  if (!t) { tgtLine.remove(); return; }
  $('tgtName').textContent = t.name;
  if (!S.pos) { $('tgtDist').textContent = 'venter på GPS'; return; }
  const mc = metricCode(), a = toSys(S.pos.lat, S.pos.lon, mc), b = toSys(t.lat, t.lon, mc);
  const dN = b.n - a.n, dE = b.e - a.e, d = Math.hypot(dN, dE);
  $('tgtDist').textContent = d < 1000 ? d.toFixed(2) + ' m' : (d / 1000).toFixed(2) + ' km';
  let txt = `${dN >= 0 ? 'Nord' : 'Sør'} ${Math.abs(dN).toFixed(2)} · ${dE >= 0 ? 'Øst' : 'Vest'} ${Math.abs(dE).toFixed(2)} m`;
  const hHere = S.pos.h != null ? S.pos.h : (S.dtm && S.dtm.z);
  if (t.h != null && hHere != null) txt += ` · ΔH ${(t.h - hHere >= 0 ? '+' : '')}${(t.h - hHere).toFixed(2)}`;
  if (S.compass) txt += ' · kompass på';
  $('tgtDelta').textContent = txt;
  const brg = Math.atan2(dE, dN) * 180 / Math.PI;
  const rot = brg - (S.compass && S.heading != null ? S.heading : 0);
  $('tgtArrow').style.transform = `rotate(${rot}deg)`;
  tgtLine.setLatLngs([[S.pos.lat, S.pos.lon], [t.lat, t.lon]]); if (!map.hasLayer(tgtLine)) tgtLine.addTo(map);
}
// Trykk på pila → kompassmodus (pila peker mot målet ut fra hvordan du holder telefonen)
document.querySelector('.arrowWrap').onclick = () => {
  if (S.compass) { S.compass = false; updateTarget(); return toast('Kompass av – pila peker i kartretning (nord opp)'); }
  const h = e => {
    let hd = e.webkitCompassHeading != null ? e.webkitCompassHeading : (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (hd != null) { S.heading = hd; if (S.compass) updateTarget(); }
  };
  const on = () => { S.compass = true; toast('Kompass på – hold telefonen flatt. (Mobilkompass er unøyaktig ±10°)'); updateTarget(); };
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
    DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') { window.addEventListener('deviceorientation', h); on(); } else toast('Kompass ikke tillatt'); }).catch(e => toast(e.message));
  } else { window.addEventListener('deviceorientationabsolute', h); window.addEventListener('deviceorientation', h); on(); }
};

// ------------------------------------------------------------------ Måling med midling
let cancelCollect = null;
function collect(sec, prog) {
  return new Promise((res, rej) => {
    if (!S.raw) return rej(new Error('Ingen GPS-posisjon ennå'));
    if (!sec) return res([S.raw]);
    const samples = [], seen = new Set();
    const f = r => { if (!seen.has(r.t)) { seen.add(r.t); samples.push(r); } };
    f(S.raw); S.samplers.push(f);
    const t0 = Date.now(); prog.hidden = false;
    const stop = () => { clearInterval(iv); S.samplers = S.samplers.filter(x => x !== f); prog.hidden = true; cancelCollect = null; };
    const iv = setInterval(() => {
      const el = (Date.now() - t0) / 1000;
      prog.firstElementChild.style.width = Math.min(100, el / sec * 100) + '%';
      prog.lastElementChild.textContent = `Måler… ${samples.length} posisjoner · ${Math.max(0, sec - el).toFixed(0)} s igjen`;
      if (el >= sec) { stop(); res(samples); }
    }, 200);
    cancelCollect = () => { stop(); rej(new Error('Avbrutt')); };
  });
}
function average(samples) {
  let w = 0, lat = 0, lon = 0, aw = 0, alt = 0, acc = 0;
  samples.forEach(s => {
    const wi = 1 / Math.max(s.acc, 0.5) ** 2; w += wi; lat += s.lat * wi; lon += s.lon * wi; acc += s.acc;
    if (s.alt != null) { aw += 1; alt += s.alt; }
  });
  const m = { lat: lat / w, lon: lon / w, alt: aw ? alt / aw : null, acc: acc / samples.length, n: samples.length };
  m.std = samples.length > 1 ? Math.sqrt(samples.reduce((a, s) => a + distM(m, s) ** 2, 0) / (samples.length - 1)) : null;
  return m;
}

// ------------------------------------------------------------------ Kalibrering
function updateCalStatus() {
  const c = S.calib, el = $('calStatus');
  meMarker.setIcon(meIcon(!!c));
  if (!c) { el.textContent = ''; return; }
  const min = Math.round((Date.now() - new Date(c.t)) / 60000);
  el.textContent = `Kalibrert ${min < 60 ? min + ' min' : Math.round(min / 60) + ' t'} siden`;
}
setInterval(updateCalStatus, 30000);
function calSummary() {
  const c = S.calib;
  if (!c) return 'Ingen kalibrering aktiv. Visningen bruker ren GPS.';
  const ref = { lat: 63.43, lon: 10.4 }; // bare for å vise forskyvning i meter
  const mN = c.dLat * 111320, mE = c.dLon * 111320 * Math.cos((S.raw ? S.raw.lat : ref.lat) * Math.PI / 180);
  return `<b>Aktiv</b> (${new Date(c.t).toLocaleTimeString('no', { hour: '2-digit', minute: '2-digit' })}${c.name ? ', mot ' + esc(c.name) : ''})<br>` +
    `Grunnriss: ${Math.hypot(mN, mE).toFixed(2)} m (N ${mN >= 0 ? '+' : ''}${mN.toFixed(2)}, Ø ${mE >= 0 ? '+' : ''}${mE.toFixed(2)})<br>` +
    `Høyde: ${c.dH == null ? 'ikke kalibrert' : (c.dH >= 0 ? '+' : '') + c.dH.toFixed(2) + ' m'}`;
}
function openCal(prefill) {
  updateLabels();
  $('calCur').innerHTML = calSummary();
  if (prefill) {
    $('calN').value = prefill.n != null ? fmtC(prefill.n, S.sys) : '';
    $('calE').value = prefill.e != null ? fmtC(prefill.e, S.sys) : '';
    $('calH').value = prefill.h != null ? prefill.h.toFixed(2) : '';
    S.calName = prefill.name || '';
  } else S.calName = '';
  openSheet('shCal');
}
$('btnCal').onclick = () => openCal(null);
$('calReset').onclick = () => {
  if (!S.calib || !confirm('Fjerne kalibreringen?')) return;
  S.calib = null; LS.set('calib', null); recalcPos(); $('calCur').innerHTML = calSummary(); toast('Kalibrering fjernet');
};
$('calUseDtm').onclick = async () => {
  if (!S.pos) return toast('Venter på GPS');
  try { const r = await hoyde(S.pos.lat, S.pos.lon); if (r && r.z != null) { $('calH').value = r.z.toFixed(2); S.calName = S.calName || 'terrengmodell'; } else toast('Ingen terrenghøyde her'); }
  catch (e) { toast(e.message); }
};
$('calGo').onclick = async () => {
  const N = parseNum($('calN').value), E = parseNum($('calE').value), H = parseNum($('calH').value);
  const hasPlan = !isNaN(N) && !isNaN(E), hasH = !isNaN(H);
  if (!hasPlan && !hasH) return toast('Fyll inn N/Ø og/eller høyde');
  let known = null;
  if (hasPlan) {
    known = fromSys(N, E, S.sys);
    if (S.raw && distM(known, S.raw) > 100 && !confirm(`Det kjente punktet er ${distM(known, S.raw).toFixed(0)} m fra GPS-posisjonen. Riktig koordinatsystem (${SYS[S.sys].name})? Fortsette?`)) return;
  }
  $('calGo').disabled = true;
  try {
    const avg = average(await collect(parseInt($('calAvg').value, 10), $('calProg')));
    const old = S.calib || {};
    const c = { t: new Date().toISOString(), name: S.calName || '', dLat: old.dLat || 0, dLon: old.dLon || 0, dH: old.dH != null ? old.dH : null };
    if (hasPlan) { c.dLat = known.lat - avg.lat; c.dLon = known.lon - avg.lon; }
    if (hasH) {
      if (avg.alt == null) toast('Telefonen ga ingen GPS-høyde – kun grunnriss kalibrert');
      else c.dH = H - avg.alt;
    }
    S.calib = c; LS.set('calib', c); recalcPos();
    $('calCur').innerHTML = calSummary() + `<br><span class="muted">${avg.n} målinger${avg.std != null ? ', spredning ' + avg.std.toFixed(2) + ' m' : ''}</span>`;
    toast('Kalibrert');
  } catch (e) { toast(e.message); }
  $('calGo').disabled = false;
};
function recalcPos() {
  if (!S.raw) return updatePanel();
  S.pos = applyCalib(S.raw);
  meMarker.setLatLng([S.pos.lat, S.pos.lon]); accCircle.setLatLng([S.pos.lat, S.pos.lon]);
  updatePanel();
}

// ------------------------------------------------------------------ Lagring av punkter
const savePoints = () => LS.set('points', S.points);
function nextName() {
  let i = S.points.length + 1; const names = new Set(S.points.map(p => p.name));
  while (names.has('P' + i)) i++; return 'P' + i;
}
$('btnSave').onclick = () => { $('svName').value = nextName(); $('svNote').value = ''; openSheet('shSave'); };
$('svGo').onclick = async () => {
  $('svGo').disabled = true;
  try {
    const avg = average(await collect(parseInt($('svAvg').value, 10), $('svProg')));
    const c = applyCalib(avg);
    const p = {
      id: Date.now(), name: $('svName').value.trim() || nextName(), note: $('svNote').value.trim(),
      lat: c.lat, lon: c.lon, alt: avg.alt, h: c.h, acc: avg.acc, n: avg.n, std: avg.std,
      cal: !!S.calib, src: 'GPS', t: new Date().toISOString(), dtm: null
    };
    try { const d = await hoyde(p.lat, p.lon); p.dtm = d && d.z; } catch (e) { }
    S.points.push(p); savePoints(); renderPoints(); closeSheets();
    toast(`Lagret ${p.name}` + (p.std != null ? ` (${p.n} målinger, spredning ${p.std.toFixed(2)} m)` : ''));
  } catch (e) { toast(e.message); }
  $('svGo').disabled = false;
};
function pointH(p) { return p.h != null ? p.h : p.dtm; }
function renderPoints() {
  ptsGroup.clearLayers();
  S.points.forEach(p => {
    const m = L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#1f6f4a', fillOpacity: 1 })
      .bindTooltip(esc(p.name), { permanent: true, direction: 'right', className: 'pt-lbl', offset: [6, 0] });
    m.on('click', () => openInfo(L.latLng(p.lat, p.lon), {
      title: p.name, sub: p.note, h: pointH(p), hLabel: p.h != null ? 'Høyde (kal. GPS)' : 'Høyde (terreng)',
      extra: { 'Målt': new Date(p.t).toLocaleString('no'), 'GPS ±': nf(p.acc, 1) + ' m', 'Målinger': p.n + (p.std != null ? ` (spredning ${p.std.toFixed(2)} m)` : ''), 'Kalibrert': p.cal ? 'ja' : 'nei' }
    }));
    ptsGroup.addLayer(m);
  });
  // liste
  $('ptList').innerHTML = S.points.length ? '' : '<li class="muted">Ingen punkter ennå.</li>';
  S.points.slice().reverse().forEach(p => {
    const c = toSys(p.lat, p.lon, S.sys), li = document.createElement('li');
    li.innerHTML = `<div class="grow"><div class="t">${esc(p.name)} ${p.note ? '<span class="muted">– ' + esc(p.note) + '</span>' : ''}</div>
      <div class="s">N ${fmtC(c.n, S.sys)} Ø ${fmtC(c.e, S.sys)} · H ${nf(pointH(p), 2)}${p.cal ? ' · kal.' : ''}</div></div>
      <button data-a="vis">Kart</button><button data-a="mal">Mål</button><button data-a="del" class="danger">✕</button>`;
    li.onclick = e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'vis') { closeSheets(); setFollow(false); map.setView([p.lat, p.lon], 19); }
      if (a === 'mal') setTarget({ name: p.name, lat: p.lat, lon: p.lon, h: pointH(p) });
      if (a === 'del' && confirm(`Slette ${p.name}?`)) { S.points = S.points.filter(x => x.id !== p.id); savePoints(); renderPoints(); }
    };
    $('ptList').appendChild(li);
  });
}
$('btnList').onclick = () => { renderPoints(); openSheet('shList'); };
$('ptClear').onclick = () => {
  if (!S.points.length || !confirm(`Slette alle ${S.points.length} punkter? Eksporter først hvis du vil ta vare på dem.`)) return;
  S.points = []; savePoints(); renderPoints();
};

// ------------------------------------------------------------------ Eksport
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1_');
async function saveFile(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  try {
    const file = new File([blob], name, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
$('exCsv').onclick = () => {
  if (!S.points.length) return toast('Ingen punkter');
  const s = SYS[S.sys], d = s.geo ? 8 : 3;
  const rows = [[`Navn`, s.geo ? 'Breddegrad' : 'N', s.geo ? 'Lengdegrad' : 'Ø', 'H_kalibrert_GPS', 'H_terreng_NN2000', 'GPS_hoyde_raa', 'GPS_noyaktighet_m', 'Antall_maalinger', 'Spredning_m', 'Kalibrert', 'Kilde', 'Tid', 'Merknad', 'Koordinatsystem'].join(';')];
  S.points.forEach(p => {
    const c = toSys(p.lat, p.lon, S.sys);
    rows.push([p.name, nfc(c.n, d), nfc(c.e, d), nfc(p.h, 3), nfc(p.dtm, 2), nfc(p.alt, 2), nfc(p.acc, 2), p.n || '', nfc(p.std, 3), p.cal ? 'ja' : 'nei', p.src || '', p.t, (p.note || '').replace(/;/g, ','), s.name].join(';'));
  });
  saveFile(`befaring_${stamp()}_${s.short}.csv`, '﻿' + rows.join('\r\n'), 'text/csv');
};
$('exGeo').onclick = () => {
  if (!S.points.length) return toast('Ingen punkter');
  const fc = { type: 'FeatureCollection', features: S.points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat].concat(pointH(p) != null ? [pointH(p)] : []) }, properties: { ...p } })) };
  saveFile(`befaring_${stamp()}.geojson`, JSON.stringify(fc, null, 1), 'application/geo+json');
};
$('exKof').onclick = () => {
  if (!S.points.length) return toast('Ingen punkter');
  const s = SYS[S.sys];
  if (s.geo) return toast('KOF krever UTM eller NTM – bytt koordinatsystem');
  const pad = (v, w) => String(v).slice(0, w).padEnd(w);
  const num = (v, w) => (v == null || isNaN(v) ? '' : v.toFixed(3)).padStart(w);
  const lines = [` 00 Befaringsapp eksport ${new Date().toLocaleString('no')} ${s.name} NN2000`];
  S.points.forEach(p => {
    const c = toSys(p.lat, p.lon, S.sys);
    lines.push(` 05 ${pad(p.name.replace(/\s/g, '_'), 10)} ${pad(p.cal ? 'GPSKAL' : p.src === 'kart' ? 'KART' : 'GPS', 8)} ${num(c.n, 12)} ${num(c.e, 11)} ${num(pointH(p), 8)}`);
  });
  saveFile(`befaring_${stamp()}_${s.short}.kof`, lines.join('\r\n') + '\r\n', 'text/plain');
};
$('exSos').onclick = () => {
  if (!S.points.length) return toast('Ingen punkter');
  const s = SYS[S.sys], enh = s.geo ? 1e-7 : 0.01;
  const cs = S.points.map(p => ({ p, c: toSys(p.lat, p.lon, S.sys) }));
  const ns = cs.map(x => x.c.n), es = cs.map(x => x.c.e);
  const I = v => Math.round(v / enh);
  const L1 = ['.HODE', '..TEGNSETT UTF-8', '..TRANSPAR', `...KOORDSYS ${s.sosi}`, '...ORIGO-NØ 0 0', `...ENHET ${s.geo ? '0.0000001' : '0.01'}`, '...ENHET-H 0.001', '...VERT-DATUM NN2000',
    '..OMRÅDE', `...MIN-NØ ${Math.floor(Math.min(...ns) - 1)} ${Math.floor(Math.min(...es) - 1)}`, `...MAX-NØ ${Math.ceil(Math.max(...ns) + 1)} ${Math.ceil(Math.max(...es) + 1)}`,
    '..SOSI-VERSJON 4.5', '..SOSI-NIVÅ 2', '..PRODUSENT "Befaringsapp"'];
  cs.forEach(({ p, c }, i) => {
    const h = pointH(p);
    L1.push(`.PUNKT ${i + 1}:`, '..OBJTYPE Målepunkt', `..NAVN "${p.name.replace(/"/g, "'")}"`);
    if (p.note) L1.push(`..INFORMASJON "${p.note.replace(/"/g, "'")}"`);
    L1.push(`..KOMMENTAR "${p.src || 'GPS'}${p.cal ? ' kalibrert' : ''}, ±${nf(p.acc, 1)} m, H fra ${p.h != null ? 'kal. GPS' : 'terrengmodell'}, ${p.t}"`);
    if (h != null) L1.push('..NØH', `${I(c.n)} ${I(c.e)} ${Math.round(h / 0.001)}`);
    else L1.push('..NØ', `${I(c.n)} ${I(c.e)}`);
  });
  L1.push('.SLUTT');
  saveFile(`befaring_${stamp()}_${s.short}.sos`, L1.join('\r\n') + '\r\n', 'text/plain');
};

// ------------------------------------------------------------------ Infoboble (klikk i kart / objekt)
function openInfo(latlng, o = {}) {
  const lat = latlng.lat, lon = latlng.lng;
  const c = toSys(lat, lon, S.sys);
  const div = document.createElement('div'); div.className = 'pop';
  const g = SYS[S.sys].geo;
  // «Mer»-delen: alt utover koordinat, høyde og eiendom
  let rows = '';
  if (o.fileSys && o.fileSys !== S.sys && o.fileNE) rows += `<tr><td>${SYS[o.fileSys].short}</td><td>${fmtC(o.fileNE[0], o.fileSys)} / ${fmtC(o.fileNE[1], o.fileSys)}</td></tr>`;
  rows += `<tr><td>Eiendom</td><td class="q-eidfull">henter…</td></tr>`;
  if (S.pos) rows += `<tr><td>Fra meg</td><td>${distM(S.pos, { lat, lon }).toFixed(2)} m</td></tr>`;
  Object.entries(o.extra || {}).forEach(([k, v]) => rows += `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`);
  rows += Object.entries(o.attrs || {}).slice(0, 15).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('');
  const full = LS.get('optTap', 'compact') === 'full';
  div.innerHTML =
    `<div class="pt">${o.title ? `<b>${esc(o.title)}</b>${o.sub ? ' <span class="muted">' + esc(o.sub) + '</span>' : ''}` : '<b>Punkt i kartet</b>'}</div>` +
    `<div class="pc">${g ? '' : 'N '}<b>${fmtC(c.n, S.sys)}</b>&nbsp; ${g ? '' : 'Ø '}<b>${fmtC(c.e, S.sys)}</b></div>` +
    `<div class="ph">${o.h != null ? `H <b>${o.h.toFixed(2)}</b> · ` : ''}Terreng <span class="q-dtm">…</span> · <span class="q-eid">…</span></div>` +
    `<div class="more"${full ? '' : ' hidden'}><table>${rows}</table></div>` +
    `<div class="pb"><button data-a="tgt">Mål</button><button data-a="cal">Kalibrer</button>` +
    `${o.title ? '' : '<button data-a="save">Lagre</button>'}<button data-a="copy">Kopier</button>` +
    `<button data-a="more">${full ? 'Mindre ▴' : 'Mer ▾'}</button></div>`;
  const name = o.title || `${fmtC(c.n, S.sys)} / ${fmtC(c.e, S.sys)}`;
  let dtmZ = null, popup;
  div.onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    if (a === 'more') {
      const m = div.querySelector('.more'); m.hidden = !m.hidden;
      e.target.textContent = m.hidden ? 'Mer ▾' : 'Mindre ▴'; popup.update(); return;
    }
    if (a === 'tgt') setTarget({ name, lat, lon, h: o.h != null ? o.h : dtmZ });
    if (a === 'cal') { map.closePopup(); openCal({ n: c.n, e: c.e, h: o.h, name: o.title }); }
    if (a === 'copy') copyText(`N ${fmtC(c.n, S.sys)}  Ø ${fmtC(c.e, S.sys)}${o.h != null ? '  H ' + o.h.toFixed(2) : ''}`);
    if (a === 'save') {
      const nm = prompt('Navn på punkt', nextName()); if (nm == null) return;
      S.points.push({ id: Date.now(), name: nm || nextName(), note: 'Plukket i kart', lat, lon, alt: null, h: null, dtm: dtmZ, acc: null, n: 0, std: null, cal: false, src: 'kart', t: new Date().toISOString() });
      savePoints(); renderPoints(); map.closePopup(); toast('Lagret ' + nm);
    }
  };
  popup = L.popup({ maxWidth: 290, minWidth: 262, autoPanPaddingTopLeft: [10, 50], autoPanPaddingBottomRight: [64, $('panel').offsetHeight + 10] }).setLatLng(latlng).setContent(div).openOn(map);
  hoyde(lat, lon).then(r => { dtmZ = r && r.z; div.querySelector('.q-dtm').textContent = dtmText(r); }).catch(() => div.querySelector('.q-dtm').textContent = 'feil');
  eiendom(lat, lon).then(l => {
    const seen = [...new Set(l.map(e => e.matrikkelnummertekst).filter(Boolean))];
    div.querySelector('.q-eid').textContent = seen.length ? seen.join(', ') : 'ingen eiendom';
    div.querySelector('.q-eidfull').innerHTML = eiendomHTML(l); popup.update();
  }).catch(() => { div.querySelector('.q-eid').textContent = ''; div.querySelector('.q-eidfull').textContent = 'feil'; });
}
map.on('click', e => { if (LS.get('optTap', 'compact') !== 'none') openInfo(e.latlng); });

// ------------------------------------------------------------------ Filer (SOSI / GeoJSON / CSV), lagres i IndexedDB
const DB = {
  db: null,
  open() { return this.db ? Promise.resolve(this.db) : new Promise((res, rej) => { const r = indexedDB.open('befaring', 1); r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' }); r.onsuccess = () => res(this.db = r.result); r.onerror = () => rej(r.error); }); },
  async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('files', mode); const st = t.objectStore('files'); const r = fn(st); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); },
  all() { return this.tx('readonly', s => s.getAll()); }, put(o) { return this.tx('readwrite', s => s.put(o)); }, del(id) { return this.tx('readwrite', s => s.delete(id)); }
};
const FILES = new Map(); // id → {rec, layer, count, sys}
const PALETTE = ['#d03a2f', '#1f6feb', '#b0007e', '#c27c00', '#0a8f8f', '#6b3fa0', '#2f7d32', '#8a4b08'];
const colorFor = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const matrLabel = v => { const t = String(v || '').trim().split(/\s+/); return t.length >= 3 ? t.slice(1).filter((x, i) => i < 2 || x !== '0').join('/') : v; };
const labelOf = a => a.NAVN || a.STRENG || a.FELTNAVN || (a.MATRIKKELNUMMER && matrLabel(a.MATRIKKELNUMMER)) ||
  (a['MATRIKKELNUMMER.GNR'] && `${a['MATRIKKELNUMMER.GNR']}/${a['MATRIKKELNUMMER.BNR'] || ''}`) ||
  a.PUNKTNUMMER || a.PUNKTNR || a.TEKST || (typeof a.IDENT === 'string' ? a.IDENT : '') || '';
// Farger for reguleringsformål (grovt etter hovedgruppe i SOSI-kodelisten)
function arealformålFarge(kode) {
  const k = String(kode || ''); const c = k[0];
  if (k.startsWith('111') || k.startsWith('112') || k === '1110') return '#e6c229';   // bolig
  if (c === '1') return k.startsWith('13') ? '#a05ab8' : k.startsWith('116') || k.startsWith('15') ? '#d9534f' : '#e6a03c'; // bebyggelse/næring/off.
  if (c === '2') return '#8c8c8c'; // samferdsel
  if (c === '3') return '#3c9a4a'; // grønnstruktur
  if (c === '4') return '#6b6b3c'; // forsvaret
  if (c === '5') return '#7fbf5a'; // LNFR
  if (c === '6') return '#3a8fd6'; // vann/sjø
  return '#888';
}
function sosiStyle(typ, a) {
  if (typ === 'RpArealformålOmråde') { const f = arealformålFarge(a.RPAREALFORMÅL); return { color: f, weight: 0, fillColor: f, fillOpacity: .28 }; }
  if (typ === 'RpGrense') return { color: '#000', weight: 3, dashArray: '10 4 2 4' };
  if (typ === 'RpFormålGrense') return { color: '#222', weight: 1.5 };
  if (/Grense$/.test(typ) && typ.startsWith('Rp')) return { color: '#333', weight: 1.5, dashArray: '6 4' };
  if (/Sone$|Område$/.test(typ) && typ.startsWith('Rp')) return { color: '#333', weight: 0, fillColor: '#555', fillOpacity: .08 };
  if (typ === 'Teiggrense') return { color: '#d0021b', weight: 2 };
  if (typ === 'KantUtsnitt') return { color: '#999', weight: 1, dashArray: '3 5' };
  if (typ === 'DekTeig' || typ === 'Teig') return { color: '#d0021b', weight: 0, fillColor: '#d0021b', fillOpacity: .04 };
  const c = colorFor(typ); return { color: c, weight: 2, fillColor: c, fillOpacity: .08 };
}
// Nærmeste knekkpunkt på en linje (for presis koordinat ved trykk)
function nearestVertex(coords, latlng, ll) {
  let best = null, bd = Infinity;
  coords.forEach(c => { const p = ll(c); const d = map.distance(latlng, p); if (d < bd) { bd = d; best = c; } });
  return { c: best, d: bd };
}

// Punkter/etiketter fra store filer vises først ved nærzoom, så kartet ikke drukner
const DETAIL_ZOOM = 17, DETAIL_LIMIT = 150;
function syncDetail() {
  FILES.forEach(f => {
    if (!f.detail) return;
    const want = fileGroup.hasLayer(f.layer) && (f.detailCount <= DETAIL_LIMIT || map.getZoom() >= DETAIL_ZOOM);
    if (want && !map.hasLayer(f.detail)) f.detail.addTo(map); else if (!want && map.hasLayer(f.detail)) map.removeLayer(f.detail);
  });
}
map.on('zoomend', syncDetail);
function buildLayer(rec) {
  const g = L.featureGroup(), detail = L.layerGroup(); let count = 0, detailCount = 0, sys = rec.sys, warn = '';
  const lname = rec.name.toLowerCase();
  const pointMarker = (lat, lon, color, label, info) => {
    const m = L.circleMarker([lat, lon], { radius: 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 });
    if (label && $('optLabels').checked) m.bindTooltip(esc(label), { permanent: true, direction: 'right', className: 'pt-lbl', offset: [6, 0] });
    m.on('click', e => { L.DomEvent.stopPropagation(e); openInfo(L.latLng(lat, lon), info); });
    detail.addLayer(m); count++; detailCount++;
  };
  if (/\.(geo)?json$/.test(lname)) {
    const gj = JSON.parse(rec.text);
    if (sys === 'auto') {
      const crs = gj.crs && gj.crs.properties && gj.crs.properties.name || '';
      const m = crs.match(/EPSG:{1,2}(\d+)/); sys = m && SYS['EPSG:' + m[1]] ? 'EPSG:' + m[1] : 'WGS84';
    }
    const toLL = xy => sys === 'WGS84' || SYS[sys].geo ? L.latLng(xy[1], xy[0]) : (p => L.latLng(p.lat, p.lon))(fromSys(xy[1], xy[0], sys));
    L.geoJSON(gj, {
      coordsToLatLng: toLL,
      pointToLayer: (f, ll) => { const p = f.properties || {}; pointMarker(ll.lat, ll.lng, colorFor(p.OBJTYPE || p.objtype || 'p'), labelOf(p) || p.name || p.navn, { title: p.name || p.navn || p.OBJTYPE || 'Punkt', attrs: p, h: f.geometry.coordinates[2] }); return L.layerGroup(); },
      style: f => ({ color: colorFor((f.properties || {}).OBJTYPE || 'x'), weight: 2, fillOpacity: .08 }),
      onEachFeature: (f, l) => { if (f.geometry.type !== 'Point') { count++; l.on('click', e => { L.DomEvent.stopPropagation(e); openInfo(e.latlng, { title: (f.properties || {}).OBJTYPE || f.geometry.type, attrs: f.properties }); }); } }
    }).eachLayer(l => g.addLayer(l));
    if (sys === 'WGS84') sys = 'EPSG:4258';
  } else if (/\.(csv|txt)$/.test(lname)) {
    if (sys === 'auto') { sys = S.sys; warn = 'CSV: bruker valgt system ' + SYS[sys].short; }
    rec.text.split(/\r?\n/).forEach(line => {
      const t = line.split(/[;\t]/).map(x => x.trim()); if (t.length < 3) return;
      const n = parseNum(t[1]), e = parseNum(t[2]); if (isNaN(n) || isNaN(e)) return;
      const h = parseNum(t[3]); const ll = fromSys(n, e, sys);
      pointMarker(ll.lat, ll.lon, '#d03a2f', t[0], { title: t[0], h: isNaN(h) ? null : h, fileSys: sys, fileNE: [n, e] });
    });
  } else if (/\.kof$/.test(lname)) {
    const k = SOSI.parseKOF(rec.text);
    if (sys === 'auto') {
      const cand = k.koordsysCandidates.find(c => SYS_BY_SOSI[c]);
      sys = cand ? SYS_BY_SOSI[cand] : S.sys;
      warn = cand ? `KOF: tolket koordsys ${cand} som ${SYS[sys].short} – sjekk` : `KOF uten koordinatsystem – bruker ${SYS[sys].name}. Overstyr ved behov.`;
    }
    const ll = c => { const p = fromSys(c.n, c.e, sys); return [p.lat, p.lon]; };
    const info = c => ({ title: c.name || 'KOF-punkt', sub: c.code, h: c.h, fileSys: sys, fileNE: [c.n, c.e], attrs: c.code ? { Kode: c.code } : {} });
    k.points.forEach(c => { const p = ll(c); pointMarker(p[0], p[1], colorFor(c.code || 'kof'), c.name, info(c)); });
    k.lines.forEach(l => {
      if (l.coords.length < 2) return;
      const color = colorFor(l.code || 'linje'), pts = l.coords.map(ll);
      const shape = l.closed ? L.polygon(pts, { color, weight: 2, fillOpacity: .08 }) : L.polyline(pts, { color, weight: 2.5 });
      shape.on('click', e => { L.DomEvent.stopPropagation(e); openInfo(e.latlng, { title: l.closed ? 'KOF-flate' : 'KOF-linje', sub: l.code }); });
      g.addLayer(shape); count++;
      l.coords.forEach(c => { const p = ll(c); const v = L.circleMarker(p, { radius: 3, color, weight: 1, fillColor: '#fff', fillOpacity: 1 }); v.on('click', e => { L.DomEvent.stopPropagation(e); openInfo(L.latLng(p[0], p[1]), info(c)); }); g.addLayer(v); });
    });
  } else { // SOSI
    const { head, objs } = SOSI.parseSOSI(rec.text);
    if (sys === 'auto') {
      sys = SYS_BY_SOSI[head.koordsys];
      if (!sys) { sys = S.sys; warn = `Ukjent KOORDSYS ${head.koordsys ?? '(mangler)'} – bruker ${SYS[sys].name}. Overstyr ved behov.`; }
    }
    const ll = c => { const p = fromSys(c[0], c[1], sys); return [p.lat, p.lon]; };
    const polys = [], lines = [], pts = []; // tegnes i denne rekkefølgen så punkter ligger øverst
    objs.forEach(o => {
      const a = o.attrs, typ = a.OBJTYPE || o.type, st = sosiStyle(typ, a), lbl = labelOf(a);
      const info = c => ({ title: typ, sub: lbl, attrs: a, h: c && c[2] != null ? c[2] : (a.HØYDE ? parseNum(a.HØYDE) : null), fileSys: sys, fileNE: c });
      if (o.type === 'FLATE') {
        if (!o.rings || !o.rings.length) return;
        const pg = L.polygon(o.rings.map(r => r.map(ll)), st);
        pg.on('click', e => { L.DomEvent.stopPropagation(e); openInfo(e.latlng, { title: typ, sub: lbl, attrs: a }); });
        // etikett (feltnavn / gnr/bnr) i representasjonspunktet
        if (lbl && o.coords.length && $('optLabels').checked) {
          const p = ll(o.coords[0]);
          pts.push(L.marker(p, { interactive: false, icon: L.divIcon({ className: 'area-lbl', html: '<span>' + esc(lbl) + '</span>', iconSize: null }) }));
        }
        polys.push(pg); count++;
      } else if (o.coords.length === 1 || ['PUNKT', 'TEKST', 'SYMBOL'].includes(o.type)) {
        if (!o.coords.length) return;
        const c = o.coords[0], p = ll(c);
        if (o.type === 'TEKST') { // påskrift: bare tekst i kartet
          if ($('optLabels').checked && lbl) pts.push(L.marker(p, { interactive: false, icon: L.divIcon({ className: 'txt-lbl', html: '<span>' + esc(lbl) + '</span>', iconSize: null }) }));
          return;
        }
        pts.push(() => pointMarker(p[0], p[1], st.color, o.type === 'PUNKT' ? lbl : '', info(c)));
      } else if (o.coords.length > 1) {
        const pl = L.polyline(o.coords.map(ll), { ...st, fillOpacity: 0 });
        pl.on('click', e => {
          L.DomEvent.stopPropagation(e);
          const v = nearestVertex(o.coords, e.latlng, ll);
          // trykk nær et knekkpunkt (< 15 px) → vis knekkpunktets eksakte koordinat
          const px = map.latLngToContainerPoint(ll(v.c)).distanceTo(map.latLngToContainerPoint(e.latlng));
          if (px < 15) openInfo(L.latLng(...ll(v.c)), { ...info(v.c), sub: (lbl ? lbl + ' · ' : '') + 'knekkpunkt' });
          else openInfo(e.latlng, { title: typ, sub: lbl, attrs: a });
        });
        lines.push(pl); count++;
      }
    });
    polys.forEach(l => g.addLayer(l)); lines.forEach(l => g.addLayer(l));
    pts.forEach(l => { if (typeof l === 'function') l(); else { detail.addLayer(l); detailCount++; } });
  }
  return { layer: g, detail, detailCount, count, sys, warn };
}
function fileBounds(f) {
  const b = L.latLngBounds([]);
  f.layer.eachLayer(l => b.extend(l.getBounds ? l.getBounds() : l.getLatLng()));
  f.detail.eachLayer(l => l.getLatLng && b.extend(l.getLatLng()));
  return b;
}
function showFile(f, on) {
  if (on) f.layer.addTo(fileGroup); else fileGroup.removeLayer(f.layer);
  syncDetail();
}
async function addFileRecord(rec, zoom) {
  try {
    const r = buildLayer(rec);
    const f = { rec, ...r }; FILES.set(rec.id, f);
    showFile(f, rec.visible !== false);
    if (zoom && r.count) { setFollow(false); map.fitBounds(fileBounds(f), { maxZoom: 19, padding: [20, 20] }); }
    return r;
  } catch (e) { toast(`Kunne ikke lese ${rec.name}: ${e.message}`); return null; }
}
function renderFileList() {
  const ul = $('fileList'); ul.innerHTML = FILES.size ? '' : '<li class="muted">Ingen filer lastet.</li>';
  FILES.forEach(f => {
    const li = document.createElement('li');
    li.innerHTML = `<div class="grow"><div class="t">${esc(f.rec.name)}</div><div class="s">${f.count} objekter · ${SYS[f.sys] ? SYS[f.sys].name : f.sys}</div></div>
      <button data-a="zoom">Vis</button><button data-a="tog">${f.rec.visible === false ? 'Slå på' : 'Skjul'}</button><button data-a="del" class="danger">✕</button>`;
    li.onclick = async e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'zoom' && f.count) { if (f.rec.visible === false) { f.rec.visible = true; DB.put(f.rec); } showFile(f, true); closeSheets(); setFollow(false); map.fitBounds(fileBounds(f), { maxZoom: 19 }); }
      if (a === 'tog') { f.rec.visible = f.rec.visible === false; showFile(f, f.rec.visible); DB.put(f.rec); renderFileList(); }
      if (a === 'del' && confirm(`Fjerne ${f.rec.name} fra appen?`)) { showFile(f, false); FILES.delete(f.rec.id); syncDetail(); map.removeLayer(f.detail); DB.del(f.rec.id); renderFileList(); }
    };
    ul.appendChild(li);
  });
}
$('btnFiles').onclick = () => { renderFileList(); openSheet('shFiles'); };
$('fileIn').onchange = async e => {
  const msgs = [];
  for (const file of e.target.files) {
    const buf = await file.arrayBuffer();
    const isJson = /\.(geo)?json$/i.test(file.name);
    const text = isJson ? new TextDecoder('utf-8').decode(buf) : SOSI.decodeSOSI(buf);
    const rec = { id: Date.now() + Math.random(), name: file.name, text, sys: $('fileSys').value, visible: true };
    const r = await addFileRecord(rec, true);
    if (r) { msgs.push(`${file.name}: ${r.count} objekter (${SYS[r.sys] ? SYS[r.sys].short : r.sys})${r.warn ? ' – ' + r.warn : ''}`); try { await DB.put(rec); } catch (err) { msgs.push('(ikke lagret permanent: ' + err.message + ')'); } }
  }
  e.target.value = ''; $('fileMsg').textContent = msgs.join(' · '); renderFileList();
};
async function loadStoredFiles() {
  try { (await DB.all()).forEach(rec => addFileRecord(rec, false)); } catch (e) { console.warn(e); }
}

// ------------------------------------------------------------------ Mer-menyen
$('btnMore').onclick = () => { $('hereOut').hidden = true; openSheet('shMore'); };
$('optBase').value = baseKey;
$('optBase').onchange = () => { map.removeLayer(BASES[baseKey]); baseKey = $('optBase').value; BASES[baseKey].addTo(map); BASES[baseKey].bringToBack(); LS.set('base', baseKey); };
['optMatr', 'optBygg'].forEach(id => { $(id).checked = LS.get(id, id === 'optMatr'); $(id).onchange = () => { LS.set(id, $(id).checked); syncMatr(); }; });
$('optTap').value = LS.get('optTap', 'compact');
$('optTap').onchange = () => { LS.set('optTap', $('optTap').value); map.closePopup(); };
$('optLabels').checked = LS.get('optLabels', true);
$('optLabels').onchange = () => { LS.set('optLabels', $('optLabels').checked); FILES.forEach(f => { fileGroup.removeLayer(f.layer); map.removeLayer(f.detail); Object.assign(f, buildLayer(f.rec)); showFile(f, f.rec.visible !== false); }); };
let wakeLock = null;
async function setWake(on) {
  try {
    if (on && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); }
    else if (on) { toast('Denne nettleseren støtter ikke å holde skjermen våken (krever iOS 16.4+)'); $('optWake').checked = false; }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { toast('Skjermlås: ' + e.message); }
}
$('optWake').checked = LS.get('optWake', false);
$('optWake').onchange = () => { LS.set('optWake', $('optWake').checked); setWake($('optWake').checked); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('optWake').checked) setWake(true); });
$('btnHere').onclick = async () => {
  if (!S.pos) return toast('Venter på GPS');
  const o = $('hereOut'); o.hidden = false; o.textContent = 'Henter…';
  try { o.innerHTML = eiendomHTML(await eiendom(S.pos.lat, S.pos.lon)); } catch (e) { o.textContent = e.message; }
};

// ------------------------------------------------------------------ Ark / toast
function openSheet(id) { document.querySelectorAll('.sheet').forEach(s => s.hidden = true); $('sheetBg').hidden = false; $(id).hidden = false; }
function closeSheets() { if (cancelCollect) cancelCollect(); document.querySelectorAll('.sheet').forEach(s => s.hidden = true); $('sheetBg').hidden = true; }
$('sheetBg').onclick = closeSheets;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheets);
let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 3500); }

// ------------------------------------------------------------------ Start
updateLabels(); syncMatr(); renderPoints(); updatePanel(); loadStoredFiles(); startGPS();
if ($('optWake').checked) setWake(true);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
