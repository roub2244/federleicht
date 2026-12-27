// syncui.js – Fenster "PC-Abgleich" (vom Startbildschirm aus)
// Verbinden mit dem privaten GitHub-Repo, Status ansehen, am PC den Ordner für Jarvis wählen.

import { openDialog, confirmBox, toast, esc } from './dialog.js';
import { status, onSyncStatus, syncConfig, isConnected, connect, disconnect, syncNow } from './sync.js';
import { folderSupported, folderStatus, onFolderStatus, pickFolder, allowFolder, forgetFolder, writeFolder } from './pcfolder.js';

const NEW_REPO = 'https://github.com/new?name=federleicht-notizen&visibility=private&description=Meine%20Notizen%20aus%20Federleicht';
const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new?name=Federleicht&description=Notizen%20abgleichen&expires_in=none&contents=write';

const time = (ms) => {
  if (!ms) return 'noch nie';
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} min`;
  return new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

// Kurzer Text für die Seitenleiste
export function syncLabel() {
  if (status.phase === 'off') return '';
  if (status.phase === 'busy') return 'läuft …';
  if (status.phase === 'error') return 'Problem';
  if (status.phase === 'offline') return 'offline';
  return folderStatus.phase === 'ask' ? 'Ordner?' : time(status.last);
}

function syncPart() {
  if (!isConnected()) {
    return `
      <p class="sy-text">So hast du auf Tablet und PC immer dieselben Notizen. Sie liegen dafür in einem privaten GitHub-Repo, das nur du siehst. Mach diese drei Schritte einmal auf jedem Gerät (das Repo nur beim ersten).</p>
      <ol class="sy-steps">
        <li><span><b>Privates Repo anlegen</b><small>Name und „Private“ sind schon eingetragen, unten auf „Create repository“ tippen.</small></span>
          <a class="dlg-btn" href="${NEW_REPO}" target="_blank" rel="noopener">Repo anlegen</a></li>
        <li><span><b>Zugangsschlüssel erstellen</b><small>Bei „Repository access“ wählst du „Only select repositories“ und dann <b>federleicht-notizen</b>. Danach „Generate token“ und kopieren.</small></span>
          <a class="dlg-btn" href="${NEW_TOKEN}" target="_blank" rel="noopener">Schlüssel erstellen</a></li>
        <li class="sy-form"><span><b>Hier eintragen</b></span>
          <input class="dlg-input sy-repo" placeholder="deinname/federleicht-notizen" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Repo" />
          <input class="dlg-input sy-token" type="password" placeholder="github_pat_…" autocomplete="off" aria-label="Zugangsschlüssel" />
          <button class="dlg-btn primary" data-sy="connect">Verbinden</button></li>
      </ol>
      <p class="sy-err" role="alert"></p>`;
  }
  const cfg = syncConfig();
  const e = status.error;
  const line = {
    busy: status.text || 'Gleicht gerade ab …',
    offline: 'Kein Internet. Der Abgleich geht von selbst weiter.',
    error: e?.message,
  }[status.phase] || `Alles abgeglichen, ${time(status.last)}`;
  return `
    <div class="st-row"><span><b class="sy-state sy-${status.phase}">${esc(line)}</b><small>${esc(cfg.repo)}</small></span>
      ${
        e?.code === 'deletes'
          ? '<button class="dlg-btn danger" data-sy="deletes">Prüfen</button>'
          : `<button class="dlg-btn" data-sy="now"${status.phase === 'busy' ? ' disabled' : ''}>Jetzt abgleichen</button>`
      }</div>
    ${status.tooBig ? `<p class="st-note">${status.tooBig} ${status.tooBig === 1 ? 'Datei ist' : 'Dateien sind'} größer als 30 MB (meist lange Aufnahmen) und ${status.tooBig === 1 ? 'bleibt' : 'bleiben'} nur auf diesem Gerät.</p>` : ''}
    <button class="st-reset" data-sy="disconnect">Verbindung trennen</button>`;
}

function folderPart() {
  if (!folderSupported()) {
    return '<p class="sy-text">Öffne Federleicht am PC in Chrome oder Edge und dann dieses Fenster. Dort kannst du einen Ordner wählen, in den die App alle Notizen als Text und Seitenbilder schreibt.</p>';
  }
  const f = folderStatus;
  if (f.phase === 'off') {
    return `<p class="sy-text">Die App schreibt alle Notizen als Textdateien und Seitenbilder in einen Ordner auf diesem PC. Sag Jarvis, dass er dort lesen soll. Gesperrte Notizen kommen nicht hinein.</p>
      <button class="dlg-btn primary sy-wide" data-sy="pick">Ordner wählen</button>`;
  }
  const line = {
    ask: 'Der Browser braucht wieder deine Erlaubnis',
    busy: `Schreibt … ${f.text}`,
    error: 'Schreiben hat nicht geklappt',
  }[f.phase] || `${f.count} Notizen aktuell, ${time(f.last)}`;
  return `
    <div class="st-row"><span><b class="sy-state sy-${f.phase === 'ask' ? 'error' : f.phase}">${esc(line)}</b><small>${esc(f.name)}</small></span>
      <button class="dlg-btn${f.phase === 'ask' ? ' primary' : ''}" data-sy="${f.phase === 'ask' ? 'allow' : 'write'}"${f.phase === 'busy' ? ' disabled' : ''}>${f.phase === 'ask' ? 'Erlauben' : 'Neu schreiben'}</button></div>
    <p class="sy-text">Aktuell bleibt der Ordner, solange Federleicht am PC offen ist, auch im Hintergrund.</p>
    <button class="st-reset" data-sy="forget">Ordner nicht mehr benutzen</button>`;
}

export function openSyncDialog() {
  const off = [];
  return openDialog({
    wide: true,
    enter: false,
    html: `<div class="st"><div class="dlg-title">PC-Abgleich</div>
      <div class="st-body"><section class="st-sec"><h3>Tablet und PC</h3><div class="sy-sync"></div></section>
      <section class="st-sec"><h3>Ordner für Jarvis</h3><div class="sy-folder"></div></section></div>
      <div class="dlg-btns"><button class="dlg-btn primary" data-dlg="ok">Fertig</button></div></div>`,
    onReady(card) {
      const a = card.querySelector('.sy-sync');
      const b = card.querySelector('.sy-folder');
      let wasConnected = null;
      const drawSync = () => {
        // Beim Eintippen das Formular nicht neu malen
        if (wasConnected === false && !isConnected()) return;
        wasConnected = isConnected();
        a.innerHTML = syncPart();
      };
      const drawFolder = () => (b.innerHTML = folderPart());
      drawSync();
      drawFolder();
      off.push(onSyncStatus(drawSync), onFolderStatus(drawFolder));

      const fail = (text) => {
        const el = card.querySelector('.sy-err');
        if (el) el.textContent = text;
        else toast(text);
      };
      card.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-sy]');
        if (!btn) return;
        const act = btn.dataset.sy;
        try {
          if (act === 'connect') {
            btn.disabled = true;
            btn.textContent = 'Prüfe …';
            fail('');
            try {
              await connect({ repo: card.querySelector('.sy-repo').value, token: card.querySelector('.sy-token').value });
            } finally {
              btn.disabled = false;
              btn.textContent = 'Verbinden';
            }
            await syncNow();
          } else if (act === 'now') await syncNow();
          else if (act === 'deletes') {
            const n = status.error?.count;
            if (await confirmBox({ title: `${n} Notizen überall löschen?`, text: 'Sie wurden auf einem deiner Geräte endgültig gelöscht. Warst du das nicht, tippe auf Abbrechen und trenne die Verbindung.', ok: 'Überall löschen', danger: true })) await syncNow({ allowDeletes: true });
          } else if (act === 'disconnect') {
            if (!(await confirmBox({ title: 'Verbindung trennen?', text: 'Deine Notizen bleiben auf diesem Gerät und im Repo. Sie werden nur nicht mehr abgeglichen.', ok: 'Trennen' }))) return;
            await disconnect();
          } else if (act === 'pick') await pickFolder();
          else if (act === 'allow') await allowFolder();
          else if (act === 'write') await writeFolder();
          else if (act === 'forget') await forgetFolder();
        } catch (err) {
          if (!err.code) console.error(err);
          if (!isConnected() || !act.match(/connect|now|deletes/)) fail(err.code ? err.message : 'Das hat nicht geklappt');
        }
      });
    },
    result: () => true,
  }).finally(() => off.forEach((fn) => fn()));
}
