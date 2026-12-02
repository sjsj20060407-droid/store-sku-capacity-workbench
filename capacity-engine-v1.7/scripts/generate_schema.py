from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from theory_capacity.dictionary import DICTIONARY_PATH, ROOT, render_schema


output = ROOT / "db" / "schema.sql"
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(render_schema(DICTIONARY_PATH), encoding="utf-8")
print("generated", output)

