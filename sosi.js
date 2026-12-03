/* Enkel SOSI-leser (SOSI 4.x / 5.x, nivå 1–4 for geometri).
 * Støtter .HODE (KOORDSYS, ORIGO-NØ, ENHET, ENHET-H, TEGNSETT),
 * .PUNKT/.KURVE/.LINJE/.BUEP/.TEKST/.SYMBOL med ..NØ / ..NØH,
 * og .FLATE bygget fra ..REF til kurver.
 */
(function (global) {
  'use strict';

  // Les filbytes og velg riktig tegnsett ut fra ..TEGNSETT i hodet
  function decodeSOSI(buf) {
    const latin = new TextDecoder('iso-8859-1').decode(buf);
    const m = latin.match(/\.\.TEGNSETT\s+"?([\w\-]+)/i);
    const ts = m ? m[1].toUpperCase() : '';
    if (ts.startsWith('UTF')) return new TextDecoder('utf-8').decode(buf);
    if (!ts) {
      // Ingen angivelse: prøv UTF-8 strengt, ellers latin-1
      try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return latin; }
    }
    return latin; // ISO8859-1/-10, ANSI: æøå har samme koder
  }

  function stripComment(line) {
    // '!' starter kommentar, unntatt inne i anførselstegn
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') q = !q;
      else if (c === '!' && !q) return line.slice(0, i);
    }
    return line;
  }

  function unquote(v) {
    v = v.trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
    return v;
  }

  function parseSOSI(text) {
    const head = { koordsys: null, enhet: 1, enhetH: null, origoN: 0, origoE: 0, tegnsett: null, vertDatum: null };
    const objs = [];
    let cur = null, inHead = false, mode = null, lvl2Key = null;

    const lines = text.split(/\r\n|\n|\r/);
    for (let raw of lines) {
      let line = stripComment(raw).trim();
      if (!line) continue;

      if (line[0] !== '.') {
        // Fortsettelse: koordinater eller REF
        if (cur && (mode === 'NØ' || mode === 'NØH')) addCoords(cur, line, mode, head);
        else if (cur && mode === 'REF') cur.refs += ' ' + line;
        continue;
      }
      const m = line.match(/^(\.+)([^\s]+)\s*(.*)$/);
      if (!m) continue;
      const lvl = m[1].length, key = m[2].toUpperCase(), val = m[3];

      if (lvl === 1) {
        mode = null; lvl2Key = null;
        if (key === 'HODE') { inHead = true; cur = null; continue; }
        inHead = false;
        if (key === 'SLUTT') { cur = null; break; }
        cur = { type: key, id: parseInt(val, 10), attrs: {}, coords: [], refs: '' };
        objs.push(cur);
        continue;
      }

      if (inHead) {
        const v = val.trim().split(/\s+/);
        if (key === 'KOORDSYS') head.koordsys = parseInt(v[0], 10);
        else if (key === 'ENHET') head.enhet = parseFloat(v[0]);
        else if (key === 'ENHET-H') head.enhetH = parseFloat(v[0]);
        else if (key === 'ORIGO-NØ') { head.origoN = parseFloat(v[0]) || 0; head.origoE = parseFloat(v[1]) || 0; }
        else if (key === 'TEGNSETT') head.tegnsett = unquote(val);
        else if (key === 'VERT-DATUM') head.vertDatum = unquote(val);
        continue;
      }
      if (!cur) continue;

      if (key === 'NØ' || key === 'NØH') {
        mode = key;
        if (val.trim()) addCoords(cur, val, mode, head);
        continue;
      }
      if (key === 'KP') continue; // knutepunkt-markering mellom koordinater
      if (key === 'REF') { mode = 'REF'; cur.refs += ' ' + val; continue; }

      mode = null;
      if (lvl === 2) {
        lvl2Key = key;
        const v = unquote(val);
        if (v !== '') cur.attrs[key] = cur.attrs[key] ? cur.attrs[key] + '; ' + v : v;
      } else {
        const k = (lvl2Key ? lvl2Key + '.' : '') + key;
        cur.attrs[k] = unquote(val);
      }
    }

    // Buer (BUEP: start, punkt på buen, slutt) → tett polylinje
    objs.forEach(o => { if (o.type === 'BUEP' && o.coords.length === 3) o.coords = arcPoints(o.coords[0], o.coords[1], o.coords[2]); });

    // Bygg flater fra referanser
    const byId = new Map();
    objs.forEach(o => { if (!isNaN(o.id)) byId.set(o.id, o); });
    objs.forEach(o => {
      if (o.type === 'FLATE' && o.refs.trim()) o.rings = buildRings(o.refs, byId);
    });
    return { head, objs };
  }

  function addCoords(obj, line, mode, head) {
    line = line.replace(/\.{2,}.*$/, '').trim(); // fjern f.eks. "...KP 1"
    if (!line) return;
    const t = line.split(/\s+/).map(Number);
    const step = mode === 'NØH' ? 3 : 2;
    for (let i = 0; i + 1 < t.length; i += step) {
      if (isNaN(t[i]) || isNaN(t[i + 1])) continue;
      const c = [t[i] * head.enhet + head.origoN, t[i + 1] * head.enhet + head.origoE];
      if (mode === 'NØH' && i + 2 < t.length && !isNaN(t[i + 2])) c.push(t[i + 2] * (head.enhetH || head.enhet));
      obj.coords.push(c);
    }
  }

  // Sirkelbue gjennom tre punkter [N,Ø(,H)], fra p1 via p2 til p3
  function arcPoints(p1, p2, p3) {
    const [y1, x1] = p1, [y2, x2] = p2, [y3, x3] = p3;
    const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
    if (Math.abs(d) < 1e-9) return [p1, p2, p3]; // på linje
    const s1 = x1 * x1 + y1 * y1, s2 = x2 * x2 + y2 * y2, s3 = x3 * x3 + y3 * y3;
    const cx = (s1 * (y2 - y3) + s2 * (y3 - y1) + s3 * (y1 - y2)) / d;
    const cy = (s1 * (x3 - x2) + s2 * (x1 - x3) + s3 * (x2 - x1)) / d;
    const r = Math.hypot(x1 - cx, y1 - cy);
    const TAU = 2 * Math.PI, norm = a => ((a % TAU) + TAU) % TAU;
    const a1 = Math.atan2(y1 - cy, x1 - cx), a2 = Math.atan2(y2 - cy, x2 - cx), a3 = Math.atan2(y3 - cy, x3 - cx);
    // mot klokka fra a1: passerer vi a2 før a3?
    let sweep = norm(a3 - a1);
    if (norm(a2 - a1) > sweep) sweep = sweep - TAU; // gå med klokka i stedet
    const n = Math.max(4, Math.min(64, Math.ceil(Math.abs(sweep) * r / 0.25))); // ca. 25 cm buelengde per segment
    const out = [p1];
    for (let i = 1; i < n; i++) { const a = a1 + sweep * i / n; out.push([cy + r * Math.sin(a), cx + r * Math.cos(a)]); }
    out.push(p3);
    return out;
  }

  function buildRings(refs, byId) {
    // ":1 :-2 (:3 :4)" → ytre ring av 1 og -2, hull av 3 og 4
    const groups = [];
    let curGroup = [], depth = 0;
    const tokens = refs.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean);
    const outer = [];
    for (const tok of tokens) {
      if (tok === '(') { depth++; curGroup = []; continue; }
      if (tok === ')') { depth--; groups.push(curGroup); curGroup = []; continue; }
      const m = tok.match(/^:(-?\d+)$/);
      if (!m) continue;
      const id = parseInt(m[1], 10);
      (depth > 0 ? curGroup : outer).push(id);
    }
    const rings = [];
    const ringFrom = ids => {
      const ring = [];
      for (const id of ids) {
        const o = byId.get(Math.abs(id));
        if (!o || !o.coords.length) continue;
        let c = o.coords.slice();
        if (id < 0) c.reverse();
        if (ring.length) {
          const last = ring[ring.length - 1];
          if (last[0] === c[0][0] && last[1] === c[0][1]) c = c.slice(1);
        }
        ring.push(...c);
      }
      return ring;
    };
    if (outer.length) rings.push(ringFrom(outer));
    groups.forEach(g => { if (g.length) rings.push(ringFrom(g)); });
    return rings.filter(r => r.length >= 3);
  }

  /* KOF (Norkart/Gemini koordinatfil)
   *  01 = administrativ blokk (kan inneholde koordinatsystemkode, f.eks. 22 = UTM32)
   *  05 = koordinatlinje: navn, kode, N (X), Ø (Y), H (Z)
   *  09_91 / 09_72 = start linje, 09_99 = slutt linje, 09_96 = slutt lukket flate
   *  Linjer som starter med '-' er deaktivert.
   */
  function parseKOF(text) {
    const res = { koordsysCandidates: [], points: [], lines: [] };
    let curLine = null;
    text.split(/\r\n|\n|\r/).forEach(raw => {
      if (!raw.trim() || /^\s*-/.test(raw)) return;
      const m = raw.match(/^\s*(\d\d)(?:_(\d+))?\s?(.*)$/);
      if (!m) return;
      const rec = m[1], sub = m[2], rest = m[3];
      if (rec === '01') {
        rest.trim().split(/\s+/).forEach(t => { if (/^\d{2,3}$/.test(t)) res.koordsysCandidates.push(parseInt(t, 10)); });
        return;
      }
      if (rec === '09') {
        if (sub === '91' || sub === '72' || sub === '73') { curLine = { coords: [], closed: false, code: '' }; res.lines.push(curLine); }
        else if (sub === '99' || sub === '96') { if (curLine) curLine.closed = sub === '96'; curLine = null; }
        return;
      }
      if (rec !== '05') return;
      const tok = rest.trim().split(/\s+/);
      // Finn N: første tall >= 100000 (gjelder UTM og NTM)
      let iN = -1;
      for (let i = 0; i < tok.length; i++) { const v = parseFloat(tok[i]); if (/^-?\d+(\.\d+)?$/.test(tok[i]) && v >= 100000) { iN = i; break; } }
      if (iN < 0 || iN + 1 >= tok.length) return;
      const n = parseFloat(tok[iN]), e = parseFloat(tok[iN + 1]);
      if (isNaN(e)) return;
      const h = iN + 2 < tok.length && /^-?\d+(\.\d+)?$/.test(tok[iN + 2]) ? parseFloat(tok[iN + 2]) : null;
      const pre = tok.slice(0, iN);
      const name = pre[0] || '', code = pre.slice(1).join(' ');
      const c = { n, e, h, name, code };
      if (curLine) { curLine.coords.push(c); if (!curLine.code) curLine.code = code; }
      else res.points.push(c);
    });
    return res;
  }

  global.SOSI = { decodeSOSI, parseSOSI, parseKOF, arcPoints };
})(window);
