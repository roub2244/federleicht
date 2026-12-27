// sync.js – Abgleich zwischen Tablet und PC über ein privates GitHub-Repo (siehe github.js)
//
// Die Grundidee heißt "Drei-Wege-Vergleich". Für jede Datei kennen wir drei Fingerabdrücke:
//   hier    so sieht sie auf diesem Gerät aus
//   dort    so liegt sie im Repo
//   zuletzt so war sie beim letzten Abgleich (merken wir uns in state.base)
// Nur "hier" ist neu  -> hochladen.   Nur "dort" ist neu -> herunterladen.
// Beides ist neu      -> zusammenführen. Wurde dieselbe Seite auf beiden Geräten beschrieben,
//                        bleibt deine Fassung als Kopie erhalten – es geht nie etwas verloren.
//
// Dateien im Repo:
//   daten/federleicht.json              Erkennungszeichen des Repos
//   daten/ordner/<id>.json              ein Ordner
//   daten/notizen/<id>.json             Titel, Ordner, Seitenliste … einer Notiz
//   daten/seiten/<notiz>/<seite>.json   Striche einer Seite
//   daten/dateien/<id>.json             Bild, PDF oder Aufnahme (ändert sich nie)
//   daten/text/<id>.json                gelesene Handschrift (für Suche und Jarvis)
//   daten/extras/<name>.json            Stundenplan, PIN (nur als Hash)
//   Notizen/<Ordner>/<Titel>.md         alles nochmal als lesbarer Text
//
// Offline passiert einfach nichts; sobald wieder Internet da ist, wird nachgeholt.

import * as store from './store.js';
import * as tt from './timetable.js';
import { isNoteLocked } from './lock.js';
import { githubRemote, gitSha, SyncError } from './github.js';
import { kvGet, kvSet, kvDel } from './syncdb.js';
import { readableNotes, noteMarkdown, overviewMarkdown, readmeMarkdown } from './notetext.js';

const CFG_KEY = 'federleicht.sync';
const MARKER = 'daten/federleicht.json';
const EXTRAS = { stundenplan: 'federleicht.timetable', pin: 'federleicht.pin' };
const MAX_FILE = 30e6;            // größere Dateien (lange Aufnahmen) bleiben auf dem Gerät
const COMMIT_BYTES = 15e6;        // viel auf einmal in mehreren Schritten ablegen
const EVERY = 60 * 1000;          // so oft nachschauen, ob es Neues gibt
const WAIT_HOME = 5 * 1000;       // nach einer Änderung auf dem Startbildschirm
const WAIT_NOTE = 2 * 60 * 1000;  // beim Schreiben nur alle zwei Minuten (und beim Verlassen)

const P = {
  note: (id) => `daten/notizen/${id}.json`,
  pages: (id) => `daten/seiten/${id}/`,
  page: (id, pid) => `daten/seiten/${id}/${pid}.json`,
  folder: (id) => `daten/ordner/${id}.json`,
  file: (id) => `daten/dateien/${id}.json`,
  text: (id) => `daten/text/${id}.json`,
  extra: (name) => `daten/extras/${name}.json`,
};

// ---------- Einstellungen ----------
function readCfg() {
  try {
    return JSON.parse(localStorage.getItem(CFG_KEY));
  } catch {
    return null;
  }
}
export const syncConfig = readCfg;
export const isConnected = () => Boolean(readCfg()?.token);

// ---------- Status (für Startbildschirm und Fenster) ----------
export const status = { phase: isConnected() ? 'idle' : 'off', text: '', last: readCfg()?.last || 0, error: null, tooBig: 0 };
const statusListeners = new Set();
export function onSyncStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
function setStatus(patch) {
  Object.assign(status, patch);
  for (const fn of statusListeners) fn(status);
}

// ---------- Kleine Helfer ----------
// JSON mit sortierten Schlüsseln: gleicher Inhalt = gleicher Text = gleicher Fingerabdruck
const sorted = (v) =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
const stable = (v) => JSON.stringify(sorted(v));
const same = (a, b) => stable(a ?? null) === stable(b ?? null);

// Was nur dieses Gerät angeht (Vorschaubilder) oder eine eigene Datei hat (Text), kommt nicht mit
const metaOf = ({ thumbLight, thumbDark, thumbAt, thumbStale, index, fresh, ...n }) => n;
const metaText = (n) => stable(metaOf(n));
const pageText = (p) => JSON.stringify(store.pageToJson(p));
const LOCAL_KEYS = ['thumbLight', 'thumbDark', 'thumbAt', 'index'];

// Notizen, die in einem anderen Fenster offen sind (main.js hält so lange eine Sperre)
const NOTE_LOCK = 'fl-note-';
async function openElsewhere(ownId) {
  const held = (await navigator.locks?.query())?.held || [];
  const count = new Map();
  for (const l of held) if (l.name.startsWith(NOTE_LOCK)) count.set(l.name.slice(NOTE_LOCK.length), (count.get(l.name.slice(NOTE_LOCK.length)) || 0) + 1);
  if (ownId && count.has(ownId)) count.set(ownId, count.get(ownId) - 1);
  return new Set([...count].filter(([, n]) => n > 0).map(([id]) => id));
}
export function holdNote(id) {
  let release = () => {};
  navigator.locks?.request(NOTE_LOCK + id, { mode: 'shared' }, () => new Promise((r) => (release = r))).catch(() => {});
  return () => release();
}

// ======================================================================
// Ein Durchgang
// ======================================================================
//
// app: openId()          Welche Notiz ist hier gerade offen?
//      canReplace(id)    Darf die offene Notiz ausgetauscht werden (nichts ungespeichert, Stift ruht)?
//      replaced(id)      Die offene Notiz wurde ausgetauscht -> neu laden (id weg -> Startbildschirm)
//      changed()         Es kam etwas Neues -> Startbildschirm neu malen

export async function syncOnce(remote, app, { allowDeletes = false, onProgress = () => {} } = {}) {
  let head = await remote.head();
  if (!head) {
    await remote.init(MARKER, JSON.stringify({ app: 'federleicht', id: store.uid() }));
    head = await remote.head();
    if (!head) throw new SyncError('server', 'Das neue Repo ist noch nicht bereit');
  }

  let state = (await kvGet('state')) || {};
  let files = state.head === head && state.files ? new Map(state.files) : await remote.files(head);

  // Ist das noch dasselbe Repo? Bei einem neuen oder geleerten Repo vergessen wir den alten Stand.
  // Sonst sähe es so aus, als hätte jemand alle Notizen gelöscht.
  const puts = new Map();
  if (!files.has(MARKER)) {
    const text = JSON.stringify({ app: 'federleicht', id: store.uid() });
    puts.set(MARKER, { text });
    state = { marker: await gitSha(text) };
  } else if (state.marker !== files.get(MARKER)) {
    state = { marker: files.get(MARKER) };
  }
  state.base ||= {};
  state.meta ||= {};
  const base = state.base;
  const dels = new Set();
  const own = app.openId();
  const elsewhere = await openElsewhere(own);
  const result = { pulled: 0, pushed: 0, copies: 0, skipped: 0, tooBig: 0 };
  let reopen = false;

  const remember = (path, sha) => {
    if (sha) base[path] = sha;
    else delete base[path];
  };
  const saveState = () => {
    state.head = head;
    state.files = [...files];
    return kvSet('state', state);
  };
  const readJson = async (path) => JSON.parse(await remote.read(files.get(path)));
  const idsIn = (prefix) => [...files.keys(), ...Object.keys(base)].filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length, -5));

  // ---------- Schutz vor versehentlichem Massenlöschen ----------
  let notes = (await store.getAllNotes()).filter((n) => !n.fresh);
  const localIds = new Set(notes.map((n) => n.id));
  const noteIds = new Set([...localIds, ...idsIn('daten/notizen/')]);
  const gone = [...noteIds].filter((id) => base[P.note(id)] && localIds.has(id) !== files.has(P.note(id))).length;
  if (gone > Math.max(5, localIds.size * 0.3) && !allowDeletes) {
    const err = new SyncError('deletes', `${gone} Notizen wurden auf einem Gerät endgültig gelöscht`);
    err.count = gone;
    throw err;
  }

  // ---------- Ordner ----------
  let folders = await store.getAllFolders();
  for (const id of new Set([...folders.map((f) => f.id), ...idsIn('daten/ordner/')])) {
    const path = P.folder(id);
    const f = folders.find((x) => x.id === id);
    const text = f ? stable(f) : null;
    const l = text && (await gitSha(text));
    const r = files.get(path);
    const b = base[path];
    if (l === (r || null)) remember(path, r);
    else if (l && (!r || r === b)) puts.set(path, { text });
    else if (!l && r === b) dels.add(path);
    else {
      if (r) await store.putFolder(await readJson(path));
      else await store.deleteFolder(id);
      remember(path, r);
      result.pulled++;
    }
    // Hier geändert, dort gelöscht: bleibt (l && !r oben). Dort geändert, hier gelöscht: kommt wieder.
    if (l && !r && b === l) {
      puts.delete(path);
      await store.deleteFolder(id);
      remember(path, null);
      result.pulled++;
    }
  }
  folders = await store.getAllFolders();

  // ---------- Bilder, PDFs, Aufnahmen holen, die hier fehlen ----------
  const haveFiles = new Set((await store.getBlobIds()).map(String));
  async function fetchFiles(ids) {
    for (const id of ids || []) {
      if (haveFiles.has(id) || !files.has(P.file(id))) continue;
      const d = await readJson(P.file(id));
      await store.putBlob(id, new Blob([store.base64ToBytes(d.data)], { type: d.type || '' }));
      haveFiles.add(id);
    }
  }

  // ---------- Notizen ----------
  const skip = new Set();
  const dropFiles = new Set();

  // Notiz mit allen geänderten Seiten zum Hochladen vormerken
  async function push(id) {
    const full = await store.getNoteWithPages(id);
    if (!full || full.note.fresh) return;
    const { note, pages } = full;
    const keep = new Set();
    for (const p of pages) {
      const path = P.page(id, p.id);
      keep.add(path);
      const text = pageText(p);
      const sha = await gitSha(text);
      if (files.get(path) === sha) remember(path, sha);
      else puts.set(path, { text });
    }
    for (const path of files.keys()) if (path.startsWith(P.pages(id)) && !keep.has(path)) dels.add(path);
    for (const bid of note.blobIds || []) {
      const path = P.file(bid);
      if (files.has(path) || puts.has(path)) continue;
      const blob = await store.getBlob(bid);
      if (!blob) continue;
      if (blob.size > MAX_FILE) {
        result.tooBig++;
        continue;
      }
      // erst beim Hochladen lesen, sonst liegen alle Bilder gleichzeitig im Speicher
      puts.set(path, { size: blob.size * 1.4, load: async () => JSON.stringify({ type: blob.type, data: store.bytesToBase64(new Uint8Array(await blob.arrayBuffer())) }) });
    }
    for (const bid of state.meta[id]?.blobIds || []) dropFiles.add(bid);
    puts.set(P.note(id), { text: metaText(note), meta: metaOf(note), id });
  }

  // Darf diese Notiz hier gerade überschrieben werden?
  const mayWrite = (id) => !elsewhere.has(id) && (id !== app.openId() || app.canReplace(id));

  // Notiz aus dem Repo übernehmen (nur Seiten holen, die sich geändert haben)
  async function pull(id, seenSha) {
    const path = P.note(id);
    const meta = await readJson(path);
    const local = await store.getNoteWithPages(id);
    const have = new Set(local?.pages.map((p) => p.id));
    const fresh = [];
    const shas = {};
    await parallel(meta.pageIds || [], async (pid) => {
      const pp = P.page(id, pid);
      const r = files.get(pp);
      if (!r) return;
      shas[pp] = r;
      if (!have.has(pid) || base[pp] !== r) fresh.push(store.pageFromJson(await readJson(pp)));
    });
    await fetchFiles(meta.blobIds);
    // Hat sich hier in der Zwischenzeit etwas getan? Dann beim nächsten Durchgang nochmal
    const now = await store.getNote(id);
    if ((now ? await gitSha(metaText(now)) : null) !== seenSha || !mayWrite(id)) return void skip.add(id);
    for (const k of LOCAL_KEYS) if (now?.[k] !== undefined) meta[k] = now[k];
    const removed = (now?.pageIds || []).filter((pid) => !meta.pageIds.includes(pid));
    await store.saveNote({ ...meta, thumbStale: true }, fresh, removed);
    for (const k of Object.keys(base)) if (k.startsWith(P.pages(id))) delete base[k];
    Object.assign(base, shas);
    remember(path, files.get(path));
    state.meta[id] = metaOf(meta);
    delete state.meta[id].thumbStale;
    result.pulled++;
    if (id === app.openId()) reopen = true;
  }

  // Auf beiden Geräten geändert
  async function merge(id, seenSha) {
    const path = P.note(id);
    const theirs = await readJson(path);
    const { note, pages } = await store.getNoteWithPages(id);
    const mine = metaOf(note);
    const old = state.meta[id] || {};
    const mineShas = new Map();
    for (const p of pages) mineShas.set(p.id, await gitSha(pageText(p)));

    // Dieselbe Seite auf beiden Seiten anders? Oder beide haben Seiten eingefügt/sortiert?
    let clash = !same(mine.pageIds, theirs.pageIds) && !same(mine.pageIds, old.pageIds) && !same(theirs.pageIds, old.pageIds);
    for (const pid of new Set([...mine.pageIds, ...theirs.pageIds])) {
      const l = mineShas.get(pid);
      const r = files.get(P.page(id, pid));
      const b = base[P.page(id, pid)];
      if (l !== r && l !== b && r !== b) clash = true;
    }
    if (!mayWrite(id)) return void skip.add(id);

    if (clash) {
      // Unsere Fassung als Kopie behalten, dann die andere übernehmen
      const copyId = store.uid();
      const ids = new Map(pages.map((p) => [p.id, store.uid()]));
      const d = new Date();
      const day = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
      const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      const copy = { ...note, id: copyId, title: `${note.title || 'Notiz'} (Kopie vom ${day}, ${time})`, pageIds: note.pageIds.filter((p) => ids.has(p)).map((p) => ids.get(p)) };
      if (note.homework) copy.homework = note.homework.map((h) => ({ ...h, pageId: ids.get(h.pageId) || h.pageId }));
      delete copy.index;
      await store.saveNote(copy, pages.map((p) => ({ ...p, id: ids.get(p.id), noteId: copyId })));
      result.copies++;
      await push(copyId);
      return pull(id, seenSha);
    }

    // Verschiedene Seiten oder nur Titel/Ordner: beides zusammen. Bei Gleichstand gewinnt das Neuere.
    const newer = (mine.updated || 0) >= (theirs.updated || 0) ? mine : theirs;
    const out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const v = same(mine[k], theirs[k]) || same(theirs[k], old[k]) ? mine[k] : same(mine[k], old[k]) ? theirs[k] : newer[k];
      if (v !== undefined) out[k] = v;
    }
    out.blobIds = [...new Set([...(mine.blobIds || []), ...(theirs.blobIds || [])])];
    out.pageCount = out.pageIds.length;
    out.updated = Math.max(mine.updated || 0, theirs.updated || 0);
    const fresh = [];
    for (const pid of out.pageIds) {
      const pp = P.page(id, pid);
      const r = files.get(pp);
      if (r && r !== mineShas.get(pid) && mineShas.get(pid) === base[pp]) fresh.push(store.pageFromJson(await readJson(pp)));
    }
    await fetchFiles(theirs.blobIds);
    const now = await store.getNote(id);
    if (!now || (await gitSha(metaText(now))) !== seenSha || !mayWrite(id)) return void skip.add(id);
    for (const k of LOCAL_KEYS) if (now[k] !== undefined) out[k] = now[k];
    await store.saveNote({ ...out, thumbStale: true }, fresh, now.pageIds.filter((p) => !out.pageIds.includes(p)));
    for (const k of Object.keys(base)) if (k.startsWith(P.pages(id))) delete base[k];
    for (const k of files.keys()) if (k.startsWith(P.pages(id))) base[k] = files.get(k);
    remember(path, files.get(path));
    state.meta[id] = theirs;
    result.pulled++;
    if (id === app.openId()) reopen = true;
    await push(id);
  }

  let step = 0;
  for (const id of noteIds) {
    step++;
    const path = P.note(id);
    const n = notes.find((x) => x.id === id);
    const l = n ? await gitSha(metaText(n)) : null;
    const r = files.get(path) || null;
    const b = base[path] || null;
    if (l === r) {
      if (r !== b) {
        remember(path, r);
        for (const k of files.keys()) if (k.startsWith(P.pages(id))) base[k] = files.get(k);
        state.meta[id] = metaOf(n);
      }
      if (n) await fetchFiles(n.blobIds);
    } else if (r === b) {
      if (l) await push(id);
      else {
        // hier endgültig gelöscht
        dels.add(path);
        for (const k of files.keys()) if (k.startsWith(P.pages(id)) || k === P.text(id)) dels.add(k);
        for (const bid of state.meta[id]?.blobIds || []) dropFiles.add(bid);
      }
    } else if (l === b || !l) {
      onProgress(`Hole Notizen … ${step} von ${noteIds.size}`);
      if (r) await pull(id, l);
      else if (mayWrite(id)) {
        // dort endgültig gelöscht
        await store.deleteNoteForever(n);
        for (const k of Object.keys(base)) if (k === path || k === P.text(id) || k.startsWith(P.pages(id))) delete base[k];
        delete state.meta[id];
        result.pulled++;
        if (id === app.openId()) reopen = true;
      } else skip.add(id);
      if (result.pulled % 10 === 9) await saveState(); // bricht es ab, geht es hier weiter
    } else if (r) await merge(id, l);
    else await push(id); // dort gelöscht, hier weitergeschrieben -> behalten
  }
  if (reopen) await app.replaced(own);

  // ---------- Gelesene Handschrift ----------
  notes = (await store.getAllNotes()).filter((n) => !n.fresh);
  for (const n of notes) {
    const path = P.text(n.id);
    const r = files.get(path);
    if (isNoteLocked(n, folders)) {
      if (r) dels.add(path);
      continue;
    }
    const text = n.index && !n.index.failed ? stable(n.index) : null;
    const l = text && (await gitSha(text));
    if (l && l === r) {
      remember(path, r);
      continue;
    }
    let take = r && r !== base[path];
    let ix = null;
    if (take) {
      ix = await readJson(path);
      if (l && l !== base[path] && (n.index.at || 0) >= (ix.at || 0)) take = false; // unsere ist neuer
    }
    if (take) {
      if (n.id === app.openId() || elsewhere.has(n.id)) continue;
      const latest = await store.getNote(n.id);
      if (!latest) continue;
      await store.putNote({ ...latest, index: ix });
      n.index = ix;
      remember(path, r);
      result.texts = true;
    } else if (l && l !== base[path]) puts.set(path, { text });
    else if (l && !r) puts.set(path, { text });
  }

  // ---------- Stundenplan und PIN ----------
  for (const [name, key] of Object.entries(EXTRAS)) {
    const path = P.extra(name);
    const text = localStorage.getItem(key);
    const l = text ? await gitSha(text) : null;
    const r = files.get(path) || null;
    if (l === r) remember(path, r);
    else if (l && (!r || r === base[path])) puts.set(path, { text });
    else if (r) {
      localStorage.setItem(key, await remote.read(r));
      remember(path, r);
      if (name === 'stundenplan') tt.reload();
      result.pulled++;
    }
  }

  // ---------- Lesbare Texte ----------
  if (!skip.size) {
    const want = new Map([['LIESMICH.md', readmeMarkdown(false)]]);
    const list = readableNotes(notes, folders);
    want.set('Notizen/00 Übersicht.md', overviewMarkdown(list));
    for (const x of list) want.set(['Notizen', ...x.dir, `${x.name}.md`].join('/'), noteMarkdown(x));
    for (const [path, text] of want) if (files.get(path) !== (await gitSha(text))) puts.set(path, { text });
    for (const path of files.keys()) if (path.startsWith('Notizen/') && !want.has(path)) dels.add(path);
  }

  // Bilder/PDFs, die keine Notiz mehr braucht
  const needed = new Set(notes.flatMap((n) => n.blobIds || []));
  if (!skip.size) for (const bid of dropFiles) if (!needed.has(bid) && files.has(P.file(bid))) dels.add(P.file(bid));

  await saveState();

  // ---------- Hochladen ----------
  // Reihenfolge: erst Dateien und Seiten, dann die Notizen, die darauf zeigen.
  // Bricht es mittendrin ab, sieht das andere Gerät nie eine Notiz ohne ihre Seiten.
  const rank = (p) => (p.startsWith('daten/dateien/') ? 0 : p.startsWith('daten/seiten/') ? 1 : p.startsWith('daten/') ? 2 : 3);
  const queue = [...puts].sort((a, b) => rank(a[0]) - rank(b[0]));
  const toDelete = [...dels].filter((p) => files.has(p) && !puts.has(p));
  let done = 0;
  while (queue.length || toDelete.length) {
    const part = [];
    let size = 0;
    while (queue.length && (size < COMMIT_BYTES || !part.length)) {
      const [path, x] = queue.shift();
      const text = x.text ?? (await x.load());
      size += text.length;
      part.push({ path, text, x });
    }
    const last = !queue.length;
    const gonePaths = last ? toDelete.splice(0) : [];
    onProgress(`Lade hoch … ${done + part.length} von ${puts.size}`);
    head = await remote.commit(head, part, gonePaths, `Federleicht: ${part.length + gonePaths.length} Dateien`);
    for (const { path, text, x } of part) {
      const sha = await gitSha(text);
      files.set(path, sha);
      if (path.startsWith('daten/') && path !== MARKER) base[path] = sha;
      if (x.meta) state.meta[x.id] = x.meta;
    }
    for (const path of gonePaths) {
      files.delete(path);
      delete base[path];
      if (path.startsWith('daten/notizen/')) delete state.meta[path.slice(14, -5)];
    }
    done += part.length;
    result.pushed += part.length + gonePaths.length;
    await saveState();
  }

  result.skipped = skip.size;
  return result;
}

// Mehrere Downloads gleichzeitig (höchstens 6)
async function parallel(list, fn) {
  const todo = [...list];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (todo.length) await fn(todo.shift());
    })
  );
}

// ======================================================================
// Wann abgeglichen wird
// ======================================================================
let app = null;
let remote = null;
let timer = 0;
let dueAt = Infinity;
let busy = null;
let applying = false;
let pausedUntil = 0;

export function setupSync(api) {
  app = api;
  store.onStoreChange(() => !applying && schedule(app.openId() ? WAIT_NOTE : WAIT_HOME));
  tt.onChange(() => !applying && schedule(WAIT_HOME));
  window.addEventListener('online', () => schedule(1000));
  document.addEventListener('visibilitychange', () => schedule(document.visibilityState === 'visible' ? 500 : 400));
  // Am PC auch im Hintergrund nachschauen, damit der Ordner für Jarvis aktuell bleibt. Am Tablet spart das Akku.
  const always = !/Android/i.test(navigator.userAgent);
  setInterval(() => (always || document.visibilityState === 'visible') && schedule(0), EVERY);
  schedule(2500);
}

// In ms Millisekunden abgleichen (ein früherer Termin gewinnt)
export function schedule(ms) {
  if (!isConnected() || !app) return;
  const at = Math.max(Date.now() + ms, pausedUntil);
  if (at >= dueAt) return;
  dueAt = at;
  clearTimeout(timer);
  timer = setTimeout(() => {
    dueAt = Infinity;
    syncNow().catch(() => {});
  }, at - Date.now());
}

export function syncNow(options = {}) {
  if (!isConnected()) return Promise.resolve(null);
  busy ||= runSync(options).finally(() => (busy = null));
  return busy;
}

async function runSync(options) {
  const cfg = readCfg();
  remote ||= githubRemote(cfg);
  setStatus({ phase: 'busy', text: '', error: null });
  // Nur ein Fenster zur Zeit (Splitscreen, zwei Tabs)
  const guard = (fn) => (navigator.locks ? navigator.locks.request('federleicht-sync', fn) : fn());
  try {
    const res = await guard(async () => {
      for (let attempt = 0; ; attempt++) {
        applying = true;
        try {
          return await syncOnce(remote, app, { ...options, onProgress: (text) => setStatus({ text }) });
        } catch (err) {
          if (err.code !== 'moved' || attempt >= 3) throw err;
        } finally {
          applying = false;
        }
      }
    });
    const last = Date.now();
    if (isConnected()) localStorage.setItem(CFG_KEY, JSON.stringify({ ...readCfg(), last }));
    setStatus({ phase: 'idle', text: '', last, tooBig: res.tooBig });
    if (res.pulled || res.copies || res.texts) app.changed(res);
    if (res.skipped) schedule(20000);
    return res;
  } catch (err) {
    if (err.code === 'limit') pausedUntil = Date.now() + err.wait;
    if (!err.code) console.error('Abgleich', err);
    setStatus({ phase: err.code === 'offline' ? 'offline' : 'error', text: '', error: { code: err.code || 'other', message: err.code ? err.message : 'Der Abgleich hat nicht geklappt', count: err.count } });
    throw err;
  }
}

export async function connect({ repo, token }) {
  const clean = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/(\.git)?\/*$/i, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(clean)) throw new SyncError('missing', 'Der Repo-Name sieht so aus: deinname/federleicht-notizen');
  const next = githubRemote({ repo: clean, token: token.trim() });
  await next.open();
  if (readCfg()?.repo !== clean) await kvDel('state');
  localStorage.setItem(CFG_KEY, JSON.stringify({ repo: clean, token: token.trim(), last: 0 }));
  remote = next;
  pausedUntil = 0;
  setStatus({ phase: 'idle', error: null, last: 0 });
}

export async function disconnect() {
  localStorage.removeItem(CFG_KEY);
  remote = null;
  clearTimeout(timer);
  dueAt = Infinity;
  await kvDel('state');
  setStatus({ phase: 'off', text: '', error: null, last: 0 });
}
