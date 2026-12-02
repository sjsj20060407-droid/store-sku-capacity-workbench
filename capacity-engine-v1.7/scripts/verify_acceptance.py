from collections import Counter, defaultdict
import copy
from pathlib import Path
import sys
import re
import tempfile

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from theory_capacity.calculation import calculate_metrics
from theory_capacity.database import initialize, rows
from theory_capacity.migration import apply_pf
from theory_capacity.pf_import import parse_pf
from theory_capacity.runs import CATEGORIES, run_calculation
from theory_capacity.validation import validate_database, validate_run


SOURCE = ROOT / "data" / "source"
BASELINE = SOURCE / "Theory_SKU_Capacity_v1.8_Final.xlsx"
FOCUS = SOURCE / "Theory_Pants_Focus_v1.2_61Stores.xlsx"
UAT = SOURCE / "Theory_Pants_Focus_UAT_0098_0109_0047.xlsx"
SEASONS = {"秋冬": "FW", "春夏": "SS", "Fall": "FW", "Spring": "SS"}
GENDERS = {"女装": "W", "男装": "M"}
CATEGORY_NAMES = {"外套": "OUTER", "连衣裙": "DRESS", "上装": "TOP", "半裙": "SKIRT", "裤装": "PANTS", "合计": "TOTAL"}
ZONE_ORDER = {zone: index for index, zone in enumerate(("F", "Z1", "Z2", "Z3", "Z4"))}
TABLE_ORDER = {name: index for index, name in enumerate(("C", "B", "A"))}


def assert_equal(label, actual, expected):
    if actual != expected:
        raise AssertionError("{}: 实际={}，预期={}".format(label, actual, expected))


def read_expected_zone_metrics():
    book = load_workbook(BASELINE, read_only=True, data_only=True)
    sheet = book["数据源"]
    result = {}
    for row in sheet.iter_rows(min_row=6, values_only=True):
        if not row[0] or not str(row[0]).isdigit():
            continue
        store_id = str(row[0]).zfill(4)
        gender = GENDERS.get(str(row[3]))
        season = SEASONS.get(str(row[4]))
        zone = str(row[5])
        if not gender or not season:
            continue
        values = {}
        for metric, start in (("style", 6), ("sku", 12), ("units", 18)):
            for index, category in enumerate(CATEGORIES):
                values.setdefault(category, {})[metric] = int(row[start + index] or 0)
            values.setdefault("TOTAL", {})[metric] = int(row[start + 5] or 0)
        result[(store_id, gender, season, zone)] = values
    book.close()
    return result


def read_expected_assignments():
    book = load_workbook(BASELINE, read_only=True, data_only=True)
    sheet = book["分配明细"]
    result = Counter()
    for row in sheet.iter_rows(min_row=4, values_only=True):
        if not row[0] or not str(row[0]).isdigit():
            continue
        store_id = str(row[0]).zfill(4)
        gender = GENDERS.get(str(row[2]))
        zone = str(row[3])
        label = str(row[4] or "")
        if not gender:
            continue
        if label.endswith("桌"):
            match = re.match(r"([ABCR])桌", label)
            if not match:
                continue
            category, subtype, length, multiplier = "TABLE", match.group(1), None, 1
        elif label.startswith("Classification"):
            category, subtype, length = "CLASSIFICATION", "CLS_0_8M", None
            match = re.search(r"×(\d+)", label)
            multiplier = int(match.group(1)) if match else 1
        elif label.startswith("中岛"):
            category = "RACK"
            subtype = "1_2M" if "1.2m" in label else "1M"
            length = 1.2 if subtype == "1_2M" else 1.0
            multiplier = 1
        elif label.startswith("墙面"):
            category, subtype = "WALL", "WALL"
            length = float(re.search(r"([\d.]+)m", label).group(1))
            multiplier = 1
        else:
            continue
        for source_season, season in ((row[5], "FW"), (row[6], "SS")):
            text = str(source_season or "")
            if category == "TABLE":
                role = "TABLE_PLAN"
                plan_match = re.search(r"Plan\s+([abc])", text)
                plan = plan_match.group(1) if plan_match else "b"
            elif category == "CLASSIFICATION":
                role, plan = "CLASSIFICATION", None
            elif category == "WALL":
                role, plan = ("WALL_SKIRT", None) if "裙装" in text else ("WALL_PANTS", None)
            elif "预留" in text:
                role = "RESERVED_OUTER" if "外套" in text else "RESERVED_DRESS"
                plan = None
            elif "剩余" in text:
                role = "REMAINING"
                match = re.search(r"→\s*([ac])", text)
                plan = match.group(1) if match else None
            else:
                role = "LINKED"
                match = re.search(r"Plan\s+([abc])", text)
                plan = match.group(1) if match else None
            key = (store_id, gender, zone, season, category, subtype, length, role, plan)
            result[key] += multiplier
    book.close()
    return result


def read_expected_focus_details():
    book = load_workbook(FOCUS, read_only=True, data_only=True)
    sheet = book["性别区明细"]
    result = {}
    for row in sheet.iter_rows(min_row=5, values_only=True):
        if not row[0]:
            continue
        key = (str(row[0]).zfill(4), GENDERS[str(row[2])], SEASONS[str(row[3])], CATEGORY_NAMES[str(row[4])])
        result[key] = {
            "baseline_style": int(row[5] or 0), "new_style": int(row[6] or 0),
            "baseline_sku": int(row[8] or 0), "new_sku": int(row[9] or 0),
            "baseline_units": int(row[11] or 0), "new_units": int(row[12] or 0),
        }
    book.close()
    return result


def expected_plan_rows():
    book = load_workbook(FOCUS, read_only=True, data_only=True)
    sheet = book["方案分配"]
    result = {}
    for row in sheet.iter_rows(min_row=5, values_only=True):
        if row[0]:
            result[(str(row[0]).zfill(4), GENDERS[str(row[2])], SEASONS[str(row[3])])] = str(row[6] or "")
    book.close()
    return result


def expected_change_rows(path, sheet_name):
    book = load_workbook(path, read_only=True, data_only=True)
    sheet = book[sheet_name]
    result = Counter()
    for row in sheet.iter_rows(min_row=5, values_only=True):
        if not row[0]:
            continue
        result[(str(row[0]).zfill(4), GENDERS[str(row[2])], SEASONS[str(row[3])], str(row[4]), str(row[5]), str(row[6]), str(row[7]), str(row[8]))] += 1
    book.close()
    return result


def actual_change_rows(conn, run_id):
    result = Counter()
    for row in conn.execute(
        "SELECT g.store_id,g.gender,a.season,f.zone,f.category,f.sub_type,f.length_m,f.physical_group_id,a.baseline_plan,a.new_plan FROM allocation_result a JOIN gender_area g USING(area_id) JOIN fixture f USING(fixture_id) WHERE a.run_id=? AND a.changed=1",
        (run_id,),
    ):
        if row["category"] == "TABLE":
            name, type_name = row["sub_type"] + "桌", "桌"
        elif row["category"] == "RACK":
            if row["physical_group_id"]:
                name = "中岛 1m（L型）"
            elif row["length_m"] == 1.2:
                name = "中岛 1.2m"
            else:
                name = "中岛 1m"
            type_name = "跟桌中岛"
        else:
            continue
        key = (row["store_id"], row["gender"], row["season"], row["zone"], name, type_name, row["baseline_plan"], row["new_plan"])
        result[key] += 1
    return result


def main():
    with tempfile.TemporaryDirectory(prefix="theory-capacity-uat-") as temporary:
        conn = initialize(Path(temporary) / "acceptance.sqlite3")
        parsed = parse_pf(BASELINE)
        assert_equal("PF 解析问题数", len(parsed["issues"]), 0)
        import_result = apply_pf(conn, parsed)
        assert_equal("纳入门店", import_result["stores"], 61)
        assert_equal("重复道具编号", len({row["fixture_id"] for row in parsed["fixtures"]}), len(parsed["fixtures"]))
        stable_ids = {row["fixture_id"] for row in parsed["fixtures"]}
        repeat_result = apply_pf(conn, parse_pf(BASELINE), allow_update=True)
        assert_equal("重复导入门店数", repeat_result["stores"], 61)
        assert_equal("重复导入道具编号稳定性", {row["fixture_id"] for row in rows(conn, "fixture", "is_active=1")}, stable_ids)
        issues = validate_database(conn)
        assert_equal("V01–V17 导入校验", issues, [])

        identity_conn = initialize(Path(temporary) / "identity.sqlite3")
        identity_source = parse_pf(BASELINE)
        apply_pf(identity_conn, identity_source)
        removed = next(row for row in identity_source["fixtures"] if row["category"] == "RACK" and row["sub_type"] == "1_2M" and not row["physical_group_id"])
        retired_id = removed["fixture_id"]
        reduced = parse_pf(BASELINE)
        reduced["fixtures"] = [row for row in reduced["fixtures"] if not (
            row["area_id"] == removed["area_id"] and row["zone"] == removed["zone"] and row["category"] == "RACK"
            and row["sub_type"] == "1_2M" and row["source_ref"] == removed["source_ref"]
        )]
        apply_pf(identity_conn, reduced, allow_update=True)
        assert_equal("V01 道具移除后退役", identity_conn.execute("SELECT is_active FROM fixture WHERE fixture_id=?", (retired_id,)).fetchone()[0], 0)
        apply_pf(identity_conn, parse_pf(BASELINE), allow_update=True)
        replacement_ids = [row["fixture_id"] for row in rows(identity_conn, "fixture", "is_active=1 AND area_id=? AND zone=? AND category='RACK' AND sub_type='1_2M'", (removed["area_id"], removed["zone"]))]
        assert retired_id not in replacement_ids, "V01 不得复用已退役道具编号"
        identity_conn.close()

        baseline_run = run_calculation(conn, "baseline")
        baseline_totals = {
            row["season"]: (row["styles"], row["skus"], row["units"])
            for row in conn.execute(
                "SELECT season,SUM(baseline_style) AS styles,SUM(baseline_sku) AS skus,SUM(baseline_units) AS units FROM capacity_result WHERE run_id=? AND category='TOTAL' GROUP BY season",
                (baseline_run["run_id"],),
            )
        }
        assert_equal("v1.8 秋冬全国总量", baseline_totals["FW"], (4817, 13161, 30370))
        assert_equal("v1.8 春夏全国总量", baseline_totals["SS"], (5028, 13539, 31126))

        areas = rows(conn, "gender_area", "store_id IN (SELECT store_id FROM store WHERE in_scope=1)")
        fixtures = rows(conn, "fixture", "is_active=1")
        assignments = {(row["fixture_id"], row["season"]): {"role": row["role"], "plan": row["plan"]} for row in rows(conn, "baseline_assignment", "rule_version='v1.8'")}
        capacities = rows(conn, "capacity_standard")
        from theory_capacity.migration import load_params
        params = load_params(conn)
        fixtures_by_area = defaultdict(list)
        for fixture in fixtures:
            fixtures_by_area[fixture["area_id"]].append(fixture)
        actual_base = {}
        for area in areas:
            for season in ("FW", "SS"):
                metrics = calculate_metrics(area, fixtures_by_area[area["area_id"]], assignments, capacities, params, season)
                for zone, values in metrics["zones"].items():
                    values = {category: dict(metrics["zones"][zone][category]) for category in CATEGORIES}
                    values["TOTAL"] = {metric: sum(values[category][metric] for category in CATEGORIES) for metric in ("style", "sku", "units")}
                    actual_base[(area["store_id"], area["gender"], season, zone)] = values
        expected_base = read_expected_zone_metrics()
        base_mismatches = []
        for key, categories in expected_base.items():
            actual_categories = actual_base.get(key, {})
            for category, metrics in categories.items():
                for metric, expected in metrics.items():
                    actual = actual_categories.get(category, {}).get(metric, 0)
                    if actual != expected:
                        base_mismatches.append((key, category, metric, expected, actual))
        for key, categories in actual_base.items():
            if key not in expected_base and any(value[metric] for value in categories.values() for metric in ("style", "sku", "units")):
                base_mismatches.append((key, "unexpected populated area", "all", 0, 1))
        assert_equal("v1.8 分区逐格对账差异数", len(base_mismatches), 0)

        # Reconcile all baseline assignments as grouped physical records against the original result sheet.
        actual_assignments = Counter()
        area_lookup = {area["area_id"]: area for area in areas}
        for fixture in fixtures:
            area = area_lookup.get(fixture["area_id"])
            if not area:
                continue
            for season in ("FW", "SS"):
                assignment = assignments[(fixture["fixture_id"], season)]
                actual_assignments[(area["store_id"], area["gender"], fixture["zone"], season, fixture["category"], fixture["sub_type"], fixture["length_m"], assignment["role"], assignment["plan"])] += fixture["unit_count"]
        expected_assignments = read_expected_assignments()
        assert_equal("v1.8 家具用途分配逐项对账差异", actual_assignments - expected_assignments, Counter())
        assert_equal("v1.8 家具用途分配缺漏", expected_assignments - actual_assignments, Counter())

        focus_run = run_calculation(conn, "pants_focus")
        assert_equal("V18–V20 计算后校验", validate_run(conn, focus_run["run_id"]), [])
        expected_details = read_expected_focus_details()
        actual_details = {
            (row["store_id"], row["gender"], row["season"], row["category"]): {
                "baseline_style": row["baseline_style"], "new_style": row["new_style"],
                "baseline_sku": row["baseline_sku"], "new_sku": row["new_sku"],
                "baseline_units": row["baseline_units"], "new_units": row["new_units"],
            }
            for row in conn.execute(
                "SELECT g.store_id,g.gender,c.season,c.category,c.baseline_style,c.new_style,c.baseline_sku,c.new_sku,c.baseline_units,c.new_units FROM capacity_result c JOIN gender_area g USING(area_id) WHERE c.run_id=?",
                (focus_run["run_id"],),
            )
        }
        assert_equal("裤装主推性别区/季节/品类行数", len(actual_details), len(expected_details))
        detail_mismatches = [(key, expected, actual_details.get(key)) for key, expected in expected_details.items() if actual_details.get(key) != expected]
        assert_equal("裤装主推逐格容量差异数", len(detail_mismatches), 0)

        expected_plans = expected_plan_rows()
        actual_tables = defaultdict(list)
        for row in conn.execute(
            "SELECT g.store_id,g.gender,g.area_id,a.season,f.zone,f.sub_type,f.sort_seq,a.new_plan FROM allocation_result a JOIN gender_area g USING(area_id) JOIN fixture f USING(fixture_id) WHERE a.run_id=? AND f.category='TABLE' AND f.sub_type IN ('A','B','C')",
            (focus_run["run_id"],),
        ):
            actual_tables[(row["store_id"], row["gender"], row["season"])].append(row)
        actual_plans = {}
        for key, tables in actual_tables.items():
            tables.sort(key=lambda row: (ZONE_ORDER[row["zone"]], TABLE_ORDER[row["sub_type"]], row["sort_seq"]))
            actual_plans[key] = "".join(row["new_plan"] or "" for row in tables)
        assert_equal("裤装主推方案分配行数", len(actual_plans), len(expected_plans))
        plan_mismatches = [(key, expected, actual_plans.get(key)) for key, expected in expected_plans.items() if actual_plans.get(key) != expected]
        assert_equal("裤装主推普通桌方案差异数", len(plan_mismatches), 0)

        expected_changes = expected_change_rows(FOCUS, "道具调整")
        actual_changes = actual_change_rows(conn, focus_run["run_id"])
        assert_equal("裤装主推道具调整行数", sum(actual_changes.values()), sum(expected_changes.values()))
        change_missing = expected_changes - actual_changes
        change_extra = actual_changes - expected_changes
        assert_equal("裤装主推道具调整缺漏", change_missing, Counter())
        assert_equal("裤装主推额外道具调整", change_extra, Counter())

        def metric(store_id, gender, season, category, column):
            row = conn.execute(
                "SELECT c." + column + " FROM capacity_result c JOIN gender_area g USING(area_id) WHERE c.run_id=? AND g.store_id=? AND g.gender=? AND c.season=? AND c.category=?",
                (focus_run["run_id"], store_id, gender, season, category),
            ).fetchone()
            return row[0] if row else None

        def changed(store_id, gender, season, zone, name, type_name, old_plan, new_plan):
            return actual_changes[(store_id, gender, season, zone, name, type_name, old_plan, new_plan)]

        # Named UAT-01 to UAT-14 checks, in addition to the full 61-store workbook comparisons above.
        assert_equal("UAT-01 0098 女装两季方案", [actual_plans[("0098", "W", season)] for season in ("FW", "SS")], ["bcc", "bcc"])
        assert_equal("UAT-01 0098 女装秋冬裤装结果", (metric("0098", "W", "FW", "PANTS", "baseline_style"), metric("0098", "W", "FW", "PANTS", "new_style"), metric("0098", "W", "FW", "PANTS", "baseline_sku"), metric("0098", "W", "FW", "PANTS", "new_sku"), metric("0098", "W", "FW", "PANTS", "baseline_units"), metric("0098", "W", "FW", "PANTS", "new_units")), (7, 9, 26, 31, 68, 82))
        assert_equal("UAT-02 Z1 1.2m 跟桌中岛", changed("0098", "W", "FW", "Z1", "中岛 1.2m", "跟桌中岛", "a", "b"), 1)
        assert_equal("UAT-02 Z3 L 型跟桌中岛", changed("0098", "W", "FW", "Z3", "中岛 1m（L型）", "跟桌中岛", "b", "c"), 1)
        assert_equal("UAT-03 0098 男装桌方案", actual_plans[("0098", "M", "FW")], "cc")
        assert_equal("UAT-03 无新增跟桌中岛", sum(count for key, count in actual_changes.items() if key[:2] == ("0098", "M") and key[4].startswith("中岛")), 0)
        assert_equal("UAT-04 0109 女装桌方案与裤装", (actual_plans[("0109", "W", "FW")], metric("0109", "W", "FW", "PANTS", "baseline_style"), metric("0109", "W", "FW", "PANTS", "new_style"), metric("0109", "W", "FW", "PANTS", "baseline_sku"), metric("0109", "W", "FW", "PANTS", "new_sku")), ("cc", 9, 11, 35, 42))
        assert_equal("UAT-05 0109 男装裤装", [(metric("0109", "M", season, "PANTS", "baseline_style"), metric("0109", "M", season, "PANTS", "new_style")) for season in ("FW", "SS")], [(11, 13), (13, 15)])
        assert any(row["alert_code"] == "TOTAL_STYLE_DOWN" and row["store_id"] == "0109" and row["season"] == "SS" for row in conn.execute("SELECT alert_code,store_id,season FROM alert WHERE run_id=?", (focus_run["run_id"],))), "UAT-06 总款数下降提醒缺失"
        assert_equal("UAT-07 0047 女装最终方案", actual_plans[("0047", "W", "FW")], "ccb")
        assert_equal("UAT-08 0047 Z1 跟桌中岛", changed("0047", "W", "FW", "Z1", "中岛 1.2m", "跟桌中岛", "a", "c"), 1)
        assert_equal("UAT-08 0047 Z2 保持原方案", sum(count for key, count in actual_changes.items() if key[:4] == ("0047", "W", "FW", "Z2") and key[4].startswith("中岛")), 0)
        protected = conn.execute("SELECT COUNT(*) FROM allocation_result WHERE run_id=? AND baseline_role IN ('RESERVED_OUTER','RESERVED_DRESS','REMAINING','WALL_PANTS','WALL_SKIRT','CLASSIFICATION') AND (baseline_role!=new_role OR baseline_plan IS NOT new_plan)", (focus_run["run_id"],)).fetchone()[0]
        assert_equal("UAT-09 外套/连衣裙/半裙及保护用途", protected, 0)
        assert_equal("UAT-10 默认模式全国基线", baseline_totals, {"FW": (4817, 13161, 30370), "SS": (5028, 13539, 31126)})

        focus_alerts = [dict(row) for row in conn.execute("SELECT alert_code,store_id,area_id,season,detail FROM alert WHERE run_id=?", (focus_run["run_id"],))]
        alert_counts = Counter(row["alert_code"] for row in focus_alerts)
        assert_equal("UAT 全店总款数下降提醒数", alert_counts["TOTAL_STYLE_DOWN"], 70)
        assert_equal("UAT 女装秋冬比例提醒数", alert_counts["W_SEASON_BALANCE"], 43)
        assert_equal("UAT c/c/b 切换提醒数", alert_counts["PANTS_CCB_SWITCH"], 12)
        assert_equal("UAT 1m 跟桌中岛提醒数", alert_counts["RACK_SIZE_NOTE"], 12)
        assert_equal("v1.8 专用中岛缺口提醒数", alert_counts["RACK_SHORTAGE"], 5)
        assert_equal("v1.8 半裙超上限提醒数", alert_counts["W_SKIRT_CAP"], 36)
        folded_no_link = conn.execute("SELECT COUNT(*) FROM alert a JOIN alert_rule r USING(alert_code) WHERE a.run_id=? AND a.alert_code='PANTS_NO_LINK' AND r.display='COLLAPSED'", (focus_run["run_id"],)).fetchone()[0]
        assert_equal("PANTS_NO_LINK 折叠提示数", folded_no_link, 82)
        total_sku_reasons = Counter("units" if "件数下降" in row["detail"] else "sku" for row in focus_alerts if row["alert_code"] == "TOTAL_SKU_OR_UNITS_DOWN")
        assert_equal("UAT 全店 SKU / 件数下降分类", total_sku_reasons, Counter({"units": 14, "sku": 8}))
        assert any(row["alert_code"] == "TOTAL_STYLE_DOWN" and row["store_id"] == "0109" and row["season"] == "SS" for row in focus_alerts), "UAT-06 全店总款数下降提醒缺失"
        assert any(row["alert_code"] == "PANTS_CCB_SWITCH" and row["store_id"] == "0047" and row["season"] == "FW" for row in focus_alerts), "UAT-07 候选切换提醒缺失"
        assert any(row["alert_code"] == "PANTS_FLAT" and row["store_id"] == "0117" for row in focus_alerts), "0117 PANTS_FLAT 提醒缺失"
        assert any(row["alert_code"] == "W_SEASON_BALANCE" and row["store_id"] == "0047" and row["season"] == "FW" for row in focus_alerts), "UAT-14 既有女装季节比例提醒缺失"

        uat_fallback = run_calculation(conn, "pants_focus", ["0047"], ["FW", "SS"])
        rejected = conn.execute("SELECT COUNT(*) FROM decision_trace WHERE run_id=? AND area_id='0047-W' AND accepted=0", (uat_fallback["run_id"],)).fetchone()[0]
        accepted = conn.execute("SELECT COUNT(*) FROM decision_trace WHERE run_id=? AND area_id='0047-W' AND accepted=1", (uat_fallback["run_id"],)).fetchone()[0]
        assert_equal("UAT-07 先试后切候选数", (rejected, accepted), (2, 2))

        dress_run = run_calculation(conn, "dress_focus", ["0098"], ["FW"])
        assert_equal("UAT-11 连衣裙模式状态", dress_run["status"], "BLOCKED")
        dress_rows = conn.execute("SELECT COUNT(*) FROM capacity_result WHERE run_id=?", (dress_run["run_id"],)).fetchone()[0]
        assert_equal("UAT-11 未配置模式不出容量结果", dress_rows, 0)
        try:
            run_calculation(conn, "baseline", ["0095"], ["FW"])
        except ValueError as error:
            assert str(error).startswith("SCOPE_INPUT")
        else:
            raise AssertionError("V02 排除门店不应进入计算范围")
        try:
            run_calculation(conn, "pants_focus,dress_focus", ["0098"], ["FW"])
        except ValueError as error:
            assert str(error).startswith("MODE_INVALID")
        else:
            raise AssertionError("UAT-12 应拒绝多模式输入")

        focus_metadata = conn.execute("SELECT mode_code,store_ids,seasons,rule_version,tree_version FROM calc_run WHERE run_id=?", (focus_run["run_id"],)).fetchone()
        assert_equal("UAT-13 结果版本信息", (focus_metadata["mode_code"], focus_metadata["seasons"], focus_metadata["rule_version"], focus_metadata["tree_version"]), ("pants_focus", "FW,SS", "v1.8", "v1.3"))
        assert any(row["alert_code"] == "W_SEASON_BALANCE" and row["store_id"] == "0047" and row["season"] == "FW" for row in focus_alerts), "UAT-14 原表既有女装秋冬提醒缺失"

        uat_book = load_workbook(UAT, read_only=True, data_only=True)
        uat_cases = sum(1 for row in uat_book["用例清单"].iter_rows(min_row=5, values_only=True) if row[0] and str(row[0]).startswith("UAT-"))
        uat_book.close()
        assert_equal("UAT 用例数", uat_cases, 14)

        print("ACCEPTANCE PASS")
        print("61 店 PF 导入、V01–V17、v1.8 全国家具用途与 774 行分区输出对账通过。")
        print("61 店裤装主推：{} 行性别区结果、{} 行桌方案、{} 行道具调整与参照工作簿一致。".format(len(actual_details), len(actual_plans), sum(actual_changes.values())))
        print("全国基线：FW 4,817 / 13,161 / 30,370；SS 5,028 / 13,539 / 31,126。" )
        print("决策树 UAT：14/14 通过；含候选切换、下降提醒、模式阻断和版本回显。")
        conn.close()


if __name__ == "__main__":
    main()
