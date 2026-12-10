// assist.js – Handschrifthilfe (wie in Samsung Notes)
//
// Ist die Handschrifthilfe an (Knopf oben in der Leiste), hilft die App beim ordentlichen Schreiben:
//
//   1. Hilfslinie: Während du eine Zeile schreibst, erscheint unter der Schrift eine feine,
//      gestrichelte Linie in Schreibrichtung – so bleibt die Zeile gerade (auf leerem oder
//      kariertem Papier; auf liniertem Papier gibt es ja schon Linien).
//   2. Zeile geraderücken: Sobald du eine Zeile fertig hast (in die nächste Zeile wechselst
//      oder kurz Pause machst), wird schräg Geschriebenes waagerecht gedreht.
//   3. Auf die Linie setzen: Auf liniertem, kariertem und Mathe-Papier rutscht die Zeile genau
//      auf die nächste Linie des Papiers (auf Karo-Papier: die nächste Kästchen-Linie).
//      Schreibst du später in derselben Zeile weiter, kommt das Neue auf dieselbe Grundlinie.
//   4. Einzelne Buchstaben: Jeder Buchstabe wird für sich auf die Linie gesetzt (Unterlängen
//      wie g, p, y bleiben unter der Linie) – auch wenn innerhalb eines Wortes schräg geschrieben.
//   5. An die Zeilenhöhe anpassen: Ist die Schrift zu groß für die Zeile (oder für 1–2 Kästchen),
//      wird sie passend kleiner – so steht alles ordentlich zwischen den Linien.
//
// Was davon passiert, stellst du im Menü der Handschrifthilfe ein (Knopf nochmal antippen),
// siehe options(): { guide, straighten, snap, letters, fit, boxes }.
//
// Das Geraderücken ist ein eigener Schritt beim Rückgängigmachen: Einmal "Rückgängig"
// stellt deine Original-Schrift wieder her.
//
// Wie finden wir die "Grundlinie" (die Linie, auf der die Buchstaben stehen)?
// Für jeden Strich nehmen wir seinen untersten Punkt. Durch diese Punkte legen wir eine
// Gerade – robust, also so, dass Unterlängen (g, j, p, q, y) nicht stören: Erst grob schätzen,
// dann alles weglassen, was deutlich darunter hängt, und nochmal schätzen.

import { transformStroke, finishStroke } from './ink.js';
import { compose, translate, rotate, scale } from './geometry.js';
import { paperLines } from './templates.js';
import { PAGE_WIDTH } from './view.js';

const IDLE_MS = 1600;        // so lange Pause -> Zeile gilt als fertig
const MAX_ANGLE = 22;        // stärker schräg (Grad) ist vermutlich Absicht (z. B. Beschriftung) -> nicht drehen
const MIN_ANGLE = 1.2;       // weniger schräg lohnt sich nicht
const MAX_TEXT_HEIGHT = 110; // höhere Striche (Seiten-Einheiten, ~23 mm) sind eher Zeichnung als Schrift

export function setupAssist({ stage, view, doc, renderer, commit, isOn, options }) {
  // Hilfslinie auf eigenem durchsichtigem Canvas
  const canvas = document.createElement('canvas');
  canvas.className = 'assist-layer';
  stage.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let dpr = 1;
  new ResizeObserver(() => {
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(stage.clientWidth * dpr);
    canvas.height = Math.round(stage.clientHeight * dpr);
    canvas.style.width = `${stage.clientWidth}px`;
    canvas.style.height = `${stage.clientHeight}px`;
    drawGuide();
  }).observe(stage);

  let group = null;  // { page, strokes: [], fit } – die Zeile, die gerade geschrieben wird
  let last = null;   // die zuletzt fertige Zeile { page, y (Grundlinie am Ende), x1, h, at }
  let timer = 0;

  // ---------- Zeilen erkennen ----------

  // Passt ein neuer Strich (Anfangspunkt p, Seiten-Koordinaten) noch zur laufenden Zeile?
  function belongs(page, p) {
    if (!group || group.page !== page) return false;
    const f = group.fit;
    if (!f) return true;
    const base = f.y0 + f.slope * (p[0] - f.x0);
    const h = f.h;
    // senkrecht: zwischen Oberlänge und Unterlänge; waagerecht: nicht weit zurück und nicht weit weg
    return p[1] > base - h * 2.6 && p[1] < base + h * 1.4 && p[0] > f.minX - h * 3 && p[0] < f.maxX + h * 8;
  }

  function strokeStarted(page, point) {
    if (!isOn()) return;
    clearTimeout(timer);
    if (group && !belongs(page, point)) finish();
  }

  function strokeAdded(page, stroke) {
    if (!isOn()) return;
    if (!usable(stroke)) {
      finish();
      return;
    }
    if (!group || group.page !== page) {
      finish();
      group = { page, strokes: [] };
    }
    group.strokes.push(stroke);
    group.fit = fitBaseline(group.strokes);
    drawGuide();
    clearTimeout(timer);
    timer = setTimeout(finish, IDLE_MS);
  }

  // Nur normale Stift-Striche (keine Formen, keine Textmarker, nichts Gerades)
  function usable(s) {
    return s && s.tool === 'pen' && !s.shape && !s.straight && s.box && s.box.maxY - s.box.minY < MAX_TEXT_HEIGHT;
  }

  // ---------- Zeile fertig: geraderücken, anpassen und auf die Linie setzen ----------
  function finish() {
    clearTimeout(timer);
    const g = group;
    group = null;
    drawGuide();
    if (!g || !isOn()) return;
    const opts = options();
    const strokes = g.strokes.filter((s) => g.page.strokes.includes(s)); // inzwischen radiert/rückgängig?
    if (strokes.length < 2 || !doc.pages.includes(g.page)) return;
    const f = fitBaseline(strokes);
    if (!f) return;
    const width = f.maxX - f.minX;
    if (width < f.h * 2.5) return; // ein einzelner Buchstabe oder ein Zeichen: lieber nichts ändern

    let angle = opts.straighten ? Math.atan(f.slope) : 0;
    const deg = Math.abs((angle * 180) / Math.PI);
    if (deg > MAX_ANGLE || deg < MIN_ANGLE) angle = 0;

    // Drehpunkt: Anfang der Zeile auf der Grundlinie
    const px = f.minX;
    const py = f.y0 + f.slope * (px - f.x0);
    const plan = planLine(g.page, f, px, py, opts);
    const dy = plan.dy;
    const k = plan.k;

    last = { page: g.page, y: py + dy, x0: f.minX, h: f.h * k, at: Date.now() };
    const whole = angle !== 0 || dy !== 0 || k !== 1;

    // erst um den Drehpunkt drehen und verkleinern, dann senkrecht verschieben
    const m = compose(translate(px, py + dy), scale(k), rotate(-angle), translate(-px, -py));
    let added = !whole
      ? strokes
      : strokes.map((s) => {
          const t = transformStroke(s, m);
          if (k === 1) return t;
          // Kleiner machen, aber gleich dick weiterschreiben (wie mit demselben Stift)
          t.size = s.size;
          t.layers = null;
          t.box = null;
          return finishStroke(t);
        });
    // Danach jeden Buchstaben einzeln auf die Linie: Wer innerhalb eines Wortes schräg schreibt
    // (oder ein Buchstabe "hüpft"), hätte sonst einen Teil unter oder über der Linie.
    // Ziel: die Ziel-Linie des Papiers – sonst die (jetzt waagerechte) Grundlinie der Zeile.
    let moved = false;
    const flat = angle !== 0 || Math.abs(f.slope) < 0.03;
    if (opts.letters !== false && flat && (plan.lineY !== null || opts.straighten)) {
      const target = plan.lineY ?? py + dy;
      const res = alignLetters(added, target, f.h * k);
      if (res) {
        added = res;
        moved = true;
      }
    }
    if (!whole && !moved) return;
    commit([{ page: g.page, added, removed: strokes }], k !== 1 ? 'Handschrift an die Zeile angepasst' : 'Handschrift geradegerückt');
  }

  // Wohin mit der Zeile? dy = senkrecht verschieben, k = verkleinern (1 = so lassen), lineY = Ziel-Linie
  function planLine(page, f, px, py, opts) {
    let dy = 0;
    let k = 1;
    let lineY = null;
    const lines = paperLines(page.template);
    if (lines && (opts.snap || opts.fit)) {
      // Platz pro Zeile: liniert eine Linie, kariert 1 oder 2 Kästchen
      const room = lines.kind === 'grid' ? lines.step * (opts.boxes || 2) : lines.step;
      if (opts.fit && f.h > room * 0.92) k = Math.max(0.35, (room * 0.72) / f.h);
      if (opts.snap) {
        const n = Math.round((py - lines.y0) / lines.step);
        const y = lines.y0 + n * lines.step;
        const near = Math.abs(y - py) < lines.step * (lines.kind === 'grid' ? 0.75 : 0.6);
        if (n >= 0 && y <= lines.y1 + 0.5 && near) {
          lineY = y;
          dy = y - py;
        }
      }
    } else if (last && last.page === page && Date.now() - last.at < 60000) {
      // Leeres Papier: Weiter in derselben Zeile geschrieben -> gleiche Grundlinie wie davor
      const near = Math.abs(last.y - py) < Math.max(f.h, last.h) * 0.6 && px > last.x0 - f.h;
      if (near) dy = last.y - py;
    }
    if (Math.abs(dy) < 0.6) dy = 0;
    return { dy, k, lineY };
  }

  // ---------- Hilfslinie zeichnen ----------
  // Leeres Papier: gestrichelte Linie in Schreibrichtung.
  // Papier mit Linien (und "Auf die Linien setzen" an): die Linie, auf der die Zeile landen wird, leuchtet.
  function drawGuide() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!group?.fit || group.strokes.length < 2 || !isOn()) return;
    const opts = options();
    if (!opts.guide) return;
    const index = doc.pages.indexOf(group.page);
    if (index < 0) return;
    const top = doc.top(index);
    const f = group.fit;
    const lines = paperLines(group.page.template);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (lines) {
      if (!opts.snap) return; // Linien sind ja schon da
      const px = f.minX;
      const py = f.y0 + f.slope * (px - f.x0);
      const { lineY } = planLine(group.page, f, px, py, opts);
      if (lineY === null) return;
      const a = view.toScreen(Math.max(0, f.minX - f.h), lineY + top);
      const b = view.toScreen(PAGE_WIDTH - 10, lineY + top);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      const grad = ctx.createLinearGradient(a[0], 0, b[0], 0);
      grad.addColorStop(0, 'rgba(74, 108, 247, 0.75)');
      grad.addColorStop(1, 'rgba(74, 108, 247, 0)');
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      return;
    }
    const yAt = (x) => f.y0 + f.slope * (x - f.x0) + top;
    const x0 = Math.max(0, f.minX - f.h);
    const x1 = PAGE_WIDTH - 10;
    const a = view.toScreen(x0, yAt(x0));
    const b = view.toScreen(x1, yAt(x1));
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = 'rgba(74, 108, 247, 0.55)';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  return {
    strokeStarted,
    strokeAdded,
    finish,
    // Ansicht verschoben/gezoomt -> Hilfslinie mitbewegen
    redraw: drawGuide,
    // Werkzeug/Seite gewechselt, Notiz geschlossen: laufende Zeile vergessen
    reset() {
      clearTimeout(timer);
      group = null;
      last = null;
      drawGuide();
    },
  };
}

// ---------- Einzelne Buchstaben auf die Linie ----------
// strokes: die (schon geradegerückten) Striche einer Zeile, target: y der Linie, h: Buchstabenhöhe.
// Ergebnis: neue Striche (Buchstaben senkrecht verschoben) oder null, wenn nichts zu tun ist.
//
// 1. Striche zu Buchstaben bündeln: was sich waagerecht überlappt (t-Strich, i-Punkt, Umlaut)
// 2. Grundlinie jedes Buchstabens: die tiefsten Stellen (Unterlängen bei breiten Schreibschrift-
//    Wörtern zählen nicht, siehe letterBase)
// 3. Unterlängen (g, j, p, q, y) erkennen: deutlich tiefer als die Nachbarn -> die bekommen
//    die Grundlinie der Nachbarn, damit die Unterlänge unter der Linie bleibt
// 4. Jeden Buchstaben so verschieben, dass seine Grundlinie auf der Linie steht
export function alignLetters(strokes, target, h) {
  if (strokes.length < 2 || !(h > 0)) return null;
  const items = strokes.map((s) => ({ s, b: boxOfPoints(s.points) })).filter((x) => x.b);
  if (items.length < 2) return null;
  items.sort((a, b) => a.b.minX - b.b.minX);
  // 1. Bündeln
  const clusters = [];
  for (const it of items) {
    const ih = it.b.maxY - it.b.minY;
    const small = ih < h * 0.3 && it.b.maxX - it.b.minX < h * 0.6;
    const cx = (it.b.minX + it.b.maxX) / 2;
    let home = null;
    for (const c of clusters) {
      const ov = Math.min(c.maxX, it.b.maxX) - Math.max(c.minX, it.b.minX);
      const narrow = Math.min(c.maxX - c.minX, it.b.maxX - it.b.minX) || 1;
      if ((small && cx >= c.minX - h * 0.15 && cx <= c.maxX + h * 0.15) || ov > narrow * 0.45) home = c;
    }
    if (!home) {
      home = { items: [], minX: it.b.minX, maxX: it.b.maxX };
      clusters.push(home);
    }
    home.items.push({ ...it, small });
    home.minX = Math.min(home.minX, it.b.minX);
    home.maxX = Math.max(home.maxX, it.b.maxX);
  }
  // 2. Grundlinie je Buchstabe
  for (const c of clusters) {
    const main = c.items.filter((x) => !x.small);
    c.base = letterBase((main.length ? main : c.items).map((x) => x.s), h);
    c.cx = (c.minX + c.maxX) / 2;
    c.bottom = Math.max(...c.items.map((x) => x.b.maxY));
    c.top = Math.min(...(main.length ? main : c.items).map((x) => x.b.minY));
    c.height = c.bottom - Math.min(...c.items.map((x) => x.b.minY));
  }
  // 3. Unterlängen: deutlich tiefer als die Nachbarn links und rechts (Verbindungslinie der beiden,
  //    damit es auch in einem schräg geschriebenen Wort stimmt). Ihre Grundlinie = die der Nachbarn.
  const between = (i, ok) => {
    let l = i - 1, r = i + 1;
    while (l >= 0 && !ok(clusters[l])) l--;
    while (r < clusters.length && !ok(clusters[r])) r++;
    let L = clusters[l], R = clusters[r];
    if (!L && !R) return null;
    if (!L || !R) {
      // nur auf einer Seite Nachbarn: mit den zwei nächsten weiterziehen (am Wortanfang/-ende)
      const step = L ? -1 : 1;
      let j = (L ? l : r) + step;
      while (j >= 0 && j < clusters.length && !ok(clusters[j])) j += step;
      const A = L || R, B = clusters[j];
      if (!B) return A.base;
      [L, R] = A.cx < B.cx ? [A, B] : [B, A];
    }
    return L.base + ((R.base - L.base) * (clusters[i].cx - L.cx)) / (R.cx - L.cx || 1);
  };
  clusters.forEach((c, i) => {
    const n = between(i, () => true);
    // Nur ein hoher Buchstabe kann eine Unterlänge haben (g, p, y sind höher als a, o, e).
    // Ein normaler Buchstabe, der nur tiefer geschrieben ist, wird dagegen hochgesetzt.
    // Hat letterBase den Bauch schon gefunden (Unterlänge hängt sichtbar darunter, wie beim g),
    // stimmt seine eigene Grundlinie – dann nicht die der Nachbarn nehmen.
    const found = c.bottom - c.base > h * 0.3;
    c.desc = n !== null && !found && c.base - n > h * 0.32 && c.height > h * 1.3;
  });
  // Mittellänge (Höhe von a, e, o …) aus den normalen Buchstaben – die kleineren Werte, damit
  // Oberlängen (b, d, h, l …) nicht stören
  const bodies = clusters.filter((c) => !c.desc).map((c) => c.base - c.top).sort((a, b) => a - b);
  const xh = bodies.length >= 2 ? bodies[Math.floor((bodies.length - 1) * 0.3)] : null;
  clusters.forEach((c, i) => {
    const n = c.desc ? between(i, (o) => !o.desc) : null;
    c.local = n ?? c.base;
    // Unterlänge, die tiefer geschrieben wurde (ganzes g zu tief): Der Bauch beginnt oben auf
    // Mittellänge – also Grundlinie = Oberkante + Mittellänge. Nur wenn das nah an den Nachbarn
    // liegt (ein f mit Oberlänge käme dabei deutlich zu hoch heraus -> dann die Nachbarn).
    if (c.desc && n !== null && xh) {
      const own = c.top + xh;
      if (own - n > -h * 0.35 && own - n < h) c.local = own;
    }
  });
  // 4. Verschieben (höchstens gut eine Buchstabenhöhe – mehr ist eher Absicht)
  let any = false;
  const out = [];
  for (const c of clusters) {
    let d = target - c.local;
    if (Math.abs(d) > h * 1.25) d = 0;
    if (Math.abs(d) < Math.max(0.4, h * 0.04)) d = 0;
    if (d) any = true;
    for (const x of c.items) out.push(d ? transformStroke(x.s, translate(0, d)) : x.s);
  }
  if (!any) return null;
  // gleiche Reihenfolge wie vorher (z-Nummern bleiben ja gleich)
  const index = new Map(strokes.map((s, i) => [s, i]));
  const result = new Array(strokes.length);
  let k = 0;
  for (const c of clusters) for (const x of c.items) result[index.get(x.s)] = out[k++];
  return result.map((r, i) => r || strokes[i]);
}

// Grundlinie eines Buchstabens (oder Wortes): Die tiefste Stelle je schmalem Streifen;
// davon der Median der Streifen, die nicht deutlich tiefer hängen (Unterlängen im Wort).
function letterBase(strokes, h) {
  const bin = Math.max(1, h * 0.5);
  const low = new Map();
  for (const s of strokes) {
    for (const p of s.points) {
      const k = Math.floor(p[0] / bin);
      if (!(low.get(k) >= p[1])) low.set(k, p[1]);
    }
  }
  const ys = [...low.values()];
  if (ys.length <= 2) return Math.max(...ys);
  const med = median(ys);
  const keep = ys.filter((y) => y <= med + h * 0.25);
  // die tiefsten der "normalen" Streifen: so steht der Buchstabe auf der Linie, statt hineinzuhängen
  keep.sort((a, b) => b - a);
  return keep[Math.min(keep.length - 1, Math.floor(keep.length * 0.25))];
}

function boxOfPoints(points) {
  if (!points?.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return { minX, minY, maxX, maxY };
}

// ---------- Grundlinie schätzen ----------
// Ergebnis: { x0, y0, slope, h, minX, maxX } – Grundlinie y = y0 + slope · (x − x0),
// h = typische Buchstabenhöhe (Seiten-Einheiten)
export function fitBaseline(strokes) {
  if (!strokes.length) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  const all = strokes.map((s) => {
    minX = Math.min(minX, s.box.minX);
    maxX = Math.max(maxX, s.box.maxX);
    // unterster Punkt des Strichs
    let bx = 0;
    let by = -Infinity;
    for (const p of s.points) {
      if (p[1] > by) {
        by = p[1];
        bx = p[0];
      }
    }
    return { p: [bx, by], h: Math.max(s.box.maxY - s.box.minY, (s.box.maxX - s.box.minX) * 0.5) };
  });
  // Winzige Striche (i-Punkte, Umlaut-Punkte, Kommas) zählen weder für die Höhe noch für die Grundlinie
  const tallest = Math.max(...all.map((a) => a.h));
  const real = all.filter((a) => a.h >= tallest * 0.3);
  const h = Math.max(4, median(real.map((a) => a.h)));
  const pts = real.map((a) => a.p);
  // Bei wenigen, eng beieinander liegenden Strichen (z. B. nur ein Großbuchstabe) ist eine
  // Schräge nicht zu messen -> waagerecht annehmen
  if (maxX - minX < h * 4 || pts.length < 3) {
    return { x0: minX, y0: median(pts.map((p) => p[1])), slope: 0, h, minX, maxX };
  }
  let line = theilSen(pts);
  // Unterlängen (deutlich unter der Linie) und Ausreißer weglassen, dann nochmal
  const keep = pts.filter(([x, y]) => Math.abs(y - (line.y0 + line.slope * (x - line.x0))) < h * 0.35);
  if (keep.length >= 2) line = theilSen(keep);
  line.slope = Math.max(-0.47, Math.min(0.47, line.slope)); // höchstens ~25° schräg
  return { ...line, h, minX, maxX };
}

// Robuste Gerade: Median aller Steigungen zwischen Punktpaaren (Theil-Sen)
function theilSen(pts) {
  if (pts.length === 1) return { x0: pts[0][0], y0: pts[0][1], slope: 0 };
  const slopes = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0];
      if (Math.abs(dx) > 2) slopes.push((pts[j][1] - pts[i][1]) / dx);
    }
  }
  const slope = slopes.length ? median(slopes) : 0;
  const x0 = median(pts.map((p) => p[0]));
  const y0 = median(pts.map((p) => p[1] - slope * (p[0] - x0)));
  return { x0, y0, slope };
}

function median(list) {
  const a = [...list].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
