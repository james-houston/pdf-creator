// Minimal IndexedDB wrapper. Everything the user has added (photos, crops,
// captions, order, header) is stored here so a reload or an evicted mobile
// tab restores the session.

const DB_NAME = 'pdf-creator';
const DB_VERSION = 1;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function run(storeName, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })
  );
}

export const db = {
  getAllItems: () => run('items', 'readonly', (s) => s.getAll()),
  putItem: (item) => run('items', 'readwrite', (s) => s.put(item)),
  deleteItem: (id) => run('items', 'readwrite', (s) => s.delete(id)),
  getMeta: (key) => run('meta', 'readonly', (s) => s.get(key)),
  setMeta: (key, value) => run('meta', 'readwrite', (s) => s.put(value, key)),
  deleteMeta: (key) => run('meta', 'readwrite', (s) => s.delete(key)),
  async clear() {
    await run('items', 'readwrite', (s) => s.clear());
    await run('meta', 'readwrite', (s) => s.clear());
  },
};
