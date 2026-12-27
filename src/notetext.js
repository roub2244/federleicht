// notetext.js – aus einer Notiz eine Textdatei (Markdown) machen, die Menschen und KI-Agenten lesen können
//
// Der Text kommt aus dem Suchverzeichnis der Notiz (note.index, siehe searchindex.js):
// getippter Text genau, Handschrift so, wie die Texterkennung sie gelesen hat.

import { isNoteLocked } from './lock.js';

const stamp = (ms) => (ms ? new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : '');

// Erlaubter Datei- oder Ordnername (Windows mag manche Zeichen und Namen nicht)
export function safeName(s) {
  let n = String(s || '')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/^[. ]+|[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  return n || 'Ohne Titel';
}

function folderNames(folderId, folders) {
  const names = [];
  const seen = new Set();
  let id = folderId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const f = folders.find((x) => x.id === id);
    if (!f) break;
    names.unshift(safeName(f.name));
    id = f.parentId;
  }
  return names;
}

// Welche Notizen sind lesbar, und wie heißen ihre Dateien? -> [{ note, dir: ['Mathe'], name: 'Vektoren' }]
// Gelöschte und mit PIN gesperrte Notizen kommen nicht vor.
export function readableNotes(notes, folders) {
  const used = new Set();
  return notes
    .filter((n) => !n.deletedAt && !n.fresh && !isNoteLocked(n, folders))
    .sort((a, b) => (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : 1))
    .map((note) => {
      const dir = folderNames(note.folderId, folders);
      const base = safeName(note.title);
      let name = base;
      for (let i = 2; used.has([...dir, name].join('/').toLowerCase()); i++) name = `${base} (${i})`;
      used.add([...dir, name].join('/').toLowerCase());
      return { note, dir, name };
    });
}

// images(seite) -> Pfad zum Seitenbild (oder null, wenn es keine Bilder gibt)
export function noteMarkdown({ note, dir }, images = null) {
  const ix = note.index?.pages || {};
  const out = [
    '---',
    `titel: ${JSON.stringify(note.title || 'Ohne Titel')}`,
    `ordner: ${JSON.stringify(dir.join('/'))}`,
    `erstellt: ${stamp(note.created)}`,
    `geaendert: ${stamp(note.updated)}`,
    `seiten: ${note.pageIds?.length || 0}`,
    '---',
    '',
    `# ${note.title || 'Ohne Titel'}`,
  ];
  if ((note.updated || 0) > (note.index?.at || 0)) out.push('', '> Der Text ist noch nicht auf dem neuesten Stand, die Handschrift wird noch gelesen.');
  (note.pageIds || []).forEach((id, i) => {
    out.push('', `## Seite ${i + 1}`, '');
    if (images) out.push(`![Seite ${i + 1}](${images(i).split('/').map(encodeURIComponent).join('/')})`, '');
    const lines = [...(ix[id]?.lines || [])].sort((a, b) => a.b[1] - b.b[1]);
    if (!ix[id]) out.push('_Noch nicht gelesen._');
    else if (!lines.length) out.push('_Kein Text erkannt._');
    else out.push(...lines.map((l) => l.t));
  });
  return `${out.join('\n')}\n`;
}

export function overviewMarkdown(list) {
  const rows = [...list].sort((a, b) => (b.note.updated || 0) - (a.note.updated || 0) || (a.note.id < b.note.id ? -1 : 1));
  return `# Alle Notizen\n\nNeueste Änderung zuerst.\n\n${rows
    .map(({ note, dir, name }) => `- ${stamp(note.updated)}: [${[...dir, note.title || 'Ohne Titel'].join(' / ')}](${[...dir, `${name}.md`].map(encodeURIComponent).join('/')})`)
    .join('\n')}\n`;
}

// Erklärung für den, der die Dateien liest (auch für einen KI-Agenten)
export function readmeMarkdown(withImages) {
  return `# Notizen aus Federleicht

Diese Dateien schreibt die Notiz-App Federleicht automatisch. Bitte nur lesen: Änderungen hier kommen nicht in der App an und werden überschrieben.

- \`00 Übersicht.md\` listet alle Notizen, die neuesten zuerst.
- Jeder Ordner ist ein Ordner aus der App (meist ein Schulfach), jede \`.md\`-Datei eine Notiz.
- Handschrift wird automatisch erkannt. Dabei passieren Fehler, vor allem bei Formeln, Skizzen und schneller Schrift.
${withImages ? '- Neben jeder Notiz liegt ein Ordner mit gleichem Namen und einem Bild pro Seite. Bei Formeln, Zeichnungen oder unklarem Text zählt das Bild.\n' : ''}- Mit PIN gesperrte und gelöschte Notizen fehlen hier.
`;
}
