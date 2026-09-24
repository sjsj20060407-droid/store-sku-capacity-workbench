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

function zoneKey({ storeId, gender, name }) {
  return `${storeId}::${gender}::${name}`;
}

function normalizedZoneId({ storeId, gender, name }) {
  const slug = String(name || '未分区').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '');
  return `zone-${storeId}-${gender}-${slug || 'zone'}`;
}

export function migrateSnapshotToSeed(current = {}, seed = {}) {
  const snapshot = clone(current);
  for (const collection of COLLECTIONS) snapshot[collection] ||= [];
  const seedStoresByCode = new Map((seed.stores || []).map(store => [store.code, store]));
  const idMap = new Map();
  let changed = false;

  for (const store of snapshot.stores) {
    const master = seedStoresByCode.get(store.code);
    if (!master) continue;
    idMap.set(store.id, master.id);
    if (store.id !== master.id || Number(store.masterRevision || 0) < Number(master.masterRevision || 0)) changed = true;
  }

  const migratedStores = new Map();
  for (const store of snapshot.stores) {
    const master = seedStoresByCode.get(store.code);
    const canonicalId = master?.id || store.id;
    const previous = migratedStores.get(canonicalId);
    const staleMaster = master && Number(store.masterRevision || 0) < Number(master.masterRevision || 0);
    const next = {
      ...(master || {}),
      ...(previous || {}),
      ...store,
      id: canonicalId,
      genders: [...new Set([...(master?.genders || []), ...(previous?.genders || []), ...(store.genders || [])])]
    };
    if (staleMaster) {
      for (const field of ['name', 'nameZh', 'province', 'city', 'masterRevision']) next[field] = master[field];
    }
    if (Object.hasOwn(next, 'region')) {
      delete next.region;
      changed = true;
    }
    migratedStores.set(canonicalId, next);
  }
  for (const master of seed.stores || []) {
    if (!migratedStores.has(master.id)) migratedStores.set(master.id, clone(master));
  }
  snapshot.stores = [...migratedStores.values()];

  const seedZones = new Map((seed.zones || []).map(zone => [zoneKey(zone), zone]));
  const migratedZones = new Map();
  for (const zone of snapshot.zones) {
    const storeId = idMap.get(zone.storeId) || zone.storeId;
    const key = zoneKey({ ...zone, storeId });
    const id = seedZones.get(key)?.id || normalizedZoneId({ ...zone, storeId });
    if (storeId !== zone.storeId || id !== zone.id) changed = true;
    migratedZones.set(key, { ...zone, id, storeId });
  }
  snapshot.zones = [...migratedZones.values()];

  const migratedCounts = new Map();
  for (const count of snapshot.counts) {
    const storeId = idMap.get(count.storeId) || count.storeId;
    const next = { ...count, storeId };
    next.id = makeCountKey(next);
    if (storeId !== count.storeId || next.id !== count.id) changed = true;
    const existing = migratedCounts.get(next.id);
    const preferred = next.syncState === 'pending' && existing?.syncState !== 'pending'
      ? next
      : resolveConflict(existing, next);
    migratedCounts.set(next.id, preferred);
  }
  snapshot.counts = [...migratedCounts.values()];
  return { snapshot, idMap, changed };
}

export function remapPendingChanges(pending = [], idMap = new Map()) {
  const migrated = new Map();
  for (const change of pending) {
    const record = clone(change.record);
    const storeId = idMap.get(record.storeId) || record.storeId;
    if (record.storeId) record.storeId = storeId;
    if (change.collection === 'stores') record.id = idMap.get(record.id) || record.id;
    if (change.collection === 'zones') record.id = normalizedZoneId(record);
    if (change.collection === 'counts') record.id = makeCountKey(record);
    migrated.set(`${change.collection}:${record.id}`, { ...change, record });
  }
  return [...migrated.values()];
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

  async replacePending(changes) {
    this.pending = new Map((changes || []).map(change => [change.record.id, clone(change)]));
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

  async replacePending(changes) {
    await super.replacePending(changes);
    await this.persist();
  }
}

export function createRepository() {
  return typeof indexedDB === 'undefined' ? new MemoryRepository() : new IndexedDBRepository();
}
