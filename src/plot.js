// plot.js – Funktionen zeichnen lassen (Rechnen + Geometrie, ohne Bedienung)
//
// Teil der Mathe-Hilfe: f(x) = x² − 4 eintippen (oder aus der Handschrift übernehmen) ->
// Koordinatensystem + Graph als echte Striche aufs Blatt, mit Nullstellen, Hoch-/Tiefpunkten und
// Wendepunkten. Die Bedienung (Fenster) steht in funcpanel.js, das Malen auf die Seite in main.js.
//
//   parseFunction('f(x) = x^2 - 4') -> { tree, name: 'f', body: 'x^2 - 4' }
//   analyze(fx, xmin, xmax)        -> { zeros, extrema, inflections } (gerechnet, auf dem Tablet)
//   autoRange(fns, xmin, xmax)     -> { ymin, ymax }
//   buildPlot(spec)                -> { lines, labels, box }  (Seiten-Einheiten, siehe unten)
//
// Alles komplett offline.

import { parse, evaluate } from './mathsolve.js';

const RAD = { angle: 'rad' }; // im Koordinatensystem rechnen sin/cos im Bogenmaß

// ---------- Eingabe verstehen ----------
// Erlaubt: "f(x) = …", "g(x)=…", "y = …", "f: x -> …" oder einfach der Term.
export function parseFunction(src) {
  let s = String(src || '').trim();
  let name = '';
  const m = /^([a-zA-Z])\s*(?:\(\s*x\s*\))?\s*(?:=|:\s*x\s*(?:->|→|↦))\s*/.exec(s);
  if (m && m[1].toLowerCase() !== 'x') {
    name = m[1] === 'y' ? '' : m[1];
    s = s.slice(m[0].length);
  }
  if (!s) throw new Error('Gib einen Term ein, z. B. x² − 4');
  // exp(…) = e^(…), Betrag |x| = abs(x)
  let body = s.replace(/exp\s*\(/gi, 'e^(').replace(/\|([^|]+)\|/g, 'abs($1)');
  if (/=/.test(body)) throw new Error('Nur einen Term eingeben (ohne zweites „=“)');
  const tree = parse(body);
  return { tree, name, body: s };
}

// Funktionsterm aus der Mathe-Hilfe? ("f(x)=…" oder "y=…" mit x)
export function looksLikeFunction(text) {
  return /^\s*([fghy])\s*(\(\s*x\s*\))?\s*=/.test(text || '') && /x/.test(String(text).replace(/^[^=]*=/, ''));
}

export const fnOf = (tree) => (x) => {
  const v = evaluate(tree, x, RAD);
  return Number.isFinite(v) ? v : NaN;
};

// ---------- Besondere Punkte ----------
// Nullstellen (Vorzeichenwechsel + Berührpunkte), Extrema (Hoch-/Tiefpunkte), Wendepunkte.
export function analyze(f, xmin, xmax) {
  const N = 1600;
  const h = (xmax - xmin) / N;
  const xs = [];
  const ys = [];
  for (let i = 0; i <= N; i++) {
    const x = xmin + i * h;
    xs.push(x);
    ys.push(f(x));
  }
  const finite = ys.filter(Number.isFinite);
  const spread = finite.length ? Math.max(1e-9, Math.max(...finite) - Math.min(...finite)) : 1;
  const jump = (a, b) => !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) > spread * 0.5;

  const zeros = [];
  const addZero = (x) => {
    if (x < xmin - 1e-9 || x > xmax + 1e-9) return;
    if (!zeros.some((z) => Math.abs(z - x) < h * 1.5)) zeros.push(x);
  };
  // Vorzeichenwechsel (nicht an Polstellen wie bei 1/x)
  for (let i = 0; i < N; i++) {
    const a = ys[i];
    const b = ys[i + 1];
    if (a === 0) addZero(xs[i]);
    else if (Number.isFinite(a) && Number.isFinite(b) && a * b < 0 && !jump(a, b)) addZero(bisect(f, xs[i], xs[i + 1]));
  }
  if (ys[N] === 0) addZero(xs[N]);

  // Ableitungen über die Abtastwerte
  const d1 = (x) => (f(x + h * 0.01) - f(x - h * 0.01)) / (h * 0.02);
  const d2 = (x) => {
    const e = h * 0.5;
    return (f(x + e) - 2 * f(x) + f(x - e)) / (e * e);
  };

  const extrema = [];
  for (let i = 1; i < N; i++) {
    const [a, b, c] = [ys[i - 1], ys[i], ys[i + 1]];
    if (![a, b, c].every(Number.isFinite) || jump(a, b) || jump(b, c)) continue;
    const isMax = b >= a && b >= c && (b > a || b > c);
    const isMin = b <= a && b <= c && (b < a || b < c);
    if (!isMax && !isMin) continue;
    // Plateau (konstante Funktion) überspringen
    if (Math.abs(a - b) < 1e-12 && Math.abs(c - b) < 1e-12) continue;
    const x = golden(f, xs[i - 1], xs[i + 1], isMax);
    const y = f(x);
    if (!Number.isFinite(y)) continue;
    if (extrema.some((e) => Math.abs(e.x - x) < h * 2)) continue;
    // Knick wie bei |x|: trotzdem ein Extremum
    extrema.push({ x, y, kind: isMax ? 'H' : 'T' });
    // Berührt die x-Achse? -> doppelte Nullstelle
    if (Math.abs(y) < spread * 1e-6) addZero(x);
  }

  const inflections = [];
  let prev = null;
  const curveTol = 1e-4 * (spread / (xmax - xmin) ** 2); // Rechen-Rauschen bei Geraden ignorieren
  for (let i = 1; i < N; i++) {
    const x = xs[i];
    if (![ys[i - 1], ys[i], ys[i + 1]].every(Number.isFinite) || jump(ys[i - 1], ys[i]) || jump(ys[i], ys[i + 1])) {
      prev = null;
      continue;
    }
    const v = d2(x);
    if (!Number.isFinite(v)) {
      prev = null;
      continue;
    }
    if (Math.abs(v) < curveTol) continue; // ~0 (Gerade, oder genau auf dem Wendepunkt): Nachbarn entscheiden
    if (prev && prev.v * v < 0 && Math.abs(prev.v - v) > 1e-6 * (spread / ((xmax - xmin) ** 2))) {
      let lo = prev.x;
      let hi = x;
      let vlo = prev.v;
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        const vm = d2(mid);
        if (vm * vlo <= 0) hi = mid;
        else {
          lo = mid;
          vlo = vm;
        }
      }
      const wx = (lo + hi) / 2;
      const wy = f(wx);
      // Nur echte Wendepunkte (Steigung dort endlich, nicht an einem Knick)
      if (Number.isFinite(wy) && Number.isFinite(d1(wx)) && !inflections.some((w) => Math.abs(w.x - wx) < h * 3)) inflections.push({ x: wx, y: wy });
    }
    prev = { x, v };
  }

  const tidy = (v) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : Math.abs(v) < 1e-9 ? 0 : v);
  zeros.sort((a, b) => a - b);
  return {
    zeros: zeros.map((x) => ({ x: tidy(x), y: 0 })),
    extrema: extrema.map((e) => ({ ...e, x: tidy(e.x), y: tidy(e.y) })),
    inflections: inflections.map((w) => ({ x: tidy(w.x), y: tidy(w.y) })),
  };
}

function bisect(f, a, b) {
  let fa = f(a);
  for (let k = 0; k < 80; k++) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fm === 0) return m;
    if (fa * fm < 0) b = m;
    else {
      a = m;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

function golden(f, a, b, max) {
  const g = (Math.sqrt(5) - 1) / 2;
  const s = max ? -1 : 1;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  for (let k = 0; k < 80; k++) {
    if (s * f(c) < s * f(d)) b = d;
    else a = c;
    c = b - g * (b - a);
    d = a + g * (b - a);
  }
  return (a + b) / 2;
}

// ---------- Bereich für y ----------
// infos (optional): besondere Punkte – wenn der Graph an den Rändern sehr steil wird (x³, eˣ),
// zeigt der Bereich lieber den interessanten Teil (wie im Schulbuch) als alles winzig.
export function autoRange(fns, xmin, xmax, infos = []) {
  const vals = [];
  for (const f of fns) {
    for (let i = 0; i <= 400; i++) {
      const v = f(xmin + ((xmax - xmin) * i) / 400);
      if (Number.isFinite(v)) vals.push(v);
    }
  }
  if (!vals.length) return { ymin: -5, ymax: 5 };
  vals.sort((a, b) => a - b);
  // Polstellen (1/x) nicht den ganzen Bereich sprengen lassen
  let lo = vals[Math.floor(vals.length * 0.04)];
  let hi = vals[Math.ceil(vals.length * 0.96) - 1];
  if (vals.length > 20 && hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  lo = Math.min(lo, vals[0] < lo - (hi - lo) ? lo : vals[0]);
  hi = Math.max(hi, vals.at(-1) > hi + (hi - lo) ? hi : vals.at(-1));
  lo = Math.min(lo, 0);
  hi = Math.max(hi, 0);
  const pad = Math.max(0.5, (hi - lo) * 0.08);
  const full = { ymin: Math.floor(lo - pad), ymax: Math.ceil(hi + pad) };
  const keys = [0];
  for (const f of fns) {
    for (const x of [0, xmin / 2, xmax / 2]) if (x >= xmin && x <= xmax && Number.isFinite(f(x))) keys.push(f(x));
  }
  for (const a of infos) for (const p of [...a.zeros, ...a.extrema, ...a.inflections]) keys.push(p.y);
  if (keys.length > 2) {
    const kl = Math.min(...keys);
    const kh = Math.max(...keys);
    const kp = Math.max(2, (kh - kl) * 0.6);
    const focus = { ymin: Math.floor(kl - kp), ymax: Math.ceil(kh + kp) };
    if (full.ymax - full.ymin > 3 * (focus.ymax - focus.ymin)) return focus;
  }
  return full;
}

// ---------- Zahlen ----------
export function fmt(v, digits = 2) {
  if (!Number.isFinite(v)) return '–';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  const s = String(Math.abs(r) < 10 ** -digits / 2 ? 0 : r).replace('.', ',');
  return s.replace(/^-/, '−');
}

// Schöner Abstand der Zahlen an den Achsen (1, 2, 5, 10 … bzw. 0,5 / 0,25)
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

// ---------- Geometrie für das Blatt ----------
// spec: {
//   fns: [{ f, name, color }], xmin, xmax, ymin, ymax,
//   ux, uy        Seiten-Einheiten pro 1 (x bzw. y)
//   ox, oy        wo (0|0) auf der Seite liegt (bzw. wo es liegen würde)
//   numbers       Zahlen an die Achsen schreiben
//   points        { zeros, extrema, inflections } – welche Punkte markiert werden
//   coords        Koordinaten an die Punkte schreiben
//   axisColor, size (Strichdicke)
// }
// Ergebnis: lines: [{ pts, color, size, role }]  role: 'axis' | 'tick' | 'graph' | 'mark'
//           labels: [{ x, y, text, color, size, align }]  (x, y = Mitte links/rechts der Schrift)
export function buildPlot(spec) {
  const { fns, xmin, xmax, ymin, ymax, ux, uy, ox, oy } = spec;
  const P = (x, y) => [ox + x * ux, oy - y * uy];
  const lines = [];
  const labels = [];
  const ac = spec.axisColor;
  const size = spec.size || 2;
  const head = Math.max(10, size * 5);
  const fontS = Math.max(11, Math.min(15, Math.min(ux, uy) * 0.32));

  // Achsen: durch 0 – oder am Rand, wenn 0 nicht im Bereich liegt
  const ax = xmin <= 0 && xmax >= 0 ? 0 : xmin;
  const ay = ymin <= 0 && ymax >= 0 ? 0 : ymin;
  const extra = Math.max(14, Math.min(ux, uy) * 0.5);
  const [xa0, ya] = P(xmin, ay);
  const [xa1] = P(xmax, ay);
  const [xb, yb0] = P(ax, ymin);
  const [, yb1] = P(ax, ymax);
  lines.push({ role: 'axis', color: ac, size, pts: arrow([xa0, ya], [xa1 + extra, ya], head) });
  lines.push({ role: 'axis', color: ac, size, pts: arrow([xb, yb0], [xb, yb1 - extra], head) });
  labels.push({ x: xa1 + extra - 2, y: ya + fontS * 0.95, text: 'x', color: ac, size: fontS * 1.1, align: 'right', italic: true });
  labels.push({ x: xb + fontS * 0.55, y: yb1 - extra + fontS * 0.3, text: 'y', color: ac, size: fontS * 1.1, align: 'left', italic: true });

  // Einteilung
  const tick = Math.max(4, size * 2.2);
  const sx = niceStep(Math.max(22 / ux, (xmax - xmin) / 24));
  const sy = niceStep(Math.max(22 / uy, (ymax - ymin) / 24));
  const every = (step, u) => (step * u < 34 ? 2 : 1); // zu eng? nur jede zweite Zahl
  const ex = every(sx, ux);
  const ey = every(sy, uy);
  let k = 0;
  for (let i = Math.ceil(xmin / sx); i * sx <= xmax + 1e-9; i++) {
    const x = i * sx;
    if (Math.abs(x - ax) < 1e-9) continue;
    const [px] = P(x, ay);
    lines.push({ role: 'tick', color: ac, size: size * 0.8, pts: [[px, ya - tick], [px, ya + tick]] });
    if (spec.numbers && (i % ex === 0 || ex === 1)) labels.push({ x: px, y: ya + tick + fontS * 0.75, text: fmt(x), color: ac, size: fontS, align: 'center' });
    k++;
  }
  for (let i = Math.ceil(ymin / sy); i * sy <= ymax + 1e-9; i++) {
    const y = i * sy;
    if (Math.abs(y - ay) < 1e-9) continue;
    const [, py] = P(ax, y);
    lines.push({ role: 'tick', color: ac, size: size * 0.8, pts: [[xb - tick, py], [xb + tick, py]] });
    if (spec.numbers && (i % ey === 0 || ey === 1)) labels.push({ x: xb - tick - 4, y: py, text: fmt(y), color: ac, size: fontS, align: 'right' });
  }
  if (spec.numbers && ax === 0 && ay === 0) labels.push({ x: xb - tick - 4, y: ya + tick + fontS * 0.75, text: '0', color: ac, size: fontS, align: 'right' });

  // Graphen: dicht abtasten, an Polstellen und am Rand des y-Bereichs unterbrechen
  const marks = [];
  // Wo schon Schrift steht (Zahlen an den Achsen) – Koordinaten sollen nichts verdecken
  const labelBox = (l) => {
    const w = l.text.length * l.size * 0.55;
    const x0 = l.align === 'right' ? l.x - w : l.align === 'center' ? l.x - w / 2 : l.x;
    return { minX: x0, maxX: x0 + w, minY: l.y - l.size * 0.6, maxY: l.y + l.size * 0.6 };
  };
  const taken = labels.map(labelBox);
  fns.forEach((fn, idx) => {
    const step = 1.2 / ux; // ca. alle 1,2 Seiten-Einheiten ein Punkt
    let seg = [];
    let last = null;
    const yr = ymax - ymin;
    const flush = () => {
      if (seg.length > 1) lines.push({ role: 'graph', color: fn.color, size: size * 1.2, pts: seg });
      seg = [];
    };
    for (let x = xmin; x <= xmax + step * 0.5; x += step) {
      const xx = Math.min(x, xmax);
      const y = fn.f(xx);
      const ok = Number.isFinite(y);
      const inside = ok && y >= ymin && y <= ymax;
      if (last && ok && last.ok && Math.abs(y - last.y) > yr * 0.9) {
        // Sprung (Polstelle): nicht verbinden
        flush();
      } else if (last && ok && last.ok && inside !== last.inside) {
        // Rand des Bereichs: genau bis an den Rand zeichnen
        const edge = (inside ? last.y : y) > ymax ? ymax : ymin;
        const t = (edge - last.y) / (y - last.y);
        const cx = last.x + (xx - last.x) * t;
        if (inside) {
          seg = [P(cx, edge)];
        } else {
          seg.push(P(cx, edge));
          flush();
        }
      }
      if (inside) seg.push(P(xx, y));
      else if (seg.length) flush();
      last = { x: xx, y, ok, inside };
    }
    flush();
    // Name an den Graphen (rechts, wo er im Bild ist)
    if (fn.name) {
      for (let x = xmax - (xmax - xmin) * 0.06; x > xmin; x -= (xmax - xmin) / 60) {
        const y = fn.f(x);
        if (Number.isFinite(y) && y > ymin + yr * 0.08 && y < ymax - yr * 0.08) {
          const [px, py] = P(x, y);
          const up = fn.f(x + 0.01) >= y; // steigt der Graph? Name dann oben links davon
          labels.push({ x: px + (up ? -8 : 8), y: py - fontS * 0.9, text: fn.name, color: fn.color, size: fontS * 1.2, align: up ? 'right' : 'left', italic: true });
          taken.push(labelBox(labels[labels.length - 1]));
          break;
        }
      }
    }
    // Besondere Punkte
    const pts = spec.points || {};
    if (pts.zeros || pts.extrema || pts.inflections) {
      const a = fn.info || analyze(fn.f, xmin, xmax);
      const list = [];
      if (pts.zeros) a.zeros.forEach((p, i) => list.push({ ...p, label: `N${a.zeros.length > 1 ? sub(i + 1) : ''}` }));
      if (pts.extrema) a.extrema.forEach((p) => list.push({ ...p, label: p.kind }));
      if (pts.inflections) a.inflections.forEach((p) => list.push({ ...p, label: 'W' }));
      for (const p of list) {
        if (p.y < ymin || p.y > ymax) continue;
        // Nullstelle, die auch Extremum ist: nur einmal markieren
        if (marks.some((m) => Math.abs(m.x - p.x) < 1e-6 && Math.abs(m.y - p.y) < 1e-6)) continue;
        marks.push(p);
        const [px, py] = P(p.x, p.y);
        const r = Math.max(5, size * 2.6);
        lines.push({ role: 'mark', color: fn.color, size: size * 0.9, pts: [[px - r, py - r], [px + r, py + r]] });
        lines.push({ role: 'mark', color: fn.color, size: size * 0.9, pts: [[px + r, py - r], [px - r, py + r]] });
        if (spec.coords) {
          // Platz suchen, wo die Beschriftung nichts anderes verdeckt (oben/unten, rechts/links)
          const text = `${p.label}(${fmt(p.x)}|${fmt(p.y)})`;
          const fs = fontS * 0.9;
          const w = text.length * fs * 0.55;
          const prefer = p.kind === 'T' ? [1, 0, 3, 2] : [0, 1, 2, 3];
          const spots = [
            { x: px + r + 3, y: py - fs * 0.85, align: 'left' },
            { x: px + r + 3, y: py + fs * 0.85, align: 'left' },
            { x: px - r - 3, y: py - fs * 0.85, align: 'right' },
            { x: px - r - 3, y: py + fs * 0.85, align: 'right' },
          ];
          for (const k of prefer) {
            const sp = spots[k];
            const box = { minX: sp.align === 'left' ? sp.x : sp.x - w, maxX: sp.align === 'left' ? sp.x + w : sp.x, minY: sp.y - fs * 0.6, maxY: sp.y + fs * 0.6 };
            if (taken.some((t) => t.minX < box.maxX && t.maxX > box.minX && t.minY < box.maxY && t.maxY > box.minY)) continue;
            taken.push(box);
            labels.push({ ...sp, text, color: fn.color, size: fs });
            break;
          }
        }
      }
    }
  });

  // Umriss von allem (für Platz auf der Seite)
  let box = null;
  const grow = (x, y) => {
    if (!box) box = { minX: x, minY: y, maxX: x, maxY: y };
    else {
      box.minX = Math.min(box.minX, x);
      box.minY = Math.min(box.minY, y);
      box.maxX = Math.max(box.maxX, x);
      box.maxY = Math.max(box.maxY, y);
    }
  };
  for (const l of lines) for (const [x, y] of l.pts) grow(x, y);
  for (const l of labels) grow(l.x, l.y);
  return { lines, labels, box };
}

const SUBS = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n) => String(n).replace(/\d/g, (d) => SUBS[d]);

function arrow(a, b, head) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI;
  const s = (28 * Math.PI) / 180;
  const barb = (k) => [b[0] + Math.cos(ang + k * s) * head, b[1] + Math.sin(ang + k * s) * head];
  return [a, b, barb(1), b, barb(-1)];
}

// Beschreibung der besonderen Punkte als Text (fürs Fenster)
export function describe(info) {
  const out = [];
  if (info.zeros.length) out.push(`Nullstellen: ${info.zeros.map((p) => `x = ${fmt(p.x)}`).join('; ')}`);
  else out.push('Keine Nullstellen im Bereich');
  for (const e of info.extrema) out.push(`${e.kind === 'H' ? 'Hochpunkt' : 'Tiefpunkt'} ${e.kind}(${fmt(e.x)} | ${fmt(e.y)})`);
  for (const w of info.inflections) out.push(`Wendepunkt W(${fmt(w.x)} | ${fmt(w.y)})`);
  return out;
}
