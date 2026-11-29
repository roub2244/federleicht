// homework.js – Marker „Für zuhause“
//
// Im Unterricht schnell eine Stelle für später markieren: In der Notiz „Für zuhause markieren“
// wählen (oder den !-Knopf in der Leiste) und mit dem Stift einen Rahmen um die Stelle ziehen.
// Die App liest den Text im Rahmen (Handschrift-Erkennung, offline) als Vorschlag für die Notiz,
// und malt einen Rahmen mit Fähnchen „! Zuhause“ an die Stelle.
// Keine Fächer, keine Abgabetermine (Hausaufgaben laufen über EduPage).
//
// Wiederfinden: in der Notiz über „Inhalt“ → Reiter „Für zuhause“, auf der Startseite über
// „Für zuhause“ in der Seitenleiste; Notizen mit offenen Markierungen tragen dort ein „!“.
// Fähnchen antippen = erledigt / bearbeiten / entfernen.
//
// Gespeichert wird in der Notiz selbst (Feldname noch aus Zeiten des Hausaufgaben-Markers):
//   note.homework = [{ id, pageId, box: [x0, y0, x1, y1], text, done, created, doneAt }]

import { openDialog, esc } from './dialog.js';
import { uid } from './store.js';

export const HW_ICON =
  '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.3v.2"/></svg>';
export const HW_COLOR = '#f76707';
const DONE_COLOR = '#2b8a3e';

// ---------- Datum ----------
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseDay(key) {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

// Wie viele Tage bis zum Abgabetag? (negativ = überfällig)
export function daysUntil(key, now = new Date()) {
  const d = parseDay(key);
  if (!d) return Infinity;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d - today) / 86400000);
}

// "heute", "morgen", "Mo 30.11." …
export function dueLabel(key, { long = false } = {}) {
  const d = parseDay(key);
  if (!d) return 'ohne Datum';
  const n = daysUntil(key);
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  if (n === -1) return 'gestern';
  const short = `${WEEKDAY[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
  if (n < 0) return long ? `seit ${short}` : short;
  return short;
}

// Nächster Schultag (Mo–Fr) nach "from"
export function nextSchoolDay(from = new Date()) {
  let d = addDays(from, 1);
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1);
  return d;
}

// ---------- Daten ----------
export function createHomework({ pageId, box, text }) {
  return { id: uid(), pageId, box: box.map((v) => Math.round(v * 10) / 10), text: text || '', done: false, created: Date.now() };
}

// Offene (nicht erledigte) Markierungen einer Notiz
export const openMarks = (note) => (Array.isArray(note?.homework) ? note.homework.filter((h) => !h.done).length : 0);

// Alle Hausaufgaben aus allen Notizen (für die Startseite), mit Notiz dazu
export function collectHomework(notes) {
  const out = [];
  for (const note of notes) {
    if (note.deletedAt || !Array.isArray(note.homework)) continue;
    for (const hw of note.homework) out.push({ hw, note });
  }
  return out;
}

// ---------- Fenster: Markierung bearbeiten ----------
// Antwort: { text } | { remove: true } | null (abgebrochen)
export function editHomework({ text = '', isNew = true }) {
  return openDialog({
    enter: false,
    html: `
      <div class="dlg-title">${isNew ? 'Für zuhause markiert' : 'Für zuhause'}</div>
      <textarea class="dlg-input hw-text" rows="3" maxlength="300" placeholder="Notiz dazu (optional), z. B. „nochmal nachlesen“">${esc(text)}</textarea>
      <div class="dlg-btns">
        ${isNew ? '' : '<button class="dlg-btn danger-text" data-act="remove">Entfernen</button>'}
        <button class="dlg-btn" data-dlg="cancel">Abbrechen</button>
        <button class="dlg-btn primary" data-dlg="ok">${isNew ? 'Markieren' : 'Speichern'}</button>
      </div>`,
    onReady(card, close) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-act=remove]')) close({ remove: true });
      });
      setTimeout(() => card.querySelector('textarea').focus(), 60);
    },
    result(card) {
      return { text: card.querySelector('textarea').value.trim() };
    },
  });
}

// ---------- Auf der Seite malen ----------
// Rahmen um die Stelle + Fähnchen oben rechts: "! Zuhause" (erledigt: grün mit Haken)
// ctx ist schon auf die Seite eingestellt (Seiten-Einheiten), k = echte Pixel pro Seiten-Einheit
export function drawHomework(ctx, list, pageId, k) {
  for (const hw of list) {
    if (hw.pageId !== pageId) continue;
    const [x0, y0, x1, y1] = hw.box;
    const color = hw.done ? DONE_COLOR : HW_COLOR;
    const late = false;
    ctx.save();
    // Rahmen
    ctx.globalAlpha = hw.done ? 0.35 : 0.75;
    ctx.strokeStyle = late ? '#e03131' : color;
    ctx.lineWidth = 1.6 / Math.max(k, 0.3) + 0.6;
    ctx.setLineDash([6, 4]);
    roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 6);
    ctx.stroke();
    ctx.setLineDash([]);
    // leicht gefärbt
    ctx.globalAlpha = hw.done ? 0.04 : 0.07;
    ctx.fillStyle = color;
    ctx.fill();
    // Fähnchen
    const f = badgeRect(hw);
    ctx.globalAlpha = hw.done ? 0.7 : 1;
    ctx.fillStyle = late ? '#e03131' : color;
    roundRect(ctx, f.x, f.y, f.w, f.h, f.h / 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `600 ${f.h * 0.62}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText(hw), f.x + f.h * 0.45, f.y + f.h / 2 + 0.5);
    ctx.restore();
  }
}

function badgeText(hw) {
  return hw.done ? '✓ erledigt' : '! Zuhause';
}

// Wo liegt das Fähnchen? (Seiten-Einheiten) – oben rechts am Rahmen, ragt etwas heraus
export function badgeRect(hw) {
  const [, y0, x1] = hw.box;
  const h = 17;
  const w = 12 + badgeText(hw).length * h * 0.36;
  return { x: Math.max(0, x1 - w + 6), y: Math.max(0, y0 - h * 0.75), w, h };
}

// Liegt (x, y) (Seiten-Einheiten) auf einem Fähnchen? -> die Hausaufgabe
export function hitHomework(list, pageId, x, y) {
  for (const hw of list || []) {
    if (hw.pageId !== pageId) continue;
    const f = badgeRect(hw);
    if (x >= f.x - 4 && x <= f.x + f.w + 4 && y >= f.y - 4 && y <= f.y + f.h + 4) return hw;
  }
  return null;
}

// Bereich (Seiten-Einheiten), den eine Hausaufgabe samt Fähnchen bedeckt (zum Neumalen)
export function homeworkArea(hw) {
  const f = badgeRect(hw);
  const [x0, y0, x1, y1] = hw.box;
  return { minX: Math.min(x0, f.x) - 4, minY: Math.min(y0, f.y) - 4, maxX: Math.max(x1, f.x + f.w) + 4, maxY: y1 + 4 };
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
