// github.js – ein privates GitHub-Repo als Online-Speicher für den Abgleich (siehe sync.js)
//
// GitHub merkt sich Dateien als "Blobs", Ordnerlisten als "Trees" und Stände als "Commits".
// Wir sprechen direkt mit dieser Schnittstelle (api.github.com):
//   - Welcher Stand ist aktuell?          head()
//   - Welche Dateien gibt es darin?       files(commit)  -> Map: Pfad -> Fingerabdruck (SHA)
//   - Eine Datei lesen                    read(sha)
//   - Mehrere Dateien auf einmal ändern   commit(...)    -> ein neuer Stand
//
// Der Fingerabdruck hängt nur vom Inhalt ab. Wir können ihn selbst ausrechnen (gitSha)
// und wissen so ohne Herunterladen, ob zwei Dateien gleich sind.

const API = 'https://api.github.com';
const TREE_BYTES = 3e6;     // so viel Text packen wir höchstens in eine Anfrage
const POST_GAP = 900;       // GitHub erlaubt nur etwa 80 Schreib-Anfragen pro Minute

const enc = new TextEncoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SyncError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'auth' | 'offline' | 'moved' | 'public' | 'limit' | 'missing' | 'server'
  }
}

export async function gitSha(text) {
  const body = enc.encode(text);
  const head = enc.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  const hash = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function githubRemote({ repo, token }) {
  const base = `${API}/repos/${repo}`;
  let branch = null;
  let etag = null;
  let lastHead = null;
  let lastPost = 0;

  async function call(path, { method = 'GET', body, raw = false, headers = {}, allow = [] } = {}) {
    if (method !== 'GET') {
      await sleep(Math.max(0, lastPost + POST_GAP - Date.now()));
      lastPost = Date.now();
    }
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(base + path, {
          method,
          cache: 'no-store',
          headers: {
            Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            ...headers,
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw new SyncError('offline', 'Keine Verbindung zu GitHub');
      }
      if (res.status < 500 || attempt >= 2) break;
      await sleep(1000 * 2 ** attempt);
    }
    if (res.ok || allow.includes(res.status)) return res;
    if (res.status === 401) throw new SyncError('auth', 'Der Zugangsschlüssel ist falsch oder abgelaufen');
    const wait = Number(res.headers.get('retry-after')) || 0;
    if (res.status === 429 || wait || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      const err = new SyncError('limit', 'GitHub braucht eine kurze Pause, danach geht es von selbst weiter');
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
      err.wait = Math.max(60000, wait * 1000, wait ? 0 : reset || 0);
      throw err;
    }
    if (res.status === 403) throw new SyncError('auth', 'Der Zugangsschlüssel darf in diesem Repo nicht schreiben (Contents: Read and write)');
    if (res.status === 404) throw new SyncError('missing', 'Repo nicht gefunden – stimmt der Name, und gilt der Schlüssel für dieses Repo?');
    throw new SyncError('server', `GitHub meldet Fehler ${res.status}`);
  }

  return {
    // Repo prüfen. Notizen dürfen nie in ein öffentliches Repo!
    async open() {
      const info = await (await call('')).json();
      if (!info.private) throw new SyncError('public', 'Dieses Repo ist öffentlich. Deine Notizen brauchen ein privates Repo');
      branch = info.default_branch || 'main';
      return info;
    },

    // Aktueller Stand (Commit-SHA) oder null, wenn das Repo noch ganz leer ist
    async head() {
      if (!branch) await this.open();
      const res = await call(`/git/ref/heads/${branch}`, { headers: etag ? { 'If-None-Match': etag } : {}, allow: [304, 404, 409] });
      if (res.status === 304) return lastHead;
      if (!res.ok) return null;
      etag = res.headers.get('etag');
      lastHead = (await res.json()).object.sha;
      return lastHead;
    },

    // In ein leeres Repo muss erst irgendeine Datei
    async init(path, text) {
      let bin = '';
      for (const b of enc.encode(text)) bin += String.fromCharCode(b);
      await call(`/contents/${path}`, { method: 'PUT', body: { message: 'Federleicht: Start', content: btoa(bin) } });
    },

    async files(commit) {
      const data = await (await call(`/git/trees/${commit}?recursive=1`)).json();
      if (data.truncated) throw new SyncError('server', 'Das Repo hat zu viele Dateien');
      return new Map(data.tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
    },

    async read(sha) {
      return (await call(`/git/blobs/${sha}`, { raw: true })).text();
    },

    // Änderungen als EINEN neuen Stand ablegen. puts: [{ path, text }], dels: [Pfad]
    // Hat inzwischen ein anderes Gerät etwas abgelegt, kommt der Fehler 'moved' (dann nochmal von vorn).
    async commit(parent, puts, dels, message) {
      let tree = parent;
      let batch = [];
      let size = 0;
      const flush = async () => {
        if (!batch.length) return;
        tree = (await (await call('/git/trees', { method: 'POST', body: { base_tree: tree, tree: batch } })).json()).sha;
        batch = [];
        size = 0;
      };
      for (const { path, text } of puts) {
        const entry = { path, mode: '100644', type: 'blob' };
        if (text.length > TREE_BYTES) {
          entry.sha = (await (await call('/git/blobs', { method: 'POST', body: { content: text, encoding: 'utf-8' } })).json()).sha;
        } else {
          if (size + text.length > TREE_BYTES) await flush();
          entry.content = text;
          size += text.length;
        }
        batch.push(entry);
      }
      for (const path of dels) batch.push({ path, mode: '100644', type: 'blob', sha: null });
      await flush();
      const commit = await (await call('/git/commits', { method: 'POST', body: { message, tree, parents: [parent] } })).json();
      const res = await call(`/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha, force: false }, allow: [409, 422] });
      if (!res.ok) throw new SyncError('moved', 'Ein anderes Gerät war schneller');
      etag = null;
      lastHead = commit.sha;
      return commit.sha;
    },
  };
}
