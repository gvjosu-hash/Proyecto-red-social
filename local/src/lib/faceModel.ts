// "Tu modelo facial": las fotos de tu cara quedan guardadas en el teléfono
// (IndexedDB) para no tener que volver a añadirlas en cada montaje.
const DB = "mueca", STORE = "model", KEY = "photos";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}

export const faceModel = {
  save: (photos: Blob[]) => tx<void>("readwrite", (s) => s.put(photos, KEY)).catch(() => {}),
  load: () => tx<Blob[] | undefined>("readonly", (s) => s.get(KEY)).then((v) => v ?? []).catch(() => [] as Blob[]),
  clear: () => tx<void>("readwrite", (s) => s.delete(KEY)).catch(() => {}),
};
