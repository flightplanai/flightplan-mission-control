#!/usr/bin/env python3
"""Check that the committed ``openapi.json`` matches the live FastAPI schema.

Exit codes:
  0 - ``openapi.json`` is present and byte-for-byte up to date
  1 - missing or out-of-date schema (prints regeneration guidance, no traceback)
  2 - committed file could not be read
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Optional, Union

ROOT = Path(__file__).resolve().parents[1]

sys.path.insert(0, str(ROOT / "api"))
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("FMC_DATA_DIR", tempfile.mkdtemp(prefix="fmc-openapi-check-"))

PathLike = Union[str, Path]


def default_spec_path() -> Path:
    return ROOT / "openapi.json"


def generate_openapi_json() -> str:
    """Compute the canonical OpenAPI JSON string from ``app.main:app``."""
    from app.main import app

    spec = app.openapi()
    return json.dumps(spec, indent=2, sort_keys=True) + "\n"


def check_openapi_sync(spec_path: PathLike, generated_content: str) -> bool:
    """Pure comparison helper: True iff ``spec_path`` exists and matches content.

    Accepts any file path (including synthetic temp paths) and never raises on
    an ordinary mismatch or missing file.
    """
    path = Path(spec_path)
    try:
        if not path.is_file():
            return False
        return path.read_text(encoding="utf-8") == generated_content
    except (OSError, UnicodeError):
        return False


# Friendly alias for callers/tests that prefer a predicate-style name.
is_openapi_synced = check_openapi_sync


def main(argv: Optional[list[str]] = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Check OpenAPI specification sync")
    parser.add_argument(
        "--spec",
        type=Path,
        default=None,
        help="Path to committed openapi.json (default: repository root openapi.json)",
    )
    args = parser.parse_args(argv)

    target = args.spec if args.spec is not None else default_spec_path()
    guidance = "Run python3 scripts/export_openapi.py to regenerate openapi.json"
    try:
        generated = generate_openapi_json()
    except Exception as exc:  # pragma: no cover - unexpected app import failure
        print(f"Failed to generate OpenAPI schema: {type(exc).__name__}: {exc}")
        print(guidance)
        return 1

    if check_openapi_sync(target, generated):
        print("OpenAPI spec is up to date")
        return 0

    if not target.is_file():
        print(f"Committed OpenAPI spec not found at {target}")
    else:
        print(f"Committed OpenAPI spec at {target} is out of date")
    print(guidance)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
