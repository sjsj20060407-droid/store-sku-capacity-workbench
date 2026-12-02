from collections import defaultdict
from datetime import datetime
import json
from pathlib import Path
import re

from .calculation import calculate_baseline_assignments
from .database import DB_PATH, rows
from .pf_import import parse_pf, preview_summary
from .validation import validate_database


def load_params(conn):
    values = {}
    for row in rows(conn, "calc_param"):
        raw = row["param_value"]
        kind = row["value_type"]
        if kind == "NUMBER":
            try:
                values[row["param_key"]] = float(raw) if "." in str(raw) else int(raw)
            except (TypeError, ValueError):
                values[row["param_key"]] = raw
        else:
            values[row["param_key"]] = raw
    return values


def _insert_many(conn, table, records):
    if not records:
        return
    columns = list(records[0].keys())
    sql = 'INSERT INTO "{}" ({}) VALUES ({})'.format(
        table, ",".join('"{}"'.format(c) for c in columns), ",".join("?" for _ in columns)
    )
    conn.executemany(sql, [[record.get(c) for c in columns] for record in records])


def _upsert_many(conn, table, records, primary_key):
    if not records:
        return
    columns = list(records[0].keys())
    non_keys = [c for c in columns if c not in primary_key]
    sql = 'INSERT INTO "{}" ({}) VALUES ({}) ON CONFLICT ({}) DO UPDATE SET {}'.format(
        table,
        ",".join('"{}"'.format(c) for c in columns),
        ",".join("?" for _ in columns),
        ",".join('"{}"'.format(c) for c in primary_key),
        ",".join('"{0}"=excluded."{0}"'.format(c) for c in non_keys),
    )
    conn.executemany(sql, [[record.get(c) for c in columns] for record in records])


def _source_column(source_ref):
    cell = str(source_ref or "").rsplit("!", 1)[-1]
    match = re.match(r"([A-Z]+)", cell)
    return match.group(1) if match else ""


def _fixture_group(record):
    return (record["area_id"], record["zone"], record["category"], record["sub_type"], record["length_m"])


def _remap_fixture_ids(conn, fixtures):
    """Keep active identities stable and allocate fresh IDs after removed fixtures."""
    existing = rows(conn, "fixture")
    existing_by_id = {row["fixture_id"]: row for row in existing}
    active_by_group_source = defaultdict(list)
    all_by_group = defaultdict(list)
    for row in existing:
        group = _fixture_group(row)
        source_group = group + (_source_column(row["source_ref"]),)
        all_by_group[group].append(row)
        if row["is_active"]:
            active_by_group_source[source_group].append(row)
    for values in active_by_group_source.values():
        values.sort(key=lambda row: (row["sort_seq"], row["fixture_id"]))

    incoming_by_group_source = defaultdict(list)
    for fixture in fixtures:
        group = _fixture_group(fixture)
        source_group = group + (_source_column(fixture["source_ref"]),)
        incoming_by_group_source[source_group].append(fixture)
    next_suffix = {}
    for records in all_by_group.values():
        for record in records:
            match = re.match(r"^(.*?)(\d+)$", record["fixture_id"])
            if match:
                prefix = match.group(1)
                next_suffix[prefix] = max(next_suffix.get(prefix, 0), int(match.group(2)))

    assigned_ids = set()
    for source_group, incoming in incoming_by_group_source.items():
        incoming.sort(key=lambda fixture: (fixture["sort_seq"], fixture["fixture_id"]))
        active = active_by_group_source.get(source_group, [])
        identity_group = source_group[:-1]
        for index, fixture in enumerate(incoming):
            if index < len(active):
                fixture["fixture_id"] = active[index]["fixture_id"]
                assigned_ids.add(fixture["fixture_id"])
                continue
            match = re.match(r"^(.*?)(\d+)$", fixture["fixture_id"])
            prefix = match.group(1) if match else fixture["fixture_id"]
            number = next_suffix.get(prefix, 0) + 1
            candidate = "{}{:02d}".format(prefix, number)
            while candidate in existing_by_id or candidate in assigned_ids:
                number += 1
                candidate = "{}{:02d}".format(prefix, number)
            next_suffix[prefix] = number
            fixture["fixture_id"] = candidate
            assigned_ids.add(candidate)

    # Keep the two 1m units belonging to each L fixture together, without reusing retired groups.
    l_groups = defaultdict(list)
    for fixture in fixtures:
        if fixture["remark"] == "L 型中岛拆分":
            l_groups[(fixture["area_id"], fixture["zone"], _source_column(fixture["source_ref"]))].append(fixture)
    historical_groups = {row["physical_group_id"] for row in existing if row["physical_group_id"]}
    next_l = defaultdict(int)
    for group_id in historical_groups:
        match = re.match(r"^(.*-L)(\d+)$", group_id)
        if match:
            next_l[match.group(1)] = max(next_l[match.group(1)], int(match.group(2)))
    for (area_id, zone, _column), records in l_groups.items():
        records.sort(key=lambda fixture: fixture["sort_seq"])
        for offset in range(0, len(records), 2):
            pair = records[offset:offset + 2]
            old_groups = {existing_by_id.get(fixture["fixture_id"], {}).get("physical_group_id") for fixture in pair}
            old_groups.discard(None)
            if len(pair) == 2 and len(old_groups) == 1:
                group_id = next(iter(old_groups))
            else:
                prefix = "{}-{}-L".format(area_id, zone)
                proposed = pair[0].get("physical_group_id") if pair else None
                if proposed and proposed not in historical_groups:
                    group_id = proposed
                    match = re.match(r"^(.*-L)(\d+)$", group_id)
                    if match:
                        next_l[match.group(1)] = max(next_l[match.group(1)], int(match.group(2)))
                else:
                    next_l[prefix] += 1
                    group_id = "{}{:02d}".format(prefix, next_l[prefix])
                    while group_id in historical_groups:
                        next_l[prefix] += 1
                        group_id = "{}{:02d}".format(prefix, next_l[prefix])
            for fixture in pair:
                fixture["physical_group_id"] = group_id

    identities = ("area_id", "zone", "category", "sub_type", "length_m", "unit_count", "physical_group_id")
    seen = set()
    issues = []
    for fixture in fixtures:
        fixture_id = fixture["fixture_id"]
        if fixture_id in seen:
            issues.append("生成了重复的道具编号 {}".format(fixture_id))
        seen.add(fixture_id)
        old = existing_by_id.get(fixture_id)
        if old:
            if not old["is_active"]:
                issues.append("道具编号 {} 已退役，不能复用".format(fixture_id))
            elif any(old[field] != fixture[field] for field in identities):
                issues.append("道具编号 {} 已存在且属性不能改写".format(fixture_id))
    if issues:
        raise ValueError("V01 导入拒绝：" + "；".join(issues[:8]))


def preview_pf(conn, path):
    parsed = parse_pf(path)
    summary = preview_summary(parsed)
    current_areas = {a["area_id"] for a in rows(conn, "gender_area")}
    next_areas = {a["area_id"] for a in parsed["areas"]}
    summary["new_areas"] = sorted(next_areas - current_areas)
    summary["removed_areas"] = sorted(current_areas - next_areas)
    summary["existing_runs"] = conn.execute("SELECT COUNT(*) FROM calc_run").fetchone()[0]
    if summary["removed_areas"]:
        summary["issues"].append({"rule": "SCOPE_INPUT", "message": "新文件缺少现有性别区；不能将缺行当作确认无家具", "areas": summary["removed_areas"]})
    return parsed, summary


def rebuild_baseline(conn, data_hash):
    areas = rows(conn, "gender_area")
    fixtures = rows(conn, "fixture", "is_active = 1")
    assignments, links, warnings = calculate_baseline_assignments(areas, fixtures, load_params(conn))
    conn.execute("DELETE FROM fixture_link WHERE rule_version = 'v1.8'")
    conn.execute("DELETE FROM baseline_assignment WHERE rule_version = 'v1.8'")
    assignment_rows = []
    for fixture in fixtures:
        for season in ("SS", "FW"):
            assignment = assignments.get((fixture["fixture_id"], season))
            if assignment is None:
                raise ValueError("{} {} 缺少独立计算的原规则用途".format(fixture["fixture_id"], season))
            assignment_rows.append({
                "fixture_id": fixture["fixture_id"], "season": season, "rule_version": "v1.8",
                "role": assignment["role"], "plan": assignment.get("plan"), "source": "CALCULATED",
            })
    _insert_many(conn, "baseline_assignment", assignment_rows)
    _insert_many(conn, "fixture_link", links)
    data_version = "PF-11.25-{}".format(data_hash[:12])
    manifest = {
        "data_version": data_version,
        "sha256": data_hash,
        "updated_at": datetime.now().isoformat(timespec="seconds"),
        "rule_version": "v1.8",
        "tree_version": "v1.3",
    }
    manifest_path = DB_PATH.parent / "data_manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return assignments, links, warnings, data_version


def apply_pf(conn, parsed, allow_update=False):
    summary = preview_summary(parsed)
    if summary["issues"]:
        raise ValueError("PF 资料有校验问题，未导入：{}".format("；".join(i.get("message", "") for i in summary["issues"])))
    existing_stores = rows(conn, "store")
    existing_areas = rows(conn, "gender_area")
    if existing_stores and not allow_update:
        raise ValueError("数据库已含门店资料；请先查看导入差异，再明确确认更新")

    _remap_fixture_ids(conn, parsed["fixtures"])

    new_area_ids = {a["area_id"] for a in parsed["areas"]}
    removed = sorted({a["area_id"] for a in existing_areas} - new_area_ids)
    if removed:
        raise ValueError("新文件缺少现有性别区，拒绝把缺行改成零容量：{}".format(", ".join(removed)))

    confirmed_links = {}
    if allow_update:
        for link in rows(conn, "fixture_link", "link_source = 'CONFIRMED' AND rule_version = 'v1.8'"):
            confirmed_links[(link["rack_fixture_id"], link["season"])] = link

    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("UPDATE fixture SET is_active = 0")
        _upsert_many(conn, "store", parsed["stores"], ["store_id"])
        _upsert_many(conn, "gender_area", parsed["areas"], ["area_id"])
        _upsert_many(conn, "fixture", parsed["fixtures"], ["fixture_id"])
        assignments, links, warnings, data_version = rebuild_baseline(conn, parsed["file_hash"])

        # Keep administrator-confirmed links when both fixtures remain valid.
        if confirmed_links:
            active = {f["fixture_id"] for f in parsed["fixtures"]}
            for link in links:
                old = confirmed_links.get((link["rack_fixture_id"], link["season"]))
                if old and old["table_fixture_id"] in active:
                    link["table_fixture_id"] = old["table_fixture_id"]
                    link["link_source"] = "CONFIRMED"
                    link["confirmed_by"] = old["confirmed_by"]
                    link["confirmed_at"] = old["confirmed_at"]
            conn.execute("DELETE FROM fixture_link WHERE rule_version = 'v1.8'")
            _insert_many(conn, "fixture_link", links)
            # Rebuild baseline LINKED plans from the retained confirmed relationships.
            for link in links:
                rack_assignment = assignments.get((link["rack_fixture_id"], link["season"]))
                table_assignment = assignments.get((link["table_fixture_id"], link["season"]))
                if rack_assignment and table_assignment:
                    rack_assignment["role"] = "LINKED"
                    rack_assignment["plan"] = table_assignment["plan"]
                    conn.execute(
                        "UPDATE baseline_assignment SET role='LINKED', plan=? WHERE fixture_id=? AND season=? AND rule_version='v1.8'",
                        (rack_assignment["plan"], link["rack_fixture_id"], link["season"]),
                    )

        validation_issues = validate_database(conn)
        if validation_issues:
            raise ValueError("导入校验未通过：{}".format("；".join(i["message"] for i in validation_issues[:10])))
        conn.commit()
    except Exception:
        conn.rollback()
        raise

    ambiguous = []
    tables_by_area_zone = defaultdict(list)
    for fixture in parsed["fixtures"]:
        if fixture["category"] == "TABLE":
            tables_by_area_zone[(fixture["area_id"], fixture["zone"])].append(fixture)
    for (area_id, zone), tables in sorted(tables_by_area_zone.items()):
        if len(tables) >= 2:
            ambiguous.append({"area_id": area_id, "zone": zone, "tables": [f["fixture_id"] for f in tables]})
    return {
        "data_version": data_version,
        "stores": summary["stores"],
        "gender_areas": summary["gender_areas"],
        "fixtures": summary["fixtures"],
        "links": len(links),
        "inferred_link_review": ambiguous,
        "baseline_warnings": warnings,
    }

