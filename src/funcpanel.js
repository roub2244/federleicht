// funcpanel.js – Fenster „Funktion zeichnen“ (Teil der Mathe-Hilfe)
//
// Bis zu drei Funktionen f, g, h eintippen (oder aus der Handschrift übernehmen), Bereich wählen,
// Vorschau ansehen – „Aufs Blatt zeichnen“ und dann auf die Stelle tippen, wo der Ursprung hin soll.
// Das Koordinatensystem passt sich an die Kästchen des Papiers an (1 Einheit = 1, 2 oder 4 Kästchen).
// Darunter stehen die besonderen Punkte: Nullstellen, Hoch-/Tiefpunkte, Wendepunkte – gut zum
// Kontrollieren der Hausaufgaben.
//
// api: { place(spec) -> Promise<boolean>, penColor() }  (siehe main.js)

import { parseFunction, fnOf, analyze, autoRange, buildPlot, describe } from './plot.js';
import { esc } from './dialog.js';

const KEY = 'federleicht.plot';
export const PLOT_ICON =
  '<svg viewBox="0 0 24 24"><path d="M3.5 12h17M12 20.5v-17" stroke-width="1.4"/><path d="M4.5 19c2.5-9 4.5-11 7.5-7s5 2 7.5-8"/></svg>';
export const GRAPH_PEN_ICON =
  '<svg viewBox="0 0 24 24"><path d="M3 20.5h11M3 20.5v-11" stroke-width="1.4"/><path d="M4.5 17c1.8-5 3.5-6 5.2-3"/><path d="m14.6 9.4 4.7-4.7a1.6 1.6 0 0 1 2.3 2.3l-4.7 4.7-3.1.8z"/></svg>';
const ICON = {
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  draw: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>',
};
const NAMES = ['f', 'g', 'h'];
export const PLOT_COLORS = [
  { id: 'pen', name: 'Wie Stift' },
  { id: '#2f6bff', name: 'Blau' },
  { id: '#e5484d', name: 'Rot' },
  { id: '#1f9d55', name: 'Grün' },
  { id: '#f08c00', name: 'Orange' },
  { id: '#7048e8', name: 'Lila' },
];
const KEYS = [
  ['x²', '^2'],
  ['xⁿ', '^'],
  ['√', '√('],
  ['π', 'π'],
  ['e', 'e^('],
  ['sin', 'sin('],
  ['cos', 'cos('],
  ['ln', 'ln('],
  ['|x|', 'abs('],
  ['(', '('],
  [')', ')'],
];

const DEFAULTS = {
  fns: [{ src: 'x^2 - 4', color: 'pen' }],
  xmin: -5,
  xmax: 5,
  yauto: true,
  ymin: -5,
  ymax: 5,
  unit: 2, // Kästchen pro Einheit
  numbers: true,
  zeros: true,
  extrema: true,
  inflections: false,
  coords: false,
};

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.fns) && s.fns.length) return { ...DEFAULTS, ...s };
  } catch {
    /* nichts gespeichert */
  }
  return structuredClone(DEFAULTS);
}

export function setupFuncPanel(api) {
  let st = load();
  let panel = null;
  let focusIndex = 0;
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch {
      /* egal */
    }
  };

  // Aktueller Stand: Funktionen verstehen und durchrechnen
  function compute() {
    const fns = st.fns.map((d, i) => {
      try {
        const p = parseFunction(d.src);
        const f = fnOf(p.tree);
        return { ok: true, f, name: p.name || NAMES[i], color: d.color, src: d.src };
      } catch (err) {
        return { ok: false, error: err.message, name: NAMES[i], src: d.src };
      }
    });
    const good = fns.filter((x) => x.ok && String(x.src).trim());
    let xmin = Number(st.xmin);
    let xmax = Number(st.xmax);
    if (!(xmax > xmin)) [xmin, xmax] = [-5, 5];
    for (const fn of good) fn.info = analyze(fn.f, xmin, xmax);
    let { ymin, ymax } = st;
    if (st.yauto || !(Number(ymax) > Number(ymin))) ({ ymin, ymax } = autoRange(good.map((x) => x.f), xmin, xmax, good.map((x) => x.info)));
    return { fns, good, xmin, xmax, ymin: Number(ymin), ymax: Number(ymax) };
  }

  // ---------- Öffnen / Schließen ----------
  function open(prefill) {
    if (prefill) {
      // Aus der Mathe-Hilfe: Term übernehmen (in die erste freie Zeile oder als f)
      const empty = st.fns.findIndex((d) => !d.src.trim());
      if (empty >= 0) st.fns[empty].src = prefill;
      else st.fns = [{ src: prefill, color: st.fns[0]?.color || 'pen' }];
      st.yauto = true;
      save();
    }
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'math-panel fp-panel';
      document.body.appendChild(panel);
      panel.addEventListener('click', onClick);
      panel.addEventListener('input', onInput);
      panel.addEventListener('change', onChange);
      panel.addEventListener('focusin', (e) => {
        const row = e.target.closest('[data-fn]');
        if (row) focusIndex = Number(row.dataset.fn);
      });
      // Tasten-Leiste: Fokus im Eingabefeld behalten
      panel.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.fp-key')) e.preventDefault();
      });
    }
    render();
  }

  function close() {
    panel?.remove();
    panel = null;
  }

  // ---------- Anzeigen ----------
  function render() {
    if (!panel) return;
    const active = document.activeElement;
    const caret = active?.selectionStart;
    const activeSel = panel.contains(active) ? active?.dataset?.input : null;
    const c = compute();
    const pen = api.penColor?.() || '#1d2433';
    const colorOf = (id) => (id === 'pen' ? pen : id);
    panel.innerHTML = `
      <div class="mh-head">
        <span class="mh-title">${PLOT_ICON}<b>Funktion zeichnen</b></span>
        <button class="head-btn" data-a="close" title="Schließen">${ICON.close}</button>
      </div>
      <div class="mh-scroll">
        <div class="fp-fns">
          ${st.fns
            .map((d, i) => {
              const r = c.fns[i];
              return `<div class="fp-fn" data-fn="${i}">
                <button class="fp-color" data-a="color" style="--c:${colorOf(d.color)}" title="Farbe"></button>
                <label class="fp-label" data-name="${i}"><i>${esc(r.name)}</i>(x) =</label>
                <input class="fp-input" data-input="${i}" value="${esc(d.src)}" placeholder="z. B. 0,5x^3 − 2x" autocomplete="off" autocapitalize="off" spellcheck="false" />
                ${st.fns.length > 1 ? `<button class="fp-del" data-a="del" title="Entfernen">${ICON.del}</button>` : ''}
              </div>
              <div class="fp-err" data-err="${i}">${!r.ok && d.src.trim() ? esc(r.error) : ''}</div>`;
            })
            .join('')}
          ${st.fns.length < 3 ? `<button class="fp-add" data-a="add">${ICON.plus}<span>Noch eine Funktion</span></button>` : ''}
        </div>
        <div class="fp-keys">${KEYS.map(([l, v]) => `<button class="fp-key" data-key="${esc(v)}">${esc(l)}</button>`).join('')}</div>
        <div class="fp-preview">${previewSVG(c, colorOf)}</div>
        <div class="fp-range">
          <span>x von</span><input class="fp-num" data-num="xmin" inputmode="decimal" value="${fmtIn(st.xmin)}" />
          <span>bis</span><input class="fp-num" data-num="xmax" inputmode="decimal" value="${fmtIn(st.xmax)}" />
        </div>
        <div class="fp-range">
          <span>y von</span><input class="fp-num" data-num="ymin" inputmode="decimal" value="${fmtIn(st.yauto ? c.ymin : st.ymin)}" ${st.yauto ? 'disabled' : ''} />
          <span>bis</span><input class="fp-num" data-num="ymax" inputmode="decimal" value="${fmtIn(st.yauto ? c.ymax : st.ymax)}" ${st.yauto ? 'disabled' : ''} />
          <label class="fp-auto"><input type="checkbox" data-opt="yauto" ${st.yauto ? 'checked' : ''} />automatisch</label>
        </div>
        <div class="fp-points">${pointsHTML(c)}</div>
        <details class="rp-settings mh-settings">
          <summary>Aussehen</summary>
          <div class="op-row op-seg-row"><span>1 Einheit =<small>Passt zu den Kästchen des Papiers</small></span><div class="op-seg">${[
            [1, '1 Kästchen'],
            [2, '2 Kästchen'],
            [4, '4 Kästchen'],
          ]
            .map(([v, l]) => `<button data-unit="${v}" class="${st.unit === v ? 'on' : ''}">${l}</button>`)
            .join('')}</div></div>
          ${sw('numbers', 'Zahlen an die Achsen')}
          <div class="tp-group">Markieren (×)</div>
          ${sw('zeros', 'Nullstellen')}
          ${sw('extrema', 'Hoch- und Tiefpunkte')}
          ${sw('inflections', 'Wendepunkte')}
          ${sw('coords', 'Koordinaten dazuschreiben', 'z. B. H(1|4)')}
        </details>
        <div class="mh-actions fp-actions">
          <button class="mh-btn primary" data-a="draw" ${c.good.length ? '' : 'disabled'}>${ICON.draw}<span>Aufs Blatt zeichnen</span></button>
        </div>
        <p class="op-note">Gerechnet wird auf dem Tablet – offline. Danach ist alles normale Schrift: mit dem Lasso verschiebbar, mit dem Radierer löschbar.</p>
      </div>`;
    if (activeSel != null) {
      const inp = panel.querySelector(`[data-input="${activeSel}"]`);
      if (inp) {
        inp.focus();
        if (caret != null) inp.setSelectionRange(caret, caret);
      }
    }
  }

  const sw = (key, label, hint) =>
    `<label class="switch-row op-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="switch" data-opt="${key}" ${st[key] ? 'checked' : ''} /></label>`;
  const fmtIn = (v) => String(v).replace('.', ',');

  function pointsHTML(c) {
    if (!c.good.length) return '';
    return c.good.map((fn) => `<div class="fp-pt"><b><i>${esc(fn.name)}</i>:</b> ${describe(fn.info).map(esc).join(' · ')}</div>`).join('');
  }

  function previewSVG(c, colorOf) {
    const W = 360;
    const H = 230;
    const pad = 16;
    const ux = (W - 2 * pad) / (c.xmax - c.xmin);
    const uy = (H - 2 * pad) / (c.ymax - c.ymin);
    const plot = buildPlot({
      fns: c.good.map((fn) => ({ ...fn, color: colorOf(fn.color) })),
      xmin: c.xmin,
      xmax: c.xmax,
      ymin: c.ymin,
      ymax: c.ymax,
      ux,
      uy,
      ox: pad - c.xmin * ux,
      oy: pad + c.ymax * uy,
      numbers: false,
      points: { zeros: st.zeros, extrema: st.extrema, inflections: st.inflections },
      coords: false,
      axisColor: 'currentColor',
      size: 1.4,
    });
    const lines = plot.lines
      .map((l) => `<polyline points="${l.pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" stroke="${l.color}" stroke-width="${l.role === 'graph' ? 2.2 : l.role === 'mark' ? 1.6 : 1.2}" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="${l.role === 'tick' ? 0.6 : 1}"/>`)
      .join('');
    const labels = plot.labels
      .filter((l) => l.text.length <= 2)
      .map((l) => `<text x="${l.x}" y="${l.y + 4}" fill="${l.color}" font-size="13" font-style="italic" text-anchor="${l.align === 'right' ? 'end' : l.align === 'center' ? 'middle' : 'start'}">${esc(l.text)}</text>`)
      .join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="fp-svg">${lines}${labels}</svg>`;
  }

  // ---------- Bedienung ----------
  function onInput(e) {
    // Nur Vorschau, Fehler und Punkte neu – die Eingabefelder bleiben (sonst stört es die Tastatur)
    const i = e.target.dataset.input;
    if (i != null) {
      st.fns[Number(i)].src = e.target.value;
      save();
      return refresh();
    }
    const num = e.target.dataset.num;
    if (num) {
      const v = parseFloat(e.target.value.replace(',', '.').replace('−', '-'));
      if (Number.isFinite(v)) {
        st[num] = v;
        save();
        refresh();
      }
    }
  }

  function refresh() {
    const c = compute();
    const pen = api.penColor?.() || '#1d2433';
    panel.querySelector('.fp-preview').innerHTML = previewSVG(c, (id) => (id === 'pen' ? pen : id));
    panel.querySelector('.fp-points').innerHTML = pointsHTML(c);
    c.fns.forEach((r, k) => {
      const err = panel.querySelector(`[data-err="${k}"]`);
      if (err) err.textContent = !r.ok && st.fns[k].src.trim() ? r.error : '';
      const name = panel.querySelector(`[data-name="${k}"] i`);
      if (name) name.textContent = r.name;
    });
    if (st.yauto) {
      panel.querySelector('[data-num="ymin"]').value = fmtIn(c.ymin);
      panel.querySelector('[data-num="ymax"]').value = fmtIn(c.ymax);
    }
    panel.querySelector('[data-a="draw"]').disabled = !c.good.length;
  }

  function onChange(e) {
    const opt = e.target.dataset.opt;
    if (!opt) return;
    st[opt] = e.target.checked;
    if (opt === 'yauto' && !st.yauto) {
      const c = compute();
      st.ymin = c.ymin;
      st.ymax = c.ymax;
    }
    save();
    render();
    if (['numbers', 'zeros', 'extrema', 'inflections', 'coords'].includes(opt)) panel?.querySelector('.mh-settings')?.setAttribute('open', '');
  }

  async function onClick(e) {
    const key = e.target.closest('.fp-key')?.dataset.key;
    if (key) {
      const inp = panel.querySelector(`[data-input="${focusIndex}"]`) || panel.querySelector('.fp-input');
      if (!inp) return;
      const a = inp.selectionStart ?? inp.value.length;
      const b = inp.selectionEnd ?? a;
      inp.value = inp.value.slice(0, a) + key + inp.value.slice(b);
      inp.focus();
      inp.setSelectionRange(a + key.length, a + key.length);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const unit = e.target.closest('[data-unit]')?.dataset.unit;
    if (unit) {
      st.unit = Number(unit);
      save();
      render();
      panel.querySelector('.mh-settings')?.setAttribute('open', '');
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    const i = Number(e.target.closest('[data-fn]')?.dataset.fn);
    if (a === 'close') return close();
    if (a === 'add') {
      const used = st.fns.map((d) => d.color);
      const color = PLOT_COLORS.map((x) => x.id).find((id) => !used.includes(id)) || 'pen';
      st.fns.push({ src: '', color });
      focusIndex = st.fns.length - 1;
      save();
      render();
      panel.querySelector(`[data-input="${focusIndex}"]`)?.focus();
      return;
    }
    if (a === 'del') {
      st.fns.splice(i, 1);
      save();
      return render();
    }
    if (a === 'color') {
      const ids = PLOT_COLORS.map((x) => x.id);
      st.fns[i].color = ids[(ids.indexOf(st.fns[i].color) + 1) % ids.length];
      save();
      return render();
    }
    if (a === 'draw') {
      const c = compute();
      if (!c.good.length) return;
      panel.hidden = true;
      const done = await api.place({
        fns: c.good,
        xmin: c.xmin,
        xmax: c.xmax,
        ymin: c.ymin,
        ymax: c.ymax,
        unit: st.unit,
        numbers: st.numbers,
        points: { zeros: st.zeros, extrema: st.extrema, inflections: st.inflections },
        coords: st.coords,
      });
      if (done) close();
      else if (panel) panel.hidden = false;
    }
  }

  return {
    open,
    close,
    get isOpen() {
      return Boolean(panel);
    },
  };
}
