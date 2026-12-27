// pcfolder.js – am PC: alle Notizen als Text und Seitenbilder in einen Ordner schreiben
//
// Gedacht für andere Programme auf dem PC (z. B. Robins Agent Jarvis), die Dateien lesen können.
// Der Browser darf nur in den Ordner schreiben, den du selbst auswählst (File System Access,
// gibt es in Chrome und Edge am PC). Geschrieben wird nur, was sich geändert hat, und gelöscht
// wird nur, was die App selbst dort angelegt hat.

import * as store from './store.js';
import { kvGet, kvSet, kvDel } from './syncdb.js';
import { gitSha } from './github.js';
import { readableNotes, noteMarkdown, overviewMarkdown, readmeMarkdown } from './notetext.js';
import { renderPage } from './export.js';
import { canvasBlob } from './media.js';

const IMAGE_SCALE = 1.1; // 1100 × 1555 Pixel pro Seite: gut lesbar, trotzdem klein

export const folderSupported = () => 'showDirectoryPicker' in window;
export const folderStatus = { phase: 'off', name: '', text: '', last: 0, count: 0 }; // off | idle | busy | ask | error
const listeners = new Set();
export function onFolderStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch) {
  Object.assign(folderStatus, patch);
  for (const fn of listeners) fn(folderStatus);
}

let handle = null;
let timer = 0;
let running = null;
let again = false;

export async function setupFolder() {
  if (!folderSupported()) return;
  handle = (await kvGet('folder')) || null;
  store.onStoreChange(() => scheduleFolder(8000));
  if (!handle) return;
  const ok = (await handle.queryPermission({ mode: 'readwrite' })) === 'granted';
  set({ phase: ok ? 'idle' : 'ask', name: handle.name });
  if (ok) scheduleFolder(4000);
}

// Ordner auswählen (geht nur nach einem Klick)
export async function pickFolder() {
  let root;
  try {
    root = await window.showDirectoryPicker({ id: 'federleicht', mode: 'readwrite', startIn: 'documents' });
  } catch (err) {
    if (err.name === 'AbortError') return false;
    throw err;
  }
  // Immer ein eigener Unterordner, damit nichts zwischen deine Dateien gerät
  handle = root.name === 'Federleicht' ? root : await root.getDirectoryHandle('Federleicht', { create: true });
  await kvSet('folder', handle);
  await kvDel('folderState');
  set({ phase: 'idle', name: root === handle ? root.name : `${root.name} / Federleicht` });
  await writeFolder();
  return true;
}

// Nach einem Neustart fragt der Browser manchmal nochmal
export async function allowFolder() {
  if (!handle || (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') return false;
  set({ phase: 'idle' });
  await writeFolder();
  return true;
}

export async function forgetFolder() {
  clearTimeout(timer);
  handle = null;
  await kvDel('folder');
  await kvDel('folderState');
  set({ phase: 'off', name: '', text: '' });
}

export function scheduleFolder(ms) {
  if (!handle || folderStatus.phase === 'ask') return;
  clearTimeout(timer);
  timer = setTimeout(writeFolder, ms);
}

export function writeFolder() {
  if (running) {
    again = true;
    return running;
  }
  running = run()
    .catch(async (err) => {
      if (!handle) return;
      const ok = (await handle.queryPermission({ mode: 'readwrite' }).catch(() => '')) === 'granted';
      if (ok) console.error('Ordner schreiben', err);
      set({ phase: ok ? 'error' : 'ask', text: '' });
    })
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        scheduleFolder(1000);
      }
    });
  return running;
}

async function run() {
  if (!handle) return;
  const root = handle;
  // Nur ein Fenster zur Zeit
  await navigator.locks.request('federleicht-folder', async () => {
    set({ phase: 'busy', text: '' });
    const [notes, folders] = await Promise.all([store.getAllNotes(), store.getAllFolders()]);
    const list = readableNotes(notes, folders);
    // Was liegt schon dort? { notes: { id: { md, updated, path, pages } }, files: { pfad: sha } }
    const old = (await kvGet('folderState')) || { notes: {}, files: {} };
    const next = { notes: {}, files: {} };
    const wantDirs = new Set();
    let n = 0;
    for (const x of list) {
      n++;
      const { note, dir, name } = x;
      const path = [...dir, name].join('/');
      const images = (i) => `${name}/Seite ${i + 1}.jpg`;
      const md = await gitSha(noteMarkdown(x, images));
      const before = old.notes[note.id];
      const entry = { md, updated: note.updated, path, pages: note.pageIds?.length || 0 };
      const moved = before && before.path !== path;
      wantDirs.add(path);
      if (!before || moved || before.updated !== note.updated) {
        set({ text: `Notiz ${n} von ${list.length}` });
        const pages = (await store.getPages(note.pageIds || [])).map(store.unpackPage);
        for (let i = 0; i < pages.length; i++) {
          const canvas = await renderPage(pages[i], IMAGE_SCALE);
          const blob = await canvasBlob(canvas, 'image/jpeg', 0.85);
          canvas.width = canvas.height = 0;
          await write(root, [...dir, name, `Seite ${i + 1}.jpg`], blob);
          await new Promise((r) => setTimeout(r, 0)); // die App soll bedienbar bleiben
        }
        if (!moved) for (let i = pages.length; i < (before?.pages || 0); i++) await remove(root, [...dir, name, `Seite ${i + 1}.jpg`]);
      }
      if (!before || moved || before.md !== md) await write(root, [...dir, `${name}.md`], noteMarkdown(x, images));
      next.notes[note.id] = entry;
      // Zwischenstand merken: Wird das Fenster geschlossen, geht es beim nächsten Mal hier weiter
      if (!before || moved || before.updated !== note.updated) await kvSet('folderState', { ...old, notes: { ...old.notes, ...next.notes }, stale: [...(old.stale || []), ...(moved ? [before] : [])] });
    }
    // Umbenannte, verschobene, gelöschte und gesperrte Notizen: alte Dateien weg
    const goneEntries = [
      ...(old.stale || []),
      ...Object.entries(old.notes).filter(([id, e]) => next.notes[id]?.path !== e.path).map(([, e]) => e),
    ];
    for (const e of goneEntries) {
      if (wantDirs.has(e.path)) continue; // dort liegt jetzt eine andere Notiz
      const parts = e.path.split('/');
      for (let i = 0; i < e.pages; i++) await remove(root, [...parts, `Seite ${i + 1}.jpg`]);
      await remove(root, [...parts.slice(0, -1), `${parts.at(-1)}.md`]);
      for (let k = parts.length; k > 0; k--) await remove(root, parts.slice(0, k)); // nur leere Ordner lassen sich so löschen
    }
    for (const [name, text] of [['LIESMICH.md', readmeMarkdown(true)], ['00 Übersicht.md', overviewMarkdown(list)]]) {
      next.files[name] = await gitSha(text);
      if (old.files[name] !== next.files[name]) await write(root, [name], text);
    }
    await kvSet('folderState', next);
    set({ phase: 'idle', text: '', last: Date.now(), count: list.length });
  });
}

async function dirOf(root, parts, create) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}
async function write(root, parts, data) {
  const dir = await dirOf(root, parts.slice(0, -1), true);
  const out = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
  await out.write(data);
  await out.close();
}
async function remove(root, parts) {
  try {
    await (await dirOf(root, parts.slice(0, -1), false)).removeEntry(parts.at(-1));
  } catch (err) {
    // schon weg oder nicht leer: in Ordnung. Fehlt die Erlaubnis, muss es oben ankommen.
    if (err.name === 'NotAllowedError') throw err;
  }
}
