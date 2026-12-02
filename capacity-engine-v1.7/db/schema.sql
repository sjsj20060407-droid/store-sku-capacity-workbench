PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "store" (
  "store_id" VARCHAR NOT NULL,
  "store_name" VARCHAR NOT NULL,
  "store_type" ENUM NOT NULL,
  "in_scope" BOOLEAN NOT NULL DEFAULT 1,
  "scope_note" VARCHAR,
  "updated_at" DATETIME NOT NULL,
  "updated_by" VARCHAR NOT NULL,
  PRIMARY KEY ("store_id")
);

CREATE TABLE IF NOT EXISTS "gender_area" (
  "area_id" VARCHAR NOT NULL,
  "store_id" VARCHAR NOT NULL,
  "gender" ENUM NOT NULL,
  "area_name" VARCHAR NOT NULL,
  "has_classification" BOOLEAN NOT NULL,
  "rack_reserve_override" VARCHAR DEFAULT '空',
  "updated_at" DATETIME NOT NULL,
  "updated_by" VARCHAR NOT NULL,
  PRIMARY KEY ("area_id"),
  FOREIGN KEY ("store_id") REFERENCES "store" ("store_id")
);

CREATE TABLE IF NOT EXISTS "fixture" (
  "fixture_id" VARCHAR NOT NULL,
  "area_id" VARCHAR NOT NULL,
  "zone" ENUM NOT NULL,
  "category" ENUM NOT NULL,
  "sub_type" ENUM NOT NULL,
  "length_m" DECIMAL,
  "unit_count" INT NOT NULL DEFAULT 1,
  "physical_group_id" VARCHAR,
  "sort_seq" INT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT 1,
  "source_ref" VARCHAR,
  "remark" VARCHAR,
  "updated_at" DATETIME NOT NULL,
  "updated_by" VARCHAR NOT NULL,
  PRIMARY KEY ("fixture_id"),
  FOREIGN KEY ("area_id") REFERENCES "gender_area" ("area_id")
);

CREATE TABLE IF NOT EXISTS "fixture_link" (
  "rack_fixture_id" VARCHAR NOT NULL,
  "season" ENUM NOT NULL,
  "rule_version" VARCHAR NOT NULL,
  "table_fixture_id" VARCHAR NOT NULL,
  "link_source" ENUM NOT NULL DEFAULT 'MIGRATED_INFERRED',
  "confirmed_by" VARCHAR,
  "confirmed_at" DATETIME,
  PRIMARY KEY ("rack_fixture_id", "season", "rule_version"),
  FOREIGN KEY ("rack_fixture_id") REFERENCES "fixture" ("fixture_id"),
  FOREIGN KEY ("table_fixture_id") REFERENCES "fixture" ("fixture_id")
);

CREATE TABLE IF NOT EXISTS "baseline_assignment" (
  "fixture_id" VARCHAR NOT NULL,
  "season" ENUM NOT NULL,
  "rule_version" VARCHAR NOT NULL,
  "role" ENUM NOT NULL,
  "plan" ENUM,
  "source" ENUM NOT NULL DEFAULT 'IMPORTED_V1_8',
  PRIMARY KEY ("fixture_id", "season", "rule_version"),
  FOREIGN KEY ("fixture_id") REFERENCES "fixture" ("fixture_id")
);

CREATE TABLE IF NOT EXISTS "capacity_standard" (
  "capacity_id" VARCHAR NOT NULL,
  "category" ENUM NOT NULL,
  "sub_type" ENUM NOT NULL,
  "length_m" DECIMAL,
  "plan_code" ENUM NOT NULL,
  "season" ENUM NOT NULL DEFAULT 'ALL',
  "outer_sku" INT NOT NULL DEFAULT 0,
  "dress_sku" INT NOT NULL DEFAULT 0,
  "top_sku" INT NOT NULL DEFAULT 0,
  "skirt_sku" INT NOT NULL DEFAULT 0,
  "pants_sku" INT NOT NULL DEFAULT 0,
  "top_style" INT,
  "dress_style" INT,
  "skirt_style" INT,
  "pants_style" INT NOT NULL DEFAULT 0,
  "units_per_sku" INT NOT NULL,
  "rule_version" VARCHAR NOT NULL,
  PRIMARY KEY ("capacity_id"),
  UNIQUE ("category", "sub_type", "length_m", "plan_code", "season")
);

CREATE TABLE IF NOT EXISTS "calc_param" (
  "param_key" VARCHAR NOT NULL,
  "param_value" VARCHAR NOT NULL,
  "value_type" ENUM NOT NULL,
  "description" VARCHAR NOT NULL,
  "rule_ref" VARCHAR,
  PRIMARY KEY ("param_key")
);

CREATE TABLE IF NOT EXISTS "display_mode" (
  "mode_code" VARCHAR NOT NULL,
  "mode_name" VARCHAR NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT 0,
  "is_system_default" BOOLEAN NOT NULL DEFAULT 0,
  "tree_version" VARCHAR,
  "sort_order" INT NOT NULL,
  "description" VARCHAR,
  PRIMARY KEY ("mode_code")
);

CREATE TABLE IF NOT EXISTS "table_plan_rule" (
  "rule_id" VARCHAR NOT NULL,
  "mode_code" VARCHAR NOT NULL,
  "ordinary_table_count" INT NOT NULL,
  "classification_cond" ENUM NOT NULL DEFAULT 'ANY',
  "candidate_seq" INT NOT NULL DEFAULT 1,
  "plan_sequence" VARCHAR,
  "action" ENUM NOT NULL DEFAULT 'ASSIGN',
  "accept_condition" ENUM NOT NULL DEFAULT 'ALWAYS',
  "on_reject" ENUM NOT NULL DEFAULT 'BLOCK_SCOPE',
  "alert_code_on_select" VARCHAR,
  "tree_version" VARCHAR NOT NULL,
  PRIMARY KEY ("rule_id"),
  UNIQUE ("mode_code", "ordinary_table_count", "classification_cond", "candidate_seq"),
  FOREIGN KEY ("mode_code") REFERENCES "display_mode" ("mode_code"),
  FOREIGN KEY ("alert_code_on_select") REFERENCES "alert_rule" ("alert_code")
);

CREATE TABLE IF NOT EXISTS "alert_rule" (
  "alert_code" VARCHAR NOT NULL,
  "level" ENUM NOT NULL,
  "display" ENUM NOT NULL DEFAULT 'HOME',
  "accepted" BOOLEAN NOT NULL DEFAULT 0,
  "applies_mode" VARCHAR NOT NULL DEFAULT 'ALL',
  "message" VARCHAR NOT NULL,
  "handling" VARCHAR,
  PRIMARY KEY ("alert_code")
);

CREATE TABLE IF NOT EXISTS "calc_run" (
  "run_id" VARCHAR NOT NULL,
  "mode_code" VARCHAR NOT NULL,
  "store_ids" TEXT NOT NULL,
  "seasons" VARCHAR NOT NULL,
  "purpose" ENUM NOT NULL DEFAULT 'TRIAL',
  "rule_version" VARCHAR NOT NULL,
  "tree_version" VARCHAR NOT NULL,
  "data_version" VARCHAR NOT NULL,
  "status" ENUM NOT NULL,
  "stop_alert_code" VARCHAR,
  "run_by" VARCHAR NOT NULL,
  "run_at" DATETIME NOT NULL,
  PRIMARY KEY ("run_id"),
  FOREIGN KEY ("mode_code") REFERENCES "display_mode" ("mode_code"),
  FOREIGN KEY ("stop_alert_code") REFERENCES "alert_rule" ("alert_code")
);

CREATE TABLE IF NOT EXISTS "allocation_result" (
  "run_id" VARCHAR NOT NULL,
  "fixture_id" VARCHAR NOT NULL,
  "season" ENUM NOT NULL,
  "area_id" VARCHAR NOT NULL,
  "baseline_role" ENUM NOT NULL,
  "baseline_plan" ENUM,
  "new_role" ENUM NOT NULL,
  "new_plan" ENUM,
  "linked_table_fixture_id" VARCHAR,
  "changed" BOOLEAN NOT NULL,
  "reason_code" VARCHAR,
  PRIMARY KEY ("run_id", "fixture_id", "season"),
  FOREIGN KEY ("run_id") REFERENCES "calc_run" ("run_id"),
  FOREIGN KEY ("fixture_id") REFERENCES "fixture" ("fixture_id"),
  FOREIGN KEY ("area_id") REFERENCES "gender_area" ("area_id"),
  FOREIGN KEY ("linked_table_fixture_id") REFERENCES "fixture" ("fixture_id")
);

CREATE TABLE IF NOT EXISTS "decision_trace" (
  "run_id" VARCHAR NOT NULL,
  "area_id" VARCHAR NOT NULL,
  "season" ENUM NOT NULL,
  "candidate_seq" INT NOT NULL,
  "rule_id" VARCHAR NOT NULL,
  "ordinary_table_count" INT NOT NULL,
  "has_classification" BOOLEAN NOT NULL,
  "sorted_tables" TEXT NOT NULL,
  "plan_sequence" VARCHAR NOT NULL,
  "pants_style_delta" INT NOT NULL,
  "pants_sku_delta" INT NOT NULL,
  "accepted" BOOLEAN NOT NULL,
  "note" VARCHAR,
  PRIMARY KEY ("run_id", "area_id", "season", "candidate_seq"),
  FOREIGN KEY ("run_id") REFERENCES "calc_run" ("run_id"),
  FOREIGN KEY ("area_id") REFERENCES "gender_area" ("area_id"),
  FOREIGN KEY ("rule_id") REFERENCES "table_plan_rule" ("rule_id")
);

CREATE TABLE IF NOT EXISTS "capacity_result" (
  "run_id" VARCHAR NOT NULL,
  "area_id" VARCHAR NOT NULL,
  "season" ENUM NOT NULL,
  "category" ENUM NOT NULL,
  "status" ENUM NOT NULL DEFAULT 'OK',
  "baseline_style" INT,
  "new_style" INT,
  "baseline_sku" INT,
  "new_sku" INT,
  "baseline_units" INT,
  "new_units" INT,
  PRIMARY KEY ("run_id", "area_id", "season", "category"),
  FOREIGN KEY ("run_id") REFERENCES "calc_run" ("run_id"),
  FOREIGN KEY ("area_id") REFERENCES "gender_area" ("area_id")
);

CREATE TABLE IF NOT EXISTS "alert" (
  "alert_id" BIGINT NOT NULL,
  "run_id" VARCHAR NOT NULL,
  "alert_code" VARCHAR NOT NULL,
  "store_id" VARCHAR,
  "area_id" VARCHAR,
  "season" ENUM,
  "fixture_id" VARCHAR,
  "detail" VARCHAR NOT NULL,
  "display" ENUM NOT NULL,
  PRIMARY KEY ("alert_id"),
  FOREIGN KEY ("run_id") REFERENCES "calc_run" ("run_id"),
  FOREIGN KEY ("alert_code") REFERENCES "alert_rule" ("alert_code"),
  FOREIGN KEY ("store_id") REFERENCES "store" ("store_id"),
  FOREIGN KEY ("area_id") REFERENCES "gender_area" ("area_id"),
  FOREIGN KEY ("fixture_id") REFERENCES "fixture" ("fixture_id")
);

CREATE VIEW IF NOT EXISTS v_store_summary AS
SELECT c.run_id, g.store_id, c.season, c.category,
       CASE WHEN SUM(CASE WHEN c.status = 'BLOCKED' THEN 1 ELSE 0 END) > 0 THEN 'PARTIAL' ELSE 'COMPLETED' END AS status,
       SUM(c.baseline_style) AS baseline_style, SUM(c.new_style) AS new_style,
       SUM(c.baseline_sku) AS baseline_sku, SUM(c.new_sku) AS new_sku,
       SUM(c.baseline_units) AS baseline_units, SUM(c.new_units) AS new_units,
       SUM(CASE WHEN c.status = 'BLOCKED' THEN 1 ELSE 0 END) AS blocked_areas
FROM capacity_result c JOIN gender_area g ON g.area_id = c.area_id
GROUP BY c.run_id, g.store_id, c.season, c.category;
