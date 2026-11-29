// graph.js – der Graph-Stift: Funktionen skizzieren, die App macht sie sauber (wie in Samsung Notes)
//
// Graph-Stift an (Werkzeugkasten → Mathe), dann ganz normal mit dem Stift zeichnen:
//   - lange, fast gerade waagerechte/senkrechte Linie  -> gerade Achse mit Pfeilspitze
//     (x-Achse: Pfeil rechts, y-Achse: Pfeil oben – auch wenn du den Pfeil schon dazugemalt hast)
//   - Kurve über/an einer Achse                         -> glatte Kurve wie ein echter Graph:
//       Hoch- und Tiefpunkte bleiben, wo du sie gemalt hast (dort waagerecht),
//       Nullstellen sitzen genau auf der x-Achse, kleine Wackler verschwinden,
//       Hoch-/Tiefpunkte und Nullstellen bekommen auf Wunsch ein kleines ×.
//   - alles andere (Beschriftung, Kreise, Punkte) bleibt, wie es ist.
//
// beautify(page, points, size) -> { kind: 'axis' | 'curve', lines: [{ pts, role }], marks: [[x, y]] } | null
// Die Striche werden in main.js daraus gebaut (gleiche Farbe/Dicke wie der Stift).

const MIN_AXIS = 70; // kürzer ist keine Achse (Seiten-Einheiten, Seite = 1000 breit)
const MIN_CURVE = 45;

export function beautify(page, pts, size = 2, opts = {}) {
  if (!pts || pts.length < 4) return null;
  const axis = asAxis(pts, size);
  if (axis) return axis;
  if (opts.curves === false) return null;
  return asCurve(pts, findAxes(page), opts);
}

// ---------- Achsen ----------
function asAxis(pts, size) {
  const L = pathLength(pts);
  if (L < MIN_AXIS) return null;
  // Hauptrichtung aus der Ausdehnung (ein Pfeil am Ende verfälscht Anfang->Ende nicht viel)
  const b = bounds(pts);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const horizontal = w >= h;
  const along = horizontal ? 0 : 1;
  const across = 1 - along;
  const extent = horizontal ? w : h;
  // Gerade Linie: der Weg ist kaum länger als die Ausdehnung (Pfeilhaken am Ende darf sein)
  if (extent < MIN_AXIS || L > extent * 1.25 + 40) return null;
  // Gerade? Die ersten 85 % des Weges (am Ende kann ein Pfeil hängen) liegen nah an einer Linie
  const core = prefixByLength(pts, 0.85);
  // leicht schräg ist okay (wird gerade gezogen): lineare Ausgleichsgerade
  const fit = lineFit(core.map((p) => [p[along], p[across]]));
  if (Math.abs(fit.m) > Math.tan((12 * Math.PI) / 180)) return null;
  const tol = Math.max(4, Math.min(10, extent * 0.03));
  let ok = 0;
  for (const p of core) if (Math.abs(p[across] - (fit.m * p[along] + fit.c)) < tol) ok++;
  if (ok < core.length * 0.88) return null;
  // Lage der Achse: Mitte der Ausgleichsgerade
  const centerAlong = (horizontal ? b.minX + b.maxX : b.minY + b.maxY) / 2;
  const pos = fit.m * centerAlong + fit.c;
  // Länge: nur die Punkte nah an der Linie zählen (ein Pfeilhaken steht schräg ab)
  const inl = pts.filter((p) => Math.abs(p[across] - (fit.m * p[along] + fit.c)) < tol * 1.6);
  const lo = Math.min(...inl.map((p) => p[along]));
  const hi = Math.max(...inl.map((p) => p[along]));
  const head = Math.max(11, size * 5);
  if (horizontal) return { kind: 'axis', dir: 'x', pos, lines: [{ role: 'axis', pts: arrow([lo, pos], [hi, pos], head) }], marks: [] };
  return { kind: 'axis', dir: 'y', pos, lines: [{ role: 'axis', pts: arrow([pos, hi], [pos, lo], head) }], marks: [] };
}

// Achsen, die schon auf der Seite sind: vom Graph-Stift, vom Formen-Werkzeug (Koordinatensystem,
// Pfeil, Linie) oder gerade, lange Freihand-Linien
function findAxes(page) {
  const xs = [];
  const ys = [];
  for (const s of page?.strokes || []) {
    if (!s.box || s.hidden || s.tool !== 'pen') continue;
    const w = s.box.maxX - s.box.minX;
    const h = s.box.maxY - s.box.minY;
    const known = s.shape === 'axis' || s.shape === 'axes' || s.shape === 'arrow' || s.shape === 'line' || s.straight;
    if (!known) continue;
    if (w > 70 && h < w * 0.2) xs.push({ pos: (s.box.minY + s.box.maxY) / 2, lo: s.box.minX, hi: s.box.maxX });
    else if (h > 70 && w < h * 0.2) ys.push({ pos: (s.box.minX + s.box.maxX) / 2, lo: s.box.minY, hi: s.box.maxY });
  }
  return { xs, ys };
}

// ---------- Kurven ----------
function asCurve(pts, axes, opts) {
  const b = bounds(pts);
  const width = b.maxX - b.minX;
  if (width < MIN_CURVE) return null;
  // Gibt es eine Achse in der Nähe? (sonst ist es wohl Schrift oder eine Zeichnung)
  const near = (a, isX) =>
    isX
      ? a.hi > b.minX - 20 && a.lo < b.maxX + 20 && a.pos > b.minY - 160 && a.pos < b.maxY + 160
      : a.hi > b.minY - 20 && a.lo < b.maxY + 20 && a.pos > b.minX - 160 && a.pos < b.maxX + 160;
  const xAxis = nearest(axes.xs.filter((a) => near(a, true)), (b.minY + b.maxY) / 2);
  const yAxis = nearest(axes.ys.filter((a) => near(a, false)), (b.minX + b.maxX) / 2);
  if (!xAxis && !yAxis) return { kind: 'none', reason: 'no-axes' };

  // Wie eine Funktion: (fast) immer nur in eine Richtung nach links/rechts
  let fwd = 0;
  let back = 0;
  const dir = Math.sign(pts[pts.length - 1][0] - pts[0][0]) || 1;
  for (let i = 1; i < pts.length; i++) {
    const dx = (pts[i][0] - pts[i - 1][0]) * dir;
    if (dx > 0) fwd += dx;
    else back -= dx;
  }
  if (back > fwd * 0.18) return null;

  // Gleichmäßig in x abtasten (Rückwärts-Zitterer überspringen)
  const ordered = dir > 0 ? pts : [...pts].reverse();
  const mono = [];
  let maxX = -Infinity;
  for (const p of ordered) {
    if (p[0] > maxX + 0.01) {
      mono.push(p);
      maxX = p[0];
    }
  }
  if (mono.length < 4) return null;
  const step = 2;
  const X = [];
  const Y = [];
  let j = 0;
  for (let x = mono[0][0]; x <= mono[mono.length - 1][0]; x += step) {
    while (j < mono.length - 2 && mono[j + 1][0] < x) j++;
    const a = mono[j];
    const c = mono[j + 1];
    const t = (x - a[0]) / (c[0] - a[0] || 1);
    X.push(x);
    Y.push(a[1] + (c[1] - a[1]) * Math.max(0, Math.min(1, t)));
  }
  const n = X.length;
  if (n < 6) return null;
  const S = gaussSmooth(Y, Math.max(1.5, Math.min(5, (width * 0.014) / step)));
  const hgt = Math.max(...S) - Math.min(...S);
  // Passt die Skizze zu einer Kurve y(x)? Schleifen (Schreibschrift) liegen weit daneben
  const tolFit = Math.max(5, (b.maxY - b.minY) * 0.08);
  let off = 0;
  for (const [x, y] of pts) {
    const i = Math.max(0, Math.min(n - 1, Math.round((x - X[0]) / step)));
    if (Math.abs(y - S[i]) > tolFit) off++;
  }
  if (off > pts.length * 0.12) return null;

  // Hoch- und Tiefpunkte (Zickzack mit Mindesthöhe – kleine Wackler zählen nicht)
  const P = Math.max(7, hgt * 0.07);
  const turns = zigzag(S, P);
  // Viele Wendungen auf kurzer Strecke: das ist Schrift, kein Graph
  if (turns.length > 2 + width / 42) return null;

  const tolY = Math.max(6, hgt * 0.05);
  const keys = [];
  const slopeAt = (i) => {
    const k = Math.max(2, Math.round(6 / step));
    const a = Math.max(0, i - k);
    const c = Math.min(n - 1, i + k);
    return (S[c] - S[a]) / (X[c] - X[a] || 1);
  };
  keys.push({ x: X[0], y: S[0], m: slopeAt(0), end: true });
  for (const i of turns) keys.push({ x: X[i], y: S[i], m: 0, ext: true });
  keys.push({ x: X[n - 1], y: S[n - 1], m: slopeAt(n - 1), end: true });

  // An den Achsen einrasten: Hoch-/Tiefpunkt fast auf der x-Achse -> genau drauf (Berührpunkt),
  // Hoch-/Tiefpunkt fast auf der y-Achse -> genau drüber (z. B. Scheitel einer Parabel)
  if (xAxis) for (const k of keys) if (Math.abs(k.y - xAxis.pos) < tolY && (k.ext || k.end)) k.y = xAxis.pos;
  if (yAxis) for (const k of keys) if (k.ext && Math.abs(k.x - yAxis.pos) < Math.max(6, width * 0.025)) k.x = yAxis.pos;

  // Nullstellen: Schnitt mit der x-Achse zwischen zwei Schlüsselpunkten
  const zeros = [];
  if (xAxis) {
    const y0 = xAxis.pos;
    for (let i = 1; i < n; i++) {
      const a = S[i - 1] - y0;
      const c = S[i] - y0;
      if (a * c < 0) {
        const x = X[i - 1] + (X[i] - X[i - 1]) * (a / (a - c));
        if (keys.some((k) => Math.abs(k.x - x) < 9 && k.y === y0)) continue;
        if (zeros.some((z) => Math.abs(z - x) < 9)) continue;
        zeros.push(x);
      }
    }
    for (const x of zeros) {
      const i = Math.max(0, Math.min(n - 1, Math.round((x - X[0]) / step)));
      keys.push({ x, y: y0, m: slopeAt(i), zero: true });
    }
  }
  keys.sort((a, c) => a.x - c.x);
  // Doppelte (zu nah beieinander) zusammenlegen – Hoch/Tiefpunkt gewinnt
  for (let i = keys.length - 1; i > 0; i--) {
    if (keys[i].x - keys[i - 1].x < 4) keys.splice(keys[i].ext ? i - 1 : i, 1);
  }
  // Am schönsten: ein glattes Polynom durch die Skizze (wie ein echter Funktionsgraph), das
  // an den Schlüsselpunkten (Hoch-/Tiefpunkte waagerecht, Nullstellen auf der Achse) festgehalten wird.
  const onAxis = (k) => xAxis && k.y === xAxis.pos;
  const poly = fitPoly(X, S, keys, turns.length, Math.max(6, hgt * 0.07));
  if (poly) {
    const out = [];
    for (let x = X[0]; x <= X[n - 1] + 0.01; x += 1.5) out.push([x, poly(Math.min(x, X[n - 1]))]);
    // Marken an die echten Stellen der glatten Kurve setzen
    const marks = [];
    for (const k of keys) {
      if (k.ext) {
        const x = extremumNear(poly, k.x, 18);
        marks.push([x, onAxis(k) ? k.y : poly(x)]);
      } else if (k.zero || (k.end && onAxis(k))) {
        marks.push([rootNear(poly, k.x, xAxis.pos, 14), xAxis.pos]);
      }
    }
    return { kind: 'curve', lines: [{ role: 'graph', pts: out }], marks };
  }

  // Sonst: Stück für Stück glatte Bögen zwischen den Schlüsselpunkten
  refine(keys, X, S, Math.max(6, hgt * 0.06), slopeAt);
  monotoneSlopes(keys);

  // Glatte Kurve (kubische Hermite-Stücke)
  const out = [];
  for (let s = 0; s < keys.length - 1; s++) {
    const A = keys[s];
    const B = keys[s + 1];
    const dx = B.x - A.x;
    const steps = Math.max(2, Math.ceil(dx / 1.5));
    for (let t = s ? 1 : 0; t <= steps; t++) {
      const u = t / steps;
      const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
      const h10 = u ** 3 - 2 * u ** 2 + u;
      const h01 = -2 * u ** 3 + 3 * u ** 2;
      const h11 = u ** 3 - u ** 2;
      out.push([A.x + dx * u, h00 * A.y + h10 * dx * A.m + h01 * B.y + h11 * dx * B.m]);
    }
  }
  // × an Hoch-/Tiefpunkten, Nullstellen und Enden, die genau auf der x-Achse liegen
  const marks = keys.filter((k) => k.ext || k.zero || (k.end && onAxis(k))).map((k) => [k.x, k.y]);
  return { kind: 'curve', lines: [{ role: 'graph', pts: out }], marks };
}

// Ausgleichs-Polynom (kleinste Quadrate) durch die geglättete Skizze. Schlüsselpunkte zählen viel
// mehr: Werte an Hoch-/Tiefpunkten, Nullstellen und eingerasteten Enden, dazu Steigung 0 an den
// Hoch-/Tiefpunkten. Angenommen wird es nur, wenn es nah an der Skizze bleibt und keine neuen
// Buckel macht. Ergebnis: Funktion x -> y, oder null.
function fitPoly(X, S, keys, nTurns, tol) {
  const n = X.length;
  const xc = (X[0] + X[n - 1]) / 2;
  const xs = (X[n - 1] - X[0]) / 2 || 1;
  const T = (x) => (x - xc) / xs;
  const W = 40;
  for (let d = Math.max(2, nTurns + 1); d <= Math.min(9, nTurns + 5); d++) {
    const m = d + 1;
    const A = Array.from({ length: m }, () => new Float64Array(m));
    const B = new Float64Array(m);
    const addRow = (row, val, w) => {
      for (let i = 0; i < m; i++) {
        B[i] += w * row[i] * val;
        for (let j = 0; j < m; j++) A[i][j] += w * row[i] * row[j];
      }
    };
    const valRow = (t) => Array.from({ length: m }, (_, i) => t ** i);
    const derRow = (t) => Array.from({ length: m }, (_, i) => (i ? i * t ** (i - 1) : 0));
    for (let i = 0; i < n; i += 2) addRow(valRow(T(X[i])), S[i], 1);
    for (const k of keys) {
      if (k.ext || k.zero || k.end) addRow(valRow(T(k.x)), k.y, k.end && !k.zero ? W / 4 : W);
      if (k.ext) addRow(derRow(T(k.x)), 0, W);
    }
    const c = solve(A, B);
    if (!c) continue;
    const p = (x) => {
      const t = T(x);
      let v = 0;
      for (let i = m - 1; i >= 0; i--) v = v * t + c[i];
      return v;
    };
    // nah genug an der Skizze?
    let worst = 0;
    for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(p(X[i]) - S[i]));
    if (worst > tol) continue;
    // keine zusätzlichen Buckel (gleich viele Wendungen wie in der Skizze)
    let turnsP = 0;
    let prevD = 0;
    for (let i = 1; i < n; i++) {
      const dd = p(X[i]) - p(X[i - 1]);
      if (Math.abs(dd) < 1e-9) continue;
      if (prevD && Math.sign(dd) !== Math.sign(prevD)) turnsP++;
      prevD = dd;
    }
    if (turnsP !== nTurns) continue;
    return p;
  }
  return null;
}

// Gauß-Elimination (kleines Gleichungssystem)
function solve(A, B) {
  const m = B.length;
  const M = A.map((row, i) => [...row, B[i]]);
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < m; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (!f) continue;
      for (let k = col; k <= m; k++) M[r][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[m] / row[i]);
}

function extremumNear(p, x0, r) {
  // Steigung ≈ 0 in der Nähe suchen
  const d = (x) => p(x + 0.05) - p(x - 0.05);
  let best = x0;
  let bestV = Infinity;
  for (let x = x0 - r; x <= x0 + r; x += 0.5) {
    const v = Math.abs(d(x));
    if (v < bestV) {
      bestV = v;
      best = x;
    }
  }
  return best;
}

function rootNear(p, x0, y0, r) {
  let best = x0;
  let bestV = Infinity;
  for (let x = x0 - r; x <= x0 + r; x += 0.25) {
    const v = Math.abs(p(x) - y0);
    if (v < bestV) {
      bestV = v;
      best = x;
    }
  }
  return best;
}

// Stützpunkte ergänzen, bis die glatte Kurve nah genug an der (geglätteten) Skizze ist
function refine(keys, X, S, tol, slopeAt) {
  for (let round = 0; round < 10; round++) {
    monotoneSlopes(keys);
    let worst = null;
    for (let s = 0; s < keys.length - 1; s++) {
      const A = keys[s];
      const B = keys[s + 1];
      const dx = B.x - A.x;
      if (dx < 24) continue;
      for (let i = 0; i < X.length; i++) {
        if (X[i] <= A.x + 8 || X[i] >= B.x - 8) continue;
        const u = (X[i] - A.x) / dx;
        const y = (2 * u ** 3 - 3 * u ** 2 + 1) * A.y + (u ** 3 - 2 * u ** 2 + u) * dx * A.m + (-2 * u ** 3 + 3 * u ** 2) * B.y + (u ** 3 - u ** 2) * dx * B.m;
        const d = Math.abs(y - S[i]);
        if (d > tol && (!worst || d > worst.d)) worst = { d, i, s };
      }
    }
    if (!worst) return;
    const A = keys[worst.s];
    const B = keys[worst.s + 1];
    // zwischen zwei Schlüsselpunkten bleibt die Kurve monoton: Stützpunkt nicht darüber hinaus
    const lo = Math.min(A.y, B.y);
    const hi = Math.max(A.y, B.y);
    keys.splice(worst.s + 1, 0, { x: X[worst.i], y: Math.max(lo, Math.min(hi, S[worst.i])), m: slopeAt(worst.i), mid: true });
  }
  monotoneSlopes(keys);
}

// Steigungen so begrenzen, dass zwischen zwei Punkten kein neuer Buckel entsteht (Fritsch–Carlson)
function monotoneSlopes(keys) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.ext) {
      k.m = 0;
      continue;
    }
    const prev = keys[i - 1];
    const next = keys[i + 1];
    const dl = prev ? (k.y - prev.y) / (k.x - prev.x) : null;
    const dr = next ? (next.y - k.y) / (next.x - k.x) : null;
    if ((k.mid || k.zero) && prev && next) {
      // Catmull-Rom: Steigung der Sehne zwischen den Nachbarn – ergibt eine ruhige, runde Kurve
      k.m = (next.y - prev.y) / (next.x - prev.x);
      if (dl * dr <= 0) k.m = 0;
    }
    // Endpunkte und alle anderen: Richtung muss zum Nachbarn passen, nicht zu steil
    for (const d of [dl, dr]) {
      if (d == null) continue;
      if (d === 0) k.m = 0;
      else if (k.m * d < 0) k.m = 0;
      else if (Math.abs(k.m) > 3 * Math.abs(d)) k.m = 3 * d;
    }
  }
}

function zigzag(S, P) {
  const turns = [];
  let dir = 0; // +1 steigt (in Seiten-y nach unten), -1 fällt
  let ext = 0; // Index des bisherigen Extrems
  for (let i = 1; i < S.length; i++) {
    if (dir === 0) {
      if (Math.abs(S[i] - S[0]) >= P) {
        dir = Math.sign(S[i] - S[0]);
        ext = i;
      } else if (Math.abs(S[i] - S[0]) > Math.abs(S[ext] - S[0])) ext = i;
      continue;
    }
    if ((S[i] - S[ext]) * dir > 0) ext = i;
    else if (Math.abs(S[i] - S[ext]) >= P) {
      turns.push(ext);
      dir = -dir;
      ext = i;
    }
  }
  // Das Ende einer Flanke ist kein Extrem: nur echte Wendungen zurückgeben
  return turns.filter((i) => i > 1 && i < S.length - 2);
}

function gaussSmooth(Y, sigma) {
  const r = Math.ceil(sigma * 2.5);
  const w = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const n = Y.length;
  return Y.map((_, i) => {
    let s = 0;
    let t = 0;
    for (let k = -r; k <= r; k++) {
      // am Rand spiegeln, damit die Enden nicht wegkippen
      let j = i + k;
      if (j < 0) j = -j;
      if (j >= n) j = 2 * n - 2 - j;
      j = Math.max(0, Math.min(n - 1, j));
      s += Y[j] * w[k + r];
      t += w[k + r];
    }
    return s / t;
  });
}

function nearest(list, pos) {
  let best = null;
  for (const a of list) if (!best || Math.abs(a.pos - pos) < Math.abs(best.pos - pos)) best = a;
  return best;
}

function lineFit(pts) {
  const n = pts.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const d = n * sxx - sx * sx;
  const m = d ? (n * sxy - sx * sy) / d : 0;
  return { m, c: (sy - m * sx) / n };
}

function prefixByLength(pts, share) {
  const L = pathLength(pts) * share;
  let acc = 0;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc > L) break;
    out.push(pts[i]);
  }
  return out;
}

function pathLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

function bounds(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function arrow(a, b, head) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI;
  const s = (28 * Math.PI) / 180;
  const barb = (k) => [b[0] + Math.cos(ang + k * s) * head, b[1] + Math.sin(ang + k * s) * head];
  return [a, b, barb(1), b, barb(-1)];
}
