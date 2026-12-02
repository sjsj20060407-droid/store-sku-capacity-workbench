#!/bin/bash
set -e
cd "$(dirname "$0")"

if [ ! -x ".venv/bin/python" ]; then
  python3 -m venv .venv
fi

if [ ! -f ".venv/.theory-capacity-deps" ] || ! ".venv/bin/python" -c "import pypdf" >/dev/null 2>&1; then
  ".venv/bin/python" -m pip install -r requirements.txt
  touch ".venv/.theory-capacity-deps"
fi
(sleep 2; open "http://127.0.0.1:8765" >/dev/null 2>&1 || true) &
".venv/bin/python" -m theory_capacity.server
