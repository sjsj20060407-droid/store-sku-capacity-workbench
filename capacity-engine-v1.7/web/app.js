const state = { dashboard: null, runs: [], currentRun: null, importToken: null, importSummary: null, insightMetric: "style", agentConfigured: false, agentMessages: [], agentBusy: false, agentUploading: false, agentPendingAttachments: [] };
const categoryNames = { OUTER: "外套", DRESS: "连衣裙", TOP: "上装", SKIRT: "半裙", PANTS: "裤装", TOTAL: "合计" };
const modeNames = { baseline: "默认（原规则）", pants_focus: "裤装主推", dress_focus: "连衣裙主推" };
const categoryOrder = ["OUTER", "DRESS", "TOP", "SKIRT", "PANTS"];
const categoryColors = { OUTER: "#5f755e", DRESS: "#b18a62", TOP: "#a8b85f", SKIRT: "#c28f86", PANTS: "#7185a6" };
const metricInfo = { style: { label: "Style", unit: "款" }, sku: { label: "SKU", unit: "个" }, units: { label: "Units", unit: "件" } };
const zoneOrder = ["F", "Z1", "Z2", "Z3", "Z4"];
const roleNames = { TABLE_PLAN: "桌方案", LINKED: "跟桌中岛", RESERVED_OUTER: "外套专用", RESERVED_DRESS: "连衣裙专用", REMAINING: "剩余中岛", WALL_SKIRT: "裙装墙面", WALL_PANTS: "裤装墙面", CLASSIFICATION: "货架" };

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(payload?.detail || `请求失败 (${response.status})`);
  return payload;
}

function toast(message) {
  const node = document.getElementById("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}

function setFeedback(id, message, kind = "") {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = message;
  node.className = `feedback ${kind}`;
}

function setView(name) {
  document.querySelectorAll(".view").forEach(node => node.classList.toggle("active", node.id === `view-${name}`));
  document.querySelectorAll(".nav-item").forEach(node => node.classList.toggle("active", node.dataset.view === name));
  const names = { overview: "总览", results: "计算结果", data: "数据版本", run: "方案计算" };
  document.getElementById("crumb-title").textContent = names[name] || "总览";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function populateStoreSelects(stores) {
  for (const select of [document.getElementById("store-select"), document.getElementById("store-select-2")]) {
    select.replaceChildren();
    for (const store of stores) {
      const option = document.createElement("option");
      option.value = store.store_id;
      option.textContent = `${store.store_id} · ${store.store_name}`;
      select.append(option);
    }
  }
  for (const select of [document.getElementById("result-store-filter")]) {
    for (const store of stores) {
      const option = document.createElement("option");
      option.value = store.store_id;
      option.textContent = `${store.store_id} · ${store.store_name}`;
      select.append(option);
    }
  }
  document.querySelectorAll(".store-select").forEach(node => node.classList.toggle("has-options", stores.length > 1));
  for (const id of ["store-search", "store-search-2"]) {
    const count = document.getElementById(`${id}-count`);
    if (count) count.textContent = `${stores.length} 家门店`;
  }
}

function selectedValues(select) {
  return Array.from(select.selectedOptions).map(option => option.value);
}

function copySelection(source, target) {
  const selected = new Set(selectedValues(source));
  for (const option of target.options) option.selected = selected.has(option.value);
}

function configureSearch(searchId, selectId) {
  const search = document.getElementById(searchId);
  const select = document.getElementById(selectId);
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    let visible = 0;
    for (const option of select.options) {
      option.hidden = Boolean(query) && !option.textContent.toLowerCase().includes(query);
      if (!option.hidden) visible += 1;
    }
    const count = document.getElementById(`${searchId}-count`);
    if (count) count.textContent = query ? `${visible} 家匹配` : `${select.options.length} 家门店`;
  });
}

async function loadDashboard() {
  const data = await api("/api/dashboard");
  state.dashboard = data;
  document.getElementById("store-count").textContent = data.counts.stores;
  document.getElementById("area-count").textContent = data.counts.areas;
  document.getElementById("fixture-count").textContent = data.counts.fixtures.toLocaleString("en-US");
  document.getElementById("data-version").textContent = data.data_version || "未导入";
  document.getElementById("data-version-large").textContent = data.data_version || "未导入";
  document.getElementById("data-counts").innerHTML = `<div><b>${data.counts.stores}</b>纳入门店</div><div><b>${data.counts.areas}</b>性别区</div><div><b>${data.counts.fixtures.toLocaleString("en-US")}</b>家具单元</div>`;
  document.getElementById("run-stamp").textContent = data.latest_run ? `最近运行 ${new Date(data.latest_run.run_at).toLocaleString("zh-CN", { hour12: false })}` : "数据已载入";
  populateStoreSelects(data.stores);
  for (const mode of data.modes) {
    const label = mode.mode_name;
    for (const select of [document.getElementById("mode-select"), document.getElementById("mode-select-2")]) {
      const option = select.querySelector(`option[value="${mode.mode_code}"]`);
      if (option) {
        option.textContent = label;
        option.disabled = !mode.enabled && mode.mode_code !== "dress_focus";
      }
    }
  }
  await loadRuns();
  await loadNetwork();
}

async function loadRuns() {
  state.runs = await api("/api/runs");
  const select = document.getElementById("run-history-select");
  const current = select.value;
  select.innerHTML = '<option value="">选择计算快照</option>';
  for (const run of state.runs) {
    const option = document.createElement("option");
    option.value = run.run_id;
    option.textContent = `${modeNames[run.mode_code] || run.mode_code} · ${run.run_at.replace("T", " ")} · ${run.status}`;
    select.append(option);
  }
  if (current && state.runs.some(run => run.run_id === current)) select.value = current;
  else if (state.runs.length) select.value = state.runs[0].run_id;
  if (select.value) await loadRun(select.value);
  const latest = state.runs[0];
  const latestCard = document.getElementById("latest-run-card");
  if (!latest) {
    latestCard.className = "empty-state";
    latestCard.textContent = "尚无计算记录";
    return;
  }
  latestCard.className = "recent-row";
  latestCard.innerHTML = `<div><b>${modeNames[latest.mode_code] || latest.mode_code} · ${latest.status}</b><small>${latest.run_at.replace("T", " ")}　${latest.data_version}</small></div><a href="#" data-open-run="${latest.run_id}">打开详情 →</a>`;
  latestCard.querySelector("a").addEventListener("click", event => { event.preventDefault(); document.getElementById("run-history-select").value = latest.run_id; loadRun(latest.run_id); setView("results"); });
}

async function loadRun(runId) {
  if (!runId) return;
  const data = await api(`/api/runs/${encodeURIComponent(runId)}`);
  state.currentRun = data;
  const toolbar = document.getElementById("result-toolbar");
  toolbar.classList.remove("hidden");
  document.getElementById("result-title").textContent = `${modeNames[data.run.mode_code] || data.run.mode_code} · ${data.run.status}`;
  document.getElementById("result-meta").textContent = `${JSON.parse(data.run.store_ids).length} 家门店 · ${data.run.seasons} · 规则 ${data.run.rule_version} / 判断树 ${data.run.tree_version} · ${data.run.data_version} · ${data.run.run_at.replace("T", " ")}`;
  document.getElementById("export-button").href = `/api/export/${encodeURIComponent(runId)}.xlsx`;
  renderResults();
  renderInsights();
  renderAlerts(data.alerts);
  const preview = document.getElementById("alert-preview");
  document.getElementById("alert-count").textContent = data.alerts.length;
  const previewVisible = data.alerts.filter(alert => alert.display !== "COLLAPSED");
  const previewFolded = data.alerts.filter(alert => alert.display === "COLLAPSED");
  if (previewVisible.length || previewFolded.length) {
    preview.className = "alert-list";
    preview.replaceChildren();
    previewVisible.slice(0, 3).forEach(alert => preview.append(alertElement(alert)));
    if (previewFolded.length) appendFoldedAlerts(preview, previewFolded);
  } else {
    preview.className = "empty-state";
    preview.textContent = "当前快照无提醒";
  }
}

function renderResults() {
  const data = state.currentRun;
  if (!data) return;
  const store = document.getElementById("result-store-filter").value;
  const season = document.getElementById("result-season-filter").value;
  const gender = document.getElementById("result-gender-filter").value;
  const rows = data.details.filter(row => (!store || row.store_id === store) && (!season || row.season === season) && (!gender || row.gender === gender));
  const body = document.querySelector("#result-table tbody");
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="7" class="table-empty">当前筛选没有结果</td>';
    body.append(tr);
    return;
  }
  for (const row of rows) {
    const blocked = row.status === "BLOCKED";
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><div class="cell-main">${row.store_id} · ${row.area_name}</div><div class="cell-sub">${row.gender === "W" ? "女装" : "男装"} · ${row.area_id}</div></td><td>${row.season === "FW" ? "秋冬" : "春夏"}</td><td>${categoryNames[row.category] || row.category}</td><td>${blocked ? "—" : Number(row.new_style || 0).toLocaleString("en-US")}</td><td>${blocked ? "—" : Number(row.new_sku || 0).toLocaleString("en-US")}</td><td>${blocked ? "—" : Number(row.new_units || 0).toLocaleString("en-US")}</td><td>${blocked ? '<span class="blocked-badge">阻断</span>' : '<span class="ok-badge">完成</span>'}</td>`;
    body.append(tr);
  }
}

function resultFilters() {
  return {
    store: document.getElementById("result-store-filter").value,
    season: document.getElementById("result-season-filter").value,
    gender: document.getElementById("result-gender-filter").value,
  };
}

function filteredDetails(includeStore = true) {
  const { store, season, gender } = resultFilters();
  return state.currentRun.details.filter(row =>
    (!includeStore || !store || row.store_id === store) &&
    (!season || row.season === season) &&
    (!gender || row.gender === gender)
  );
}

function displayCategories(gender) {
  return gender === "M" ? ["OUTER", "TOP", "PANTS"] : categoryOrder;
}

function renderInsights() {
  if (!state.currentRun) return;
  renderCapacityBars();
  renderDimensionBreakdown();
  renderStoreRanking();
  renderStoreHeatmap();
  renderZoneSchematic();
  document.querySelectorAll(".metric-tab").forEach(button => {
    const active = button.dataset.metric === state.insightMetric;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderCapacityBars() {
  const data = state.currentRun;
  const { store, season, gender } = resultFilters();
  const metric = state.insightMetric;
  const info = metricInfo[metric];
  const rows = filteredDetails().filter(row => row.category !== "TOTAL" && row.status !== "BLOCKED");
  const categories = displayCategories(gender);
  const totals = new Map(categories.map(category => [category, 0]));
  for (const row of rows) {
    if (!totals.has(row.category)) continue;
    totals.set(row.category, totals.get(row.category) + Number(row[`new_${metric}`] || 0));
  }
  document.getElementById("capacity-unit").textContent = `${info.label.toUpperCase()} · ${info.unit}`;
  const storeCount = JSON.parse(data.run.store_ids).length;
  const areaCount = new Set(rows.map(row => row.area_id)).size;
  const seasonText = season ? (season === "FW" ? "秋冬" : "春夏") : "全部季节";
  const genderText = gender ? (gender === "W" ? "女装" : "男装") : "全部性别区";
  document.getElementById("insight-scope").textContent = `${store ? `${store} 门店` : `${storeCount} 家门店`} · ${genderText} · ${seasonText} · ${areaCount} 个性别区 · 显示选定方案容量`;

  const node = document.getElementById("capacity-bars");
  node.replaceChildren();
  if (!rows.length) {
    node.className = "capacity-bars empty-state";
    node.textContent = data.run.status === "BLOCKED" ? "此模式尚无可用容量结果，请查看下方阻断提醒。" : "当前筛选没有可用容量结果。";
    return;
  }
  node.className = "capacity-bars";
  const maxValue = Math.max(1, ...totals.values());
  for (const category of categories) {
    const value = totals.get(category);
    const item = document.createElement("article");
    item.className = "capacity-bar";
    const heading = document.createElement("div");
    heading.className = "capacity-bar-heading";
    const name = document.createElement("b");
    name.textContent = categoryNames[category];
    const valueLabel = document.createElement("span");
    valueLabel.textContent = `${Number(value).toLocaleString("en-US")} ${info.unit}`;
    heading.append(name, valueLabel);
    item.append(heading);
    const track = document.createElement("span");
    track.className = "capacity-bar-track";
    const fill = document.createElement("span");
    fill.className = "capacity-bar-fill";
    fill.style.width = `${value ? Math.max(2, value / maxValue * 100) : 0}%`;
    fill.style.backgroundColor = categoryColors[category];
    track.append(fill);
    item.append(track);
    node.append(item);
  }
}

function renderDimensionBreakdown() {
  const { gender, season } = resultFilters();
  const metric = state.insightMetric;
  const info = metricInfo[metric];
  const rows = filteredDetails().filter(row => row.category !== "TOTAL" && row.status !== "BLOCKED");
  const groups = new Map();
  const genders = gender ? [gender] : ["W", "M"];
  const seasons = season ? [season] : state.currentRun.run.seasons.split(",").filter(Boolean);
  for (const row of rows) {
    const key = `${row.gender}|${row.season}`;
    if (!groups.has(key)) groups.set(key, new Map(displayCategories(row.gender).map(category => [category, 0])));
    const categories = groups.get(key);
    if (!categories?.has(row.category)) continue;
    categories.set(row.category, categories.get(row.category) + Number(row[`new_${metric}`] || 0));
  }
  const orderedGroups = [];
  for (const selectedGender of genders) {
    for (const selectedSeason of seasons) {
      const key = `${selectedGender}|${selectedSeason}`;
      if (groups.has(key)) orderedGroups.push([key, groups.get(key)]);
    }
  }

  const node = document.getElementById("dimension-breakdown");
  const legend = document.getElementById("dimension-legend");
  node.replaceChildren();
  legend.replaceChildren();
  document.getElementById("dimension-scope").textContent = `${orderedGroups.length} 组`;
  if (!rows.length) {
    node.className = "dimension-breakdown empty-state";
    node.textContent = "当前筛选没有可用容量结果。";
    return;
  }
  node.className = "dimension-breakdown";
  const visibleCategories = new Set();
  for (const [key, categories] of orderedGroups) {
    const [selectedGender, selectedSeason] = key.split("|");
    const total = Array.from(categories.values()).reduce((sum, value) => sum + value, 0);
    const section = document.createElement("article");
    section.className = "dimension-row";
    const heading = document.createElement("div");
    heading.className = "dimension-row-heading";
    const label = document.createElement("b");
    label.textContent = `${selectedGender === "W" ? "女装" : "男装"} · ${selectedSeason === "FW" ? "秋冬" : "春夏"}`;
    const value = document.createElement("span");
    value.textContent = `${total.toLocaleString("en-US")} ${info.unit}`;
    heading.append(label, value);
    section.append(heading);
    const track = document.createElement("div");
    track.className = "dimension-track";
    track.setAttribute("aria-label", `${label.textContent} ${total.toLocaleString("en-US")} ${info.unit}`);
    if (total > 0) {
      for (const [category, amount] of categories) {
        if (!amount) continue;
        visibleCategories.add(category);
        const segment = document.createElement("span");
        segment.className = "dimension-segment";
        segment.style.width = `${amount / total * 100}%`;
        segment.style.backgroundColor = categoryColors[category];
        segment.title = `${categoryNames[category]} ${amount.toLocaleString("en-US")} ${info.unit}（${Math.round(amount / total * 100)}%）`;
        track.append(segment);
      }
    }
    section.append(track);
    node.append(section);
  }
  for (const category of categoryOrder) {
    if (!visibleCategories.has(category)) continue;
    const item = document.createElement("span");
    item.className = "dimension-legend-item";
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = categoryColors[category];
    const text = document.createElement("small");
    text.textContent = categoryNames[category];
    item.append(swatch, text);
    legend.append(item);
  }
}

function renderStoreRanking() {
  const metric = state.insightMetric;
  const info = metricInfo[metric];
  const rows = filteredDetails().filter(row => row.category !== "TOTAL" && row.status !== "BLOCKED");
  const stores = new Map();
  for (const row of rows) {
    stores.set(row.store_id, (stores.get(row.store_id) || 0) + Number(row[`new_${metric}`] || 0));
  }
  const names = new Map((state.dashboard?.stores || []).map(item => [item.store_id, item.store_name]));
  const ranking = Array.from(stores, ([store_id, value]) => ({ store_id, value, name: names.get(store_id) || "" }))
    .sort((a, b) => b.value - a.value || a.store_id.localeCompare(b.store_id)).slice(0, 10);
  const node = document.getElementById("store-ranking");
  node.replaceChildren();
  document.getElementById("store-rank-count").textContent = `TOP ${ranking.length}`;
  if (!ranking.length) {
    node.className = "store-ranking empty-state";
    node.textContent = "当前筛选没有可用门店结果。";
    return;
  }
  node.className = "store-ranking";
  const maxValue = Math.max(1, ...ranking.map(item => item.value));
  ranking.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "store-rank-row";
    button.dataset.rankStore = item.store_id;
    const rank = document.createElement("span");
    rank.className = "store-rank-number";
    rank.textContent = String(index + 1).padStart(2, "0");
    const content = document.createElement("span");
    content.className = "store-rank-content";
    const heading = document.createElement("span");
    heading.className = "store-rank-heading";
    const name = document.createElement("b");
    name.textContent = `${item.store_id} · ${item.name}`;
    const value = document.createElement("span");
    value.textContent = `${item.value.toLocaleString("en-US")} ${info.unit}`;
    heading.append(name, value);
    const track = document.createElement("span");
    track.className = "store-rank-track";
    const fill = document.createElement("i");
    fill.style.width = `${item.value ? Math.max(2, item.value / maxValue * 100) : 0}%`;
    track.append(fill);
    content.append(heading, track);
    button.append(rank, content);
    node.append(button);
  });
}

function renderStoreHeatmap() {
  const data = state.currentRun;
  const { season, gender, store: selectedStore } = resultFilters();
  const metric = state.insightMetric;
  const info = metricInfo[metric];
  const filtered = filteredDetails(false);
  const areas = new Map();
  for (const row of filtered) {
    const key = `${row.store_id}|${row.area_id}|${row.season}`;
    if (!areas.has(key)) areas.set(key, {
      store_id: row.store_id, area_id: row.area_id, gender: row.gender, season: row.season,
      categories: new Map(), total: null, alerts: 0,
    });
    const target = areas.get(key);
    if (row.status === "BLOCKED") continue;
    const value = Number(row[`new_${metric}`] || 0);
    if (row.category === "TOTAL") target.total = (target.total || 0) + value;
    else if (categoryOrder.includes(row.category)) target.categories.set(row.category, (target.categories.get(row.category) || 0) + value);
  }
  for (const alert of data.alerts) {
    if (!alert.store_id || !alert.area_id || !alert.season) continue;
    const target = areas.get(`${alert.store_id}|${alert.area_id}|${alert.season}`);
    if (target) target.alerts += 1;
  }

  const node = document.getElementById("store-heatmap");
  node.replaceChildren();
  const categoryColumns = displayCategories(gender);
  const storeRows = Array.from(areas.values()).sort((a, b) =>
    a.store_id.localeCompare(b.store_id) || (a.gender === b.gender ? 0 : a.gender === "W" ? -1 : 1) ||
    (a.season === b.season ? 0 : a.season === "FW" ? -1 : 1) || a.area_id.localeCompare(b.area_id)
  );
  document.getElementById("heatmap-store-count").textContent = `${storeRows.length} 组`;
  if (!storeRows.length) {
    node.className = "heatmap-scroll empty-state";
    node.textContent = "当前快照没有可用门店结果。";
    return;
  }
  node.className = "heatmap-scroll";
  const table = document.createElement("table");
  table.className = "heatmap-table";
  const head = document.createElement("thead");
  const header = document.createElement("tr");
  for (const label of ["门店", "性别区", "季节", ...categoryColumns.map(category => categoryNames[category]), `合计 ${info.label}`, "提醒"]) {
    const cell = document.createElement("th");
    cell.textContent = label;
    header.append(cell);
  }
  head.append(header);
  const body = document.createElement("tbody");
  const storeNames = new Map((state.dashboard?.stores || []).map(item => [item.store_id, item.store_name]));
  const maxByCategory = new Map(categoryColumns.map(category => [category, Math.max(0, ...storeRows.map(item => item.categories.get(category) || 0))]));
  const maxTotal = Math.max(0, ...storeRows.map(item => item.total || 0));
  for (const item of storeRows) {
    const row = document.createElement("tr");
    row.dataset.selectStore = item.store_id;
    row.dataset.selectGender = item.gender;
    row.dataset.selectSeason = item.season;
    const scopeSelected = item.store_id === selectedStore && (!gender || item.gender === gender) && (!season || item.season === season);
    if (scopeSelected) row.className = "selected-store-row";
    const storeCell = document.createElement("td");
    storeCell.className = "heatmap-store-cell";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "heatmap-store-button";
    button.dataset.selectStore = item.store_id;
    button.dataset.selectGender = item.gender;
    button.dataset.selectSeason = item.season;
    button.textContent = `${item.store_id} · ${storeNames.get(item.store_id) || ""}`;
    storeCell.append(button);
    row.append(storeCell);
    const genderCell = document.createElement("td");
    genderCell.className = "heatmap-scope-cell";
    genderCell.textContent = item.gender === "W" ? "女装" : "男装";
    row.append(genderCell);
    const seasonCell = document.createElement("td");
    seasonCell.className = `heatmap-season-cell ${item.season.toLowerCase()}`;
    seasonCell.textContent = item.season === "FW" ? "秋冬" : "春夏";
    row.append(seasonCell);
    for (const category of categoryColumns) row.append(heatCell(item.categories.get(category), maxByCategory.get(category), info));
    row.append(heatCell(item.total, maxTotal, info, true));
    const alertCell = document.createElement("td");
    alertCell.className = "heatmap-alert-count";
    alertCell.textContent = item.alerts ? String(item.alerts) : "—";
    row.append(alertCell);
    body.append(row);
  }
  table.append(head, body);
  node.append(table);
}

function heatCell(value, maxValue, info, total = false) {
  const cell = document.createElement("td");
  cell.className = total ? "heat-cell total-heat-cell" : "heat-cell";
  if (value == null) {
    cell.classList.add("not-applicable");
    cell.textContent = "—";
    cell.title = "当前范围没有此容量行";
    return cell;
  }
  const ratio = maxValue ? value / maxValue : 0;
  cell.classList.add(value > 0 ? "heat-filled" : "heat-zero");
  if (value > 0) cell.style.backgroundColor = `rgba(133, 157, 83, ${0.08 + ratio * 0.3})`;
  cell.textContent = Number(value).toLocaleString("en-US");
  cell.title = `选定方案 ${info.label}：${Number(value).toLocaleString("en-US")} ${info.unit}`;
  return cell;
}

function renderZoneSchematic() {
  const data = state.currentRun;
  const { store, season, gender } = resultFilters();
  const node = document.getElementById("zone-schematic");
  const selection = document.getElementById("zone-map-selection");
  node.replaceChildren();
  if (!store) {
    selection.textContent = "选择门店";
    node.className = "zone-schematic empty-state";
    node.textContent = "在门店容量热力图中选择一行。";
    return;
  }
  const includedStores = JSON.parse(data.run.store_ids);
  if (!includedStores.includes(store)) {
    selection.textContent = store;
    node.className = "zone-schematic empty-state";
    node.textContent = "该门店不在此计算快照范围内。";
    return;
  }
  const areas = data.allocations.filter(row => row.store_id === store);
  if (!areas.length) {
    selection.textContent = store;
    node.className = "zone-schematic empty-state";
    node.textContent = "此模式没有可展示的家具方案，请查看提醒与阻断。";
    return;
  }
  const genders = gender ? [gender] : Array.from(new Set(areas.map(row => row.gender))).sort((a, b) => a === "W" ? -1 : b === "W" ? 1 : 0);
  const seasons = season ? [season] : data.run.seasons.split(",").filter(Boolean);
  const storeName = state.dashboard?.stores.find(item => item.store_id === store)?.store_name || "";
  selection.textContent = `${store} ${storeName} · ${genders.length} 性别区`;
  node.className = "zone-schematic";
  let cards = 0;
  for (const selectedGender of genders) {
    for (const selectedSeason of seasons) {
      const fixtures = areas.filter(row => row.gender === selectedGender && row.season === selectedSeason);
      if (!fixtures.length) continue;
      node.append(zoneMapCard(store, selectedGender, selectedSeason, fixtures));
      cards += 1;
    }
  }
  if (!cards) {
    node.className = "zone-schematic empty-state";
    node.textContent = "当前性别区与季节筛选下没有家具明细。";
  }
}

function zoneMapCard(store, gender, season, fixtures) {
  const card = document.createElement("article");
  card.className = "zone-map-card";
  const heading = document.createElement("div");
  heading.className = "zone-map-heading";
  const title = document.createElement("b");
  title.textContent = `${store} · ${gender === "W" ? "女装" : "男装"} · ${season === "FW" ? "秋冬" : "春夏"}`;
  const count = document.createElement("span");
  count.textContent = `${fixtures.length} 件家具`;
  count.className = "zone-fixture-count";
  heading.append(title, count);
  card.append(heading);
  const gridWrap = document.createElement("div");
  gridWrap.className = "zone-map-scroll";
  const grid = document.createElement("div");
  grid.className = "zone-map-grid";
  const tableLabels = new Map(fixtures.filter(row => row.category === "TABLE").map(row => [row.fixture_id, `${row.sub_type}桌`]));
  for (const zone of zoneOrder) {
    const zoneRows = fixtures.filter(row => row.zone === zone);
    const cell = document.createElement("section");
    cell.className = "zone-map-cell";
    const zoneHeading = document.createElement("div");
    zoneHeading.className = "zone-cell-heading";
    const zoneName = document.createElement("b");
    zoneName.textContent = zone;
    const fixtureCount = document.createElement("small");
    fixtureCount.textContent = `${zoneRows.length} 件`;
    zoneHeading.append(zoneName, fixtureCount);
    cell.append(zoneHeading);
    if (!zoneRows.length) {
      const empty = document.createElement("small");
      empty.className = "zone-empty";
      empty.textContent = "无家具";
      cell.append(empty);
    } else {
      const grouped = new Map();
      for (const row of zoneRows) {
        const chip = fixtureChipInfo(row, tableLabels);
        const key = `${chip.label}|${chip.detail}`;
        const group = grouped.get(key) || { ...chip, ids: [], count: 0 };
        group.ids.push(row.fixture_id);
        group.count += 1;
        grouped.set(key, group);
      }
      for (const group of grouped.values()) {
        const chip = document.createElement("div");
        chip.className = "fixture-chip";
        chip.title = group.ids.join("、");
        const label = document.createElement("b");
        label.textContent = `${group.label}${group.count > 1 ? ` ×${group.count}` : ""}`;
        const detail = document.createElement("small");
        detail.textContent = group.detail;
        chip.append(label, detail);
        cell.append(chip);
      }
    }
    grid.append(cell);
  }
  gridWrap.append(grid);
  card.append(gridWrap);
  return card;
}

function fixtureChipInfo(row, tableLabels) {
  let label = row.category;
  let detail = roleNames[row.new_role] || row.new_role || "—";
  if (row.category === "TABLE") {
    label = `${row.sub_type}桌`;
    detail = row.new_plan || "—";
  } else if (row.category === "RACK") {
    label = row.physical_group_id ? "L 型中岛" : `中岛 ${Number(row.length_m).toLocaleString("zh-CN")}m`;
    if (row.new_role === "LINKED") {
      const table = tableLabels.get(row.linked_table_fixture_id) || "桌";
      detail = `跟${table}${row.new_plan ? ` · ${row.new_plan}` : ""}`;
    }
  } else if (row.category === "WALL") {
    label = `${row.new_role === "WALL_SKIRT" ? "裙装" : "裤装"}墙 ${Number(row.length_m).toLocaleString("zh-CN")}m`;
  } else if (row.category === "CLASSIFICATION") label = "Classification";
  return { label, detail };
}

function alertElement(alert) {
  const row = document.createElement("div");
  const level = String(alert.level || "INFO").toLowerCase();
  row.className = `alert-row ${level.includes("block") ? "block" : level.includes("warn") ? "warn" : ""}`;
  row.innerHTML = `<span class="alert-level">${alert.level || "INFO"}</span><span>${alert.detail}</span>`;
  return row;
}

function renderAlerts(alerts) {
  document.getElementById("result-alert-count").textContent = alerts.length;
  const node = document.getElementById("result-alerts");
  node.replaceChildren();
  const visible = alerts.filter(alert => alert.display !== "COLLAPSED");
  const folded = alerts.filter(alert => alert.display === "COLLAPSED");
  if (!visible.length && !folded.length) {
    node.className = "empty-state";
    node.textContent = "当前无提醒";
    return;
  }
  node.className = "alert-list compact";
  visible.forEach(alert => node.append(alertElement(alert)));
  if (folded.length) appendFoldedAlerts(node, folded);
}

function appendFoldedAlerts(container, alerts) {
  const wrap = document.createElement("div");
  const button = document.createElement("button");
  button.className = "folded-toggle";
  button.textContent = `展开 ${alerts.length} 条折叠提醒`;
  const list = document.createElement("div");
  list.className = "folded-list hidden";
  alerts.forEach(alert => list.append(alertElement(alert)));
  button.addEventListener("click", () => {
    const open = list.classList.toggle("hidden") === false;
    button.textContent = `${open ? "收起" : "展开"} ${alerts.length} 条折叠提醒`;
  });
  wrap.append(button, list);
  container.append(wrap);
}

function signed(value) { return Number(value) > 0 ? `+${value}` : `${value}`; }

async function loadNetwork() {
  try {
    const info = await api("/api/network");
    document.getElementById("network-url").textContent = info.url;
  } catch (error) {
    document.getElementById("network-url").textContent = "无法获取本机地址";
  }
}

async function loadAgentStatus() {
  const config = await api("/api/agent/status");
  state.agentConfigured = config.configured;
  const model = config.model || "未配置";
  document.getElementById("agent-model-status").textContent = config.configured ? `${model} · 已配置` : "尚未配置 GLM";
  document.getElementById("agent-sidebar-status").textContent = config.configured ? `已配置 · ${model}` : "等待配置";
  document.getElementById("agent-source-status").textContent = config.configured ? "CONFIGURED" : "未配置";
  document.getElementById("agent-source-status").classList.toggle("muted-status", !config.configured);
  document.getElementById("agent-send").disabled = !state.agentConfigured;
  document.getElementById("agent-input").disabled = !state.agentConfigured;
  const notice = document.getElementById("agent-setup-notice");
  notice.classList.toggle("hidden", state.agentConfigured);
  notice.textContent = "先在右上角 ⚙ 中配置 GLM API 地址、模型与 Key。Agent 仅在对话过程中读取并发送所需工作台数据。";
}

function openAgentSettings() {
  api("/api/agent/settings").then(config => {
    document.getElementById("agent-api-base").value = config.api_base;
    document.getElementById("agent-model").value = config.model;
    document.getElementById("agent-model-preset").value = ["glm-5.4", "glm-5.3", "glm-5.3-flash"].includes(config.model) ? config.model : "";
    document.getElementById("agent-api-key").value = "";
    setFeedback("agent-settings-feedback", config.configured ? "已保存设置。Key 留空会保留现有值。" : "填写 API 地址、模型和 Key 后保存。", "");
    document.getElementById("agent-settings-dialog").showModal();
  }).catch(error => toast(error.message));
}

function agentSettingsPayload() {
  return {
    api_base: document.getElementById("agent-api-base").value.trim(),
    model: document.getElementById("agent-model").value.trim(),
    api_key: document.getElementById("agent-api-key").value,
  };
}

function appendAgentMessage(role, content, actions = [], attachments = []) {
  const messages = document.getElementById("agent-messages");
  document.getElementById("agent-welcome")?.remove();
  const bubble = document.createElement("div");
  bubble.className = `agent-message ${role}`;
  bubble.textContent = content;
  if (attachments.length) {
    const fileList = document.createElement("div");
    fileList.className = "agent-message-attachments";
    for (const attachment of attachments) {
      const name = document.createElement("span");
      name.textContent = attachment.filename || attachment.name || "附件";
      fileList.append(name);
    }
    bubble.append(fileList);
  }
  messages.append(bubble);
  for (const action of actions) {
    if (action.type !== "download_result" && action.type !== "download_agent_file") continue;
    const linkBubble = document.createElement("div");
    linkBubble.className = "agent-message assistant";
    const link = document.createElement("a");
    link.href = action.href;
    link.className = "agent-download-link";
    link.textContent = action.type === "download_result" ? "下载计算结果 Excel ↓" : `下载分析报告 ${action.filename || ""} ↓`;
    if (action.filename) link.download = action.filename;
    linkBubble.append(link);
    messages.append(linkBubble);
  }
  if (role === "assistant" && content) {
    const linkBubble = document.createElement("div");
    linkBubble.className = "agent-message assistant";
    const link = document.createElement("a");
    const reportUrl = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
    link.href = reportUrl;
    link.download = "Agent_分析记录.md";
    link.className = "agent-download-link";
    link.textContent = "下载本次回复 Markdown ↓";
    link.addEventListener("click", () => setTimeout(() => URL.revokeObjectURL(reportUrl), 1000), { once: true });
    linkBubble.append(link);
    messages.append(linkBubble);
  }
  messages.scrollTop = messages.scrollHeight;
}

function showAgentWelcome() {
  const node = document.getElementById("agent-messages");
  node.innerHTML = '<div id="agent-welcome" class="agent-welcome"><span>✳</span><b>你好，我是工作台 Agent</b><p>我可以分析容量结果、表格和文档，也能看你粘贴的图片，并生成可下载报告。</p><small>发送的附件内容会发往已配置的 GLM API。</small></div>';
}

function renderAgentPendingFiles() {
  const container = document.getElementById("agent-pending-files");
  container.replaceChildren();
  for (const attachment of state.agentPendingAttachments) {
    const chip = document.createElement("div");
    chip.className = "agent-file-chip";
    const name = document.createElement("span");
    name.textContent = `${attachment.kind === "image" ? "🖼 " : ""}${attachment.filename}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `移除附件 ${attachment.filename}`);
    remove.addEventListener("click", () => {
      state.agentPendingAttachments = state.agentPendingAttachments.filter(item => item.id !== attachment.id);
      renderAgentPendingFiles();
    });
    chip.append(name, remove);
    container.append(chip);
  }
}

async function uploadAgentAttachments(files) {
  if (state.agentBusy || state.agentUploading) return;
  const remaining = 3 - state.agentPendingAttachments.length;
  if (files.length > remaining) {
    toast("每条消息最多添加 3 个文件。");
    files = files.slice(0, Math.max(0, remaining));
  }
  if (!files.length) return;
  state.agentUploading = true;
  document.getElementById("agent-send").disabled = true;
  document.getElementById("agent-attachment-input").disabled = true;
  document.getElementById("agent-send-status").textContent = "正在读取附件…";
  for (const file of files) {
    const imageFile = file.type.startsWith("image/");
    const fileLimit = (imageFile ? 5 : 15) * 1024 * 1024;
    if (file.size > fileLimit) {
      toast(`${file.name} 超过 ${imageFile ? 5 : 15} MB，未添加。`);
      continue;
    }
    const form = new FormData();
    form.append("file", file);
    try {
      const attachment = await api("/api/agent/attachments", { method: "POST", body: form });
      state.agentPendingAttachments.push(attachment);
      renderAgentPendingFiles();
      if (attachment.truncated) toast(`${file.name} 较大，已截取前段内容。`);
    } catch (error) {
      toast(`${file.name}：${error.message}`);
    }
  }
  state.agentUploading = false;
  document.getElementById("agent-attachment-input").disabled = false;
  document.getElementById("agent-send").disabled = !state.agentConfigured;
  document.getElementById("agent-send-status").textContent = "Enter 发送 · Shift+Enter 换行";
}

async function applyAgentActions(actions) {
  for (const action of actions) {
    if (action.type === "open_view") {
      setView(action.view);
    } else if (action.type === "open_run") {
      await loadDashboard();
      document.getElementById("run-history-select").value = action.run_id;
      await loadRun(action.run_id);
      setView("results");
    } else if (action.type === "set_result_filters") {
      document.getElementById("result-store-filter").value = action.store_id;
      document.getElementById("result-gender-filter").value = action.gender;
      document.getElementById("result-season-filter").value = action.season;
      state.insightMetric = action.metric;
      renderResults();
      renderInsights();
      setView("results");
    } else if (action.type === "refresh_data") {
      state.importToken = null;
      state.importSummary = null;
      document.getElementById("import-actions").classList.add("hidden");
      setFeedback("import-feedback", "Agent 已提交预览中的 PF 家具清单并刷新基线数据。", "ok");
      await loadDashboard();
      if (action.run_id) {
        document.getElementById("run-history-select").value = action.run_id;
        await loadRun(action.run_id);
        setView("results");
      }
    }
  }
}

async function sendAgentMessage(event) {
  event.preventDefault();
  const input = document.getElementById("agent-input");
  const content = input.value.trim() || (state.agentPendingAttachments.length ? "请分析上传的附件，提炼重点并给出可执行建议。" : "");
  if (!content || state.agentBusy || state.agentUploading || !state.agentConfigured) return;
  state.agentBusy = true;
  input.value = "";
  const attachments = state.agentPendingAttachments.map(({ id, filename, kind }) => ({ id, filename, kind }));
  state.agentPendingAttachments = [];
  renderAgentPendingFiles();
  state.agentMessages.push({ role: "user", content, attachments });
  state.agentMessages = state.agentMessages.slice(-40);
  appendAgentMessage("user", content, [], attachments);
  const messagesNode = document.getElementById("agent-messages");
  const thinking = document.createElement("div");
  thinking.className = "agent-thinking";
  thinking.textContent = "正在分析工作台数据…";
  messagesNode.append(thinking);
  document.getElementById("agent-send").disabled = true;
  document.getElementById("agent-attachment-input").disabled = true;
  document.getElementById("agent-send-status").textContent = "Agent 正在处理";
  try {
    const data = await api("/api/agent/chat", {
      method: "POST",
      body: JSON.stringify({
        messages: state.agentMessages,
        context: {
          run_id: state.currentRun?.run?.run_id || document.getElementById("run-history-select").value,
          filters: {
            store_id: document.getElementById("result-store-filter").value,
            gender: document.getElementById("result-gender-filter").value,
            season: document.getElementById("result-season-filter").value,
            metric: state.insightMetric,
          },
          import_token: state.importToken,
          import_allow_update: document.getElementById("commit-import").dataset.allowUpdate === "true",
          import_summary: state.importSummary,
        },
      }),
    });
    await applyAgentActions(data.actions || []);
    state.agentMessages.push({ role: "assistant", content: data.reply });
    state.agentMessages = state.agentMessages.slice(-40);
    appendAgentMessage("assistant", data.reply || "已完成。", data.actions || []);
  } catch (error) {
    appendAgentMessage("error", error.message);
  } finally {
    thinking.remove();
    state.agentBusy = false;
    document.getElementById("agent-attachment-input").disabled = false;
    document.getElementById("agent-send").disabled = !state.agentConfigured;
    document.getElementById("agent-send-status").textContent = "Enter 发送 · Shift+Enter 换行";
  }
}

function toggleAgent(open) {
  if (window.innerWidth > 1200) {
    document.body.classList.toggle("agent-hidden", !open);
  } else {
    document.body.classList.toggle("agent-open", open);
  }
}

async function runFrom(buttonId, viewId) {
  const suffix = viewId === "view-run" ? "-2" : "";
  const mode = document.getElementById(`mode-select${suffix}`).value;
  const select = document.getElementById(`store-select${suffix}`);
  const stores = selectedValues(select);
  const seasons = Array.from(document.querySelectorAll(`${suffix ? ".season-check" : "#quick-run .season-options input"}:checked`)).map(node => node.value);
  if (!seasons.length) { setFeedback(suffix ? "run-feedback-2" : "run-feedback", "至少选择一个季节。", "error"); return; }
  const button = document.getElementById(buttonId);
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> 正在计算';
  setFeedback(suffix ? "run-feedback-2" : "run-feedback", "按选定范围计算方案容量并执行规则判断…");
  try {
    const result = await api("/api/runs", { method: "POST", body: JSON.stringify({ mode_code: mode, store_ids: stores.length ? stores : null, seasons }) });
    setFeedback(suffix ? "run-feedback-2" : "run-feedback", `计算已保存：${result.status} · ${result.area_count} 个性别区/季节 · ${result.alert_count} 条提醒`, "ok");
    state.currentRun = result.detail;
    await loadDashboard();
    document.getElementById("run-history-select").value = result.run_id;
    await loadRun(result.run_id);
    setView("results");
  } catch (error) {
    setFeedback(suffix ? "run-feedback-2" : "run-feedback", error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = suffix ? '生成计算快照 <span>→</span>' : '运行计算 <span>→</span>';
  }
}

async function importFile(file) {
  const feedback = document.getElementById("import-feedback");
  const form = new FormData();
  form.append("file", file);
  setFeedback("import-feedback", "正在检查 PF 家具清单…");
  try {
    const result = await api("/api/import/preview", { method: "POST", body: form });
    state.importToken = result.preview_token;
    const { preview_token, ...previewSummary } = result;
    state.importSummary = previewSummary;
    const preview = document.getElementById("import-preview");
    preview.classList.remove("hidden");
    const errorList = result.issues || [];
    const removed = result.removed_areas || [];
    const newAreas = result.new_areas || [];
    preview.innerHTML = `<b>预览结果</b><br>范围：${result.stores} 家门店 · ${result.gender_areas} 个性别区 · ${result.fixtures} 个家具单元<br>文件 SHA-256：${result.sha256}<br>排除门店：${(result.excluded_codes || []).join("、") || "无"}<br>新增性别区：${newAreas.join("、") || "无"} · 缺失性别区：${removed.join("、") || "无"}<br>${errorList.length ? `<span class="diff-negative">校验问题 ${errorList.length} 项：${errorList.slice(0, 4).map(item => item.message).join("；")}</span>` : '<span class="diff-positive">结构与范围校验通过</span>'}`;
    document.getElementById("import-actions").classList.toggle("hidden", errorList.length > 0);
    document.getElementById("commit-import").dataset.allowUpdate = result.existing_runs > 0 ? "true" : "false";
    document.getElementById("commit-import").textContent = result.existing_runs > 0 ? "确认更新并刷新计算数据 →" : "确认导入并更新计算数据 →";
    setFeedback("import-feedback", "请核对预览后再确认导入。", "ok");
  } catch (error) {
    setFeedback("import-feedback", error.message, "error");
  }
}

async function commitImport() {
  if (!state.importToken) return;
  const button = document.getElementById("commit-import");
  button.disabled = true;
  try {
    const result = await api("/api/import/commit", { method: "POST", body: JSON.stringify({ preview_token: state.importToken, allow_update: button.dataset.allowUpdate === "true" }) });
    state.importToken = null;
    state.importSummary = null;
    document.getElementById("import-actions").classList.add("hidden");
    setFeedback("import-feedback", `导入完成：${result.import.stores} 家门店，计算数据已更新。`, "ok");
    toast("家具数据已更新");
    await loadDashboard();
  } catch (error) {
    setFeedback("import-feedback", error.message, "error");
  } finally { button.disabled = false; }
}

function wireEvents() {
  document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
  document.querySelectorAll("[data-go]").forEach(button => button.addEventListener("click", () => setView(button.dataset.go)));
  document.getElementById("refresh-button").addEventListener("click", async () => { await loadDashboard(); await loadAgentStatus(); toast("数据已刷新"); });
  document.getElementById("run-button").addEventListener("click", () => runFrom("run-button", "view-overview"));
  document.getElementById("run-button-2").addEventListener("click", () => runFrom("run-button-2", "view-run"));
  document.getElementById("run-history-select").addEventListener("change", event => loadRun(event.target.value));
  ["result-store-filter", "result-season-filter", "result-gender-filter"].forEach(id => document.getElementById(id).addEventListener("change", () => { renderResults(); renderInsights(); }));
  configureSearch("result-store-search", "result-store-filter");
  document.getElementById("agent-model-preset").addEventListener("change", event => {
    if (event.target.value) document.getElementById("agent-model").value = event.target.value;
  });
  document.getElementById("agent-model").addEventListener("input", event => {
    const preset = document.getElementById("agent-model-preset");
    if (event.target.value.trim() !== preset.value) preset.value = "";
  });
  document.querySelectorAll(".metric-tab").forEach(button => button.addEventListener("click", () => { state.insightMetric = button.dataset.metric; renderInsights(); }));
  document.getElementById("store-heatmap").addEventListener("click", event => {
    const row = event.target.closest("tr[data-select-store]");
    if (!row) return;
    document.getElementById("result-store-filter").value = row.dataset.selectStore;
    document.getElementById("result-gender-filter").value = row.dataset.selectGender;
    document.getElementById("result-season-filter").value = row.dataset.selectSeason;
    renderResults();
    renderInsights();
    document.getElementById("zone-schematic").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("store-ranking").addEventListener("click", event => {
    const button = event.target.closest("[data-rank-store]");
    if (!button) return;
    document.getElementById("result-store-filter").value = button.dataset.rankStore;
    renderResults();
    renderInsights();
    document.getElementById("zone-schematic").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("select-all-stores").addEventListener("click", () => { document.getElementById("store-select").selectedIndex = -1; document.getElementById("store-select-2").selectedIndex = -1; });
  document.getElementById("select-all-stores-2").addEventListener("click", () => { document.getElementById("store-select-2").selectedIndex = -1; document.getElementById("store-select").selectedIndex = -1; });
  document.getElementById("store-select").addEventListener("change", () => copySelection(document.getElementById("store-select"), document.getElementById("store-select-2")));
  document.getElementById("store-select-2").addEventListener("change", () => copySelection(document.getElementById("store-select-2"), document.getElementById("store-select")));
  configureSearch("store-search", "store-select");
  configureSearch("store-search-2", "store-select-2");
  document.getElementById("pf-file").addEventListener("change", event => { if (event.target.files[0]) importFile(event.target.files[0]); });
  document.getElementById("commit-import").addEventListener("click", commitImport);
  document.getElementById("agent-settings-open").addEventListener("click", openAgentSettings);
  document.getElementById("agent-configure").addEventListener("click", openAgentSettings);
  document.getElementById("agent-settings-close").addEventListener("click", () => document.getElementById("agent-settings-dialog").close());
  document.getElementById("agent-settings-form").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const result = await api("/api/agent/settings", { method: "POST", body: JSON.stringify(agentSettingsPayload()) });
      document.getElementById("agent-api-key").value = "";
      setFeedback("agent-settings-feedback", `设置已保存${result.configured ? ` · ${result.model}` : ""}。Key 已留在本机服务端。`, "ok");
      await loadAgentStatus();
    } catch (error) { setFeedback("agent-settings-feedback", error.message, "error"); }
  });
  document.getElementById("agent-test").addEventListener("click", async () => {
    const button = document.getElementById("agent-test");
    button.disabled = true;
    setFeedback("agent-settings-feedback", "正在调用 GLM 测试连接…");
    try {
      const result = await api("/api/agent/test", { method: "POST", body: JSON.stringify(agentSettingsPayload()) });
      setFeedback("agent-settings-feedback", `连接成功 · ${result.model}`, "ok");
    } catch (error) { setFeedback("agent-settings-feedback", error.message, "error"); }
    finally { button.disabled = false; }
  });
  document.getElementById("agent-form").addEventListener("submit", sendAgentMessage);
  document.getElementById("agent-attachment-input").addEventListener("change", async event => {
    const files = [...event.target.files];
    event.target.value = "";
    await uploadAgentAttachments(files);
  });
  document.getElementById("agent-input").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); document.getElementById("agent-form").requestSubmit(); }
  });
  document.getElementById("agent-input").addEventListener("paste", event => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const images = [...clipboard.items]
      .filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter(Boolean)
      .map((file, index) => {
        if (file.name) return file;
        const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "png";
        return new File([file], `clipboard-image-${index + 1}.${extension}`, { type: file.type });
      });
    if (!images.length) return;
    event.preventDefault();
    const copiedText = clipboard.getData("text/plain");
    if (copiedText) {
      const input = event.currentTarget;
      input.setRangeText(copiedText, input.selectionStart, input.selectionEnd, "end");
    }
    if (state.agentBusy || state.agentUploading) {
      toast("Agent 正在处理，请稍后再粘贴图片。");
      return;
    }
    uploadAgentAttachments(images);
  });
  document.getElementById("agent-clear").addEventListener("click", () => { state.agentMessages = []; state.agentPendingAttachments = []; renderAgentPendingFiles(); showAgentWelcome(); });
  document.getElementById("agent-close").addEventListener("click", () => toggleAgent(false));
  document.getElementById("agent-toggle").addEventListener("click", () => toggleAgent(true));
}

async function boot() {
  wireEvents();
  try {
    await loadDashboard();
    await loadAgentStatus();
  } catch (error) {
    document.getElementById("run-stamp").textContent = "服务未就绪";
    toast(error.message);
  }
}

boot();
