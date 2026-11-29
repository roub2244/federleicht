// homework.js – Marker „Für zuhause“
//
// Im Unterricht schnell eine Stelle für später markieren: den !-Knopf in der Leiste (oder ⋮ →
// „Für zuhause markieren“) drücken, mit dem Stift auf die Stelle tippen und einen Namen geben.
// Dort steht dann ein oranges „!“ mit dem Namen daneben.
// Keine Fächer, keine Abgabetermine (Hausaufgaben laufen über EduPage).
//
// Wiederfinden: in der Notiz über „Inhalt“ → Reiter „Für zuhause“, auf der Startseite über
// „Für zuhause“ in der Seitenleiste; Notizen mit offenen Markierungen tragen dort ein „!“.
// „!“ antippen = erledigt / umbenennen / entfernen.
//
// Gespeichert wird in der Notiz selbst (Feldname noch aus Zeiten des Hausaufgaben-Markers):
//   note.homework = [{ id, pageId, at: [x, y], box: [x0, y0, x1, y1], text, done, created, doneAt }]
//   at = Spitze des „!“ (Seiten-Einheiten); box = Bereich des „!“ (für Sprung + Aufblinken).
//   Ältere Markierungen ohne „at“ waren Rahmen um eine Stelle – die werden weiter als Rahmen gemalt.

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
const r1 = (v) => Math.round(v * 10) / 10;
export function createHomework({ pageId, at, text }) {
  const hw = { id: uid(), pageId, at: [r1(at[0]), r1(at[1])], text: text || '', done: false, created: Date.now() };
  return withBox(hw);
}

// box passend zum „!“ samt Name setzen (nach Umbenennen neu aufrufen)
export function withBox(hw) {
  if (!Array.isArray(hw.at)) return hw;
  const f = badgeRect(hw);
  hw.box = [r1(f.x), r1(f.y), r1(f.x + f.w), r1(f.y + f.h)];
  return hw;
}

export const isPin = (hw) => Array.isArray(hw?.at);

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

// ---------- Fenster: Name geben ----------
// Antwort: { text } | { remove: true } | null (abgebrochen)
export function editHomework({ text = '', isNew = true }) {
  return openDialog({
    html: `
      <div class="dlg-title hw-dlg-title"><span class="hw-dlg-pin">!</span>${isNew ? 'Für zuhause markieren' : 'Markierung umbenennen'}</div>
      <input class="dlg-input hw-text" type="text" maxlength="80" enterkeyhint="done" autocomplete="off"
        placeholder="Name, z. B. „Vokabeln S. 34“" value="${esc(text)}" />
      <div class="dlg-btns">
        ${isNew ? '' : '<button class="dlg-btn danger-text" data-act="remove">Entfernen</button>'}
        <button class="dlg-btn" data-dlg="cancel">Abbrechen</button>
        <button class="dlg-btn primary" data-dlg="ok">${isNew ? 'Setzen' : 'Speichern'}</button>
      </div>`,
    onReady(card, close) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-act=remove]')) close({ remove: true });
      });
      setTimeout(() => {
        const input = card.querySelector('input');
        input.focus();
        input.select();
      }, 60);
    },
    result(card) {
      return { text: card.querySelector('input').value.trim() };
    },
  });
}

// ---------- Auf der Seite malen ----------
// Neue Markierung: oranger Kreis mit „!“, rechts daneben der Name (erledigt: grün mit Haken, blasser).
// Alte Markierung (ohne „at“): gestrichelter Rahmen + Fähnchen „! Zuhause“.
// ctx ist schon auf die Seite eingestellt (Seiten-Einheiten), k = echte Pixel pro Seiten-Einheit
const PIN = 22; // Höhe des „!“ (Seiten-Einheiten)
const MAX_NAME = 32;

export function drawHomework(ctx, list, pageId, k) {
  for (const hw of list) {
    if (hw.pageId !== pageId) continue;
    if (isPin(hw)) drawPin(ctx, hw);
    else drawFrame(ctx, hw, k);
  }
}

function drawPin(ctx, hw) {
  const color = hw.done ? DONE_COLOR : HW_COLOR;
  const f = badgeRect(hw);
  const r = f.h / 2;
  ctx.save();
  ctx.globalAlpha = hw.done ? 0.55 : 1;
  // leichter Schatten, damit das „!“ auch auf bunten Seiten auffällt
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = color;
  roundRect(ctx, f.x, f.y, f.w, f.h, r);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  // weißer Kreis mit „!“ (bzw. Haken)
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(f.x + r, f.y + r, r - 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${f.h * 0.62}px system-ui, sans-serif`;
  ctx.fillText(hw.done ? '✓' : '!', f.x + r, f.y + r + 0.5);
  // Name
  const name = pinName(hw);
  if (name) {
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.font = `600 ${f.h * 0.56}px system-ui, sans-serif`;
    ctx.fillText(name, f.x + f.h + 3, f.y + r + 0.5);
  }
  ctx.restore();
}

function drawFrame(ctx, hw, k) {
  const [x0, y0, x1, y1] = hw.box;
  const color = hw.done ? DONE_COLOR : HW_COLOR;
  ctx.save();
  ctx.globalAlpha = hw.done ? 0.35 : 0.75;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6 / Math.max(k, 0.3) + 0.6;
  ctx.setLineDash([6, 4]);
  roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 6);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = hw.done ? 0.04 : 0.07;
  ctx.fillStyle = color;
  ctx.fill();
  const f = badgeRect(hw);
  ctx.globalAlpha = hw.done ? 0.7 : 1;
  ctx.fillStyle = color;
  roundRect(ctx, f.x, f.y, f.w, f.h, f.h / 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${f.h * 0.62}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(hw.done ? '✓ erledigt' : '! Zuhause', f.x + f.h * 0.45, f.y + f.h / 2 + 0.5);
  ctx.restore();
}

// Name, wie er auf der Seite steht (zu lang -> gekürzt)
function pinName(hw) {
  const t = String(hw.text || '').replace(/\s+/g, ' ').trim();
  return t.length > MAX_NAME ? t.slice(0, MAX_NAME - 1).trimEnd() + '…' : t;
}

// Textbreite messen (ohne sichtbare Leinwand)
let measureCtx = null;
function textWidth(text, font) {
  try {
    measureCtx ||= document.createElement('canvas').getContext('2d');
    measureCtx.font = font;
    return measureCtx.measureText(text).width;
  } catch {
    return text.length * 0.55 * parseFloat(font.match(/(\d+(\.\d+)?)px/)?.[1] || 12);
  }
}

// Wo liegt das „!“ (bzw. Fähnchen)? (Seiten-Einheiten)
// Neu: der Kreis sitzt mittig auf der angetippten Stelle, der Name rechts daneben.
export function badgeRect(hw) {
  if (isPin(hw)) {
    const [x, y] = hw.at;
    const h = PIN;
    const name = pinName(hw);
    const w = name ? h + 3 + textWidth(name, `600 ${h * 0.56}px system-ui, sans-serif`) + h * 0.45 : h;
    return { x: Math.max(0, x - h / 2), y: Math.max(0, y - h / 2), w, h };
  }
  const [, y0, x1] = hw.box;
  const h = 17;
  const w = 12 + (hw.done ? 10 : 9) * h * 0.36;
  return { x: Math.max(0, x1 - w + 6), y: Math.max(0, y0 - h * 0.75), w, h };
}

// Liegt (x, y) (Seiten-Einheiten) auf einem „!“/Fähnchen? -> die Markierung
export function hitHomework(list, pageId, x, y) {
  for (const hw of [...(list || [])].reverse()) {
    if (hw.pageId !== pageId) continue;
    const f = badgeRect(hw);
    if (x >= f.x - 5 && x <= f.x + f.w + 5 && y >= f.y - 5 && y <= f.y + f.h + 5) return hw;
  }
  return null;
}

// Bereich (Seiten-Einheiten), den eine Markierung samt „!“ bedeckt (zum Neumalen, mit Schatten)
export function homeworkArea(hw) {
  const f = badgeRect(hw);
  if (isPin(hw)) return { minX: f.x - 8, minY: f.y - 8, maxX: f.x + f.w + 8, maxY: f.y + f.h + 10 };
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
