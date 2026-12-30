import type { CatalogueSnapshot, TicketSummary } from '@shared/types';

const DB_NAME = 'ay-events-local';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_TICKETS = 'tickets';
const STORE_DRAFTS = 'drafts';

interface StoredCatalogueRecord {
  snapshot: CatalogueSnapshot;
  etag: string | null;
  fetchedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
      if (!db.objectStoreNames.contains(STORE_TICKETS)) {
        db.createObjectStore(STORE_TICKETS, { keyPath: 'attendeeId' });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) db.createObjectStore(STORE_DRAFTS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function kvGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getStoredCatalogue(): Promise<StoredCatalogueRecord | null> {
  return kvGet<StoredCatalogueRecord>('catalogue');
}

export function saveStoredCatalogue(record: StoredCatalogueRecord): Promise<void> {
  return kvSet('catalogue', record);
}

export async function getSavedTickets(): Promise<TicketSummary[]> {
  try {
    const db = await openDb();
    return await new Promise<TicketSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_TICKETS, 'readonly');
      const req = tx.objectStore(STORE_TICKETS).getAll();
      req.onsuccess = () => resolve((req.result as TicketSummary[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveTickets(tickets: ReadonlyArray<TicketSummary>): Promise<void> {
  if (tickets.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TICKETS, 'readwrite');
      const store = tx.objectStore(STORE_TICKETS);
      for (const t of tickets) {
        store.put(t);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function clearMemberTickets(): Promise<void> {
  try {
    const all = await getSavedTickets();
    const guestOnly = all.filter((t) => t.isGuest === true);
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TICKETS, 'readwrite');
      const store = tx.objectStore(STORE_TICKETS);
      store.clear();
      for (const t of guestOnly) store.put(t);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function getDraft<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_DRAFTS).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveDraft<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function deleteDraft(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export function getOrCreateDeviceId(): string {
  try {
    let id = localStorage.getItem('ay_device_id');
    if (!id) {
      id = `dev_${crypto.randomUUID().slice(0, 12)}`;
      localStorage.setItem('ay_device_id', id);
    }
    return id;
  } catch {
    return `dev_${Date.now()}`;
  }
}

export function getExtraUnits(): string[] {
  try {
    const raw = localStorage.getItem('ay_extra_units');
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function setExtraUnits(unitIds: string[]): void {
  try {
    localStorage.setItem('ay_extra_units', JSON.stringify(unitIds));
  } catch {
    // ignore
  }
}

export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage && navigator.storage.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
}
