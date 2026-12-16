/**
 * IndexedDB of the extension origin. Only extension pages and the service
 * worker can open it – content scripts run in the page origin and cannot,
 * which is why secrets live here rather than in chrome.storage.
 */
const DB_NAME = 'iaw';
const VERSION = 2;
export const STORES = { secrets: 'secrets', sessions: 'sessions', audit: 'audit' } as const;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (typeof location !== 'undefined' && location.protocol !== 'chrome-extension:') {
    return Promise.reject(new Error('IAW storage is only available in extension contexts.'));
  }
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.secrets)) db.createObjectStore(STORES.secrets);
      if (!db.objectStoreNames.contains(STORES.sessions)) {
        const s = db.createObjectStore(STORES.sessions, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      // Version 2: audit log of permission decisions.
      if (!db.objectStoreNames.contains(STORES.audit)) {
        const a = db.createObjectStore(STORES.audit, { keyPath: 'id', autoIncrement: true });
        a.createIndex('at', 'at');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open database'));
  });
  return dbPromise;
}

export function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return reqToPromise(fn(db.transaction(store, mode).objectStore(store)));
}
