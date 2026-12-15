// Tiny IndexedDB wrapper shared by both apps. One object store, records keyed by [collection, id],
// so each app can add its own collections (e.g. "opt_runs", "coach_battles") without schema changes.
const DB_NAME = 'champions-web';
const STORE = 'records';
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: ['col', 'id'] });
        s.createIndex('col', 'col');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database is blocked by another open tab of this site. Close other tabs and reload.'));
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    let r: IDBRequest<T> | void;
    try { r = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(r ? (r as IDBRequest<T>).result : (undefined as T));
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
  }));
}

export interface Rec<T = any> { col: string; id: string; value: T; updated: number }

export const db = {
  async get<T = any>(col: string, id: string): Promise<T | undefined> {
    const r = await tx<Rec<T> | undefined>('readonly', (s) => s.get([col, id]));
    return r ? r.value : undefined;
  },
  async put<T = any>(col: string, id: string, value: T): Promise<void> {
    await tx('readwrite', (s) => s.put({ col, id, value, updated: Date.now() } as Rec<T>));
  },
  async del(col: string, id: string): Promise<void> {
    await tx('readwrite', (s) => s.delete([col, id]));
  },
  /** All records of a collection, newest update first. */
  async list<T = any>(col: string): Promise<Rec<T>[]> {
    const rows = await tx<Rec<T>[]>('readonly', (s) => s.index('col').getAll(col));
    return (rows || []).sort((a, b) => b.updated - a.updated);
  },
  async values<T = any>(col: string): Promise<T[]> {
    return (await db.list<T>(col)).map((r) => r.value);
  },
  async clear(col: string): Promise<void> {
    const rows = await db.list(col);
    await tx('readwrite', (s) => { for (const r of rows) s.delete([col, r.id]); });
  },
  async collections(): Promise<Record<string, number>> {
    const rows = await tx<Rec[]>('readonly', (s) => s.getAll());
    const out: Record<string, number> = {};
    for (const r of rows || []) out[r.col] = (out[r.col] || 0) + 1;
    return out;
  },
  /** Everything as one JSON-able object (for "Export my data"). */
  async exportAll(): Promise<{ app: string; version: number; exported: string; records: Rec[] }> {
    const rows = await tx<Rec[]>('readonly', (s) => s.getAll());
    return { app: 'pokemon-champions-web', version: 1, exported: new Date().toISOString(), records: rows || [] };
  },
  /** Restore an export. mode "merge" keeps existing records not in the file; "replace" wipes first. */
  async importAll(data: any, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    if (!data || data.app !== 'pokemon-champions-web' || !Array.isArray(data.records)) throw new Error('This is not a Pokémon Champions web backup file.');
    const recs = data.records.filter((r: any) => r && typeof r.col === 'string' && typeof r.id === 'string');
    await tx('readwrite', (s) => {
      if (mode === 'replace') s.clear();
      for (const r of recs) s.put({ col: r.col, id: r.id, value: r.value, updated: r.updated || Date.now() });
    });
    return recs.length;
  },
  async wipe(): Promise<void> { await tx('readwrite', (s) => s.clear()); },
};

export function newId(prefix = ''): string {
  const r = (globalThis.crypto && 'randomUUID' in crypto) ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 14);
  return prefix + Date.now().toString(36) + '-' + r;
}
