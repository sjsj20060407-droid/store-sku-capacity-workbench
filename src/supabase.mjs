const TABLE_MAP = {
  stores: 'stores',
  fixtures: 'fixtures',
  rules: 'capacity_rules',
  zones: 'zones',
  counts: 'fixture_counts'
};

const FIELD_MAP = {
  stores: { nameZh: 'name_zh', storeType: 'store_type', totalArea: 'total_area', sellingArea: 'selling_area', updatedAt: 'updated_at', updatedBy: 'updated_by' },
  fixtures: { displayName: 'display_name', sortOrder: 'sort_order', updatedAt: 'updated_at', updatedBy: 'updated_by' },
  rules: { fixtureId: 'fixture_id', updatedAt: 'updated_at', updatedBy: 'updated_by' },
  zones: { storeId: 'store_id', updatedAt: 'updated_at' },
  counts: { storeId: 'store_id', fixtureId: 'fixture_id', updatedAt: 'updated_at', updatedBy: 'updated_by' }
};

export function toCloudRecord(collection, record) {
  const mapping = FIELD_MAP[collection] || {};
  return Object.fromEntries(Object.entries(record)
    .filter(([key, value]) => key !== 'syncState' && value !== undefined)
    .map(([key, value]) => [mapping[key] || key, value]));
}

export function fromCloudRecord(collection, record) {
  const reverse = Object.fromEntries(Object.entries(FIELD_MAP[collection] || {}).map(([local, cloud]) => [cloud, local]));
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [reverse[key] || key, value]));
}

function cleanUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export class SupabaseClient {
  constructor({ url, anonKey, accessToken = '' } = {}) {
    this.url = cleanUrl(url);
    this.anonKey = String(anonKey || '').trim();
    this.accessToken = accessToken;
  }

  get configured() {
    return Boolean(this.url && this.anonKey);
  }

  headers(extra = {}) {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${this.accessToken || this.anonKey}`,
      'Content-Type': 'application/json',
      ...extra
    };
  }

  async request(path, options = {}) {
    if (!this.configured) throw new Error('Supabase 尚未配置');
    const response = await fetch(`${this.url}${path}`, {
      ...options,
      headers: this.headers(options.headers)
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(detail || `Supabase 请求失败 (${response.status})`);
    }
    if (response.status === 204) return null;
    return response.json();
  }

  async signIn(email, password) {
    const data = await this.request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    this.accessToken = data.access_token;
    return data;
  }

  async testConnection() {
    await this.request('/auth/v1/settings');
    return true;
  }

  async pullSnapshot() {
    const result = {};
    for (const [collection, table] of Object.entries(TABLE_MAP)) {
      const rows = await this.request(`/rest/v1/${table}?select=*`);
      result[collection] = rows.map(row => fromCloudRecord(collection, row));
    }
    return result;
  }

  async upsertCollection(collection, records) {
    const table = TABLE_MAP[collection];
    if (!table || !records.length) return [];
    const acknowledged = [];
    for (let index = 0; index < records.length; index += 300) {
      const batch = records.slice(index, index + 300);
      await this.request(`/rest/v1/${table}?on_conflict=id`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(batch.map(record => toCloudRecord(collection, record)))
      });
      acknowledged.push(...batch.map(record => record.id));
    }
    return acknowledged;
  }

  async upsertPending(items) {
    const acknowledged = [];
    const groups = Object.groupBy
      ? Object.groupBy(items, item => item.collection)
      : items.reduce((acc, item) => ((acc[item.collection] ||= []).push(item), acc), {});
    for (const [collection, group] of Object.entries(groups)) {
      acknowledged.push(...await this.upsertCollection(collection, group.map(item => item.record)));
    }
    return acknowledged;
  }

  async pushSnapshot(snapshot) {
    const order = ['stores', 'fixtures', 'rules', 'zones', 'counts'];
    const result = {};
    for (const collection of order) {
      result[collection] = await this.upsertCollection(collection, snapshot[collection] || []);
    }
    return result;
  }
}
