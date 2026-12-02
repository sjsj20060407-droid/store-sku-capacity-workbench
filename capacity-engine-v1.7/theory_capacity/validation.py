from collections import defaultdict

from .database import rows


def validate_database(conn):
    issues = []

    def add(code, table, ref, message, area_id=None):
        issues.append({"rule": code, "table": table, "ref": ref, "area_id": area_id, "message": message})

    stores = {s["store_id"]: s for s in rows(conn, "store")}
    areas = {a["area_id"]: a for a in rows(conn, "gender_area")}
    fixtures = rows(conn, "fixture", "is_active = 1")
    fixtures_by_id = {f["fixture_id"]: f for f in fixtures}
    fixtures_by_area = defaultdict(list)
    for fixture in fixtures:
        fixtures_by_area[fixture["area_id"]].append(fixture)
        if fixture["area_id"] not in areas:
            add("V03", "fixture", fixture["fixture_id"], "道具引用了不存在的性别区")
        category, sub_type, length = fixture["category"], fixture["sub_type"], fixture["length_m"]
        valid = (
            category == "TABLE" and sub_type in ("A", "B", "C", "R") and length is None
            or category == "RACK" and ((sub_type == "1M" and length == 1.0) or (sub_type == "1_2M" and length == 1.2))
            or category == "WALL" and sub_type == "WALL" and length in (1.2, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0)
            or category == "CLASSIFICATION" and sub_type == "CLS_0_8M" and length is None
        )
        if not valid:
            add("V04", "fixture", fixture["fixture_id"], "家具类别、规格和长度组合不符合 v1.8", fixture["area_id"])
        if category in ("FACEOUT", "NICHE") or (category == "TABLE" and sub_type == "G") or (category == "WALL" and length == 1.0):
            add("V05", "fixture", fixture["fixture_id"], "Face-out、Niche、G 桌和 1m 墙面不允许导入", fixture["area_id"])
        if fixture["unit_count"] < 1:
            add("V04", "fixture", fixture["fixture_id"], "数量必须大于 0", fixture["area_id"])

    group_rows = defaultdict(list)
    sort_rows = defaultdict(list)
    for fixture in fixtures:
        if fixture["physical_group_id"]:
            group_rows[fixture["physical_group_id"]].append(fixture)
        sort_rows[(fixture["area_id"], fixture["zone"], fixture["category"], fixture["sub_type"], fixture["sort_seq"])].append(fixture)
    for group_id, items in group_rows.items():
        if len(items) != 2 or any(x["category"] != "RACK" or x["sub_type"] != "1M" for x in items) or len(set((x["area_id"], x["zone"]) for x in items)) != 1:
            add("V06", "fixture", group_id, "L 型实物组必须恰好由同一区域的两条 1m 中岛组成")
    for key, items in sort_rows.items():
        if len(items) > 1:
            add("V07", "fixture", "{} {} {} {} #{}".format(*key), "同区域同型号排序号重复", key[0])

    for area_id, area in areas.items():
        store = stores.get(area["store_id"])
        if not store:
            add("V03", "gender_area", area_id, "性别区引用了不存在的门店", area_id)
            continue
        if store["store_type"] == "WOMEN_ONLY" and area["gender"] != "W":
            add("V03", "gender_area", area_id, "独立女装店只能有 W 性别区", area_id)
        if store["store_type"] == "MEN_ONLY" and area["gender"] != "M":
            add("V03", "gender_area", area_id, "独立男装店只能有 M 性别区", area_id)
        has_cls = any(f["category"] == "CLASSIFICATION" for f in fixtures_by_area[area_id])
        if bool(area["has_classification"]) != has_cls:
            add("V08", "gender_area", area_id, "Classification 状态与道具资料不一致", area_id)
    areas_by_store = defaultdict(set)
    for area in areas.values():
        areas_by_store[area["store_id"]].add(area["gender"])
    for store_id, store in stores.items():
        genders = areas_by_store[store_id]
        if store["store_type"] == "MIXED" and genders != {"W", "M"}:
            add("V03", "store", store_id, "男女装合店必须同时有 W 和 M 性别区")

    capacities = rows(conn, "capacity_standard")
    capacity_keys = set()
    for c in capacities:
        capacity_keys.add((c["category"], c["sub_type"], c["length_m"], c["plan_code"], c["season"]))
    assignments = {(r["fixture_id"], r["season"], r["rule_version"]): r for r in rows(conn, "baseline_assignment")}
    for fixture in fixtures:
        if fixture["category"] == "TABLE":
            plans = ["b"] if fixture["sub_type"] == "R" else ["a", "b", "c"]
        elif fixture["category"] == "RACK":
            plans = ["a", "b", "c", "OUTER", "DRESS"]
        elif fixture["category"] == "WALL":
            plans = ["WALL_PANTS", "WALL_SKIRT"]
        else:
            plans = ["CLS"]
        for season in ("SS", "FW"):
            for plan in plans:
                key = (fixture["category"], fixture["sub_type"], fixture["length_m"], plan, "ALL")
                seasonal_key = (fixture["category"], fixture["sub_type"], fixture["length_m"], plan, season)
                if key not in capacity_keys and seasonal_key not in capacity_keys:
                    add("V09", "capacity_standard", fixture["fixture_id"], "{} {} {} 缺少容量标准".format(season, plan, fixture["sub_type"]), fixture["area_id"])
            assignment = assignments.get((fixture["fixture_id"], season, "v1.8"))
            if not assignment:
                add("V13", "baseline_assignment", fixture["fixture_id"], "{} 缺少原规则用途".format(season), fixture["area_id"])
                continue
            if assignment["role"] in ("TABLE_PLAN", "LINKED", "REMAINING") and not assignment["plan"]:
                add("V14", "baseline_assignment", fixture["fixture_id"], "用途要求填写 a/b/c 方案", fixture["area_id"])
            if fixture["category"] == "TABLE" and fixture["sub_type"] == "R" and assignment["plan"] != "b":
                add("V14", "baseline_assignment", fixture["fixture_id"], "R 桌原规则方案必须为 b", fixture["area_id"])

    links = rows(conn, "fixture_link", "rule_version = 'v1.8'")
    link_by_rack_season = {}
    linked_tables = set()
    for link in links:
        rack = fixtures_by_id.get(link["rack_fixture_id"])
        table = fixtures_by_id.get(link["table_fixture_id"])
        if not rack or not table or rack["category"] != "RACK" or table["category"] != "TABLE" or rack["area_id"] != table["area_id"] or rack["zone"] != table["zone"]:
            add("V10", "fixture_link", link["rack_fixture_id"], "跟桌关系必须指向同一区域同分区的桌和中岛", link["rack_fixture_id"])
            continue
        key = (link["rack_fixture_id"], link["season"])
        if key in link_by_rack_season:
            add("V11", "fixture_link", link["rack_fixture_id"], "同一根中岛每季只能跟一张桌", rack["area_id"])
        link_by_rack_season[key] = link
        table_key = (link["table_fixture_id"], link["season"])
        if table_key in linked_tables:
            add("V11", "fixture_link", link["table_fixture_id"], "同一张桌每季最多一根跟桌中岛", rack["area_id"])
        linked_tables.add(table_key)
        rack_assignment = assignments.get((rack["fixture_id"], link["season"], "v1.8"))
        table_assignment = assignments.get((table["fixture_id"], link["season"], "v1.8"))
        if not rack_assignment or rack_assignment["role"] != "LINKED":
            add("V12", "fixture_link", rack["fixture_id"], "跟桌中岛原用途必须为 LINKED", rack["area_id"])
        if rack_assignment and rack_assignment["role"] in ("RESERVED_OUTER", "RESERVED_DRESS", "REMAINING"):
            add("V12", "fixture_link", rack["fixture_id"], "专用预留或剩余中岛不能出现在跟桌关系中", rack["area_id"])
        if rack_assignment and table_assignment and rack_assignment["plan"] != table_assignment["plan"]:
            add("V15", "fixture_link", rack["fixture_id"], "跟桌中岛方案必须与所跟桌一致", rack["area_id"])

    rules = rows(conn, "table_plan_rule", "mode_code = 'pants_focus'")
    grouped = defaultdict(list)
    for rule in rules:
        grouped[(rule["ordinary_table_count"], rule["classification_cond"])].append(rule)
    for key, candidates in grouped.items():
        candidates.sort(key=lambda r: r["candidate_seq"])
        if candidates[-1]["accept_condition"] != "ALWAYS":
            add("V16", "table_plan_rule", key, "候选规则的最后一项必须 ALWAYS")
        for rule in candidates:
            if rule["plan_sequence"] and len(rule["plan_sequence"].split(",")) != rule["ordinary_table_count"]:
                add("V16", "table_plan_rule", rule["rule_id"], "方案序列长度与普通桌数不一致")
    defaults = [m for m in rows(conn, "display_mode") if m["is_system_default"]]
    if len(defaults) != 1 or not defaults[0]["enabled"]:
        add("V17", "display_mode", "system_default", "必须且只能有一个已启用的系统默认模式")
    return issues


def validate_run(conn, run_id):
    """Post-calculation invariants V18-V20 for a saved run inside its transaction."""
    issues = []
    run = conn.execute("SELECT mode_code FROM calc_run WHERE run_id=?", (run_id,)).fetchone()
    if not run:
        return [{"rule": "V18", "table": "calc_run", "ref": run_id, "message": "计算记录不存在"}]
    mode = run["mode_code"]
    completed = conn.execute(
        "SELECT DISTINCT area_id,season FROM capacity_result WHERE run_id=? AND status!='BLOCKED'", (run_id,)
    ).fetchall()
    if mode == "pants_focus":
        for row in completed:
            count = conn.execute(
                "SELECT COUNT(*) FROM decision_trace WHERE run_id=? AND area_id=? AND season=? AND accepted=1",
                (run_id, row["area_id"], row["season"]),
            ).fetchone()[0]
            if count != 1:
                issues.append({"rule": "V18", "table": "decision_trace", "ref": row["area_id"], "message": "每个非阻断性别区每季必须恰好采用一个候选"})

    rows_by_scope = defaultdict(dict)
    for row in conn.execute(
        "SELECT area_id,season,category,status,baseline_style,new_style,baseline_sku,new_sku,baseline_units,new_units FROM capacity_result WHERE run_id=?",
        (run_id,),
    ):
        rows_by_scope[(row["area_id"], row["season"])][row["category"]] = dict(row)
    for (area_id, season), categories in rows_by_scope.items():
        if any(row["status"] == "BLOCKED" for row in categories.values()):
            continue
        expected_categories = {"OUTER", "DRESS", "TOP", "SKIRT", "PANTS", "TOTAL"}
        if set(categories) != expected_categories:
            issues.append({"rule": "V19", "table": "capacity_result", "ref": area_id, "message": "结果必须包含五个品类"})
            continue
        for metric in ("style", "sku", "units"):
            baseline_total = sum(categories[category]["baseline_" + metric] or 0 for category in categories)
            new_total = sum(categories[category]["new_" + metric] or 0 for category in categories)
            if baseline_total < 0 or new_total < 0:
                issues.append({"rule": "V19", "table": "capacity_result", "ref": area_id, "message": "合计不能为负数"})
            expected_baseline = sum(categories[category]["baseline_" + metric] or 0 for category in ("OUTER", "DRESS", "TOP", "SKIRT", "PANTS"))
            expected_new = sum(categories[category]["new_" + metric] or 0 for category in ("OUTER", "DRESS", "TOP", "SKIRT", "PANTS"))
            if categories["TOTAL"]["baseline_" + metric] != expected_baseline or categories["TOTAL"]["new_" + metric] != expected_new:
                issues.append({"rule": "V19", "table": "capacity_result", "ref": area_id, "message": "TOTAL 必须等于五个品类之和"})
        if mode == "pants_focus":
            for category in ("OUTER", "DRESS", "SKIRT"):
                row = categories[category]
                for metric in ("style", "sku", "units"):
                    if row["baseline_" + metric] != row["new_" + metric]:
                        issues.append({"rule": "V19", "table": "capacity_result", "ref": area_id, "message": "裤装主推模式不得改变 {} 的 {}".format(category, metric)})

    if mode == "pants_focus":
        immutable_roles = ("RESERVED_OUTER", "RESERVED_DRESS", "REMAINING", "WALL_PANTS", "WALL_SKIRT", "CLASSIFICATION")
        for row in conn.execute(
            "SELECT fixture_id,season,baseline_role,baseline_plan,new_role,new_plan FROM allocation_result WHERE run_id=?",
            (run_id,),
        ):
            if row["baseline_role"] in immutable_roles and (row["baseline_role"] != row["new_role"] or row["baseline_plan"] != row["new_plan"]):
                issues.append({"rule": "V20", "table": "allocation_result", "ref": row["fixture_id"], "message": "裤装主推模式改动了不允许变化的家具用途"})
    return issues

