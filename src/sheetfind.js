// sheetfind.js – das Arbeitsblatt auf einem Foto finden (wie die Scan-Funktion von Samsung Notes)
//
// Die alte Suche ("helles Blatt auf dunklem Tisch") hat nur nach Helligkeit getrennt. Auf einem
// hellen Schultisch, mit Schatten, Karopapier oder wenn das Blatt nicht ganz drauf ist, ging das
// oft schief. Jetzt suchen wir die KANTEN des Blatts – so wie ein Dokument-Scanner:
//
//   1. Bild klein rechnen (gut 400 Pixel) und "Papier-Wert" bilden: hell und farblos = Papier
//   2. Kanten finden (Sobel) und nur die schärfsten Punkte behalten
//   3. Hough-Transformation: Welche geraden Linien gehen durch viele Kantenpunkte?
//   4. Aus je zwei "waagrechten" und zwei "senkrechten" Linien Vierecke bauen
//      (der Bildrand zählt auch als Linie – falls das Blatt über den Rand geht)
//   5. Jedes Viereck bewerten: Ist an seinem Rand ringsum innen etwas ANDERES als außen –
//      und zwar überall gleich (innen heller ODER innen dunkler)? Linien auf dem Blatt
//      (Text, Karos, Tabellen) haben links und rechts dasselbe Papier und zählen darum kaum.
//   6. Das beste Viereck: Kanten noch einmal genau an die echte Kante schieben (auf ⅓ Pixel)
//
// findSheet(data, w, h, { extra }) -> { quad: [TL, TR, BR, BL], score } oder null
//   data   RGBA-Pixel (Uint8ClampedArray) des schon verkleinerten Bilds
//   extra  weitere Vierecke, die mitbewertet werden (z. B. aus der alten Helligkeits-Suche)

const SAMPLE_STEP = 2.5;  // Abstand der Prüfpunkte auf dem Rand (Pixel) – erste Runde
const SIDE = 3;           // so weit innen/außen von der Kante wird verglichen (Pixel)
const MAX_LINES = 26;
const BORDER_SUPPORT = 0.28; // "Kante" am Bildrand: gibt es da nicht wirklich – fester, kleiner Wert

export function findSheet(data, w, h, { extra = [], debug = null } = {}) {
  const n = w * h;
  // 1. Papier-Wert: hell und wenig Farbe
  const p0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    p0[i] = 0.299 * r + 0.587 * g + 0.114 * b - 0.6 * sat;
  }
  const p = blur(blur(p0, w, h), w, h);

  // 2. Kanten
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = p[i - w - 1], b = p[i - w], c = p[i - w + 1];
      const d = p[i - 1], f = p[i + 1];
      const g = p[i + w - 1], hh = p[i + w], k = p[i + w + 1];
      const sx = c + 2 * f + k - a - 2 * d - g;
      const sy = g + 2 * hh + k - a - 2 * b - c;
      gx[i] = sx;
      gy[i] = sy;
      mag[i] = Math.hypot(sx, sy);
    }
  }
  // Schwelle: hängt vom Bild ab (kontrastarme Fotos haben schwächere Kanten)
  const sorted = Float32Array.from(mag).sort();
  const p98 = sorted[Math.floor(n * 0.98)] || 1;
  const thr = Math.max(8, p98 * 0.06);

  // 3. Hough: nur echte Kantenpunkte (Maximum quer zur Kante), Stimme in Richtung der Kante
  const T = 180;
  const diag = Math.ceil(Math.hypot(w, h));
  const R = diag * 2 + 1;
  const acc = new Float32Array(T * R);
  const cosT = new Float32Array(T), sinT = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    cosT[t] = Math.cos((t * Math.PI) / T);
    sinT[t] = Math.sin((t * Math.PI) / T);
  }
  const edgeMask = new Uint8Array(n);
  const ctx0 = { p, w, h };
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < thr) continue;
      const ux = gx[i] / m, uy = gy[i] / m;
      const ox = Math.round(ux), oy = Math.round(uy);
      if (mag[(y + oy) * w + (x + ox)] > m || mag[(y - oy) * w + (x - ox)] > m) continue;
      // Nur STUFEN zählen (Blattkante: auf einer Seite Papier, auf der anderen Tisch). Dünne
      // Linien (Text, Karos, Tabellen) haben auf beiden Seiten Papier -> weg damit.
      if (!isStep(ctx0, x, y, ux, uy)) continue;
      edgeMask[i] = 1;
      let phi = Math.atan2(uy, ux); // Normale der Linie = Richtung des Gradienten
      if (phi < 0) phi += Math.PI;
      const t0 = Math.round((phi / Math.PI) * T);
      const wgt = Math.min(1, m / (thr * 3)); // jede Kante zählt fast gleich viel (sonst übertönt dunkle Schrift die schwache Blattkante)
      for (let dt = -5; dt <= 5; dt++) {
        const t = (t0 + dt + T) % T;
        const rho = x * cosT[t] + y * sinT[t];
        acc[t * R + Math.round(rho) + diag] += wgt * (1 - Math.abs(dt) / 7);
      }
    }
  }

  // Spitzen im Hough-Feld = Linien
  const peaks = [];
  let best = 0;
  for (let i = 0; i < acc.length; i++) if (acc[i] > best) best = acc[i];
  const minVote = best * 0.08;
  for (let t = 0; t < T; t++) {
    for (let r = 1; r < R - 1; r++) {
      const v = acc[t * R + r];
      if (v < minVote) continue;
      let isMax = true;
      for (let dt = -3; dt <= 3 && isMax; dt++) {
        const tt = (t + dt + T) % T;
        for (let dr = -5; dr <= 5; dr++) {
          if (!dt && !dr) continue;
          const rr = r + dr;
          if (rr < 0 || rr >= R) continue;
          const o = acc[tt * R + rr];
          if (o > v || (o === v && (dt < 0 || (dt === 0 && dr < 0)))) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peaks.push({ t, rho: r - diag, v });
    }
  }
  peaks.sort((a, b) => b.v - a.v);
  const lines = [];
  for (const pk of peaks) {
    const th = (pk.t * Math.PI) / T;
    const line = { c: Math.cos(th), s: Math.sin(th), rho: pk.rho, border: false };
    // fast gleiche Linien nur einmal
    if (lines.some((l) => sameLine(l, line, w, h))) continue;
    lines.push(line);
    if (lines.length >= MAX_LINES) break;
  }
  // Bildrand als Ersatz-Linien
  const B = [
    { c: 0, s: 1, rho: 0.5, border: true },
    { c: 0, s: 1, rho: h - 1.5, border: true },
    { c: 1, s: 0, rho: 0.5, border: true },
    { c: 1, s: 0, rho: w - 1.5, border: true },
  ];
  const hLines = [...lines.filter((l) => Math.abs(l.s) > Math.abs(l.c)), B[0], B[1]];
  const vLines = [...lines.filter((l) => Math.abs(l.s) <= Math.abs(l.c)), B[2], B[3]];
  // sortieren: waagrechte nach Höhe in der Bildmitte, senkrechte nach x
  const yAt = (l, x) => (l.rho - l.c * x) / l.s;
  const xAt = (l, y) => (l.rho - l.s * y) / l.c;
  hLines.sort((a, b) => yAt(a, w / 2) - yAt(b, w / 2));
  vLines.sort((a, b) => xAt(a, h / 2) - xAt(b, h / 2));

  const ctx = { p, w, h };
  // 4./5. Vierecke bauen und bewerten
  const cands = [];
  const area0 = w * h;
  for (let i = 0; i < hLines.length; i++) {
    for (let j = i + 1; j < hLines.length; j++) {
      const top = hLines[i], bottom = hLines[j];
      if (yAt(bottom, w / 2) - yAt(top, w / 2) < h * 0.12) continue;
      for (let a = 0; a < vLines.length; a++) {
        for (let b = a + 1; b < vLines.length; b++) {
          const left = vLines[a], right = vLines[b];
          if (xAt(right, h / 2) - xAt(left, h / 2) < w * 0.12) continue;
          const edges = [top, right, bottom, left];
          if (edges.filter((e) => e.border).length > 3) continue;
          const q = [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)];
          if (q.some((pt) => !pt || pt[0] < -w * 0.04 || pt[0] > w * 1.04 || pt[1] < -h * 0.04 || pt[1] > h * 1.04)) continue;
          if (!goodShape(q)) continue;
          const area = polyArea(q);
          if (area < area0 * 0.04) continue;
          const sc = scoreQuad(ctx, q, edges.map((e) => e.border), SAMPLE_STEP);
          if (!sc) continue;
          const score = sc.score * (0.78 + 0.22 * Math.sqrt(area / area0));
          cands.push({ q, edges, score, sign: sc.sign });
        }
      }
    }
  }
  for (const q of extra) {
    if (!q || !goodShape(q)) continue;
    const sc = scoreQuad(ctx, q, [false, false, false, false], SAMPLE_STEP);
    if (sc) cands.push({ q, edges: null, score: sc.score * (0.78 + 0.22 * Math.sqrt(polyArea(q) / area0)), sign: sc.sign });
  }
  if (debug) {
    debug.edges = edgeMask;
    debug.lines = lines.map((l) => [l.c, l.s, l.rho]);
    debug.top = [...cands].sort((a, b) => b.score - a.score).slice(0, 5).map((c) => ({ q: c.q, score: c.score, per: scoreQuad(ctx, c.q, c.edges ? c.edges.map((e) => e.border) : [0,0,0,0], 1.2)?.per }));
    if (debug.probe) debug.probeScore = scoreQuad(ctx, debug.probe, [false, false, false, false], 1.2);
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);

  // Die besten genauer prüfen (feinere Abtastung), dann den Sieger an die echte Kante schieben
  const top = cands.slice(0, 14).map((c) => {
    const flags = c.edges ? c.edges.map((e) => e.border) : [false, false, false, false];
    const sc = scoreQuad(ctx, c.q, flags, 1.2);
    const area = polyArea(c.q);
    return { ...c, flags, area, score: sc ? sc.score * (0.78 + 0.22 * Math.sqrt(area / area0)) : 0, sign: sc?.sign || c.sign };
  });
  top.sort((a, b) => b.score - a.score);
  // Das Blatt ist der ÄUSSERSTE stimmige Rand: Liegt ein fast genauso gutes Viereck außen herum,
  // nehmen wir das (innen sind sonst Tabellen, Kästen oder Bilder auf dem Arbeitsblatt im Weg)
  let win = top[0];
  for (let changed = true; changed && win; ) {
    changed = false;
    for (const c of top) {
      if (c === win || c.area < win.area * 1.12 || c.score < win.score * 0.94) continue;
      if (win.q.every((pt) => insideQuad(pt, c.q, 2))) {
        win = c;
        changed = true;
      }
    }
  }
  if (!win || win.score < 0.3) return null;
  let final = { q: win.q, flags: win.flags, score: win.score };
  const refined = refine(ctx, win.q, win.flags, win.sign);
  if (refined && goodShape(refined.quad)) {
    const sc = scoreQuad(ctx, refined.quad, refined.flags, 1.2);
    const score = sc ? sc.score * (0.78 + 0.22 * Math.sqrt(polyArea(refined.quad) / area0)) : 0;
    // neue Kante statt Bildrand: nur wenn das Viereck dadurch nicht schlechter wird
    const gained = refined.flags.filter(Boolean).length < win.flags.filter(Boolean).length;
    if (score >= win.score * (gained ? 1 : 0.9)) final = { q: refined.quad, flags: refined.flags, score: Math.max(score, win.score) };
  }
  const quad = final.q.map(([x, y]) => [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(h, y))]);
  return { quad, score: final.score, borders: final.flags.filter(Boolean).length };
}

// ---------- Hilfen ----------

function blur(src, w, h) {
  // 3×3 Kasten, zweimal angewendet ≈ Gauß
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = x > 0 ? src[i - 1] : src[i], r = x < w - 1 ? src[i + 1] : src[i];
      tmp[i] = (l + src[i] + r) / 3;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = y > 0 ? tmp[i - w] : tmp[i], d = y < h - 1 ? tmp[i + w] : tmp[i];
      out[i] = (u + tmp[i] + d) / 3;
    }
  }
  return out;
}

// Ist hier eine Stufe (auf der einen Seite hell, auf der anderen dunkel) – und keine dünne Linie?
// Geprüft in zwei Abständen: Bei Textzeilen trifft man in einem davon wieder auf Papier oder Schrift.
function isStep(ctx, x, y, ux, uy) {
  const mid = ctx.p[Math.round(y) * ctx.w + Math.round(x)];
  let sign = 0;
  for (const d of [3, 6]) {
    const a = sampleAt(ctx, x + ux * d, y + uy * d);
    const b = sampleAt(ctx, x - ux * d, y - uy * d);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    const step = a - b;
    if (Math.abs(step) < 5) return false;
    if (sign && Math.sign(step) !== sign) return false;
    sign = Math.sign(step);
    const valley = Math.max(0, Math.min(a, b) - mid) + Math.max(0, mid - Math.max(a, b));
    if (Math.abs(step) < valley * 1.5) return false;
  }
  return true;
}

function sameLine(a, b, w, h) {
  // ähnliche Richtung und an zwei Stellen fast gleich weit weg
  const ang = Math.abs(a.c * b.s - a.s * b.c);
  if (ang > Math.sin((4 * Math.PI) / 180)) return false;
  const pts = [[w * 0.25, h * 0.25], [w * 0.75, h * 0.75], [w * 0.5, h * 0.5]];
  const sgn = a.c * b.c + a.s * b.s < 0 ? -1 : 1;
  return pts.every(([x, y]) => Math.abs(x * a.c + y * a.s - a.rho - sgn * (x * b.c + y * b.s - b.rho)) < 6);
}

function cross(a, b) {
  const det = a.c * b.s - a.s * b.c;
  if (Math.abs(det) < 1e-6) return null;
  return [(a.rho * b.s - b.rho * a.s) / det, (a.c * b.rho - b.c * a.rho) / det];
}

function insideQuad(pt, q, tol) {
  // konvexes Viereck: Punkt auf der Innenseite aller Kanten (mit etwas Spiel)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const z = ((b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0])) / len;
    if (!sign) sign = polyArea(q) && Math.sign((q[1][0] - q[0][0]) * (q[2][1] - q[1][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[1][0])) || 1;
    if (z * sign < -tol) return false;
  }
  return true;
}

function polyArea(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = q[i], [x1, y1] = q[(i + 1) % 4];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}

// konvex, und keine Ecke spitzer als 50° oder stumpfer als 130°
function goodShape(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
    if (l1 < 8 || l2 < 8) return false;
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
    if (cos > Math.cos((50 * Math.PI) / 180) || cos < Math.cos((130 * Math.PI) / 180)) return false;
    const z = v1[0] * v2[1] - v1[1] * v2[0];
    if (!sign) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

function sampleAt(ctx, x, y) {
  const { p, w, h } = ctx;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const i = iy * w + ix;
  const x1 = ix < w - 1 ? 1 : 0, y1 = iy < h - 1 ? w : 0;
  const a = p[i], b = p[i + x1], c = p[i + y1], d = p[i + x1 + y1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

// Bewertung eines Vierecks: Wie deutlich und wie gleichmäßig ist innen ≠ außen entlang des Rands?
// Ergebnis { score (0..1), sign (+1: innen heller, -1: innen dunkler) } oder null
function scoreQuad(ctx, q, borderFlags, step) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  let sumPos = 0, sumNeg = 0, wsum = 0;
  let fixed = 0;
  const per = [];
  for (let e = 0; e < 4; e++) {
    const a = q[e], b = q[(e + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (borderFlags[e]) {
      fixed += BORDER_SUPPORT * len;
      wsum += len;
      per.push(null);
      continue;
    }
    const tx = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
    let nx = -ty, ny = tx;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (nx * (mx - cx) + ny * (my - cy) < 0) {
      nx = -nx;
      ny = -ny;
    } // n zeigt nach außen
    let pos = 0, neg = 0, cnt = 0;
    const count = Math.max(4, Math.floor(len / step));
    for (let k = 0; k <= count; k++) {
      const u = 0.05 + (0.9 * k) / count; // die Ecken selbst auslassen
      const sx = a[0] + (b[0] - a[0]) * u, sy = a[1] + (b[1] - a[1]) * u;
      let bestP = 0, bestN = 0, ok = false;
      for (const off of [-1.5, 0, 1.5]) {
        const px = sx + nx * off, py = sy + ny * off;
        // Streifen innen und außen (2, 4, 6 Pixel von der Kante). Eine echte Blattkante trennt
        // sie ganz: innen überall heller als außen (oder überall dunkler). Eine dünne Linie auf dem
        // Blatt hat dagegen auf beiden Seiten Papier – dann überlappen sich die Streifen.
        let inMin = Infinity, inMax = -Infinity, outMin = Infinity, outMax = -Infinity, bad = false;
        for (const dd of [2, 4, 6]) {
          const vi = sampleAt(ctx, px - nx * dd, py - ny * dd);
          const vo = sampleAt(ctx, px + nx * dd, py + ny * dd);
          if (Number.isNaN(vi)) {
            bad = true;
            break;
          }
          inMin = Math.min(inMin, vi);
          inMax = Math.max(inMax, vi);
          if (!Number.isNaN(vo)) {
            outMin = Math.min(outMin, vo);
            outMax = Math.max(outMax, vo);
          }
        }
        if (bad || outMin === Infinity) continue;
        ok = true;
        const d = Math.max(0, inMin - outMax) || -Math.max(0, outMin - inMax);
        bestP = Math.max(bestP, Math.min(1, d / 16));
        bestN = Math.max(bestN, Math.min(1, -d / 16));
      }
      if (!ok) continue;
      pos += bestP;
      neg += bestN;
      cnt++;
    }
    if (!cnt) return null;
    per.push({ pos: pos / cnt, neg: neg / cnt });
    sumPos += (pos / cnt) * len;
    sumNeg += (neg / cnt) * len;
    wsum += len;
  }
  const sign = sumPos >= sumNeg ? 1 : -1;
  // Jede echte Kante muss selbst etwas taugen – sonst bilden z. B. zwei Blattkanten mit zwei
  // Linien vom Tisch ein falsches Viereck
  let weakest = 1;
  for (const e of per) if (e) weakest = Math.min(weakest, sign > 0 ? e.pos : e.neg);
  const main = ((sign > 0 ? sumPos : sumNeg) + fixed) / wsum;
  return { score: main * (0.55 + 0.45 * Math.min(1, weakest / 0.45)), sign, per };
}

// Kanten an die echte Blattkante schieben: an vielen Stellen quer zur Kante die Stelle mit dem
// größten Sprung suchen und durch diese Punkte eine Gerade legen (Ausreißer fliegen raus)
function refine(ctx, q, borderFlags, sign) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
  const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const lines = [];
  const newFlags = [];
  for (let e = 0; e < 4; e++) {
    const a = q[e], b = q[(e + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tx = (b[0] - a[0]) / len, ty = (b[1] - a[1]) / len;
    let nx = -ty, ny = tx;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (nx * (mx - cx) + ny * (my - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const base = { c: nx, s: ny, rho: nx * a[0] + ny * a[1] };
    if (borderFlags[e]) {
      // Am Bildrand: Vielleicht ist die Blattkante doch drauf, nur schwach (heller Tisch)?
      const seen = seekInward(ctx, a, b, nx, ny, sign, base);
      lines.push(seen || base);
      newFlags.push(!seen);
      continue;
    }
    newFlags.push(false);
    const pts = [];
    const count = Math.max(12, Math.floor(len / 3));
    for (let k = 0; k <= count; k++) {
      const u = 0.06 + (0.88 * k) / count;
      const sx = a[0] + (b[0] - a[0]) * u, sy = a[1] + (b[1] - a[1]) * u;
      let bestT = null, bestV = 6; // mindestens so viel Sprung
      for (let t = -5; t <= 5; t += 1 / 3) {
        const px = sx + nx * t, py = sy + ny * t;
        const inside = sampleAt(ctx, px - nx * 2, py - ny * 2);
        const outside = sampleAt(ctx, px + nx * 2, py + ny * 2);
        if (Number.isNaN(inside) || Number.isNaN(outside)) continue;
        const v = sign * (inside - outside);
        if (v > bestV) {
          bestV = v;
          bestT = t;
        }
      }
      if (bestT !== null) pts.push([sx + nx * bestT, sy + ny * bestT]);
    }
    const fit = fitLine(pts, base);
    lines.push(fit || base);
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const pt = cross(lines[(i + 3) % 4], lines[i]);
    if (!pt) return null;
    out.push(pt);
  }
  // Ecke i liegt zwischen Kante i-1 und Kante i: Reihenfolge wie q (TL zwischen links und oben)
  return { quad: out, flags: newFlags };
}

// Vom Bildrand nach innen nach einer schwachen, aber durchgehenden Stufe suchen (bis 18 % hinein).
// Wie eine kleine Hough-Suche: alle Geraden fast parallel zum Rand durchprobieren und die nehmen,
// an der entlang die meisten Stellen "innen heller als außen" (bzw. dunkler) zeigen.
function seekInward(ctx, a, b, nx, ny, sign, base) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const maxT = Math.min(ctx.w, ctx.h) * 0.18;
  const count = Math.max(12, Math.floor(len / 4));
  const STEP = 0.5;
  const nT = Math.floor((maxT - 3) / STEP) + 1;
  const V = new Float32Array((count + 1) * nT);
  const us = [];
  for (let k = 0; k <= count; k++) {
    const u = 0.08 + (0.84 * k) / count;
    us.push(u);
    const sx = a[0] + (b[0] - a[0]) * u, sy = a[1] + (b[1] - a[1]) * u;
    for (let j = 0; j < nT; j++) {
      const t = 3 + j * STEP;
      const px = sx - nx * t, py = sy - ny * t;
      let inMin = Infinity, inMax = -Infinity, outMin = Infinity, outMax = -Infinity, bad = false;
      for (const dd of [2, 4, 6]) {
        const vi = sampleAt(ctx, px - nx * dd, py - ny * dd);
        const vo = sampleAt(ctx, px + nx * dd, py + ny * dd);
        if (Number.isNaN(vi) || Number.isNaN(vo)) {
          bad = true;
          break;
        }
        inMin = Math.min(inMin, vi);
        inMax = Math.max(inMax, vi);
        outMin = Math.min(outMin, vo);
        outMax = Math.max(outMax, vo);
      }
      const v = bad ? 0 : sign > 0 ? inMin - outMax : outMin - inMax;
      V[k * nT + j] = Math.max(0, Math.min(1, v / 8));
    }
  }
  let best = null;
  for (let deg = -8; deg <= 8; deg += 1) {
    const tan = Math.tan((deg * Math.PI) / 180);
    for (let j0 = 0; j0 < nT; j0++) {
      let sum = 0;
      for (let k = 0; k <= count; k++) {
        const j = Math.round(j0 + (tan * (us[k] - 0.5) * len) / STEP);
        if (j < 0 || j >= nT) continue;
        sum += V[k * nT + j];
      }
      if (!best || sum > best.sum) best = { sum, j0, tan };
    }
  }
  if (!best || best.sum < (count + 1) * 0.45) return null;
  const pts = us.map((u) => {
    const t = 3 + (best.j0 + (best.tan * (u - 0.5) * len) / STEP) * STEP;
    return [a[0] + (b[0] - a[0]) * u - nx * t, a[1] + (b[1] - a[1]) * u - ny * t];
  });
  return fitLine(pts, base);
}

function fitLine(pts, base) {
  if (pts.length < 6) return null;
  let use = pts;
  let line = null;
  for (let round = 0; round < 3; round++) {
    let mx = 0, my = 0;
    for (const [x, y] of use) {
      mx += x;
      my += y;
    }
    mx /= use.length;
    my /= use.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const [x, y] of use) {
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
      sxy += (x - mx) * (y - my);
    }
    // Richtung = größter Eigenvektor; Normale steht senkrecht darauf
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let c = -Math.sin(ang), s = Math.cos(ang);
    if (c * base.c + s * base.s < 0) {
      c = -c;
      s = -s;
    }
    line = { c, s, rho: c * mx + s * my };
    const res = use.map(([x, y]) => Math.abs(c * x + s * y - line.rho));
    const sortedRes = [...res].sort((a, b) => a - b);
    const lim = Math.max(0.8, sortedRes[Math.floor(sortedRes.length * 0.7)] * 2);
    const next = use.filter((_, i) => res[i] <= lim);
    if (next.length < 6 || next.length === use.length) break;
    use = next;
  }
  // nicht zu weit von der ursprünglichen Linie weg (sonst lieber gar nicht verschieben)
  const ang = Math.abs(line.c * base.s - line.s * base.c);
  if (ang > Math.sin((6 * Math.PI) / 180)) return null;
  return line;
}

// ---------- Die alte, schnelle Suche (helles Blatt auf dunklerem Grund) ----------
// Trennt hell und dunkel (Otsu), nimmt die größte helle Fläche um die Mitte und deren äußerste
// Punkte in den vier Diagonal-Richtungen. Läuft als zusätzlicher Vorschlag mit.
export function brightQuad(data, w, h) {
  const n = w * h;
  const lum = new Float32Array(n);
  const hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b - (Math.max(r, g, b) - Math.min(r, g, b)) * 0.35;
    lum[i] = Math.max(0, Math.min(255, l));
    hist[lum[i] | 0]++;
  }
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  const label = new Uint8Array(n);
  let bestComp = null;
  for (let start = 0; start < n; start++) {
    if (lum[start] <= threshold || label[start]) continue;
    const stack = [start];
    label[start] = 1;
    let count = 0, cx = 0, cy = 0;
    const pts = [];
    while (stack.length) {
      const i = stack.pop();
      const x = i % w, y = (i / w) | 0;
      count++;
      cx += x;
      cy += y;
      pts.push(i);
      if (x > 0 && !label[i - 1] && lum[i - 1] > threshold) (label[i - 1] = 1), stack.push(i - 1);
      if (x < w - 1 && !label[i + 1] && lum[i + 1] > threshold) (label[i + 1] = 1), stack.push(i + 1);
      if (y > 0 && !label[i - w] && lum[i - w] > threshold) (label[i - w] = 1), stack.push(i - w);
      if (y < h - 1 && !label[i + w] && lum[i + w] > threshold) (label[i + w] = 1), stack.push(i + w);
    }
    const dx = cx / count / w - 0.5, dy = cy / count / h - 0.5;
    const score = count * (1 - Math.min(0.8, Math.hypot(dx, dy)));
    if (!bestComp || score > bestComp.score) bestComp = { score, count, pts };
  }
  if (!bestComp || bestComp.count < n * 0.12 || bestComp.count > n * 0.985) return null;
  let tl = null, tr = null, br = null, bl = null;
  for (const i of bestComp.pts) {
    const x = i % w, y = (i / w) | 0;
    if (!tl || x + y < tl[0] + tl[1]) tl = [x, y];
    if (!br || x + y > br[0] + br[1]) br = [x, y];
    if (!tr || x - y > tr[0] - tr[1]) tr = [x, y];
    if (!bl || x - y < bl[0] - bl[1]) bl = [x, y];
  }
  return [tl, tr, br, bl].map(([x, y]) => [x + 0.5, y + 0.5]);
}
