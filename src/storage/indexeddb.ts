import { CapturedRequest, NavigationEntry } from '../shared/types';
import { DB_NAME, DB_VERSION, REQUESTS_STORE, NAVIGATIONS_STORE } from '../shared/constants';

let dbInstance: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(REQUESTS_STORE)) {
        const store = db.createObjectStore(REQUESTS_STORE, { keyPath: 'id' });
        store.createIndex('tabId', 'tabId', { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('tabTimestamp', ['tabId', 'timestamp'], { unique: false });
      }
      if (!db.objectStoreNames.contains(NAVIGATIONS_STORE)) {
        const store = db.createObjectStore(NAVIGATIONS_STORE, { keyPath: 'id' });
        store.createIndex('tabId', 'tabId', { unique: false });
        store.createIndex('tabTimestamp', ['tabId', 'timestamp'], { unique: false });
      }
    };
    req.onsuccess = () => {
      dbInstance = req.result;
      resolve(dbInstance);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function storeRequest(request: CapturedRequest): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REQUESTS_STORE, 'readwrite');
    tx.objectStore(REQUESTS_STORE).put(request);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function storeNavigation(nav: NavigationEntry): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(NAVIGATIONS_STORE, 'readwrite');
    tx.objectStore(NAVIGATIONS_STORE).put(nav);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getRequestsForTab(tabId: number): Promise<CapturedRequest[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REQUESTS_STORE, 'readonly');
    const idx = tx.objectStore(REQUESTS_STORE).index('tabTimestamp');
    const req = idx.getAll(IDBKeyRange.only(tabId));
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getNavigationsForTab(tabId: number): Promise<NavigationEntry[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(NAVIGATIONS_STORE, 'readonly');
    const idx = tx.objectStore(NAVIGATIONS_STORE).index('tabTimestamp');
    const req = idx.getAll(IDBKeyRange.only(tabId));
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteRequest(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REQUESTS_STORE, 'readwrite');
    tx.objectStore(REQUESTS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearTabData(tabId: number): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([REQUESTS_STORE, NAVIGATIONS_STORE], 'readwrite');
    const reqStore = tx.objectStore(REQUESTS_STORE);
    const navStore = tx.objectStore(NAVIGATIONS_STORE);

    const reqIdx = reqStore.index('tabId');
    const navIdx = navStore.index('tabId');

    let reqCursor = reqIdx.openCursor(IDBKeyRange.only(tabId));
    reqCursor.onsuccess = () => {
      const cursor = reqCursor.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    let navCursor = navIdx.openCursor(IDBKeyRange.only(tabId));
    navCursor.onsuccess = () => {
      const cursor = navCursor.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllData(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([REQUESTS_STORE, NAVIGATIONS_STORE], 'readwrite');
    tx.objectStore(REQUESTS_STORE).clear();
    tx.objectStore(NAVIGATIONS_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function evictOldestRequests(tabId: number, maxRequests: number): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REQUESTS_STORE, 'readwrite');
    const idx = tx.objectStore(REQUESTS_STORE).index('tabTimestamp');
    const req = idx.getAll(IDBKeyRange.only(tabId));
    req.onsuccess = () => {
      const all = req.result || [];
      if (all.length <= maxRequests) { resolve(0); return; }
      const toDelete = all.slice(0, all.length - maxRequests);
      const store = tx.objectStore(REQUESTS_STORE);
      for (const r of toDelete) {
        store.delete(r.id);
      }
      resolve(toDelete.length);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getRequestCount(tabId: number): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REQUESTS_STORE, 'readonly');
    const idx = tx.objectStore(REQUESTS_STORE).index('tabId');
    const req = idx.count(IDBKeyRange.only(tabId));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}