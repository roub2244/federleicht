// syncdb.js – kleine eigene Datenbank für den Abgleich (getrennt von den Notizen)
// So landen Zugangsdaten und Merkzettel des Abgleichs nie in der Sicherungsdatei.

let dbPromise = null;
function open() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('federleicht-sync', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, fn) {
  const tx = (await open()).transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const kvGet = (key) => run('readonly', (s) => s.get(key));
export const kvSet = (key, value) => run('readwrite', (s) => s.put(value, key));
export const kvDel = (key) => run('readwrite', (s) => s.delete(key));
