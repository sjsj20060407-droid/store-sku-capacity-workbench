from collections import defaultdict
from datetime import datetime
import json
import uuid

from .calculation import _tables, calculate_baseline_assignments, calculate_metrics
from .database import rows
from .migration import load_params


CATEGORIES = ("OUTER", "DRESS", "TOP", "SKIRT", "PANTS")
RESULT_CATEGORIES = CATEGORIES + ("TOTAL",)
SEASONS = ("FW", "SS")


def _data_version(conn):
    manifest = conn.execute("SELECT param_value FROM calc_param WHERE param_key='data_version'").fetchone()
    if manifest:
        return manifest[0]
    from pathlib import Path
    from .database import DB_PATH
    path = DB_PATH.parent / "data_manifest.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))["data_version"]
    return "未导入"


def _metrics(area, fixtures, assignments, capacities, params, season):
    result = calculate_metrics(area, fixtures, assignments, capacities, params, season)
    return result["categories"]


def _rule_for(conn, count, has_classification, candidate_seq):
    condition = "YES" if count == 3 and has_classification else "NO" if count == 3 else "ANY"
    return conn.execute(
        "SELECT * FROM table_plan_rule WHERE mode_code='pants_focus' AND ordinary_table_count=? AND classification_cond=? AND candidate_seq=?",
        (count, condition, candidate_seq),
    ).fetchone()


def _insert_alert(conn, run_id, code, store_id=None, area_id=None, season=None, fixture_id=None, detail=""):
    rule = conn.execute("SELECT display,message FROM alert_rule WHERE alert_code=?", (code,)).fetchone()
    if not rule:
        return
    alert_id = conn.execute("SELECT COALESCE(MAX(alert_id),0)+1 FROM alert").fetchone()[0]
    conn.execute(
        "INSERT INTO alert(alert_id,run_id,alert_code,store_id,area_id,season,fixture_id,detail,display) VALUES(?,?,?,?,?,?,?,?,?)",
        (alert_id, run_id, code, store_id, area_id, season, fixture_id, detail or rule[1], rule[0]),
    )


def _sum_categories(results):
    total = {category: {metric: 0 for metric in ("style", "sku", "units")} for category in CATEGORIES}
    for category, values in results.items():
        for metric in ("style", "sku", "units"):
            total[category][metric] += int(values[metric] or 0)
    total["TOTAL"] = {metric: sum(total[c][metric] for c in CATEGORIES) for metric in ("style", "sku", "units")}
    return total


def run_calculation(conn, mode_code="baseline", store_ids=None, seasons=None, run_by="本机管理员"):
    modes = {row["mode_code"]: row for row in rows(conn, "display_mode")}
    if mode_code not in modes:
        raise ValueError("MODE_INVALID: {}".format(mode_code))
    mode = modes[mode_code]
    if not mode["enabled"] and mode_code != "dress_focus":
        raise ValueError("MODE_DISABLED: {}".format(mode_code))
    seasons = list(seasons or SEASONS)
    if not seasons or any(season not in SEASONS for season in seasons) or len(set(seasons)) != len(seasons):
        raise ValueError("季节范围只能是 SS、FW，且不能重复")

    all_stores = rows(conn, "store", "in_scope=1")
    store_map = {store["store_id"]: store for store in all_stores}
    if store_ids is None:
        selected_stores = sorted(store_map)
    else:
        selected_stores = sorted({str(store_id).zfill(4) for store_id in store_ids})
        unknown = sorted(set(selected_stores) - set(store_map))
        if unknown:
            raise ValueError("SCOPE_INPUT: 未识别或不在范围内的门店 {}".format(", ".join(unknown)))
    if not selected_stores:
        raise ValueError("SCOPE_INPUT: 至少选择一家门店")

    if mode_code == "dress_focus":
        run_id = uuid.uuid4().hex[:16]
        run_at = datetime.now().isoformat(timespec="seconds")
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute(
                "INSERT INTO calc_run(run_id,mode_code,store_ids,seasons,purpose,rule_version,tree_version,data_version,status,stop_alert_code,run_by,run_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (run_id, mode_code, json.dumps(selected_stores), ",".join(seasons), "TRIAL", "v1.8", "v1.3", _data_version(conn), "BLOCKED", "DRESS_PENDING", run_by, run_at),
            )
            _insert_alert(conn, run_id, "DRESS_PENDING", detail="连衣裙主推规则待确认，未执行计算")
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        return {"run_id": run_id, "status": "BLOCKED", "alert_count": 1, "area_count": 0}

    areas = [area for area in rows(conn, "gender_area") if area["store_id"] in selected_stores]
    fixtures = [fixture for fixture in rows(conn, "fixture", "is_active=1") if fixture["area_id"] in {area["area_id"] for area in areas}]
    fixtures_by_area = defaultdict(list)
    for fixture in fixtures:
        fixtures_by_area[fixture["area_id"]].append(fixture)
    base_rows = rows(conn, "baseline_assignment", "rule_version='v1.8'")
    base_assignments = {(row["fixture_id"], row["season"]): {"role": row["role"], "plan": row["plan"]} for row in base_rows}
    capacities = rows(conn, "capacity_standard")
    params = load_params(conn)
    link_rows = [link for link in rows(conn, "fixture_link", "rule_version='v1.8'") if link["season"] in seasons]
    links_by_rack = defaultdict(list)
    for link in link_rows:
        links_by_rack[(link["rack_fixture_id"], link["season"])].append(link)

    run_id = uuid.uuid4().hex[:16]
    run_at = datetime.now().isoformat(timespec="seconds")
    traces, allocations, capacity_rows, pending_alerts = [], [], [], []
    scoped_results = {}
    blocked_count = 0
    rack_size_note_scopes = {}
    _base_check, _link_check, rack_warnings = calculate_baseline_assignments(areas, fixtures, params)
    area_by_id = {area["area_id"]: area for area in areas}
    for warning in rack_warnings:
        warning_area = area_by_id.get(warning["area_id"])
        if warning_area:
            detail = "专用中岛缺口：{} {} 根".format(warning["category"], warning["count"])
            pending_alerts.append(("RACK_SHORTAGE", warning_area, warning["season"], None, detail))

    for area in areas:
        area_fixtures = fixtures_by_area[area["area_id"]]
        tables = _tables(area_fixtures, params.get("zone_order", "F,Z1,Z2,Z3,Z4").split(","), params.get("table_type_order", "C,B,A,R").split(","))
        ordinary = [fixture for fixture in tables if fixture["sub_type"] in ("A", "B", "C")]
        classification_fixtures = [fixture for fixture in area_fixtures if fixture["category"] == "CLASSIFICATION"]
        has_classification = bool(classification_fixtures)

        for season in seasons:
            baseline = {key: dict(value) for key, value in base_assignments.items() if key[0] in {f["fixture_id"] for f in area_fixtures} and key[1] == season}
            missing = [fixture["fixture_id"] for fixture in area_fixtures if (fixture["fixture_id"], season) not in baseline]
            blocked_code = "FIXTURE_DATA" if missing else None
            blocked_detail = "缺少原规则用途：{}".format(", ".join(missing[:5])) if missing else ""
            selected = {key: dict(value) for key, value in baseline.items()}
            chosen_rule = None
            chosen_sequence = None
            trace_entries = []
            local_alerts = []

            if not blocked_code and mode_code == "pants_focus":
                count = len(ordinary)
                if count == 0:
                    chosen_rule = _rule_for(conn, 0, has_classification, 1)
                    chosen_sequence = "BASELINE"
                    base_metrics = _metrics(area, area_fixtures, baseline, capacities, params, season)
                    trace_entries.append({
                        "rule_id": chosen_rule["rule_id"], "candidate_seq": chosen_rule["candidate_seq"],
                        "sequence": "BASELINE", "metrics": base_metrics,
                        "pants_style_delta": 0, "pants_sku_delta": 0, "accepted": True,
                    })
                    local_alerts.append(("PANTS_NO_TABLE", None, "无普通桌，原规则保持"))
                elif count > 4:
                    blocked_code = "PANTS_TABLE_RANGE"
                    blocked_detail = "普通桌 {} 张，无对应规则".format(count)
                else:
                    candidate_rules = [r for r in (_rule_for(conn, count, has_classification, seq) for seq in (1, 2)) if r]
                    if not candidate_rules:
                        blocked_code = "PANTS_CLASS_UNKNOWN" if count == 3 and not has_classification else "PANTS_TABLE_RANGE"
                        blocked_detail = "缺少适用判断树规则"
                    else:
                        baseline_metrics = _metrics(area, area_fixtures, baseline, capacities, params, season)
                        base_pants = baseline_metrics["PANTS"]
                        accepted = False
                        for rule in candidate_rules:
                            sequence = rule["plan_sequence"]
                            candidate = {key: dict(value) for key, value in baseline.items()}
                            if rule["action"] == "KEEP_BASELINE":
                                sequence = "BASELINE"
                            else:
                                plans = sequence.split(",")
                                if len(plans) != len(ordinary):
                                    blocked_code = "FIXTURE_DATA"
                                    blocked_detail = "判断树方案数与普通桌数量不一致"
                                    break
                                table_plans = {
                                    fixture["fixture_id"]: baseline[(fixture["fixture_id"], season)]["plan"]
                                    for fixture in tables if fixture["sub_type"] == "R"
                                }
                                for fixture, plan in zip(ordinary, plans):
                                    candidate[(fixture["fixture_id"], season)] = {"role": "TABLE_PLAN", "plan": plan}
                                    table_plans[fixture["fixture_id"]] = plan
                                for fixture in area_fixtures:
                                    if fixture["category"] != "RACK":
                                        continue
                                    assignment = baseline.get((fixture["fixture_id"], season))
                                    if not assignment or assignment["role"] != "LINKED":
                                        continue
                                    rack_links = links_by_rack.get((fixture["fixture_id"], season), [])
                                    if len(rack_links) != 1 or rack_links[0]["table_fixture_id"] not in table_plans:
                                        blocked_code = "PANTS_LINK_INVALID"
                                        blocked_detail = "{} 跟桌关系缺失、不唯一或未关联到本分区方案桌".format(fixture["fixture_id"])
                                        break
                                    table_id = rack_links[0]["table_fixture_id"]
                                    candidate[(fixture["fixture_id"], season)] = {"role": "LINKED", "plan": table_plans[table_id]}
                                if blocked_code:
                                    break

                            candidate_metrics = _metrics(area, area_fixtures, candidate, capacities, params, season)
                            pants_style_delta = candidate_metrics["PANTS"]["style"] - base_pants["style"]
                            pants_sku_delta = candidate_metrics["PANTS"]["sku"] - base_pants["sku"]
                            is_accepted = rule["accept_condition"] == "ALWAYS" or (pants_style_delta > 0 and pants_sku_delta > 0)
                            trace_entries.append({
                                "rule_id": rule["rule_id"], "candidate_seq": rule["candidate_seq"],
                                "sequence": sequence, "metrics": candidate_metrics,
                                "pants_style_delta": pants_style_delta, "pants_sku_delta": pants_sku_delta,
                                "accepted": is_accepted,
                            })
                            if is_accepted:
                                selected = candidate
                                chosen_rule = rule
                                chosen_sequence = sequence
                                accepted = True
                                if rule["alert_code_on_select"]:
                                    code = rule["alert_code_on_select"]
                                    local_alerts.append((code, None, "首选方案未同时提升裤装款数与 SKU，采用 {}".format(sequence)))
                                    if pants_style_delta <= 0 or pants_sku_delta <= 0:
                                        local_alerts.append(("PANTS_FLAT", None, "改用 c/c/b 后裤装仍持平或未增加；按规则照用"))
                                break
                        if not accepted and not blocked_code:
                            blocked_code = "CALC_FAILED"
                            blocked_detail = "没有候选方案被接受"

            if blocked_code:
                blocked_count += 1
                pending_alerts.append((blocked_code, area, season, None, blocked_detail))
                for category in RESULT_CATEGORIES:
                    capacity_rows.append({
                        "run_id": run_id, "area_id": area["area_id"], "season": season,
                        "category": category, "status": "BLOCKED",
                        "baseline_style": None, "new_style": None, "baseline_sku": None,
                        "new_sku": None, "baseline_units": None, "new_units": None,
                    })
                continue

            baseline_metrics = _metrics(area, area_fixtures, baseline, capacities, params, season)
            new_metrics = _metrics(area, area_fixtures, selected, capacities, params, season)
            scoped_results[(area["area_id"], season)] = {"baseline": baseline_metrics, "new": new_metrics, "status": "COMPLETED"}
            for category in RESULT_CATEGORIES:
                before, after = baseline_metrics[category], new_metrics[category]
                capacity_rows.append({
                    "run_id": run_id, "area_id": area["area_id"], "season": season,
                    "category": category, "status": "OK",
                    "baseline_style": before["style"], "new_style": after["style"],
                    "baseline_sku": before["sku"], "new_sku": after["sku"],
                    "baseline_units": before["units"], "new_units": after["units"],
                })

            if mode_code == "pants_focus":
                sorted_ids = [fixture["fixture_id"] for fixture in ordinary]
                for entry in trace_entries:
                    traces.append({
                        "run_id": run_id, "area_id": area["area_id"], "season": season,
                        "candidate_seq": entry["candidate_seq"], "rule_id": entry["rule_id"],
                        "ordinary_table_count": len(ordinary), "has_classification": int(has_classification),
                        "sorted_tables": json.dumps(sorted_ids), "plan_sequence": entry["sequence"],
                        "pants_style_delta": entry["pants_style_delta"], "pants_sku_delta": entry["pants_sku_delta"],
                        "accepted": int(entry["accepted"]),
                        "note": "采用" if entry["accepted"] else "裤装款数和 SKU 未同时增加",
                    })
                for code, fixture_id, detail in local_alerts:
                    pending_alerts.append((code, area, season, fixture_id, detail))
                changed_table_ids = {
                    fixture["fixture_id"] for fixture in ordinary
                    if baseline[(fixture["fixture_id"], season)].get("plan") != selected[(fixture["fixture_id"], season)].get("plan")
                }
                linked_table_ids = {link["table_fixture_id"] for link in link_rows if link["season"] == season}
                for fixture_id in sorted(changed_table_ids - linked_table_ids):
                    pending_alerts.append(("PANTS_NO_LINK", area, season, fixture_id, "{} 无现有跟桌中岛，只调整桌面方案".format(fixture_id)))
                for rack in area_fixtures:
                    rack_before = baseline.get((rack["fixture_id"], season))
                    rack_after = selected.get((rack["fixture_id"], season))
                    if rack["category"] != "RACK" or rack["length_m"] != 1.0 or not rack_before or not rack_after:
                        continue
                    if rack_before["role"] != "LINKED" or rack_before.get("plan") == rack_after.get("plan") or rack_after.get("plan") != "c":
                        continue
                    spare_long_rack = any(
                        other["category"] == "RACK" and other["zone"] == rack["zone"] and other["length_m"] == 1.2
                        and baseline.get((other["fixture_id"], season), {}).get("role") == "REMAINING"
                        for other in area_fixtures
                    )
                    if spare_long_rack:
                        note_scope = rack_size_note_scopes.setdefault(
                            (area["area_id"], rack["zone"]),
                            {"area": area, "fixture_id": rack["fixture_id"], "seasons": set()},
                        )
                        note_scope["seasons"].add(season)

            link_map = {(link["rack_fixture_id"], link["season"]): link["table_fixture_id"] for link in link_rows}
            for fixture in area_fixtures:
                fixture_id = fixture["fixture_id"]
                before = baseline[(fixture_id, season)]
                after = selected[(fixture_id, season)]
                changed = before["role"] != after["role"] or before.get("plan") != after.get("plan")
                allocations.append({
                    "run_id": run_id, "fixture_id": fixture_id, "season": season,
                    "area_id": area["area_id"], "baseline_role": before["role"],
                    "baseline_plan": before.get("plan"), "new_role": after["role"],
                    "new_plan": after.get("plan"),
                    "linked_table_fixture_id": link_map.get((fixture_id, season)),
                    "changed": int(changed), "reason_code": "PANTS_FOCUS" if changed and mode_code == "pants_focus" else None,
                })

    # Store-level warnings are calculated after gender areas have been safely aggregated.
    if mode_code in ("baseline", "pants_focus"):
        by_store_season = defaultdict(lambda: {"baseline": {c: {m: 0 for m in ("style", "sku", "units")} for c in CATEGORIES}, "new": {c: {m: 0 for m in ("style", "sku", "units")} for c in CATEGORIES}})
        area_map = {area["area_id"]: area for area in areas}
        for (area_id, season), values in scoped_results.items():
            store_id = area_map[area_id]["store_id"]
            target = by_store_season[(store_id, season)]
            for version in ("baseline", "new"):
                for category in CATEGORIES:
                    for metric in ("style", "sku", "units"):
                        target[version][category][metric] += values[version][category][metric]
        area_ids_by_store = defaultdict(set)
        for area in areas:
            area_ids_by_store[area["store_id"]].add(area["area_id"])
        for (store_id, season), values in by_store_season.items():
            if any((area_id, season) not in scoped_results for area_id in area_ids_by_store[store_id]):
                continue
            if mode_code == "pants_focus":
                before_total = _sum_categories(values["baseline"])["TOTAL"]
                after_total = _sum_categories(values["new"])["TOTAL"]
                style_delta = after_total["style"] - before_total["style"]
                if style_delta < 0:
                    pending_alerts.append(("TOTAL_STYLE_DOWN", None, season, None, "{} 全店总款数 {}→{}（{:+d}）".format(store_id, before_total["style"], after_total["style"], style_delta), store_id))
                if after_total["sku"] < before_total["sku"]:
                    pending_alerts.append(("TOTAL_SKU_OR_UNITS_DOWN", None, season, None, "{} 全店总 SKU 下降 {}→{}".format(store_id, before_total["sku"], after_total["sku"]), store_id))
                if after_total["units"] < before_total["units"]:
                    pending_alerts.append(("TOTAL_SKU_OR_UNITS_DOWN", None, season, None, "{} 全店陈列件数下降 {}→{}".format(store_id, before_total["units"], after_total["units"]), store_id))
            women_areas = [area_id for area_id in area_ids_by_store[store_id] if next(area for area in areas if area["area_id"] == area_id)["gender"] == "W"]
            if women_areas:
                women_before = {category: sum(scoped_results[(area_id, season)]["baseline"][category]["style"] for area_id in women_areas) for category in CATEGORIES}
                women_after = {category: sum(scoped_results[(area_id, season)]["new"][category]["style"] for area_id in women_areas) for category in CATEGORIES}
                if women_after["SKIRT"] > 6:
                    pending_alerts.append(("W_SKIRT_CAP", None, season, None, "{} 女装{}半裙 {} 款，超过 6 款".format(store_id, season, women_after["SKIRT"]), store_id))
                expected_leader, other = ("OUTER", "DRESS") if season == "FW" else ("DRESS", "OUTER")
                if women_after[expected_leader] <= women_after[other]:
                    relation = "持平" if women_after[expected_leader] == women_after[other] else "反向"
                    pending_alerts.append(("W_SEASON_BALANCE", None, season, None, "{} 女装{} {}款 / {}{}款，{}".format(store_id, season, expected_leader, women_after[expected_leader], other, women_after[other], relation), store_id))

        for area in areas:
            applicable = CATEGORIES if area["gender"] == "W" else ("OUTER", "TOP", "PANTS")
            for season in seasons:
                values = scoped_results.get((area["area_id"], season))
                if not values:
                    continue
                area_fixtures = fixtures_by_area[area["area_id"]]
                for category in applicable:
                    metric = values["new"][category]
                    dedicated_role = "RESERVED_OUTER" if category == "OUTER" else "RESERVED_DRESS" if category == "DRESS" else None
                    has_dedicated = dedicated_role and any(
                        base_assignments.get((fixture["fixture_id"], season), {}).get("role") == dedicated_role
                        for fixture in area_fixtures if fixture["category"] == "RACK"
                    )
                    if metric["sku"] == 0:
                        detail = "{} {} {} SKU=0，专用中岛={}，Style={}".format(area["area_id"], season, category, "有" if has_dedicated else "无/不适用", metric["style"])
                        pending_alerts.append(("CATEGORY_ZERO", area, season, None, detail))
                    if metric["style"] == 0:
                        detail = "{} {} {} Style=0，SKU={}".format(area["area_id"], season, category, metric["sku"])
                        pending_alerts.append(("CATEGORY_STYLE_ZERO", area, season, None, detail))

    for (area_id, zone), note_scope in sorted(rack_size_note_scopes.items()):
        season_labels = {"FW": "秋冬", "SS": "春夏"}
        note_seasons = sorted(note_scope["seasons"])
        season_text = "、".join(season_labels[season] for season in note_seasons)
        detail = "{} 原跟桌 1m 中岛改为 c；同区另有 1.2m 剩余中岛（{}季沿用原杆）".format(zone, season_text)
        alert_season = note_seasons[0] if len(note_seasons) == 1 else None
        pending_alerts.append(("RACK_SIZE_NOTE", note_scope["area"], alert_season, note_scope["fixture_id"], detail))

    run_status = "BLOCKED" if blocked_count and not scoped_results else "PARTIAL" if blocked_count else "COMPLETED"
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute(
            "INSERT INTO calc_run(run_id,mode_code,store_ids,seasons,purpose,rule_version,tree_version,data_version,status,stop_alert_code,run_by,run_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, mode_code, json.dumps(selected_stores), ",".join(seasons), "TRIAL", "v1.8", mode["tree_version"] or "v1.3", _data_version(conn), run_status, None, run_by, run_at),
        )
        for table, records in (("decision_trace", traces), ("allocation_result", allocations), ("capacity_result", capacity_rows)):
            if records:
                columns = list(records[0])
                sql = 'INSERT INTO "{}" ({}) VALUES ({})'.format(table, ",".join('"{}"'.format(c) for c in columns), ",".join("?" for _ in columns))
                conn.executemany(sql, [[record.get(column) for column in columns] for record in records])
        for item in pending_alerts:
            code, area, season, fixture_id, detail = item[:5]
            store_id = item[5] if len(item) > 5 else (area["store_id"] if area else None)
            _insert_alert(conn, run_id, code, store_id, area["area_id"] if area else None, season, fixture_id, detail)
        from .validation import validate_run
        validation_issues = validate_run(conn, run_id)
        if validation_issues:
            raise ValueError("CALC_FAILED: " + "; ".join(issue["message"] for issue in validation_issues[:8]))
        conn.commit()
    except Exception:
        conn.rollback()
        raise

    return {
        "run_id": run_id, "status": run_status, "area_count": len(scoped_results),
        "blocked_count": blocked_count, "allocation_count": len(allocations),
        "trace_count": len(traces), "alert_count": len(pending_alerts),
    }

