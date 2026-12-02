import sqlite3
from pathlib import Path

from openpyxl import load_workbook

from .dictionary import ROOT, SOURCE_DIR, dictionary_tables, render_schema


SCHEMA_PATH = ROOT / "db" / "schema.sql"
DB_PATH = ROOT / "instance" / "capacity.sqlite3"
SEED_PATH = SOURCE_DIR / "Theory_Capacity_App_Data_Dictionary_v1.1.xlsx"

EXTRA_CALC_PARAMS = (
    ("baseline_table_plan_cycle", "a,c,b", "LIST", "v1.8 普通桌方案循环"),
    ("wall_women_start_plan", "WALL_SKIRT", "TEXT", "女装每个分区从裙装墙面开始"),
    ("rack_reserved_no_table_zone_order", "F,Z1,Z2,Z3,Z4", "LIST", "专用中岛优先从无桌分区选取"),
    ("rack_reserved_table_zone_order", "Z4,Z3,Z2,Z1,F", "LIST", "专用中岛再从有桌分区反向选取"),
    ("rack_follow_zone_order", "Z1,F,Z2,Z3,Z4", "LIST", "剩余中岛跟桌顺序"),
    ("rack_remaining_size_order", "1.0,1.2", "LIST", "剩余中岛先按 1m 再 1.2m"),
    ("rack_follow_preferred_c", "1.2", "NUMBER", "c 桌优先匹配 1.2m 中岛"),
    ("rack_follow_preferred_other", "1.0", "NUMBER", "a/b 桌优先匹配 1m 中岛"),
    ("women_fw_reserve_priority", "OUTER", "TEXT", "秋冬女装当季优先预留"),
    ("women_ss_reserve_priority", "DRESS", "TEXT", "春夏女装当季优先预留"),
    ("women_fw_rack_quota", "OUTER:2,DRESS:1", "TEXT", "秋冬女装中岛配额"),
    ("women_ss_rack_quota", "DRESS:2,OUTER:1", "TEXT", "春夏女装中岛配额"),
    ("women_two_rack_quota", "OUTER:1,DRESS:1", "TEXT", "女装两根中岛常规配额"),
    ("men_fw_outer_rack_quota", "2", "NUMBER", "秋冬男装外套中岛配额"),
    ("men_ss_outer_rack_quota", "1", "NUMBER", "春夏男装外套中岛配额"),
)

EXTRA_ALERT_RULES = (
    ("RACK_SHORTAGE", "WARN", "HOME", 1, "ALL", "{area_id} {season} 专用中岛缺口：{category} {count} 根", "按 v1.8 记录实际缺口，不自动借用其他家具"),
    ("CATEGORY_ZERO", "WARN", "DATA_CHECK", 1, "ALL", "{area_id} {season} {category} SKU 为 0", "区分专用中岛和墙面等其他容量来源"),
    ("CATEGORY_STYLE_ZERO", "WARN", "DATA_CHECK", 1, "ALL", "{area_id} {season} {category} Style 为 0", "与 SKU 是否为 0 分开显示"),
)


def connect(path=DB_PATH):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def _bool(value):
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, str) and value.upper() in ("TRUE", "FALSE"):
        return int(value.upper() == "TRUE")
    return value


def seed_configuration(conn, dictionary_path=SEED_PATH):
    workbook = load_workbook(dictionary_path, read_only=True, data_only=True)
    capacities = workbook["初始配置_容量标准"]
    headers = [v for v in next(capacities.iter_rows(min_row=4, max_row=4, values_only=True))]
    for row in capacities.iter_rows(min_row=5, values_only=True):
        if not row[0]:
            continue
        values = [_bool(v) for v in row[:len(headers)]]
        conn.execute(
            'INSERT OR IGNORE INTO capacity_standard ({}) VALUES ({})'.format(
                ",".join('"{}"'.format(h) for h in headers), ",".join("?" for _ in headers)
            ), values
        )

    config = workbook["初始配置_参数与规则"]
    config_rows = list(config.iter_rows(min_row=5, values_only=True))
    table_rule_rows = []
    for row in config_rows:
        section, key = row[0], row[1]
        if section == "calc_param" and key:
            conn.execute(
                "INSERT OR IGNORE INTO calc_param (param_key,param_value,value_type,description) VALUES (?,?,?,?)",
                (str(key), str(row[2]), str(row[3]), str(row[8] or "")),
            )
        elif section == "display_mode" and key:
            enabled = str(row[3]).split("=")[-1].upper() == "TRUE"
            is_default = str(row[4]).split("=")[-1].upper() == "TRUE"
            conn.execute(
                "INSERT OR IGNORE INTO display_mode (mode_code,mode_name,enabled,is_system_default,tree_version,sort_order,description) VALUES (?,?,?,?,?,?,?)",
                (str(key), str(row[2]), int(enabled), int(is_default), row[5], int(str(row[6]).split("=")[-1]), row[7]),
            )
        elif section == "table_plan_rule" and key and not str(key).startswith("（"):
            table_rule_rows.append(row)

    for key, value, value_type, description in EXTRA_CALC_PARAMS:
        conn.execute(
            "INSERT OR IGNORE INTO calc_param (param_key,param_value,value_type,description) VALUES (?,?,?,?)",
            (key, value, value_type, description),
        )

    alerts = workbook["初始配置_提醒规则"]
    alert_headers = [v for v in next(alerts.iter_rows(min_row=4, max_row=4, values_only=True))]
    for row in alerts.iter_rows(min_row=5, values_only=True):
        if row[0]:
            values = [_bool(v) for v in row[:len(alert_headers)]]
            conn.execute(
                'INSERT OR IGNORE INTO alert_rule ({}) VALUES ({})'.format(
                    ",".join('"{}"'.format(h) for h in alert_headers), ",".join("?" for _ in alert_headers)
                ), values
            )

    for alert in EXTRA_ALERT_RULES:
        conn.execute(
            "INSERT OR IGNORE INTO alert_rule (alert_code,level,display,accepted,applies_mode,message,handling) VALUES (?,?,?,?,?,?,?)",
            alert,
        )

    for row in table_rule_rows:
        rule_id = str(row[1])
        count = int(str(row[2]).replace("普通桌=", ""))
        condition = str(row[3]).replace("Class=", "")
        candidate_seq = int(str(row[4] or "候选=1").split("=")[-1])
        sequence = None if row[5] in (None, "", "—") else str(row[5])
        action_text = str(row[6] or "ASSIGN / ALWAYS")
        action = "KEEP_BASELINE" if "KEEP_BASELINE" in action_text else "ASSIGN"
        accept = "PANTS_STYLE_AND_SKU_UP" if "PANTS_STYLE_AND_SKU_UP" in action_text else "ALWAYS"
        description = str(row[8] or "")
        reject = "NEXT_CANDIDATE" if "NEXT_CANDIDATE" in description else "BLOCK_SCOPE"
        alert = str(row[7]) if row[7] else None
        conn.execute(
            "INSERT OR IGNORE INTO table_plan_rule (rule_id,mode_code,ordinary_table_count,classification_cond,candidate_seq,plan_sequence,action,accept_condition,on_reject,alert_code_on_select,tree_version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (rule_id, "pants_focus", count, condition, candidate_seq, sequence, action, accept, reject, alert, "v1.3"),
        )
    workbook.close()
    conn.commit()


def initialize(path=DB_PATH, dictionary_path=SEED_PATH):
    SCHEMA_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not SCHEMA_PATH.exists():
        SCHEMA_PATH.write_text(render_schema(dictionary_path), encoding="utf-8")
    conn = connect(path)
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    seed_configuration(conn, dictionary_path)
    return conn


def rows(conn, table, where="", args=()):
    sql = 'SELECT * FROM "{}"'.format(table)
    if where:
        sql += " WHERE " + where
    return [dict(row) for row in conn.execute(sql, args).fetchall()]

