from collections import defaultdict
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP


CATEGORIES = ("OUTER", "DRESS", "TOP", "SKIRT", "PANTS")
ZONE_DEFAULT = ("F", "Z1", "Z2", "Z3", "Z4")


def _number(value):
    return int(value or 0)


def _length(value):
    if value in (None, ""):
        return None
    return round(float(value), 1)


def _parameter(params, key, fallback):
    value = params.get(key, fallback)
    if isinstance(value, str) and "," in value:
        return [piece.strip() for piece in value.split(",") if piece.strip()]
    return value


def _quota(value):
    result = {}
    for piece in str(value or "").split(","):
        if ":" not in piece:
            continue
        category, count = piece.split(":", 1)
        result[category.strip()] = int(count.strip())
    return result


def _enabled(value):
    return str(value).upper() in ("TRUE", "1", "YES")


def _capacity_index(capacities):
    index = {}
    for row in capacities:
        key = (row["category"], row["sub_type"], _length(row["length_m"]), row["plan_code"], row["season"])
        index[key] = row
    return index


def find_capacity(index, fixture, plan_code, season):
    base = (fixture["category"], fixture["sub_type"], _length(fixture["length_m"]), plan_code)
    return index.get(base + (season,)) or index.get(base + ("ALL",))


def _zone_sort(zone, zones):
    try:
        return zones.index(zone)
    except ValueError:
        return len(zones)


def _tables(fixtures, zones, table_order):
    type_order = {name: idx for idx, name in enumerate(table_order)}
    return sorted(
        [f for f in fixtures if f["category"] == "TABLE"],
        key=lambda f: (_zone_sort(f["zone"], zones), type_order.get(f["sub_type"], 99), int(f["sort_seq"])),
    )


def _islands(fixtures, zones, no_table_order, table_order):
    tables = [f for f in fixtures if f["category"] == "TABLE"]
    table_zones = set(f["zone"] for f in tables)
    zone_order_no = list(no_table_order)
    zone_order_with = list(_parameter({"x": ",".join(zones)}, "x", []))
    return sorted(
        [f for f in fixtures if f["category"] == "RACK"],
        key=lambda f: (
            0 if f["zone"] not in table_zones else 1,
            _zone_sort(f["zone"], zone_order_no if f["zone"] not in table_zones else zone_order_with),
            _length(f["length_m"]) or 0,
            int(f["sort_seq"]),
        ),
    )


def _reservation_order(fixtures, params):
    zones = list(_parameter(params, "zone_order", list(ZONE_DEFAULT)))
    no_table = list(_parameter(params, "rack_reserved_no_table_zone_order", list(ZONE_DEFAULT)))
    with_table = list(_parameter(params, "rack_reserved_table_zone_order", list(reversed(zones))))
    table_zones = set(f["zone"] for f in fixtures if f["category"] == "TABLE")
    islands = [f for f in fixtures if f["category"] == "RACK"]
    def key(f):
        group_order = 0 if f["zone"] not in table_zones else 1
        order = no_table if group_order == 0 else with_table
        return (group_order, _zone_sort(f["zone"], order), _length(f["length_m"]) or 0, int(f["sort_seq"]))
    return sorted(islands, key=key)


def _baseline_table_plans(tables, params):
    zones = list(_parameter(params, "zone_order", list(ZONE_DEFAULT)))
    table_order = list(_parameter(params, "table_type_order", ["C", "B", "A", "R"]))
    sorted_tables = _tables(tables, zones, table_order)
    cycle_plans = list(_parameter(params, "baseline_table_plan_cycle", ["a", "c", "b"]))
    cycle_index = 0
    z1_first_seen = False
    result = {}
    r_plan = str(params.get("r_table_fixed_plan", "b"))
    for table in sorted_tables:
        if table["sub_type"] == "R":
            result[table["fixture_id"]] = r_plan
            cycle_index = 0
            continue
        if table["zone"] == "Z1" and not z1_first_seen:
            z1_first_seen = True
            result[table["fixture_id"]] = "a"
            if cycle_index == 0:
                cycle_index = 1
            continue
        result[table["fixture_id"]] = cycle_plans[cycle_index]
        cycle_index = (cycle_index + 1) % len(cycle_plans)
    return sorted_tables, result


def _table_for_zone(tables, zone, table_order, ordinary_types):
    same_zone = [t for t in tables if t["zone"] == zone]
    order = {name: idx for idx, name in enumerate(table_order)}
    same_zone.sort(key=lambda t: (order.get(t["sub_type"], 99), int(t["sort_seq"])))
    ordinary = [t for t in same_zone if t["sub_type"] in ordinary_types]
    return ordinary[0] if ordinary else (same_zone[0] if same_zone else None)


def calculate_baseline_assignments(areas, fixtures, params):
    """Return the independently calculated v1.8 fixture assignments and warnings."""
    zones = list(_parameter(params, "zone_order", list(ZONE_DEFAULT)))
    table_order = list(_parameter(params, "table_type_order", ["C", "B", "A", "R"]))
    ordinary_types = list(_parameter(params, "ordinary_table_types", ["A", "B", "C"]))
    links = []
    warnings = []
    assignments = {}
    fixtures_by_area = defaultdict(list)
    for fixture in fixtures:
        if fixture.get("is_active", 1):
            fixtures_by_area[fixture["area_id"]].append(fixture)

    for area in areas:
        area_fixtures = fixtures_by_area.get(area["area_id"], [])
        tables, table_plans = _baseline_table_plans(area_fixtures, params)
        for table in tables:
            assignments[(table["fixture_id"], "SS")] = {"role": "TABLE_PLAN", "plan": table_plans[table["fixture_id"]]}
            assignments[(table["fixture_id"], "FW")] = {"role": "TABLE_PLAN", "plan": table_plans[table["fixture_id"]]}

        # Wall rails are allocated by gender and season, restarting at skirt in each zone.
        for zone in zones:
            walls = [f for f in area_fixtures if f["category"] == "WALL" and f["zone"] == zone]
            walls.sort(key=lambda f: (-float(f["length_m"]), int(f["sort_seq"])))
            for idx, wall in enumerate(walls):
                start_plan = str(params.get("wall_women_start_plan", "WALL_SKIRT"))
                if area["gender"] == "M":
                    role = "WALL_PANTS"
                else:
                    first_role = start_plan
                    second_role = "WALL_PANTS" if start_plan == "WALL_SKIRT" else "WALL_SKIRT"
                    role = first_role if idx % 2 == 0 else second_role
                for season in ("SS", "FW"):
                    assignments[(wall["fixture_id"], season)] = {"role": role, "plan": None}

        for fixture in area_fixtures:
            if fixture["category"] == "CLASSIFICATION":
                for season in ("SS", "FW"):
                    assignments[(fixture["fixture_id"], season)] = {"role": "CLASSIFICATION", "plan": None}

        racks = [f for f in area_fixtures if f["category"] == "RACK"]
        reserve_order = _reservation_order(area_fixtures, params)
        reserved = {}
        season_shortages = {}
        for season in ("SS", "FW"):
            if area["gender"] == "W":
                priority = str(params.get("women_fw_reserve_priority" if season == "FW" else "women_ss_reserve_priority", "OUTER" if season == "FW" else "DRESS"))
                secondary = "DRESS" if season == "FW" else "OUTER"
                quota = _quota(params.get("women_fw_rack_quota" if season == "FW" else "women_ss_rack_quota", "OUTER:2,DRESS:1" if season == "FW" else "DRESS:2,OUTER:1"))
                if len(racks) >= 3:
                    for rack in reserve_order[:2]:
                        reserved[(rack["fixture_id"], season)] = ("RESERVED_OUTER" if priority == "OUTER" else "RESERVED_DRESS", None)
                    rack = reserve_order[2]
                    reserved[(rack["fixture_id"], season)] = ("RESERVED_OUTER" if secondary == "OUTER" else "RESERVED_DRESS", None)
                elif len(racks) == 2 and area.get("rack_reserve_override") == "TWO_RACK_SPECIAL" and season == "FW":
                    quota = {"OUTER": 2}
                    for rack in reserve_order[:2]:
                        reserved[(rack["fixture_id"], season)] = ("RESERVED_OUTER", None)
                elif len(racks) == 2:
                    quota = _quota(params.get("women_two_rack_quota", "OUTER:1,DRESS:1"))
                    lengths = [_length(r["length_m"]) for r in racks]
                    if lengths[0] != lengths[1]:
                        priority_rack = max(racks, key=lambda f: float(f["length_m"]))
                    else:
                        priority_rack = reserve_order[0]
                    secondary_rack = racks[0] if racks[1]["fixture_id"] == priority_rack["fixture_id"] else racks[1]
                    reserved[(priority_rack["fixture_id"], season)] = ("RESERVED_OUTER" if priority == "OUTER" else "RESERVED_DRESS", None)
                    reserved[(secondary_rack["fixture_id"], season)] = ("RESERVED_OUTER" if secondary == "OUTER" else "RESERVED_DRESS", None)
                elif len(racks) == 1:
                    quota = {priority: 1, secondary: 1}
                    reserved[(reserve_order[0]["fixture_id"], season)] = ("RESERVED_OUTER" if priority == "OUTER" else "RESERVED_DRESS", None)
                else:
                    quota = {"OUTER": 1, "DRESS": 1}
                actual = defaultdict(int)
                for rack in racks:
                    role = reserved.get((rack["fixture_id"], season), (None, None))[0]
                    if role:
                        actual["OUTER" if role == "RESERVED_OUTER" else "DRESS"] += 1
                season_shortages = {cat: max(0, want - actual[cat]) for cat, want in quota.items()}
                for category, missing in season_shortages.items():
                    if missing:
                        warnings.append({"code": "RACK_SHORTAGE", "area_id": area["area_id"], "season": season, "category": category, "count": missing})
            else:
                quota_count = int(params.get("men_fw_outer_rack_quota", 2) if season == "FW" else params.get("men_ss_outer_rack_quota", 1))
                quota = {"OUTER": quota_count}
                for rack in reserve_order[:quota_count]:
                    reserved[(rack["fixture_id"], season)] = ("RESERVED_OUTER", None)
                if len(racks) < quota_count:
                    warnings.append({"code": "RACK_SHORTAGE", "area_id": area["area_id"], "season": season, "category": "OUTER", "count": quota_count - len(racks)})

            # Reserve entries are fixed before any table following or remaining-rack split.
            allocations = {}
            for rack in racks:
                reserved_value = reserved.get((rack["fixture_id"], season))
                if reserved_value:
                    allocations[rack["fixture_id"]] = {"role": reserved_value[0], "plan": reserved_value[1]}

            # I4-I5: one same-zone rack may follow the first ordinary table, or R when alone.
            follow_order = list(_parameter(params, "rack_follow_zone_order", ["Z1", "F", "Z2", "Z3", "Z4"]))
            for zone in follow_order:
                table = _table_for_zone(tables, zone, table_order, ordinary_types)
                if not table:
                    continue
                candidates = [r for r in racks if r["zone"] == zone and r["fixture_id"] not in allocations]
                if not candidates:
                    continue
                table_plan = table_plans[table["fixture_id"]]
                preferred = float(params.get("rack_follow_preferred_c", "1.2") if table_plan == "c" else params.get("rack_follow_preferred_other", "1.0"))
                candidates.sort(key=lambda f: (0 if _length(f["length_m"]) == preferred else 1, int(f["sort_seq"])))
                rack = candidates[0]
                allocations[rack["fixture_id"]] = {"role": "LINKED", "plan": table_plan}
                links.append({"rack_fixture_id": rack["fixture_id"], "season": season, "rule_version": "v1.8", "table_fixture_id": table["fixture_id"], "link_source": "MIGRATED_INFERRED", "confirmed_by": None, "confirmed_at": None})

            # I6: remaining racks are balanced a:c, with the odd rack assigned to a.
            size_order = [float(v) for v in _parameter(params, "rack_remaining_size_order", ["1.0", "1.2"])]
            remaining = [r for r in racks if r["fixture_id"] not in allocations]
            remaining.sort(key=lambda f: (size_order.index(float(f["length_m"])) if float(f["length_m"]) in size_order else len(size_order), _zone_sort(f["zone"], zones), int(f["sort_seq"])))
            a_count = (len(remaining) + 1) // 2
            for idx, rack in enumerate(remaining):
                allocations[rack["fixture_id"]] = {"role": "REMAINING", "plan": "a" if idx < a_count else "c"}
            for rack in racks:
                assignment = allocations.get(rack["fixture_id"], {"role": "REMAINING", "plan": "a"})
                assignments[(rack["fixture_id"], season)] = assignment

    return assignments, links, warnings


def calculate_metrics(area, fixtures, assignments, capacities, params, season):
    index = _capacity_index(capacities)
    zones = list(_parameter(params, "zone_order", list(ZONE_DEFAULT)))
    zone_rows = {zone: {category: {"style": 0, "sku": 0, "units": 0} for category in CATEGORIES} for zone in zones}
    nonwall_sku = {category: defaultdict(int) for category in ("OUTER", "DRESS", "TOP")}
    direct_style = {category: defaultdict(int) for category in CATEGORIES}

    for fixture in fixtures:
        if not fixture.get("is_active", 1):
            continue
        assignment = assignments.get((fixture["fixture_id"], season))
        if not assignment:
            continue
        role = assignment["role"]
        plan = assignment.get("plan")
        if role == "WALL_PANTS":
            plan_code = "WALL_PANTS"
        elif role == "WALL_SKIRT":
            plan_code = "WALL_SKIRT"
        elif role == "CLASSIFICATION":
            plan_code = "CLS"
        elif role == "RESERVED_OUTER":
            plan_code = "OUTER"
        elif role == "RESERVED_DRESS":
            plan_code = "DRESS"
        else:
            plan_code = plan
        capacity = find_capacity(index, fixture, plan_code, season)
        if not capacity:
            raise KeyError("{} {} {} {} {} 缺少容量标准".format(fixture["fixture_id"], season, fixture["category"], fixture["sub_type"], plan_code))
        units_factor = int(capacity["units_per_sku"] or 0) * int(fixture.get("unit_count", 1) or 1)
        for category in CATEGORIES:
            col = category.lower() + "_sku"
            sku = _number(capacity.get(col)) * int(fixture.get("unit_count", 1) or 1)
            zone_rows[fixture["zone"]][category]["sku"] += sku
            zone_rows[fixture["zone"]][category]["units"] += sku * int(capacity["units_per_sku"] or 0)
            if fixture["category"] != "WALL" and category in nonwall_sku:
                nonwall_sku[category][fixture["zone"]] += sku
            style_col = category.lower() + "_style"
            style_value = capacity.get(style_col)
            if style_value is not None:
                direct_style[category][fixture["zone"]] += int(style_value) * int(fixture.get("unit_count", 1) or 1)

        if fixture["category"] == "WALL" and role == "WALL_PANTS":
            counted_key = "women_wall_pants_style_counted" if area["gender"] == "W" else "men_wall_pants_style_counted"
            counted = _enabled(params.get(counted_key, area["gender"] == "M"))
            if not counted:
                direct_style["PANTS"][fixture["zone"]] -= int(capacity.get("pants_style") or 0) * int(fixture.get("unit_count", 1) or 1)

    divisor = Decimal(str(params.get("top_style_divisor", "2.3")))
    rounding = str(params.get("style_rounding", "ROUND_HALF_UP")).upper()
    rounding_modes = {
        "ROUND_HALF_UP": ROUND_HALF_UP,
        "ROUND_DOWN": ROUND_DOWN,
    }
    rounding_mode = rounding_modes.get(rounding, ROUND_HALF_UP)
    for category in ("OUTER", "DRESS", "TOP"):
        zone_skus = nonwall_sku[category]
        total_sku = sum(zone_skus.values())
        if not total_sku:
            continue
        total_style = int((Decimal(total_sku) / divisor).quantize(Decimal("1"), rounding=rounding_mode))
        shares = []
        allocated = 0
        for zone in zones:
            sku = zone_skus.get(zone, 0)
            numerator = total_style * sku
            floor_share, remainder = divmod(numerator, total_sku)
            allocated += floor_share
            shares.append((zone, floor_share, remainder))
        remainder = total_style - allocated
        shares.sort(key=lambda x: (-x[2], _zone_sort(x[0], zones)))
        for idx, (zone, floor_share, _) in enumerate(shares):
            direct_style[category][zone] += floor_share + (1 if idx < remainder else 0)

    for category in CATEGORIES:
        for zone in zones:
            zone_rows[zone][category]["style"] = direct_style[category].get(zone, 0)
    totals = {category: {"style": 0, "sku": 0, "units": 0} for category in CATEGORIES}
    for zone in zones:
        for category in CATEGORIES:
            for metric in ("style", "sku", "units"):
                totals[category][metric] += zone_rows[zone][category][metric]
    totals["TOTAL"] = {metric: sum(totals[c][metric] for c in CATEGORIES) for metric in ("style", "sku", "units")}
    return {"zones": zone_rows, "categories": totals}

