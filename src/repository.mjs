import { makeCountKey } from './core.mjs';

const COLLECTIONS = ['stores', 'fixtures', 'rules', 'zones', 'counts'];
const clone = value => typeof structuredClone === 'function'
  ? structuredClone(value)
  : JSON.parse(JSON.stringify(value));

export function resolveConflict(local, remote) {
  if (!local) return remote;
  if (!remote) return local;
  const localTime = Date.parse(local.updatedAt || 0) || 0;
  const remoteTime = Date.parse(remote.updatedAt || 0) || 0;
  if (localTime === remoteTime && local.syncState === 'pending') return local;
  return remoteTime > localTime ? remote : local;
}

export function mergeSnapshots(local = {}, remote = {}) {
  const merged = {};
  for (const collection of COLLECTIONS) {
    const map = new Map();
    for (const item of local[collection] || []) map.set(item.id || JSON.stringify(item), item);
    for (const item of remote[collection] || []) {
      const key = item.id || JSON.stringify(item);
      map.set(key, resolveConflict(map.get(key), item));
    }
    merged[collection] = [...map.values()];
  }
  merged.meta = { ...(local.meta || {}), ...(remote.meta || {}) };
  return merged;
}

export class MemoryRepository {
  constructor() {
    this.snapshot = null;
    this.pending = new Map();
  }

  async initialize(seed) {
    if (!this.snapshot) this.snapshot = mergeSnapshots(seed, {});
  }

  async getSnapshot() {
    return clone(this.snapshot || Object.fromEntries(COLLECTIONS.map(key => [key, []])));
  }

  async replaceSnapshot(snapshot) {
    this.snapshot = mergeSnapshots(snapshot, {});
  }

  async upsert(collection, item, pending = true) {
    if (!COLLECTIONS.includes(collection)) throw new Error(`Unknown collection: ${collection}`);
    const next = clone(item);
    next.updatedAt ||= new Date().toISOString();
    next.syncState = pending ? 'pending' : (next.syncState || 'synced');
    const list = this.snapshot[collection] ||= [];
    const index = list.findIndex(existing => existing.id === next.id);
    if (index >= 0) list[index] = next;
    else list.push(next);
    if (pending) this.pending.set(next.id, { collection, record: clone(next) });
    return clone(next);
  }

  async upsertCount(record) {
    const id = record.id || makeCountKey(record);
    return this.upsert('counts', { ...record, id });
  }

  async getPending() {
    return clone([...this.pending.values()]);
  }

  async markSynced(ids) {
    for (const id of ids) {
      this.pending.delete(id);
      for (const collection of COLLECTIONS) {
        const item = this.snapshot[collection]?.find(candidate => candidate.id === id);
        if (item) item.syncState = 'synced';
      }
    }
  }
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class IndexedDBRepository extends MemoryRepository {
  constructor(name = 'store-capacity-workbench') {
    super();
    this.name = name;
    this.db = null;
  }

  async open() {
    if (this.db) return this.db;
    const request = indexedDB.open(this.name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
    };
    this.db = await requestToPromise(request);
    return this.db;
  }

  async readState(key) {
    const db = await this.open();
    return requestToPromise(db.transaction('state').objectStore('state').get(key));
  }

  async writeState(key, value) {
    const db = await this.open();
    const transaction = db.transaction('state', 'readwrite');
    transaction.objectStore('state').put(clone(value), key);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async initialize(seed) {
    const stored = await this.readState('snapshot');
    this.snapshot = stored ? mergeSnapshots(seed, stored) : mergeSnapshots(seed, {});
    const pending = await this.readState('pending');
    this.pending = new Map(pending || []);
    await this.persist();
  }

  async persist() {
    await Promise.all([
      this.writeState('snapshot', this.snapshot),
      this.writeState('pending', [...this.pending.entries()])
    ]);
  }

  async replaceSnapshot(snapshot) {
    await super.replaceSnapshot(snapshot);
    await this.persist();
  }

  async upsert(collection, item, pending = true) {
    const result = await super.upsert(collection, item, pending);
    await this.persist();
    return result;
  }

  async markSynced(ids) {
    await super.markSynced(ids);
    await this.persist();
  }
}

export function createRepository() {
  return typeof indexedDB === 'undefined' ? new MemoryRepository() : new IndexedDBRepository();
}
