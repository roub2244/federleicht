// zoompad.js – Großes Schreibfeld (wie „Zoom“ in Samsung Notes)
//
// Du wählst eine Stelle auf dem Blatt (antippen oder einen Rahmen um die Zeile ziehen).
// Unten erscheint ein großes Schreibfeld: Es zeigt genau diesen Ausschnitt stark vergrößert.
// Was du dort groß schreibst, landet klein und ordentlich im Rahmen auf dem Blatt – so kann
// man bequem kleine Sachen schreiben (Beschriftungen, Lücken im Arbeitsblatt, Formeln).
//
// Wie es funktioniert:
//  - Das Schreibfeld hat ein eigenes Canvas mit eigener "Kamera" (View) und eigenem Renderer.
//    Es malt dieselbe Notiz, nur auf den Rahmen gezoomt.
//  - Der Stift auf dem Schreibfeld geht durch dieselbe Stift-Verarbeitung wie auf dem Blatt
//    (input.js) – nur die Umrechnung Bildschirm -> Blatt ist die des Schreibfelds. Darum
//    funktionieren Stiftarten, Radierer, Rückgängig, Handschrifthilfe … genauso.
//  - Alles, was der große Renderer malt (fertige Striche, der Strich unter dem Stift, Radieren),
//    malt das Schreibfeld gleich mit.
//  - Schreibst du in den rechten Teil des Feldes (hinter den Pfeil), rutscht der Rahmen ein Stück
//    weiter; am Zeilenende geht es in die nächste Zeile.

import { View, PAGE_WIDTH, PAGE_HEIGHT } from './view.js';
import { Renderer } from './renderer.js';
import { setupInput } from './input.js';
import { paperLines } from './templates.js';

const NEXT_ZONE = 0.72;   // ab hier (Anteil der Breite) rückt der Rahmen nach dem Strich weiter
const STEP = 0.5;         // so weit (Anteil der Breite)
const ADVANCE_MS = 450;   // kurz warten – vielleicht kommt gleich noch ein Strich (i-Punkt, t-Strich)
const PAD_MARGIN = 10;    // Abstand des Rahmens zum rechten/linken Seitenrand (Seiten-Einheiten)
const DEFAULT_H = 62;     // Rahmenhöhe auf leerem Papier (Seiten-Einheiten)

const ICON = {
  pad: '<svg viewBox="0 0 24 24"><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M5 18c1-2 2-2 2.6-.6s1.5 1.6 2.4-.6"/><rect x="9" y="3.5" width="6" height="3.5" rx="1" stroke-dasharray="1.6 1.4"/><path d="m9.5 7.5-3 4.5M14.5 7.5l3 4.5" stroke-width="1.2"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  line: '<svg viewBox="0 0 24 24"><path d="M19 5v7a3 3 0 0 1-3 3H6"/><path d="m10 11-4 4 4 4"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg>',
  pick: '<svg viewBox="0 0 24 24"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="2"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  grip: '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/></svg>',
};

export { ICON as ZOOMPAD_ICON };

export function setupZoomPad({ stage, view, doc, renderer, app, areaPick, beforeOpen, onChange, setInputScale, afterViewChange, toast }) {
  // ---------- Bausteine ----------
  const pad = document.createElement('div');
  pad.className = 'zp';
  pad.hidden = true;
  pad.innerHTML = `
    <div class="zp-bar">
      <span class="zp-title">${ICON.pad}<b>Schreibfeld</b></span>
      <button class="zp-btn" data-zp="pick" title="Andere Stelle wählen">${ICON.pick}<span>Stelle</span></button>
      <span class="zp-sep"></span>
      <button class="zp-btn" data-zp="left" title="Rahmen nach links">${ICON.left}</button>
      <button class="zp-btn" data-zp="right" title="Rahmen nach rechts">${ICON.right}</button>
      <button class="zp-btn" data-zp="line" title="Nächste Zeile">${ICON.line}<span>Neue Zeile</span></button>
      <span class="zp-sep"></span>
      <button class="zp-btn" data-zp="smaller" title="Rahmen kleiner (Schrift kleiner)">${ICON.minus}</button>
      <button class="zp-btn" data-zp="bigger" title="Rahmen größer (Schrift größer)">${ICON.plus}</button>
      <button class="zp-btn zp-close" data-zp="close" title="Schreibfeld schließen">${ICON.close}</button>
    </div>
    <div class="zp-area"><canvas class="zp-canvas"></canvas><div class="zp-next" aria-hidden="true">${ICON.right}</div></div>`;
  stage.appendChild(pad);
  const area = pad.querySelector('.zp-area');
  const canvas = pad.querySelector('.zp-canvas');

  // Rahmen auf dem Blatt (zeigt, wohin die Schrift kommt) – mit Griff zum Verschieben
  const frame = document.createElement('div');
  frame.className = 'zp-frame';
  frame.hidden = true;
  frame.innerHTML = `<button class="zp-grip" aria-label="Rahmen verschieben">${ICON.grip}</button>`;
  stage.appendChild(frame);
  const grip = frame.querySelector('.zp-grip');

  const padView = new View();
  const padRenderer = new Renderer(canvas, padView, doc);
  padRenderer.decorate = (...args) => renderer.decorate?.(...args);

  // target: der Rahmen in Seiten-Koordinaten der Seite index; lineX = wo die Zeile anfängt
  let target = null;
  let advanceTimer = 0;
  let writing = false;
  let opening = false; // Stelle wird gerade zum ersten Mal gewählt
  let picking = false; // Stelle wird gerade gewählt (areapick.js)

  // ---------- Was das große Blatt malt, malt das Schreibfeld mit ----------
  const orig = {
    setOverlay: renderer.setOverlay.bind(renderer),
    commitStroke: renderer.commitStroke.bind(renderer),
    renderNow: renderer.renderNow.bind(renderer),
    redrawArea: renderer.redrawArea.bind(renderer),
  };
  renderer.setOverlay = (overlay, tail = null) => {
    orig.setOverlay(overlay, tail);
    if (!target) return;
    // Der Radierer-Kreis (Bildschirm-Koordinaten des Blatts) gehört nicht ins Schreibfeld
    if (!overlay || overlay.screen) {
      if (!overlay || !writing) padRenderer.setOverlay(null);
      return;
    }
    const [ax, ay] = view.toPage(overlay.box.minX, overlay.box.minY);
    const [bx, by] = view.toPage(overlay.box.maxX, overlay.box.maxY);
    const [sx0, sy0] = padView.toScreen(ax, ay);
    const [sx1, sy1] = padView.toScreen(bx, by);
    padRenderer.setOverlay({ box: { minX: sx0, minY: sy0, maxX: sx1, maxY: sy1 }, draw: overlay.draw });
  };
  renderer.commitStroke = (stroke, i, tail = null) => {
    orig.commitStroke(stroke, i, tail);
    if (target) padRenderer.commitStroke(stroke, i);
  };
  renderer.renderNow = () => {
    orig.renderNow();
    if (target) syncAndRender();
  };
  renderer.redrawArea = (area) => {
    orig.redrawArea(area);
    if (target) padRenderer.redrawArea(area);
  };

  function syncAndRender() {
    padRenderer.darkPaper = renderer.darkPaper;
    padRenderer.colors = renderer.colors;
    padRenderer.strokeView = renderer.strokeView;
    padRenderer.renderNow();
  }

  // ---------- Stift auf dem Schreibfeld ----------
  // Dieselbe Verarbeitung wie auf dem Blatt (input.js), nur mit der Kamera des Schreibfelds.
  const padApp = Object.create(app);
  Object.assign(padApp, {
    view: padView,
    panBy() {},
    zoomAt() {},
    fling() {},
    stopFling() {},
    isLocked: () => false,
    textMode: () => false,
    textEditing: () => false,
    textPress: () => false,
    textTap() {},
    textDrag() {},
    textGrabMove() {},
    textGrabEnd() {},
    rulerHit: () => false,
    penHover() {},
    fingerInk: () => false,
    openQuickMenu(x, y) {
      const r = canvas.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      app.openQuickMenu(x + r.left - s.left, y + r.top - s.top);
    },
    startStroke(point, pointerType) {
      clearTimeout(advanceTimer);
      writing = true;
      setInputScale(padView.scale);
      return app.startStroke(point, pointerType);
    },
    endStroke(...args) {
      const page = doc.pages[target?.index];
      const before = page?.strokes.at(-1);
      const out = app.endStroke(...args);
      setInputScale(null);
      writing = false;
      const last = page?.strokes.at(-1);
      if (target && last && last !== before && last.box) scheduleAdvance(last.box);
      return out;
    },
    startErase(point) {
      clearTimeout(advanceTimer);
      writing = true;
      return app.startErase(point);
    },
    endErase(...args) {
      writing = false;
      return app.endErase(...args);
    },
    // Radierer-Kreis im Schreibfeld (Bildschirm-Koordinaten des Schreibfelds)
    showEraser(pos) {
      if (!pos) return padRenderer.setOverlay(null);
      const [x, y] = pos;
      const r = 14;
      padRenderer.setOverlay({
        box: { minX: x - r - 2, minY: y - r - 2, maxX: x + r + 2, maxY: y + r + 2 },
        draw(ctx, rend) {
          ctx.setTransform(rend.dpr, 0, 0, rend.dpr, 0, 0);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(74, 108, 247, 0.12)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#4a6cf7';
          ctx.stroke();
        },
      });
    },
  });
  const padInput = setupInput(canvas, padApp);

  // ---------- Rahmen setzen und bewegen ----------
  function lineInfo(index) {
    const L = paperLines(doc.pages[index]?.template);
    return L && L.step > 4 ? L : null;
  }

  // Rahmenhöhe aus Papier und gewünschter Größe (zoom: Faktor, mit +/− verstellbar)
  let zoom = 1;
  function frameHeight(index) {
    const L = lineInfo(index);
    const base = L ? (L.kind === 'grid' ? L.step * 2.4 : L.step * 1.6) : DEFAULT_H;
    return base * zoom;
  }

  // y = eine Stelle in der Zeile (etwas über der Linie, z. B. wo getippt wurde).
  // Rahmen so legen, dass die Schreiblinie (bei liniertem Papier: eine Linie des Papiers) bei
  // knapp drei Vierteln der Höhe liegt – Platz für Unterlängen bleibt darunter.
  function placeAt(index, x, y, { snap = true } = {}) {
    const h = frameHeight(index);
    const w = h * aspect();
    const L = lineInfo(index);
    let baseline = y + h * 0.22;
    if (snap && L) {
      // die Linie unter der Stelle (dort steht die Schrift)
      const n = Math.max(1, Math.ceil((y - L.y0) / L.step - 0.15));
      baseline = L.y0 + n * L.step;
    }
    const top = Math.max(0, Math.min(PAGE_HEIGHT - h, baseline - h * 0.74));
    const left = Math.max(0, Math.min(PAGE_WIDTH - w, x));
    target = { index, x: left, y: top, w, h, lineX: left };
    update();
  }

  function aspect() {
    const r = area.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r.width / r.height : 4.5;
  }

  function moveBy(dx) {
    if (!target) return;
    target.x = Math.max(0, Math.min(PAGE_WIDTH - target.w, target.x + dx));
    update();
  }

  function newLine() {
    if (!target) return;
    const L = lineInfo(target.index);
    const step = L ? Math.max(1, Math.round((target.h * 0.62) / L.step)) * L.step : target.h * 0.85;
    let index = target.index;
    let y = target.y + step;
    if (y + target.h > PAGE_HEIGHT - 4) {
      // Seite voll: auf der nächsten Seite oben weiter (falls es eine gibt)
      if (index + 1 >= doc.pages.length) {
        toast('Die Seite ist voll – füge unten eine Seite hinzu');
        return;
      }
      index++;
      const L2 = lineInfo(index);
      const first = L2 ? L2.y0 + L2.step : 80;
      placeAt(index, target.lineX, first - target.h * 0.22, { snap: true });
      return;
    }
    target.y = y;
    target.x = target.lineX;
    update();
  }

  function scheduleAdvance(box) {
    clearTimeout(advanceTimer);
    if (box.maxX < target.x + target.w * NEXT_ZONE) return;
    advanceTimer = setTimeout(() => {
      if (!target || writing) return;
      if (target.x + target.w >= PAGE_WIDTH - PAD_MARGIN - 1) newLine();
      else moveBy(target.w * STEP);
    }, ADVANCE_MS);
  }

  // ---------- Anzeigen ----------
  function layout() {
    if (!target) return;
    const r = area.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // Breite des Rahmens folgt dem Seitenverhältnis des Feldes (bei gleicher Höhe)
    target.w = Math.min(PAGE_WIDTH, target.h * (r.width / r.height));
    target.x = Math.max(0, Math.min(PAGE_WIDTH - target.w, target.x));
    padView.width = r.width;
    padView.height = r.height;
    padView.scale = r.height / target.h;
    padView.x = -target.x * padView.scale;
    padView.y = -(doc.top(target.index) + target.y) * padView.scale;
    padView.contentHeight = view.contentHeight;
    if (canvas.width !== Math.round(r.width * (window.devicePixelRatio || 1)) || canvas.height !== Math.round(r.height * (window.devicePixelRatio || 1))) {
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      padRenderer.resize(r.width, r.height); // malt auch gleich
    } else syncAndRender();
    padInput.updateRect();
  }

  function update() {
    layout();
    place();
    keepVisible();
  }

  // Rahmen auf dem Blatt an die richtige Stelle (nach Scrollen/Zoomen)
  function place() {
    if (!target) {
      frame.hidden = true;
      return;
    }
    const top = doc.top(target.index);
    const [x0, y0] = view.toScreen(target.x, target.y + top);
    const [x1, y1] = view.toScreen(target.x + target.w, target.y + target.h + top);
    frame.hidden = false;
    Object.assign(frame.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }

  // Der Rahmen soll oberhalb des Schreibfelds zu sehen sein
  function keepVisible() {
    if (!target) return;
    const top = doc.top(target.index);
    const [x0, y0] = view.toScreen(target.x, target.y + top);
    const [x1, y1] = view.toScreen(target.x + target.w, target.y + target.h + top);
    const free = pad.offsetTop - 12; // bis hierher ist das Blatt nicht verdeckt
    let dy = 0;
    if (y0 < 12 || y1 > free) dy = Math.max(12, free * 0.4) - y0;
    let dx = 0;
    if (x0 < 8) dx = 8 - x0;
    else if (x1 > view.width - 8) dx = view.width - 8 - x1;
    if (dx || dy) {
      app.panBy(dx, dy);
      afterViewChange();
    }
  }

  // ---------- Öffnen / Schließen ----------
  async function open() {
    if (target) return pick();
    beforeOpen?.();
    opening = true;
    onChange?.(true);
    const chosen = await choose();
    opening = false;
    if (!chosen) return close();
  }

  // Stelle wählen: antippen oder Rahmen ziehen (mit areapick.js)
  async function choose() {
    frame.hidden = true;
    picking = true;
    const result = await areaPick.start({
      title: 'Schreibfeld',
      hint: 'Tippe mit dem Stift auf die Stelle, an die du schreiben willst – oder zieh einen Rahmen um die Zeile',
      icon: ICON.pad,
      either: true,
    });
    picking = false;
    if (!result) {
      if (target) place();
      return false;
    }
    pad.hidden = false; // erst jetzt zeigen (vorher hätte es nur leer im Weg gelegen)
    if (result.rect) {
      const r = result.rect;
      const h = Math.max(24, Math.min(260, r.maxY - r.minY));
      // gezogener Rahmen: seine Höhe bestimmt die Größe
      zoom = h / frameHeight(result.index) * zoom;
      placeAt(result.index, r.minX, r.maxY - h * 0.22, { snap: Boolean(lineInfo(result.index)) });
    } else {
      placeAt(result.index, result.point[0] - 8, result.point[1]);
    }
    return true;
  }

  async function pick() {
    await choose();
  }

  function close() {
    clearTimeout(advanceTimer);
    if (picking) areaPick.cancel();
    opening = false;
    target = null;
    pad.hidden = true;
    frame.hidden = true;
    padRenderer.setOverlay(null);
    onChange?.(false);
  }

  function resize(f) {
    if (!target) return;
    const cx = target.x;
    const baseline = target.y + target.h * 0.74;
    zoom = Math.max(0.4, Math.min(3, zoom * f));
    const h = frameHeight(target.index);
    target.h = h;
    target.y = Math.max(0, Math.min(PAGE_HEIGHT - h, baseline - h * 0.74));
    target.x = cx;
    update();
  }

  pad.querySelector('.zp-bar').addEventListener('click', (e) => {
    const act = e.target.closest('[data-zp]')?.dataset.zp;
    if (!act || !target && act !== 'close' && act !== 'pick') return;
    if (act === 'close') close();
    else if (act === 'pick') pick();
    else if (act === 'left') moveBy(-target.w * STEP);
    else if (act === 'right') moveBy(target.w * STEP);
    else if (act === 'line') newLine();
    else if (act === 'smaller') resize(1 / 1.2);
    else if (act === 'bigger') resize(1.2);
  });

  // Rahmen am Griff verschieben (Stift oder Finger)
  let drag = null;
  grip.addEventListener('pointerdown', (e) => {
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, tx: target.x, ty: target.y };
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    target.x = Math.max(0, Math.min(PAGE_WIDTH - target.w, drag.tx + (e.clientX - drag.x) / view.scale));
    target.y = Math.max(0, Math.min(PAGE_HEIGHT - target.h, drag.ty + (e.clientY - drag.y) / view.scale));
    target.lineX = target.x;
    layout();
    place();
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    // auf die nächste Linie einrasten
    placeAt(target.index, target.x, target.y + target.h * 0.6);
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);

  return {
    open,
    close,
    toggle: () => (target || opening ? close() : open()),
    place,
    resize: () => target && update(),
    get active() {
      return Boolean(target) || opening;
    },
  };
}
