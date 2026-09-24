export function normalizeCount(value) {
  if (value === '' || value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new TypeError('数量必须是非负整数');
  }
  return parsed;
}

export function validateFixtureCount(record) {
  const errors = [];
  if (!record.storeId) errors.push('缺少门店');
  if (!['W', 'M'].includes(record.gender)) errors.push('性别必须为 W 或 M');
  if (!record.zone) errors.push('缺少分区');
  if (!record.fixtureId) errors.push('缺少设施');
  try {
    normalizeCount(record.quantity);
  } catch {
    errors.push('数量必须是非负整数');
  }
  return errors;
}

export function calculateCapacity(counts, rules) {
  const ruleMap = new Map(rules.map(rule => [rule.fixtureId, rule]));
  const result = { spring: 0, fall: 0 };
  const unknown = new Set();

  for (const count of counts) {
    const rule = ruleMap.get(count.fixtureId);
    if (!rule) {
      unknown.add(count.fixtureId);
      continue;
    }
    const quantity = normalizeCount(count.quantity);
    result.spring += quantity * Number(rule.spring || 0);
    result.fall += quantity * Number(rule.fall || 0);
  }

  if (unknown.size) result.unknownFixtures = [...unknown];
  return result;
}

export function summarizeEntries(stores, entries) {
  const storeMap = new Map(stores.map(store => [store.id, store]));
  const summary = {
    total: { spring: 0, fall: 0 },
    byGender: { W: { spring: 0, fall: 0 }, M: { spring: 0, fall: 0 } },
    byProvince: {}
  };

  for (const entry of entries) {
    const spring = Number(entry.spring || 0);
    const fall = Number(entry.fall || 0);
    summary.total.spring += spring;
    summary.total.fall += fall;
    if (summary.byGender[entry.gender]) {
      summary.byGender[entry.gender].spring += spring;
      summary.byGender[entry.gender].fall += fall;
    }
    const province = storeMap.get(entry.storeId)?.province || '待维护';
    summary.byProvince[province] ||= { spring: 0, fall: 0 };
    summary.byProvince[province].spring += spring;
    summary.byProvince[province].fall += fall;
  }
  return summary;
}

export function storeCompletion(entries, requiredGenders = ['W', 'M']) {
  if (!entries.length) return 'empty';
  if (entries.some(entry => entry.valid === false)) return 'invalid';
  const present = new Set(entries.map(entry => entry.gender));
  return requiredGenders.every(gender => present.has(gender)) ? 'complete' : 'partial';
}

export function makeCountKey({ storeId, gender, zone, fixtureId }) {
  return [storeId, gender, zone, fixtureId].join('::');
}

export function formatInteger(value) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(Number(value || 0));
}

export function getStoreDisplayName(store, language = 'zh') {
  if (!store) return '';
  if (language === 'en') return store.name || store.nameZh || '';
  return store.nameZh || store.name || '';
}
