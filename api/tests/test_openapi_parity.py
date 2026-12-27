"""Verify committed openapi.json matches the FastAPI app's generated schema."""

from __future__ import annotations

import json
from pathlib import Path


def test_openapi_json_committed_spec_matches_app(client):
    spec_file = Path(__file__).resolve().parents[2] / "openapi.json"
    assert spec_file.exists(), "openapi.json is missing — run python3 scripts/export_openapi.py"
    committed = json.loads(spec_file.read_text())
    from app.main import app
    assert committed == app.openapi(), "openapi.json is out of sync — run python3 scripts/export_openapi.py"
