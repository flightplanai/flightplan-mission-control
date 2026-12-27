#!/usr/bin/env python3
"""Export the FastAPI OpenAPI schema deterministically.

Writes ``openapi.json`` at the repository root by default, or prints the JSON
to stdout when ``--stdout`` is passed. ``--output PATH`` writes to a custom
path (useful for smoke tests without dirtying the repository root).

Safe to run from any working directory.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parents[1]

sys.path.insert(0, str(ROOT / "api"))
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("FMC_DATA_DIR", tempfile.mkdtemp(prefix="fmc-openapi-export-"))


def generate_openapi_json() -> str:
    """Return the canonical OpenAPI document as sorted, indented JSON."""
    from app.main import app

    spec = app.openapi()
    return json.dumps(spec, indent=2, sort_keys=True) + "\n"


def default_output_path() -> Path:
    return ROOT / "openapi.json"


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Export Mission Control OpenAPI specification")
    parser.add_argument(
        "--stdout",
        action="store_true",
        help="Write the OpenAPI JSON to stdout instead of a file",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Write to this file instead of the repository root openapi.json",
    )
    args = parser.parse_args(argv)

    content = generate_openapi_json()
    if args.stdout:
        sys.stdout.write(content)
        return 0

    target = args.output if args.output is not None else default_output_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    print(f"Wrote OpenAPI spec ({len(content)} bytes) to {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
