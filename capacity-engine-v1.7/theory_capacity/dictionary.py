from pathlib import Path
import re

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
SOURCE_DIR = DATA_DIR / "source"
DICTIONARY_PATH = SOURCE_DIR / "Theory_Capacity_App_Data_Dictionary_v1.1.xlsx"


def dictionary_tables(path=DICTIONARY_PATH):
    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet = workbook["表清单"]
    names = []
    for row in sheet.iter_rows(min_row=5, values_only=True):
        if row[1]:
            names.append(row[1])

    fields = {name: [] for name in names}
    sheet = workbook["字段字典"]
    for row in sheet.iter_rows(min_row=5, values_only=True):
        table_name, _, field_name, _, data_type, length, required, key, reference = row[:9]
        if table_name not in fields or not field_name:
            continue
        fields[table_name].append({
            "name": field_name,
            "type": data_type,
            "length": length,
            "required": required == "是",
            "key": key or "",
            "reference": reference,
            "default": row[10],
        })
    workbook.close()
    return names, fields


def _sql_literal(value):
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value).strip()
    if text.upper() == "TRUE":
        return "1"
    if text.upper() == "FALSE":
        return "0"
    if re.fullmatch(r"-?\d+(\.\d+)?", text):
        return text
    return "'" + text.replace("'", "''") + "'"


def render_schema(path=DICTIONARY_PATH):
    names, fields = dictionary_tables(path)
    statements = ["PRAGMA foreign_keys = ON;", ""]
    for table in names:
        definitions = []
        primary = []
        foreign = []
        for field in fields[table]:
            fragment = '  "{}" {}'.format(field["name"], field["type"] or "TEXT")
            if field["required"]:
                fragment += " NOT NULL"
            default = _sql_literal(field["default"])
            if default is not None:
                fragment += " DEFAULT " + default
            definitions.append(fragment)
            key = field["key"].upper()
            if "PK" in key:
                primary.append(field["name"])
            if "FK" in key and field["reference"]:
                target, target_field = field["reference"].split(".", 1)
                foreign.append((field["name"], target, target_field))
        if primary:
            definitions.append("  PRIMARY KEY ({})".format(", ".join('"{}"'.format(c) for c in primary)))
        if table == "capacity_standard":
            definitions.append('  UNIQUE ("category", "sub_type", "length_m", "plan_code", "season")')
        if table == "table_plan_rule":
            definitions.append('  UNIQUE ("mode_code", "ordinary_table_count", "classification_cond", "candidate_seq")')
        for field, target, target_field in foreign:
            definitions.append('  FOREIGN KEY ("{}") REFERENCES "{}" ("{}")'.format(field, target, target_field))
        statements.append('CREATE TABLE IF NOT EXISTS "{}" (\n{}\n);'.format(table, ",\n".join(definitions)))
        statements.append("")
    statements.extend([
        "CREATE VIEW IF NOT EXISTS v_store_summary AS",
        "SELECT c.run_id, g.store_id, c.season, c.category,",
        "       CASE WHEN SUM(CASE WHEN c.status = 'BLOCKED' THEN 1 ELSE 0 END) > 0 THEN 'PARTIAL' ELSE 'COMPLETED' END AS status,",
        "       SUM(c.baseline_style) AS baseline_style, SUM(c.new_style) AS new_style,",
        "       SUM(c.baseline_sku) AS baseline_sku, SUM(c.new_sku) AS new_sku,",
        "       SUM(c.baseline_units) AS baseline_units, SUM(c.new_units) AS new_units,",
        "       SUM(CASE WHEN c.status = 'BLOCKED' THEN 1 ELSE 0 END) AS blocked_areas",
        "FROM capacity_result c JOIN gender_area g ON g.area_id = c.area_id",
        "GROUP BY c.run_id, g.store_id, c.season, c.category;",
        "",
    ])
    return "\n".join(statements).rstrip() + "\n"

