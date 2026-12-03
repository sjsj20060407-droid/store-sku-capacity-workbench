from collections import defaultdict
from datetime import datetime
import hashlib
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter


EXCLUDED = {"0040", "0077", "0095", "0073", "0075"}
ZONES = ("F", "Z1", "Z2", "Z3", "Z4")
COLUMN_FIXTURES = (
            (12, "WALL", "WALL", 1.2, "W"),
    (13, "WALL", "WALL", 1.5, "W"),
    (14, "WALL", "WALL", 2.0, "W"),
    (15, "WALL", "WALL", 2.5, "W"),
    (16, "WALL", "WALL", 3.0, "W"),
    (17, "WALL", "WALL", 3.5, "W"),
    (18, "WALL", "WALL", 4.0, "W"),
    (19, "CLASSIFICATION", "CLS_0_8M", None, "C"),
    (20, "RACK", "1M", 1.0, "K"),
    (21, "RACK", "1_2M", 1.2, "K"),
    (22, "RACK", "L", 1.0, "K"),
    (23, "TABLE", "A", None, "T"),
    (24, "TABLE", "B", None, "T"),
    (25, "TABLE", "C", None, "T"),
    (26, "TABLE", "R", None, "T"),
)


def fixture_code(category, sub_type):
    if category == "TABLE":
        return "T" + sub_type
    if category == "RACK":
        return "K12" if sub_type == "1_2M" else "K1"
    if category == "WALL":
        return "W"
    return "CLS"


def normalize_code(value):
    text = str(value or "").strip()
    if text.isdigit() and len(text) < 4:
        return text.zfill(4)
    return text


def normalize_zone(value):
    text = str(value or "").strip().upper().replace("_", "-").replace(" ", "")
    if text in ("F", "FEATURE", "FEATURE-AREA"):
        return "F"
    if text.startswith("ZONE-"):
        text = "Z" + text.rsplit("-", 1)[1]
    elif text.startswith("ZONE"):
        text = "Z" + text[4:]
    elif text.isdigit():
        text = "Z" + text
    if text in ZONES:
        return text
    return None


def parse_pf(path):
    path = Path(path)
    payload_hash = hashlib.sha256(path.read_bytes()).hexdigest()
    workbook = load_workbook(path, read_only=True, data_only=True)
    candidates = [name for name in workbook.sheetnames if name.startswith("PF分表")]
    if len(candidates) != 1:
        workbook.close()
        raise ValueError("需要且只能有一张 PF 分表，实际找到 {} 张".format(len(candidates)))
    sheet_name = candidates[0]
    sheet = workbook[sheet_name]
    header = next(sheet.iter_rows(min_row=6, max_row=6, values_only=True))
    normalized_headers = {str(value or "").strip().upper(): index for index, value in enumerate(header)}
    store_name_col = normalized_headers.get("中文名称")
    code_col = normalized_headers.get("CODE", 3)
    gender_col = normalized_headers.get("类型", code_col - 1)
    zone_col = normalized_headers.get("分区", 6)
    row_type_col = normalized_headers.get("数值", 8)
    fixture_offset = 1 if store_name_col is not None else 0
    stores = {}
    areas = {}
    fixtures = []
    issues = []
    seen_area_zones = set()
    sequence = defaultdict(int)
    store_names = defaultdict(dict)
    data_rows = 0

    for row_number, row in enumerate(sheet.iter_rows(min_row=7, values_only=True), 7):
        if len(row) <= row_type_col or str(row[row_type_col] or "").strip() != "Fixture":
            continue
        data_rows += 1
        code = normalize_code(row[code_col])
        gender = str(row[gender_col] or "").strip().upper()
        zone_raw = row[zone_col]
        zone = normalize_zone(zone_raw)
        if len(code) != 4 or not code.isdigit():
            issues.append({"code": code or "?", "field": "store_id", "cell": "{}!D{}".format(sheet_name, row_number), "message": "门店编号必须为四位数字"})
            continue
        if gender not in ("W", "M"):
            issues.append({"code": code, "field": "gender", "cell": "{}!C{}".format(sheet_name, row_number), "message": "性别只能是 W 或 M"})
            continue
        if not zone:
            issues.append({"code": code, "field": "zone", "cell": "{}!G{}".format(sheet_name, row_number), "message": "无法识别分区：{}".format(zone_raw)})
            continue

        store_key = (code, gender)
        area_id = "{}-{}".format(code, gender)
        zone_key = (area_id, zone)
        if zone_key in seen_area_zones:
            issues.append({"code": code, "field": "zone", "cell": "{}!G{}".format(sheet_name, row_number), "message": "重复的门店、性别、分区家具行"})
            continue
        seen_area_zones.add(zone_key)
        store_label = (row[store_name_col] if store_name_col is not None else None) or row[0] or row[1] or code
        store_names[code][gender] = str(store_label).strip()
        stores.setdefault(code, {"codes": set(), "rows": 0})["codes"].add(gender)
        stores[code]["rows"] += 1
        areas.setdefault(area_id, {
            "area_id": area_id,
            "store_id": code,
            "gender": gender,
            "area_name": str(store_label).strip(),
            "has_classification": False,
            "rack_reserve_override": "TWO_RACK_SPECIAL" if code in {"0106", "0114", "0116"} and gender == "W" else None,
            "updated_at": datetime.now().isoformat(timespec="seconds"),
            "updated_by": "PF 导入",
        })

        for col, category, sub_type, length, type_code in COLUMN_FIXTURES:
            source_col = col + fixture_offset
            raw = row[source_col - 1] if source_col <= len(row) else None
            if raw is None or raw == "":
                continue
            if not isinstance(raw, (int, float)) or int(raw) != raw or raw < 0:
                issues.append({"code": code, "field": "fixture_count", "cell": "{}!{}{}".format(sheet_name, get_column_letter(source_col), row_number), "message": "道具数量必须为非负整数"})
                continue
            count = int(raw)
            if count == 0:
                continue
            if category == "CLASSIFICATION":
                area = areas[area_id]
                area["has_classification"] = True
                for _ in range(count):
                    sequence[(area_id, zone, category, sub_type)] += 1
                    seq = sequence[(area_id, zone, category, sub_type)]
                    fixtures.append({
                        "fixture_id": "{}-{}-{}-{}{:02d}".format(code, gender, zone, fixture_code(category, sub_type), seq),
                        "area_id": area_id, "zone": zone, "category": category, "sub_type": sub_type,
                        "length_m": None, "unit_count": 1, "physical_group_id": None,
                        "sort_seq": seq, "is_active": 1,
                        "source_ref": "{}!{}{}".format(sheet_name, get_column_letter(source_col), row_number),
                        "remark": None,
                        "updated_at": datetime.now().isoformat(timespec="seconds"), "updated_by": "PF 导入",
                    })
                continue

            expanded = count * (2 if sub_type == "L" else 1)
            for idx in range(expanded):
                fixture_sub_type = "1M" if sub_type == "L" else sub_type
                fixture_length = 1.0 if sub_type == "L" else length
                sequence[(area_id, zone, category, fixture_sub_type)] += 1
                seq = sequence[(area_id, zone, category, fixture_sub_type)]
                group_id = "{}-{}-{}-L{:02d}".format(code, gender, zone, idx // 2 + 1) if sub_type == "L" else None
                fixtures.append({
                    "fixture_id": "{}-{}-{}-{}{:02d}".format(code, gender, zone, fixture_code(category, fixture_sub_type), seq),
                    "area_id": area_id, "zone": zone, "category": category,
                    "sub_type": fixture_sub_type, "length_m": fixture_length,
                    "unit_count": 1, "physical_group_id": group_id, "sort_seq": seq,
                    "is_active": 1, "source_ref": "{}!{}{}".format(sheet_name, get_column_letter(source_col), row_number),
                    "remark": "L 型中岛拆分" if sub_type == "L" else None,
                    "updated_at": datetime.now().isoformat(timespec="seconds"), "updated_by": "PF 导入",
                })

        # These source columns have no v1.8 capacity mapping and must never be silently ignored.
        for col in (11, 27, 28, 29):
            source_col = col + fixture_offset
            raw = row[source_col - 1] if source_col <= len(row) else None
            if raw not in (None, "", 0):
                issues.append({"code": code, "field": "unsupported_fixture", "cell": "{}!{}{}".format(sheet_name, get_column_letter(source_col), row_number), "message": "该规格没有 v1.8 容量规则"})

    for code, data in stores.items():
        genders = data["codes"]
        if len(genders) == 2:
            store_type = "MIXED"
        else:
            store_type = "WOMEN_ONLY" if "W" in genders else "MEN_ONLY"
        labels = list(dict.fromkeys(store_names[code][g] for g in ("W", "M") if g in store_names[code]))
        stores[code] = {
            "store_id": code,
            "store_name": "/".join(labels) if labels else code,
            "store_type": store_type,
            "in_scope": int(code not in EXCLUDED),
            "scope_note": "按 v1.3 排除" if code in EXCLUDED else None,
            "updated_at": datetime.now().isoformat(timespec="seconds"),
            "updated_by": "PF 导入",
        }
    workbook.close()
    if data_rows == 0:
        issues.append({"code": "?", "field": "PF", "cell": sheet_name, "message": "未找到 Fixture 家具行"})
    included = [s for s in stores.values() if s["in_scope"]]
    if len(included) != 61:
        issues.append({"code": "?", "field": "scope", "cell": sheet_name, "message": "纳入门店数应为 61，当前为 {}".format(len(included))})
    fixture_ids = [fixture["fixture_id"] for fixture in fixtures]
    if len(fixture_ids) != len(set(fixture_ids)):
        issues.append({"code": "?", "field": "fixture_id", "cell": sheet_name, "message": "生成了重复的道具编号"})
    return {
        "sheet_name": sheet_name,
        "file_hash": payload_hash,
        "stores": list(stores.values()),
        "areas": list(areas.values()),
        "fixtures": fixtures,
        "issues": issues,
        "row_count": data_rows,
        "excluded_codes": sorted(code for code in stores if code in EXCLUDED),
    }


def preview_summary(parsed):
    return {
        "sheet": parsed["sheet_name"],
        "sha256": parsed["file_hash"],
        "stores": sum(1 for store in parsed["stores"] if store["in_scope"]),
        "gender_areas": len(parsed["areas"]),
        "fixtures": len(parsed["fixtures"]),
        "issues": parsed["issues"],
        "excluded_codes": parsed["excluded_codes"],
    }

