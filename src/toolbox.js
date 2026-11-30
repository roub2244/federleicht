// toolbox.js – der Werkzeugkasten (⊞ am Ende der Werkzeuge, wie „Weitere Tools“ in Samsung Notes)
//
// Die Leiste zeigt nur das, was man dauernd braucht (Stift, Textmarker, Radierer, Lasso, Formen,
// Text). Alles andere steht hier – sortiert und mit Namen, damit man es auch findet:
//   Zeichnen · Mathe · Schreibhilfen · Einfügen
// Antippen = benutzen. Werkzeuge, die man aus dem Kasten nimmt, erscheinen von selbst hinten in
// der Leiste („zuletzt benutzt“, höchstens 2) – so ist das, was man gerade braucht, nur einen Tipp
// entfernt. Die Nadel heftet etwas fest in die Leiste (oder nimmt es wieder heraus).
//
// api: {
//   groups()            -> [{ title, items: [{ id, name, hint, icon, inBar, pinnable, on, run }] }]
//   pin(id, on)         -> fest in die Leiste / heraus
//   customize()         -> „Werkzeugleiste anpassen“ öffnen
//   closeOtherPopups()
// }

const ICON = {
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z"/><path d="M12 14v6"/></svg>',
  customize: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>',
};

export const TOOLBOX_ICON =
  '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><path d="M16.75 13.8v5.9M13.8 16.75h5.9"/></svg>';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function setupToolbox(api) {
  const button = document.getElementById('btn-toolbox');
  const popup = document.createElement('div');
  popup.className = 'popup toolbox-popup';
  popup.hidden = true;
  document.body.appendChild(popup);
  let runs = new Map();

  function render() {
    runs = new Map();
    const groups = api.groups().filter((g) => g.items.length);
    popup.innerHTML = `
      <div class="popup-head">
        <span class="popup-title">Werkzeugkasten</span>
        <button class="head-btn" data-close title="Schließen">${ICON.close}</button>
      </div>
      <div class="tbx-scroll">
        ${groups
          .map(
            (g) => `<div class="tbx-group">${esc(g.title)}</div>
          <div class="tbx-grid">${g.items
            .map((it) => {
              runs.set(it.id, it.run);
              return `<div class="tbx-tile${it.on ? ' on' : ''}${it.inBar ? ' in-bar' : ''}">
                <button class="tbx-main" data-run="${it.id}" title="${esc(it.hint || it.name)}">
                  <span class="tbx-icon">${it.icon}</span>
                  <span class="tbx-name">${esc(it.name)}</span>
                </button>
                ${it.pinnable ? `<button class="tbx-pin${it.inBar ? ' on' : ''}" data-pin="${it.id}" aria-label="${it.inBar ? 'Aus der Leiste nehmen' : 'In die Leiste heften'}" title="${it.inBar ? 'Steht fest in der Leiste – antippen zum Herausnehmen' : 'Fest in die Leiste heften'}">${ICON.pin}</button>` : ''}
              </div>`;
            })
            .join('')}</div>`
          )
          .join('')}
        <p class="tbx-note">Was du hier benutzt, steht danach hinten in der Leiste. Mit der Nadel heftest du es fest dazu.</p>
        <button class="mm-row tbx-customize" data-customize>${ICON.customize}<span>Werkzeugleiste anpassen<small>Reihenfolge ändern, Knöpfe hinzufügen oder entfernen</small></span></button>
      </div>`;
  }

  function open() {
    api.closeOtherPopups();
    render();
    popup.hidden = false;
    button.classList.add('tbx-open');
    place();
  }

  function place() {
    const b = button.getBoundingClientRect();
    const w = popup.offsetWidth;
    popup.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, b.left + b.width / 2 - w / 2))}px`;
    popup.style.top = `${b.bottom + 10}px`;
    popup.style.maxHeight = `${window.innerHeight - b.bottom - 24}px`;
  }

  function close() {
    if (popup.hidden) return;
    popup.hidden = true;
    popup.innerHTML = '';
    button.classList.remove('tbx-open');
  }

  button.addEventListener('click', () => (popup.hidden ? open() : close()));
  popup.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return close();
    if (e.target.closest('[data-customize]')) {
      close();
      return api.customize();
    }
    const pin = e.target.closest('[data-pin]')?.dataset.pin;
    if (pin) {
      const tile = e.target.closest('.tbx-tile');
      api.pin(pin, !tile.classList.contains('in-bar'));
      render();
      place();
      return;
    }
    const id = e.target.closest('[data-run]')?.dataset.run;
    if (!id) return;
    const run = runs.get(id);
    close();
    // Erst nach dem Schließen: das Werkzeug öffnet evtl. sein eigenes Menü
    if (run) setTimeout(run, 0);
  });

  // Daneben tippen schließt (auf der Seite wird dabei nichts gemalt)
  let swallowed = null;
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (popup.hidden || popup.contains(e.target) || button.contains(e.target)) return;
      close();
      if (e.target.id === 'canvas') {
        swallowed = e.pointerId;
        e.stopPropagation();
      }
    },
    { capture: true }
  );
  for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
    window.addEventListener(
      type,
      (e) => {
        if (e.pointerId !== swallowed) return;
        e.stopPropagation();
        if (type !== 'pointermove') swallowed = null;
      },
      { capture: true }
    );
  }

  return {
    open,
    close,
    get isOpen() {
      return !popup.hidden;
    },
  };
}
