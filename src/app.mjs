import { calculateCapacity, formatInteger, normalizeCount, getStoreDisplayName } from './core.mjs';
import { createRepository, mergeSnapshots, migrateSnapshotToSeed, remapPendingChanges } from './repository.mjs';
import { SupabaseClient } from './supabase.mjs';
import { normalizeFixtureCategory, fixtureCategoryLabel, fixtureDisplayName, parseBatchTranscript } from './fixture-entry.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const repository = createRepository();

const state = {
  data: null,
  seed: null,
  view: 'dashboard',
  entry: { province: '', storeId: '', gender: 'W', zone: '' },
  dashboard: { province: '', storeId: '', gender: '', season: 'spring' },
  batchMatches: [],
  language: localStorage.getItem('store-capacity-language') || 'zh',
  cloud: null,
  session: null
};

const COPY = {
  zh: {
    nav: ['总览', '容量录入', '门店管理', '容量规则', '协作设置'],
    titles: ['容量总览', '容量录入', '门店管理', '容量规则', '协作设置'],
    subtitles: ['所有门店的季节容量与数据健康状态', '按省份、门店、性别和分区逐级填写设施', '维护门店主数据，新增门店无需改表', '管理不同设施的春夏与秋冬单件容量', '连接 Supabase、登录并查看同步状态'],
    export: '导出汇总', start: '开始录入', localMode: '当前为本地演示模式', localBody: '配置 Supabase 后即可多人共享、登录和实时同步。', configure: '前往配置',
    province: '省份', store: '门店', gender: '性别', season: '季节', allProvinces: '全部省份', allStores: '全部门店', allGender: '男女装合计', women: '女装', men: '男装', spring: '春夏', fall: '秋冬', currentStores: '当前门店',
    storeCount: '门店数量', currentCapacity: '当前筛选容量', seasonCompare: '春夏 / 秋冬', provinceComplete: '省份资料完成', activeStores: '家已启用门店', capacityCompare: '容量对照', supplement: '仍可在门店管理补充',
    provinceChart: '省份容量分布', genderChart: '男女装结构', ranking: '门店容量排行', rank: '排名', total: '合计', noData: '当前筛选没有容量数据',
    selectStore: '请选择门店', selectZone: '请选择分区', clothing: '服装分类', zone: '门店分区', womenLong: '女装 / WOMEN', menLong: '男装 / MEN', currentPosition: '当前录入位置', chooseFirst: '请先选择门店和分区', emptyTitle: '从上方选择门店与分区', emptyBody: '系统只显示当前位置的设施，避免在大表格中填错行列。', liveCapacity: '实时容量', fixtureTotal: '设施总数', usedTypes: '已用设施类型', saved: '已自动保存到本机', sync: '同步当前修改',
    stepStore: '选择门店', stepZone: '选择分区', stepFixture: '填写设施', originalName: '原始名称', pendingSave: '已自动保存，等待云端同步', synced: '已同步到云端',
    searchStores: '搜索中文名、原始名称、编码、城市或负责人', importStores: '批量导入', addStore: '新增门店', storeMaster: '门店主数据', editHint: '点击任意门店进行编辑', code: '编码', location: '省份 / 城市', manager: '负责人', area: '面积', category: '品类', status: '状态', enabled: '启用', disabled: '停用'
  },
  en: {
    nav: ['Overview', 'Data Entry', 'Store Master', 'Capacity Rules', 'Collaboration'],
    titles: ['Capacity Overview', 'Capacity Entry', 'Store Master', 'Capacity Rules', 'Collaboration'],
    subtitles: ['Seasonal capacity and data quality across all stores', 'Enter fixtures by province, store, gender and zone', 'Maintain stores without editing spreadsheets', 'Manage Spring/Summer and Fall/Winter capacity per fixture', 'Connect Supabase, sign in and review sync status'],
    export: 'Export Summary', start: 'Start Entry', localMode: 'Local demo mode', localBody: 'Configure Supabase for shared access, login and synchronization.', configure: 'Configure',
    province: 'Province', store: 'Store', gender: 'Gender', season: 'Season', allProvinces: 'All provinces', allStores: 'All stores', allGender: 'Women + Men', women: 'Women', men: 'Men', spring: 'Spring / Summer', fall: 'Fall / Winter', currentStores: 'stores',
    storeCount: 'Stores', currentCapacity: 'Filtered capacity', seasonCompare: 'Spring / Fall', provinceComplete: 'Province data complete', activeStores: 'active stores', capacityCompare: 'capacity comparison', supplement: 'Complete missing data in Store Master',
    provinceChart: 'Capacity by province', genderChart: 'Gender mix', ranking: 'Store capacity ranking', rank: 'Rank', total: 'Total', noData: 'No capacity data for this filter',
    selectStore: 'Select store', selectZone: 'Select zone', clothing: 'Collection', zone: 'Store zone', womenLong: 'Women', menLong: 'Men', currentPosition: 'Current entry position', chooseFirst: 'Select a store and zone first', emptyTitle: 'Select a store and zone above', emptyBody: 'Only fixtures for the current position are shown to prevent misplaced entries.', liveCapacity: 'Live capacity', fixtureTotal: 'Fixture quantity', usedTypes: 'Fixture types used', saved: 'Autosaved locally', sync: 'Sync changes',
    stepStore: 'Select store', stepZone: 'Select zone', stepFixture: 'Enter fixtures', originalName: 'Original name', pendingSave: 'Autosaved, waiting for cloud sync', synced: 'Synced to cloud',
    searchStores: 'Search Chinese/original name, code, city or owner', importStores: 'Import', addStore: 'Add store', storeMaster: 'store records', editHint: 'Click a store to edit', code: 'Code', location: 'Province / City', manager: 'Owner', area: 'Area', category: 'Collection', status: 'Status', enabled: 'Active', disabled: 'Inactive'
  },
  ja: {
    nav: ['概要', '容量入力', '店舗管理', '容量ルール', '共同作業'],
    titles: ['容量概要', '容量入力', '店舗管理', '容量ルール', '共同作業設定'],
    subtitles: ['全店舗のシーズン容量とデータ状態', '省・店舗・性別・ゾーンを選んで什器を入力', '店舗マスタを管理', '什器ごとの春夏・秋冬容量を管理', 'Supabase接続・ログイン・同期状態'],
    export: '集計を出力', start: '入力を開始', localMode: 'ローカルデモモード', localBody: 'Supabaseを設定すると共同編集と同期が利用できます。', configure: '設定へ',
    province: '省', store: '店舗', gender: '性別', season: 'シーズン', allProvinces: 'すべての省', allStores: 'すべての店舗', allGender: 'ウィメンズ＋メンズ', women: 'ウィメンズ', men: 'メンズ', spring: '春夏', fall: '秋冬', currentStores: '店舗',
    storeCount: '店舗数', currentCapacity: '選択中の容量', seasonCompare: '春夏 / 秋冬', provinceComplete: '省データ完了', activeStores: '有効店舗', capacityCompare: '容量比較', supplement: '店舗管理で補完できます',
    provinceChart: '省別容量', genderChart: '男女構成', ranking: '店舗容量ランキング', rank: '順位', total: '合計', noData: '該当する容量データがありません',
    selectStore: '店舗を選択', selectZone: 'ゾーンを選択', clothing: '商品区分', zone: '店舗ゾーン', womenLong: 'ウィメンズ', menLong: 'メンズ', currentPosition: '現在の入力位置', chooseFirst: '店舗とゾーンを選択してください', emptyTitle: '上から店舗とゾーンを選択', emptyBody: '入力位置の什器だけを表示し、入力ミスを防ぎます。', liveCapacity: 'リアルタイム容量', fixtureTotal: '什器総数', usedTypes: '使用什器タイプ', saved: 'ローカルに自動保存済み', sync: '変更を同期',
    stepStore: '店舗を選択', stepZone: 'ゾーンを選択', stepFixture: '什器を入力', originalName: '元の名称', pendingSave: '自動保存済み・クラウド同期待ち', synced: 'クラウドに同期済み',
    searchStores: '中国語名・元名称・コード・都市・担当者を検索', importStores: '一括取込', addStore: '店舗追加', storeMaster: '店舗マスタ', editHint: '店舗をクリックして編集', code: 'コード', location: '省 / 都市', manager: '担当者', area: '面積', category: '区分', status: '状態', enabled: '有効', disabled: '無効'
  }
};

const t = key => COPY[state.language]?.[key] ?? COPY.zh[key] ?? key;
const storeName = store => getStoreDisplayName(store, state.language);

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  $('#toast-stack').append(node);
  setTimeout(() => node.remove(), 3200);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function option(value, label, selected = false) {
  return `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}

function rulesByFixture() {
  return new Map(state.data.rules.map(rule => [rule.fixtureId, rule]));
}

function capacityRows(data = state.data) {
  const grouped = new Map();
  for (const count of data.counts) {
    const key = `${count.storeId}::${count.gender}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(count);
  }
  return [...grouped].map(([key, counts]) => {
    const [storeId, gender] = key.split('::');
    return { storeId, gender, ...calculateCapacity(counts, data.rules) };
  });
}

function setText(selector, value) {
  const node = $(selector);
  if (node) node.textContent = value;
}

function applyLanguage() {
  document.documentElement.lang = { zh: 'zh-CN', en: 'en', ja: 'ja' }[state.language] || 'zh-CN';
  $$('[data-lang]').forEach(button => button.classList.toggle('active', button.dataset.lang === state.language));
  $$('.nav-item').forEach((item, index) => {
    const label = item.children[1];
    if (label) label.textContent = COPY[state.language].nav[index];
  });
  setText('#export-summary', t('export'));
  const start = $('[data-nav-jump="entry"]');
  if (start) start.innerHTML = `${t('start')} <span>↗</span>`;
  setText('#notice-strip strong', t('localMode'));
  setText('#notice-strip div span', t('localBody'));
  setText('#notice-strip > button', t('configure'));

  const labels = [
    ['#dashboard-province', 'province'], ['#dashboard-store', 'store'], ['#dashboard-gender', 'gender'], ['#dashboard-season', 'season'],
    ['#entry-province', 'province'], ['#entry-store', 'store'], ['#entry-gender', 'clothing'], ['#entry-zone', 'zone']
  ];
  labels.forEach(([selector, key]) => setText(`${selector} ~ span`, t(key)));
  for (const [selector, key] of labels) {
    const select = $(selector);
    const label = select?.closest('label')?.querySelector(':scope > span');
    if (label) label.textContent = t(key);
  }
  setText('.filter-meta small', t('currentStores'));
  setText('.province-panel h2', t('provinceChart'));
  setText('.gender-panel h2', t('genderChart'));
  setText('.wide-panel h2', t('ranking'));
  const steps = $$('.entry-steps .step strong');
  [t('stepStore'), t('stepZone'), t('stepFixture')].forEach((value, index) => { if (steps[index]) steps[index].textContent = value; });
  setText('.capacity-rail h2', t('liveCapacity'));
  const capacityLabels = $$('.capacity-number > span');
  if (capacityLabels[0]) capacityLabels[0].textContent = t('spring');
  if (capacityLabels[1]) capacityLabels[1].textContent = t('fall');
  const splitLabels = $$('.capacity-split > span');
  if (splitLabels[0]) splitLabels[0].textContent = t('fixtureTotal');
  if (splitLabels[1]) splitLabels[1].textContent = t('usedTypes');
  setText('#entry-save-state', t('saved'));
  $('#entry-save-state')?.insertAdjacentHTML('afterbegin', '<span></span>');
  setText('#sync-now', t('sync'));
  const search = $('#store-search');
  if (search) search.placeholder = t('searchStores');
  setText('#import-stores', t('importStores'));
  setText('#add-store', t('addStore'));
  setText('.table-summary span', t('storeMaster'));
  setText('.table-summary small', t('editHint'));
  const storeHeaders = $$('.data-table thead th');
  [t('store'), t('code'), t('location'), t('manager'), t('area'), t('category'), t('status'), ''].forEach((value, index) => {
    if (storeHeaders[index]) storeHeaders[index].textContent = value;
  });
  renderNavigation();
  if (state.data) rerenderAll();
}

function renderNavigation() {
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.nav === state.view));
  $$('[data-view]').forEach(view => view.classList.toggle('active', view.dataset.view === state.view));
  const index = ['dashboard', 'entry', 'stores', 'rules', 'collab'].indexOf(state.view);
  $('#page-title').textContent = COPY[state.language].titles[index] || '';
  $('#page-subtitle').textContent = COPY[state.language].subtitles[index] || '';
}

function goTo(view) {
  state.view = view;
  renderNavigation();
  if (view === 'dashboard') renderDashboard();
  if (view === 'entry') renderEntrySelectors();
  if (view === 'stores') renderStores();
  if (view === 'rules') renderRules();
  if (view === 'collab') renderSyncStatus();
}

function renderFilterOptions() {
  const provinces = unique(state.data.stores.map(store => store.province));
  const provinceHtml = provinces.map(province => option(province, province)).join('');
  $('#province-list').innerHTML = provinceHtml;
  // entry-province 现在是 input+datalist
  const entryProvince = $('#entry-province');
  if (entryProvince && entryProvince.tagName === 'INPUT') {
    entryProvince.value = state.entry.province || '';
    if (!$('#province-list')) { /* noop */ }
    let dl = $('#entry-province-dl');
    if (!dl) {
      dl = document.createElement('datalist'); dl.id = 'entry-province-dl';
      entryProvince.setAttribute('list', 'entry-province-dl');
      entryProvince.after(dl);
    }
    dl.innerHTML = provinceHtml;
  } else if (entryProvince) {
    entryProvince.innerHTML = option('', t('allProvinces')) + provinceHtml;
  }
  const stores = state.data.stores.filter(store => store.active !== false);
  const storeOptions = stores.map(store => option(store.id, `${store.code} · ${storeName(store)}`)).join('');
  const dashStoreDl = $('#store-list');
  if (dashStoreDl) dashStoreDl.innerHTML = storeOptions;
  const entryStoreDl = $('#store-list-entry');
  if (entryStoreDl) entryStoreDl.innerHTML = storeOptions;
  const legacyStore = $('#dashboard-store');
  if (legacyStore && legacyStore.tagName === 'SELECT') {
    legacyStore.innerHTML = option('', t('allStores')) + storeOptions;
  }
  $('#dashboard-gender').innerHTML = option('', t('allGender')) + option('W', t('women')) + option('M', t('men'));
  $('#dashboard-gender').value = state.dashboard.gender;
  $('#dashboard-season').innerHTML = option('spring', t('spring')) + option('fall', t('fall'));
  $('#dashboard-season').value = state.dashboard.season;
}

function renderZoneDatalist() {
  const zoneInput = $('#entry-zone');
  if (!zoneInput) return;
  const zones = unique(state.data.zones
    .filter(zone => zone.storeId === state.entry.storeId && zone.gender === state.entry.gender)
    .map(zone => zone.name));
  const dl = $('#zone-list');
  if (dl) dl.innerHTML = zones.map(zone => option(zone, zone)).join('');
}

function matchSearch(value, ...fields) {
  if (!value) return true;
  const needle = String(value).trim().toLowerCase();
  return fields.some(field => String(field || '').toLowerCase().includes(needle));
}

function dashboardSelection() {
  const selectedStores = state.data.stores.filter(store =>
    store.active !== false &&
    matchSearch(state.dashboard.province, store.province) &&
    matchSearch(state.dashboard.storeId, store.code, store.name, store.nameZh, store.city)
  );
  const ids = new Set(selectedStores.map(store => store.id));
  const rows = capacityRows().filter(row => ids.has(row.storeId) && (!state.dashboard.gender || row.gender === state.dashboard.gender));
  return { stores: selectedStores, rows };
}

function renderDashboard() {
  const { stores, rows } = dashboardSelection();
  const season = state.dashboard.season;
  const total = rows.reduce((sum, row) => sum + row[season], 0);
  const spring = rows.reduce((sum, row) => sum + row.spring, 0);
  const fall = rows.reduce((sum, row) => sum + row.fall, 0);
  const maintained = stores.filter(store => store.province !== '待维护').length;
  $('#filter-count').textContent = stores.length;
  $('#dashboard-kpis').innerHTML = [
    [t('storeCount'), stores.length, t('activeStores')],
    [t('currentCapacity'), formatInteger(total), season === 'spring' ? `${t('spring')} SKU` : `${t('fall')} SKU`],
    [t('seasonCompare'), `${formatInteger(spring)} / ${formatInteger(fall)}`, t('capacityCompare')],
    [t('provinceComplete'), `${maintained}/${stores.length}`, t('supplement')]
  ].map((item, index) => `<article class="kpi-card ${index === 1 ? 'accent' : ''}" data-index="0${index + 1}"><span class="label">${item[0]}</span><strong>${item[1]}</strong><small>${item[2]}</small></article>`).join('');

  const storeMap = new Map(state.data.stores.map(store => [store.id, store]));
  const byProvince = {};
  for (const row of rows) {
    const province = storeMap.get(row.storeId)?.province || '待维护';
    byProvince[province] = (byProvince[province] || 0) + row[season];
  }
  const provinceEntries = Object.entries(byProvince).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...provinceEntries.map(([, value]) => value), 1);
  $('#province-chart').innerHTML = provinceEntries.slice(0, 10).map(([province, value]) => `<div class="bar-row"><span>${escapeHtml(province)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, value / max * 100)}%"></div></div><strong>${formatInteger(value)}</strong></div>`).join('') || `<div class="empty-state"><p>${t('noData')}</p></div>`;

  const women = rows.filter(row => row.gender === 'W').reduce((sum, row) => sum + row[season], 0);
  const men = rows.filter(row => row.gender === 'M').reduce((sum, row) => sum + row[season], 0);
  const genderTotal = women + men || 1;
  $('#gender-chart').innerHTML = `<div class="gender-stack"><div class="gender-visual"><span style="width:${women / genderTotal * 100}%"></span><span style="width:${men / genderTotal * 100}%"></span></div><div class="gender-legend"><div><span>${t('women')}</span><strong>${formatInteger(women)}</strong></div><div><span>${t('men')}</span><strong>${formatInteger(men)}</strong></div></div></div>`;

  const byStore = new Map();
  for (const row of rows) {
    const current = byStore.get(row.storeId) || { spring: 0, fall: 0, W: 0, M: 0 };
    current.spring += row.spring; current.fall += row.fall; current[row.gender] += row[season];
    byStore.set(row.storeId, current);
  }
  const ranked = [...byStore].sort((a, b) => b[1][season] - a[1][season]).slice(0, 8);
  $('#store-ranking').innerHTML = `<div class="rank-row head"><span>${t('rank')}</span><span>${t('store')}</span><span class="num">${t('women')}</span><span class="num">${t('men')}</span><span class="num">${t('total')}</span></div>` + ranked.map(([storeId, values], index) => {
    const store = storeMap.get(storeId);
    return `<div class="rank-row"><span class="rank-num">${String(index + 1).padStart(2, '0')}</span><strong>${escapeHtml(storeName(store) || storeId)}</strong><span class="num">${formatInteger(values.W)}</span><span class="num">${formatInteger(values.M)}</span><span class="num">${formatInteger(values[season])}</span></div>`;
  }).join('');

  renderZoneAnalysis(rows, storeMap, season);
  renderAreaEfficiency(byStore, storeMap, season);
}

/* ---- 深度分析：Zone 级明细 ---- */
function renderZoneAnalysis(rows, storeMap, season) {
  const host = $('#zone-analysis');
  if (!host) return;
  const byZone = new Map();
  for (const row of rows) {
    const key = `${row.storeId}|${row.gender}|${row.zone}`;
    const cur = byZone.get(key) || { capacity: 0, storeId: row.storeId, gender: row.gender, zone: row.zone };
    cur.capacity += row[season];
    byZone.set(key, cur);
  }
  const zones = [...byZone.values()].sort((a, b) => b.capacity - a.capacity);
  if (!zones.length) {
    host.innerHTML = `<div class="empty-state" style="padding:20px"><p>${t('noData')}</p></div>`;
    return;
  }
  const max = zones[0].capacity || 1;
  const top = zones.slice(0, 25);
  const html = [`<div class="zt-head"><span>门店</span><span>性别</span><span>分区</span><span class="zt-cap">容量</span><span>占比</span></div>`];
  html.push(`<div class="zone-scroll">`);
  for (const z of zones) {
    const store = storeMap.get(z.storeId);
    const pct = (z.capacity / zones.reduce((s, x) => s + x.capacity, 0) * 100).toFixed(1);
    html.push(`<div class="zt-row"><strong>${escapeHtml(storeName(store) || z.storeId)}</strong><span>${z.gender === 'W' ? '女' : '男'}</span><span>${escapeHtml(z.zone)}</span><span class="zt-cap">${formatInteger(z.capacity)}</span><div class="zt-bar"><span style="width:${Math.max(3, z.capacity / max * 100)}%"></span></div></div>`);
  }
  html.push(`</div>`);
  host.innerHTML = html.join('');
}

/* ---- 深度分析：面积效率（SKU 容量 / ㎡） ---- */
function renderAreaEfficiency(byStore, storeMap, season) {
  const host = $('#area-efficiency');
  if (!host) return;
  const rowsWithArea = [];
  for (const [storeId, values] of byStore) {
    const store = storeMap.get(storeId);
    if (!store || !store.sellingArea) continue;
    rowsWithArea.push({
      name: storeName(store) || store.code,
      province: store.province,
      area: Number(store.sellingArea),
      capacity: values[season],
      eff: values[season] / store.sellingArea
    });
  }
  rowsWithArea.sort((a, b) => b.eff - a.eff);
  if (!rowsWithArea.length) {
    host.innerHTML = `<div class="empty-state" style="padding:20px"><p>缺少门店面积数据，无法计算坪效。请在「门店管理」补充营业面积。</p></div>`;
    return;
  }
  const maxEff = Math.max(...rowsWithArea.map(r => r.eff), 0.1);
  const avgEff = rowsWithArea.reduce((s, r) => s + r.eff, 0) / rowsWithArea.length;
  const top = rowsWithArea.slice(0, 12);
  const html = [`<div class="eff-legend"><span><i class="lg-cap"></i>容量（SKU）</span><span><i class="lg-area"></i>面积占比（相对最大店）</span><span style="margin-left:auto">中位效率: <b>${avgEff.toFixed(1)} SKU/㎡</b></span></div>`];
  html.push(`<div class="area-eff">`);
  for (const r of top) {
    const capPct = Math.max(2, r.capacity / (top[0].capacity || 1) * 100);
    const areaPct = Math.max(2, r.area / (top[0].area || 1) * 100);
    const flag = r.eff > avgEff * 1.3 ? ' 🔥' : r.eff < avgEff * 0.7 ? ' 💤' : '';
    html.push(`<div class="area-row">
      <div class="area-row-head"><strong>${escapeHtml(r.name)}${flag}</strong><span class="eff">${r.eff.toFixed(1)} SKU/㎡</span></div>
      <div class="area-bar"><div class="fill-area" style="width:${areaPct}%"></div><div class="fill-cap" style="width:${capPct}%"></div></div>
      <div class="area-sub"><span>容量 ${formatInteger(r.capacity)} · 面积 ${r.area}㎡</span><span>${r.province}</span></div>
    </div>`);
  }
  html.push(`</div><div style="padding:0 16px 14px;font-size:10px;color:var(--muted)">🔥 = 效率显著高于均值（>130%）　💤 = 明显偏低（&lt;70%）。蓝条=容量，红条=面积占比：红长蓝短 = 面积大但容量产出低。</div>`);
  host.innerHTML = html.join('');
}

function availableStoresForEntry() {
  return state.data.stores.filter(store => store.active !== false && (!state.entry.province || store.province === state.entry.province));
}

function renderEntrySelectors() {
  const stores = availableStoresForEntry();
  const storeSelect = $('#entry-store');
  // input+datalist 模式：只更新 datalist，不打断用户输入
  if (storeSelect.tagName === 'INPUT') {
    if (document.activeElement !== storeSelect) {
      const selected = stores.find(store => store.id === state.entry.storeId);
      storeSelect.value = selected ? `${selected.code} · ${storeName(selected)}` : (state.entry.storeQuery || '');
    }
    const dl = $('#store-list-entry');
    if (dl) dl.innerHTML = stores.map(store => option(store.id, `${store.code} · ${storeName(store)}`)).join('');
  } else {
    storeSelect.innerHTML = option('', t('selectStore')) + stores.map(store => option(store.id, `${store.code} · ${storeName(store)}`, store.id === state.entry.storeId)).join('');
  }
  const provinceInput = $('#entry-province');
  if (provinceInput && provinceInput.tagName === 'INPUT' && document.activeElement !== provinceInput) {
    provinceInput.value = state.entry.province || '';
  }
  $('#entry-gender').innerHTML = option('W', t('womenLong')) + option('M', t('menLong'));
  $('#entry-gender').value = state.entry.gender;
  if (state.entry.storeId && !stores.some(store => store.id === state.entry.storeId)) {
    state.entry.storeId = ''; state.entry.zone = '';
  }
  const zones = unique(state.data.zones.filter(zone => zone.storeId === state.entry.storeId && zone.gender === state.entry.gender).map(zone => zone.name));
  const zoneInput = $('#entry-zone');
  if (zoneInput.tagName === 'INPUT') {
    renderZoneDatalist();
    if (document.activeElement !== zoneInput && state.entry.zone && zones.includes(state.entry.zone)) {
      zoneInput.value = state.entry.zone;
    }
    if (state.entry.zone && !zones.includes(state.entry.zone)) state.entry.zone = '';
  } else {
    zoneInput.innerHTML = option('', t('selectZone')) + zones.map(zone => option(zone, zone, zone === state.entry.zone)).join('');
    if (state.entry.zone && !zones.includes(state.entry.zone)) state.entry.zone = '';
  }
  renderFixtureEntry();
}

function currentCounts() {
  return state.data.counts.filter(count => count.storeId === state.entry.storeId && count.gender === state.entry.gender && count.zone === state.entry.zone);
}

function renderFixtureEntry() {
  const container = $('#fixture-groups');
  const store = state.data.stores.find(item => item.id === state.entry.storeId);
  if (!store || !state.entry.zone) {
    $('#voice-batch-open').disabled = true;
    $('#entry-context').innerHTML = `<div><span>${t('currentPosition')}</span><strong>${t('chooseFirst')}</strong></div><span class="context-code">—</span>`;
    container.className = 'fixture-groups empty-state';
    container.innerHTML = `<div class="empty-illustration"><span></span><span></span><span></span></div><strong>${t('emptyTitle')}</strong><p>${t('emptyBody')}</p>`;
    renderEntryTotals([]); return;
  }
  $('#voice-batch-open').disabled = false;
  $('#entry-context').innerHTML = `<div><span>${t('currentPosition')}</span><strong>${escapeHtml(storeName(store))} · ${state.entry.gender === 'W' ? t('women') : t('men')} · ${escapeHtml(state.entry.zone)}</strong></div><span class="context-code">${escapeHtml(store.code)}</span>`;
  const counts = currentCounts();
  const countMap = new Map(counts.map(count => [count.fixtureId, count.quantity]));
  const activeFixtures = state.data.fixtures.filter(item => item.active !== false);
  const groups = Map.groupBy
    ? Map.groupBy(activeFixtures, item => normalizeFixtureCategory(item.category))
    : activeFixtures.reduce((map, item) => {
      const category = normalizeFixtureCategory(item.category);
      return map.set(category, [...(map.get(category) || []), item]);
    }, new Map());
  const ruleMap = rulesByFixture();
  container.className = 'fixture-groups';
  container.innerHTML = [...groups].map(([category, fixtures]) => `<section class="fixture-group"><div class="fixture-group-head"><h3>${escapeHtml(fixtureCategoryLabel(category))}</h3><span>${fixtures.length} TYPES / 种</span></div><div class="fixture-grid">${fixtures.map(fixture => {
    const quantity = countMap.get(fixture.id) || 0;
    const rule = ruleMap.get(fixture.id) || { spring: 0, fall: 0 };
    return `<article class="fixture-card ${quantity ? 'has-value' : ''}" data-fixture-card="${escapeHtml(fixture.id)}"><div class="fixture-name">${escapeHtml(fixture.label)}</div><div class="fixture-meta"><span>${t('spring')} ${rule.spring}</span><span>${t('fall')} ${rule.fall}</span></div><div class="counter"><button type="button" data-step="-1" aria-label="−">−</button><input class="fixture-count" inputmode="numeric" min="0" step="1" value="${quantity}" data-fixture-id="${escapeHtml(fixture.id)}" aria-label="${escapeHtml(fixtureDisplayName(fixture))}"><button type="button" data-step="1" aria-label="+">+</button></div></article>`;
  }).join('')}</div></section>`).join('');
  renderEntryTotals(counts);
}

function openBatchEntry() {
  if (!state.entry.storeId || !state.entry.zone) return toast('请先选择门店和分区', 'error');
  state.batchMatches = [];
  $('#batch-transcript').value = '';
  $('#batch-preview').innerHTML = '<p class="batch-placeholder">输入或说出设施数量后，点击“解析并生成预览”。</p>';
  $('#batch-issues').innerHTML = '';
  $('#batch-confirm').disabled = true;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  $('#batch-listen').disabled = !SpeechRecognition;
  $('#speech-note').textContent = SpeechRecognition
    ? '点击左侧按钮说话，也可以直接输入一句话。'
    : '当前浏览器不支持网页语音识别，请在右侧输入一句话。';
  $('#batch-entry-dialog').showModal();
}

function closeBatchEntry() {
  $('#batch-entry-dialog').close();
}

function renderBatchPreview() {
  const transcript = $('#batch-transcript').value.trim();
  const result = parseBatchTranscript(transcript, state.data.fixtures.filter(item => item.active !== false));
  const countMap = new Map(currentCounts().map(count => [count.fixtureId, Number(count.quantity || 0)]));
  state.batchMatches = result.matches;
  $('#batch-preview').innerHTML = result.matches.length ? result.matches.map(match => `
    <div class="batch-preview-row" data-batch-fixture="${escapeHtml(match.fixtureId)}">
      <div><strong>${escapeHtml(match.fixtureName)}</strong><small>${escapeHtml(match.phrase)}</small></div>
      <span>${formatInteger(countMap.get(match.fixtureId) || 0)}</span><b>→</b><em>${formatInteger(match.quantity)}</em>
    </div>`).join('') : '<p class="batch-placeholder">没有可写入的设施，请修改表达后重新解析。</p>';
  $('#batch-issues').innerHTML = result.issues.length ? `<strong>需要检查</strong>${result.issues.map(issue => `<p><span>${escapeHtml(issue.phrase)}</span>${escapeHtml(issue.message)}</p>`).join('')}` : '';
  $('#batch-confirm').disabled = !result.matches.length;
}

function startBatchListening() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return toast('当前浏览器不支持语音识别，请改用文字输入', 'error');
  const recognition = new SpeechRecognition();
  recognition.lang = 'zh-CN';
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.onstart = () => {
    $('#batch-listen').classList.add('listening');
    $('#batch-listen strong').textContent = '正在聆听…';
    $('#speech-note').textContent = '请说出设施名称和数量，说完后稍等片刻。';
  };
  recognition.onresult = event => {
    $('#batch-transcript').value = [...event.results].map(result => result[0].transcript).join('，');
    renderBatchPreview();
  };
  recognition.onerror = event => {
    const messages = { 'not-allowed': '麦克风权限未开启，请允许访问或改用文字输入。', 'no-speech': '没有听到内容，请重试或改用文字输入。', network: '语音服务暂时不可用，请改用文字输入。' };
    $('#speech-note').textContent = messages[event.error] || `语音识别失败：${event.error || '未知错误'}`;
  };
  recognition.onend = () => {
    $('#batch-listen').classList.remove('listening');
    $('#batch-listen strong').textContent = '开始说话';
  };
  recognition.start();
}

async function confirmBatchEntry() {
  if (!state.batchMatches.length || !state.entry.storeId || !state.entry.zone) return;
  for (const match of state.batchMatches) {
    const record = await repository.upsertCount({
      storeId: state.entry.storeId,
      gender: state.entry.gender,
      zone: state.entry.zone,
      fixtureId: match.fixtureId,
      quantity: match.quantity,
      updatedBy: state.session?.user?.email || '本地用户'
    });
    const index = state.data.counts.findIndex(item => item.id === record.id);
    if (index >= 0) state.data.counts[index] = record; else state.data.counts.push(record);
  }
  const savedCount = state.batchMatches.length;
  state.batchMatches = [];
  closeBatchEntry();
  renderFixtureEntry();
  await renderSyncStatus();
  $('#entry-save-state').innerHTML = `<span></span>${t('pendingSave')}`;
  toast(`已批量写入 ${savedCount} 项设施数量`);
}

function renderEntryTotals(counts = currentCounts()) {
  const totals = calculateCapacity(counts, state.data.rules);
  const totalQuantity = counts.reduce((sum, count) => sum + Number(count.quantity || 0), 0);
  $('#entry-spring-total').textContent = formatInteger(totals.spring);
  $('#entry-spring-total').dataset.value = totals.spring;
  $('#entry-fall-total').textContent = formatInteger(totals.fall);
  $('#entry-fall-total').dataset.value = totals.fall;
  $('#entry-fixture-total').textContent = formatInteger(totalQuantity);
  $('#entry-fixture-types').textContent = `${counts.filter(count => count.quantity > 0).length} / ${state.data.fixtures.length}`;
}

async function saveFixtureInput(input) {
  if (!state.entry.storeId || !state.entry.zone) return;
  try {
    const quantity = normalizeCount(input.value);
    const record = await repository.upsertCount({
      storeId: state.entry.storeId,
      gender: state.entry.gender,
      zone: state.entry.zone,
      fixtureId: input.dataset.fixtureId,
      quantity,
      updatedBy: state.session?.user?.email || '本地用户'
    });
    const index = state.data.counts.findIndex(item => item.id === record.id);
    if (index >= 0) state.data.counts[index] = record; else state.data.counts.push(record);
    input.closest('.fixture-card').classList.toggle('has-value', quantity > 0);
    renderEntryTotals();
    await renderSyncStatus();
    $('#entry-save-state').innerHTML = `<span></span>${t('pendingSave')}`;
  } catch (error) {
    input.value = '0';
    toast(error.message, 'error');
  }
}

function renderStores() {
  const query = ($('#store-search')?.value || '').trim().toLowerCase();
  const stores = state.data.stores.filter(store => !query || [store.nameZh, store.name, store.code, store.city, store.manager].some(value => String(value || '').toLowerCase().includes(query)));
  $('#store-total').textContent = stores.length;
  $('#stores-body').innerHTML = stores.map(store => {
    const displayName = storeName(store);
    const original = displayName !== store.name ? `<small class="store-original">${t('originalName')}: ${escapeHtml(store.name)}</small>` : '';
    return `<tr data-store-id="${escapeHtml(store.id)}"><td><span class="store-name">${escapeHtml(displayName)}</span>${original}</td><td><span class="context-code">${escapeHtml(store.code)}</span></td><td>${escapeHtml(store.province)} / ${escapeHtml(store.city)}</td><td>${escapeHtml(store.manager)}</td><td>${formatInteger(store.sellingArea)} ㎡</td><td>${(store.genders || []).map(gender => `<span class="tag">${gender === 'W' ? t('women') : t('men')}</span>`).join(' ')}</td><td><span class="tag ${store.active !== false ? 'active' : ''}">${store.active !== false ? t('enabled') : t('disabled')}</span></td><td>›</td></tr>`;
  }).join('');
}

function openStoreDialog(store = null) {
  const editing = Boolean(store);
  $('#store-form').innerHTML = `
    <div class="dialog-head"><div><span class="eyebrow">STORE MASTER</span><h2>${editing ? '编辑门店' : '新增门店'}</h2></div><button type="button" class="dialog-close" aria-label="关闭">×</button></div>
    <input type="hidden" id="store-edit-id" value="${escapeHtml(store?.id || '')}">
    <div class="dialog-grid">
      <label><span>门店编码</span><input id="store-edit-code" required value="${escapeHtml(store?.code || '')}"></label>
      <label><span>原始门店名称</span><input id="store-edit-name" required value="${escapeHtml(store?.name || '')}"></label>
      <label><span>中文门店名称</span><input id="store-edit-name-zh" required value="${escapeHtml(store?.nameZh || store?.name || '')}"></label>
      <label><span>省份</span><input id="store-edit-province" required value="${escapeHtml(store?.province || '')}"></label>
      <label><span>城市</span><input id="store-edit-city" required value="${escapeHtml(store?.city || '')}"></label>
      <label><span>负责人</span><input id="store-edit-manager" value="${escapeHtml(store?.manager || '')}"></label>
      <label><span>店型</span><input id="store-edit-type" value="${escapeHtml(store?.storeType || '正价店')}"></label>
      <label><span>总面积（㎡）</span><input id="store-edit-total-area" type="number" min="0" step="0.01" value="${store?.totalArea || 0}"></label>
      <label><span>销售面积（㎡）</span><input id="store-edit-selling-area" type="number" min="0" step="0.01" value="${store?.sellingArea || 0}"></label>
    </div>
    <div class="dialog-options">
      <label><input type="checkbox" id="store-edit-w" ${(store?.genders || ['W']).includes('W') ? 'checked' : ''}> 女装</label>
      <label><input type="checkbox" id="store-edit-m" ${(store?.genders || ['M']).includes('M') ? 'checked' : ''}> 男装</label>
      <label><input type="checkbox" id="store-edit-active" ${store?.active !== false ? 'checked' : ''}> 启用门店</label>
    </div>
    <div class="dialog-actions"><button type="button" class="button quiet dialog-cancel">取消</button><button type="submit" class="button ink">保存门店</button></div>`;
  $('#store-dialog').showModal();
  $('#store-form .dialog-close').addEventListener('click', () => $('#store-dialog').close());
  $('#store-form .dialog-cancel').addEventListener('click', () => $('#store-dialog').close());
}

async function saveStore(event) {
  event.preventDefault();
  const existingId = $('#store-edit-id').value;
  const code = $('#store-edit-code').value.trim();
  const name = $('#store-edit-name').value.trim();
  const nameZh = $('#store-edit-name-zh').value.trim();
  if (!code || !name) return toast('门店编码和名称不能为空', 'error');
  const duplicate = state.data.stores.find(store => store.code === code && store.name === name && store.id !== existingId);
  if (duplicate) return toast('相同编码与名称的门店已经存在', 'error');
  const genders = [$('#store-edit-w').checked && 'W', $('#store-edit-m').checked && 'M'].filter(Boolean);
  if (!genders.length) return toast('至少选择一个服装分类', 'error');
  const store = {
    ...(state.data.stores.find(item => item.id === existingId) || {}),
    id: existingId || `store-${code}-${Date.now().toString(36)}`,
    code,
    name,
    nameZh: nameZh || name,
    province: $('#store-edit-province').value.trim() || '待维护',
    city: $('#store-edit-city').value.trim() || '待维护',
    manager: $('#store-edit-manager').value.trim() || '待维护',
    storeType: $('#store-edit-type').value.trim() || '正价店',
    totalArea: Number($('#store-edit-total-area').value || 0),
    sellingArea: Number($('#store-edit-selling-area').value || 0),
    genders,
    active: $('#store-edit-active').checked,
    updatedBy: state.session?.user?.email || '本地用户'
  };
  const saved = await repository.upsert('stores', store);
  const index = state.data.stores.findIndex(item => item.id === saved.id);
  if (index >= 0) state.data.stores[index] = saved; else state.data.stores.push(saved);
  $('#store-dialog').close();
  renderFilterOptions(); renderStores(); renderDashboard(); await renderSyncStatus();
  toast(existingId ? '门店信息已更新' : '新门店已创建');
}

function renderRules() {
  const ruleMap = rulesByFixture();
  $('#rules-grid').innerHTML = state.data.fixtures.map(fixture => {
    const rule = ruleMap.get(fixture.id) || { spring: 0, fall: 0 };
    return `<article class="rule-card"><div class="rule-head"><span class="rule-category">${escapeHtml(fixtureCategoryLabel(fixture.category))}</span><span class="context-code">${String(fixture.sortOrder).padStart(2, '0')}</span></div><h3>${escapeHtml(fixture.label)}</h3><div class="rule-values"><label><span>春夏 / 件</span><input type="number" min="0" value="${rule.spring}" data-rule="spring" data-rule-id="${escapeHtml(rule.id)}"></label><label><span>秋冬 / 件</span><input type="number" min="0" value="${rule.fall}" data-rule="fall" data-rule-id="${escapeHtml(rule.id)}"></label></div></article>`;
  }).join('');
}

async function saveRuleInput(input) {
  const rule = state.data.rules.find(item => item.id === input.dataset.ruleId);
  if (!rule) return;
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0) {
    input.value = rule[input.dataset.rule];
    return toast('容量规则必须是非负数字', 'error');
  }
  const saved = await repository.upsert('rules', {
    ...rule,
    [input.dataset.rule]: value,
    version: Number(rule.version || 1) + 1,
    updatedBy: state.session?.user?.email || '本地用户'
  });
  const index = state.data.rules.findIndex(item => item.id === saved.id);
  state.data.rules[index] = saved;
  renderDashboard(); renderEntryTotals(); await renderSyncStatus();
  toast('容量规则已更新');
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function exportSummary() {
  const storeMap = new Map(state.data.stores.map(store => [store.id, store]));
  const rows = capacityRows().map(row => {
    const store = storeMap.get(row.storeId) || {};
    return [store.province, store.city, store.code, store.nameZh || store.name, store.name, row.gender === 'W' ? '女装' : '男装', row.spring, row.fall];
  });
  const csv = [['省份', '城市', '门店编码', '中文门店名称', '原始门店名称', '分类', '春夏SKU容量', '秋冬SKU容量'], ...rows]
    .map(row => row.map(csvCell).join(',')).join('\r\n');
  downloadFile(`门店SKU容量汇总_${new Date().toISOString().slice(0, 10)}.csv`, `\ufeff${csv}`, 'text/csv;charset=utf-8');
}

async function exportBackup() {
  const snapshot = await repository.getSnapshot();
  snapshot.exportedAt = new Date().toISOString();
  downloadFile(`门店SKU容量备份_${snapshot.exportedAt.slice(0, 10)}.json`, JSON.stringify(snapshot, null, 2), 'application/json');
}

function parseCsvLine(line) {
  const cells = []; let cell = ''; let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && quoted && line[index + 1] === '"') { cell += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { cells.push(cell.trim()); cell = ''; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function importStoresCsv() {
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = '.csv,text/csv';
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0]; if (!file) return;
    const lines = (await file.text()).replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean);
    const rows = lines.slice(1).map(parseCsvLine);
    let imported = 0;
    for (const [code, name, nameZh = name, province, city, manager, genders = 'W/M'] of rows) {
      if (!code || !name) continue;
      const id = `store-${code}-${Date.now().toString(36)}-${imported}`;
      const store = await repository.upsert('stores', { id, code, name, nameZh: nameZh || name, province: province || '待维护', city: city || '待维护', manager: manager || '待维护', storeType: '正价店', totalArea: 0, sellingArea: 0, genders: genders.split(/[\/、 ]/).filter(value => ['W', 'M'].includes(value)), active: true });
      state.data.stores.push(store); imported += 1;
    }
    renderFilterOptions(); renderStores(); renderDashboard(); await renderSyncStatus();
    toast(`已导入 ${imported} 家门店`);
  });
  picker.click();
}

async function renderSyncStatus() {
  const pending = await repository.getPending();
  $('#pending-count').textContent = pending.length;
  $('#sidebar-pending').textContent = pending.length ? `${pending.length} 条修改等待同步` : (state.cloud?.configured ? '云端已连接' : '数据保存在本机');
  $('#sidebar-status').textContent = state.cloud?.configured ? (state.session ? '云端协作已登录' : '云端已配置') : '本地演示模式';
  $('#sidebar-status-light').className = `status-light ${state.session ? 'online' : pending.length ? 'pending' : 'local'}`;
  $('#connection-badge').textContent = state.session ? 'ONLINE' : state.cloud?.configured ? 'READY' : 'LOCAL';
  $('#connection-badge').className = `connection-badge ${state.session ? 'online' : 'local'}`;
  $('#notice-strip').style.display = state.session ? 'none' : 'flex';
  const lastSync = localStorage.getItem('store-capacity-last-sync');
  $('#last-sync').textContent = lastSync ? new Date(lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '—';
}

function rerenderAll() {
  renderFilterOptions(); renderDashboard(); renderEntrySelectors(); renderStores(); renderRules();
}

async function saveCloudConfig(event) {
  event.preventDefault();
  const config = { url: $('#supabase-url').value.trim(), anonKey: $('#supabase-key').value.trim() };
  if (!config.url || !config.anonKey) return toast('请填写 Project URL 和 Anon public key', 'error');
  state.cloud = new SupabaseClient(config);
  localStorage.setItem('store-capacity-cloud', JSON.stringify(config));
  try {
    await state.cloud.testConnection();
    toast('Supabase 配置有效，请继续登录');
  } catch (error) {
    toast(`配置已保存，但连接测试失败：${error.message}`, 'error');
  }
  await renderSyncStatus();
}

async function loginCloud(event) {
  event.preventDefault();
  if (!state.cloud?.configured) return toast('请先配置 Supabase', 'error');
  const email = $('#login-email').value.trim();
  const password = $('#login-password').value;
  try {
    state.session = await state.cloud.signIn(email, password);
    sessionStorage.setItem('store-capacity-session', JSON.stringify({ accessToken: state.session.access_token, user: state.session.user }));
    await pullCloudData();
    toast(`已登录：${state.session.user?.email || email}`);
  } catch (error) {
    toast(`登录失败：${error.message}`, 'error');
  }
  await renderSyncStatus();
}

async function pullCloudData() {
  if (!state.session || !state.cloud?.configured) return;
  const remote = await state.cloud.pullSnapshot();
  const local = await repository.getSnapshot();
  const merged = mergeSnapshots(local, remote);
  const migration = migrateSnapshotToSeed(merged, state.seed);
  await repository.replaceSnapshot(migration.snapshot);
  state.data = migration.snapshot;
  localStorage.setItem('store-capacity-last-sync', new Date().toISOString());
  rerenderAll();
  await renderSyncStatus();
}

async function syncPending() {
  if (!state.session || !state.cloud?.configured) return toast('请先在协作设置中登录', 'error');
  const pending = await repository.getPending();
  try {
    if (pending.length) {
      const ids = await state.cloud.upsertPending(pending);
      await repository.markSynced(ids);
    }
    await pullCloudData();
    $('#entry-save-state').innerHTML = `<span></span>${t('synced')}`;
    toast(pending.length ? `已同步 ${pending.length} 条修改` : '云端数据已刷新');
  } catch (error) {
    toast(`同步失败，本地修改仍已保留：${error.message}`, 'error');
  }
  await renderSyncStatus();
}

async function initializeCloud() {
  if (!state.session || !state.cloud?.configured) return toast('请先使用管理员账号登录', 'error');
  try {
    const snapshot = await repository.getSnapshot();
    await state.cloud.pushSnapshot(snapshot);
    const pending = await repository.getPending();
    await repository.markSynced(pending.map(item => item.record.id));
    localStorage.setItem('store-capacity-last-sync', new Date().toISOString());
    await renderSyncStatus();
    toast(`初始数据已上传：${snapshot.stores.length} 家门店`);
  } catch (error) {
    toast(`首次上传失败：${error.message}`, 'error');
  }
}

async function clearCloudConfig() {
  localStorage.removeItem('store-capacity-cloud');
  sessionStorage.removeItem('store-capacity-session');
  state.session = null; state.cloud = new SupabaseClient();
  $('#supabase-url').value = ''; $('#supabase-key').value = '';
  await renderSyncStatus();
  toast('云端配置已清除，本地数据不受影响');
}

function bindEvents() {
  $$('[data-lang]').forEach(button => button.addEventListener('click', () => {
    state.language = button.dataset.lang;
    localStorage.setItem('store-capacity-language', state.language);
    applyLanguage();
  }));
  $$('[data-nav]').forEach(button => button.addEventListener('click', () => goTo(button.dataset.nav)));
  $$('[data-nav-jump]').forEach(button => button.addEventListener('click', () => goTo(button.dataset.navJump)));
  const resolveEntryStore = () => {
    const typed = ($('#entry-store').value || '').trim().toLowerCase();
    if (!typed) { state.entry.storeId = ''; return; }
    const all = availableStoresForEntry();
    const hit = all.find(store =>
      String(store.code).toLowerCase() === typed ||
      String(store.nameZh || '').toLowerCase() === typed ||
      String(store.name || '').toLowerCase() === typed ||
      `${store.code} · ${storeName(store)}`.toLowerCase() === typed ||
      store.id.toLowerCase() === typed
    ) || all.find(store =>
      String(store.code).toLowerCase().includes(typed) ||
      String(store.nameZh || '').toLowerCase().includes(typed) ||
      `${store.code} · ${storeName(store)}`.toLowerCase().includes(typed)
    );
    state.entry.storeId = hit ? hit.id : '';
    // 把匹配结果写回输入框（用户看到的变成规范名称）
    if (hit) {
      const storeInput = $('#entry-store');
      if (storeInput && document.activeElement !== storeInput) {
        storeInput.value = `${hit.code} · ${storeName(hit)}`;
      }
      const provinceInput = $('#entry-province');
      if (provinceInput && provinceInput.tagName === 'INPUT') provinceInput.value = hit.province || '';
    }
  };
  const bindEntrySearch = (selector, commit) => {
    const el = $(selector);
    if (!el) return;
    el.addEventListener('input', () => { renderEntrySelectors(); });
    el.addEventListener('change', () => { commit(); state.entry.zone = ''; renderEntrySelectors(); });
  };
  bindEntrySearch('#entry-province', () => {
    const typed = ($('#entry-province').value || '').trim();
    const provinces = unique(state.data.stores.filter(s => s.active !== false).map(s => s.province));
    state.entry.province = provinces.find(province => province === typed || province.includes(typed)) || '';
    if (state.entry.province && $('#entry-province')) $('#entry-province').value = state.entry.province;
  });
  bindEntrySearch('#entry-store', resolveEntryStore);
  $('#entry-zone').addEventListener('input', () => { state.entry.zone = ($('#entry-zone').value || '').trim().toUpperCase(); renderFixtureEntry(); });
  $('#entry-zone').addEventListener('change', () => { renderFixtureEntry(); });
  $('#entry-gender').addEventListener('change', event => { state.entry.gender = event.target.value; state.entry.zone = ''; renderEntrySelectors(); });
  $('#entry-zone').addEventListener('change', event => { state.entry.zone = event.target.value; renderFixtureEntry(); });
  $('#fixture-groups').addEventListener('change', event => { if (event.target.matches('.fixture-count')) saveFixtureInput(event.target); });
  $('#fixture-groups').addEventListener('click', event => {
    const step = event.target.closest('[data-step]');
    if (!step) return;
    const input = step.parentElement.querySelector('.fixture-count');
    input.value = Math.max(0, Number(input.value || 0) + Number(step.dataset.step));
    saveFixtureInput(input);
  });
  $('#voice-batch-open').addEventListener('click', openBatchEntry);
  $('#batch-listen').addEventListener('click', startBatchListening);
  $('#batch-parse').addEventListener('click', renderBatchPreview);
  $('#batch-confirm').addEventListener('click', confirmBatchEntry);
  $$('[data-batch-close]').forEach(button => button.addEventListener('click', closeBatchEntry));
  $('#batch-transcript').addEventListener('input', () => {
    state.batchMatches = [];
    $('#batch-confirm').disabled = true;
  });
  $('#dashboard-province').addEventListener('input', event => { state.dashboard.province = event.target.value; renderDashboard(); });
  $('#dashboard-store').addEventListener('input', event => { state.dashboard.storeId = event.target.value; renderDashboard(); });
  $('#dashboard-gender').addEventListener('change', event => { state.dashboard.gender = event.target.value; renderDashboard(); });
  $('#dashboard-season').addEventListener('change', event => { state.dashboard.season = event.target.value; renderDashboard(); });
  $('#store-search').addEventListener('input', renderStores);
  $('#stores-body').addEventListener('click', event => {
    const row = event.target.closest('[data-store-id]');
    if (row) openStoreDialog(state.data.stores.find(store => store.id === row.dataset.storeId));
  });
  $('#add-store').addEventListener('click', () => openStoreDialog());
  $('#import-stores').addEventListener('click', importStoresCsv);
  $('#store-form').addEventListener('submit', saveStore);
  $('#rules-grid').addEventListener('change', event => { if (event.target.matches('[data-rule]')) saveRuleInput(event.target); });
  $('#export-summary').addEventListener('click', exportSummary);
  $('#export-backup').addEventListener('click', exportBackup);
  $('#supabase-form').addEventListener('submit', saveCloudConfig);
  $('#login-form').addEventListener('submit', loginCloud);
  $('#clear-cloud').addEventListener('click', clearCloudConfig);
  $('#sync-now').addEventListener('click', syncPending);
  $('#collab-sync').addEventListener('click', syncPending);
  $('#cloud-initialize').addEventListener('click', initializeCloud);
}

async function init() {
  const response = await fetch('./data/seed.json');
  if (!response.ok) throw new Error('无法读取初始数据');
  const seed = await response.json();
  state.seed = seed;
  await repository.initialize(seed);
  state.data = await repository.getSnapshot();
  const migration = migrateSnapshotToSeed(state.data, seed);
  if (migration.changed) {
    const pending = remapPendingChanges(await repository.getPending(), migration.idMap);
    state.data = migration.snapshot;
    await repository.replaceSnapshot(state.data);
    await repository.replacePending(pending);
  }
  const config = JSON.parse(localStorage.getItem('store-capacity-cloud') || '{}');
  const savedSession = JSON.parse(sessionStorage.getItem('store-capacity-session') || 'null');
  state.session = savedSession ? { access_token: savedSession.accessToken, user: savedSession.user } : null;
  state.cloud = new SupabaseClient({ ...config, accessToken: savedSession?.accessToken || '' });
  $('#supabase-url').value = config.url || '';
  $('#supabase-key').value = config.anonKey || '';
  bindEvents();
  applyLanguage();
  await renderSyncStatus();
  const lastSync = localStorage.getItem('store-capacity-last-sync');
  $('#last-sync').textContent = lastSync ? new Date(lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '—';
  if (state.session) {
    pullCloudData().catch(error => toast(`云端刷新失败：${error.message}`, 'error'));
    setInterval(() => pullCloudData().catch(() => {}), 30000);
  }
}

init().catch(error => {
  console.error(error);
  toast(`启动失败：${error.message}`, 'error');
});
