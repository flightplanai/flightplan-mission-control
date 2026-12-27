"""Durable JSON storage for integration configuration and artifact metadata.

Layout (under ``FMC_DATA_DIR``, default ``./data``)::

    integrations.json   integration config + secrets, mode 0600
    files_index.json    artifact metadata index, mode 0600
    files/              local artifact blobs (S3 ``local`` driver)

Files are written atomically (temp file in the same directory + ``os.replace``)
and permissions are restricted to the owner (0600). Secrets are stored in
plaintext in ``integrations.json`` for v0.1; see README.md for the limitation.
"""

from __future__ import annotations

import copy
import json
import os
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from .config import INTEGRATION_TYPES

_LOCK = threading.RLock()

INTEGRATIONS_FILE = "integrations.json"
FILES_INDEX_FILE = "files_index.json"
FILES_DIR = "files"


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def data_dir() -> Path:
    raw = os.environ.get("FMC_DATA_DIR") or "data"
    return Path(raw).expanduser().resolve()


def integrations_path() -> Path:
    return data_dir() / INTEGRATIONS_FILE


def files_index_path() -> Path:
    return data_dir() / FILES_INDEX_FILE


def files_dir() -> Path:
    return data_dir() / FILES_DIR


def _empty_integrations() -> Dict[str, Any]:
    return {"version": 1, "integrations": {}}


def _empty_files() -> Dict[str, Any]:
    return {"version": 1, "files": {}}


def _empty_record() -> Dict[str, Any]:
    return {
        "config": {},
        "secrets": {},
        "last_checked_at": None,
        "last_test": None,
    }


def _read_json(path: Path, factory) -> Dict[str, Any]:
    if not path.exists():
        return factory()
    try:
        with path.open("r", encoding="utf-8") as handle:
            data = json.load(handle)
        if not isinstance(data, dict):
            raise ValueError("expected a JSON object")
        return data
    except (OSError, ValueError):
        # Corrupted file: move it aside instead of crashing the API. Never log
        # file contents (they may contain secrets).
        try:
            os.replace(str(path), str(path) + ".corrupt")
        except OSError:
            pass
        return factory()


def _write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=path.name + ".", suffix=".tmp", dir=str(path.parent)
    )
    try:
        try:
            os.fchmod(fd, 0o600)
        except (AttributeError, OSError):
            pass
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, sort_keys=True)
            handle.write("\n")
            handle.flush()
            try:
                os.fsync(handle.fileno())
            except OSError:
                pass
        os.replace(tmp_name, str(path))
        try:
            os.chmod(str(path), 0o600)
        except OSError:
            pass
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------------------
# Integrations
# ---------------------------------------------------------------------------


def _load_integrations() -> Dict[str, Any]:
    data = _read_json(integrations_path(), _empty_integrations)
    if not isinstance(data.get("integrations"), dict):
        data["integrations"] = {}
    return data


def _normalize_record(record: Any) -> Dict[str, Any]:
    base = _empty_record()
    if isinstance(record, dict):
        if isinstance(record.get("config"), dict):
            base["config"] = dict(record["config"])
        if isinstance(record.get("secrets"), dict):
            base["secrets"] = {
                key: value
                for key, value in record["secrets"].items()
                if isinstance(value, str) and value
            }
        if isinstance(record.get("last_checked_at"), str):
            base["last_checked_at"] = record["last_checked_at"]
        if isinstance(record.get("last_test"), dict):
            base["last_test"] = record["last_test"]
    return base


def get_integration(integration_type: str) -> Dict[str, Any]:
    with _LOCK:
        data = _load_integrations()
        return _normalize_record(data["integrations"].get(integration_type))


def all_integrations() -> Dict[str, Dict[str, Any]]:
    with _LOCK:
        data = _load_integrations()
        return {
            integration_type: _normalize_record(
                data["integrations"].get(integration_type)
            )
            for integration_type in INTEGRATION_TYPES
        }


def update_integration(
    integration_type: str,
    config_updates: Dict[str, Any],
    secret_updates: Dict[str, str],
    clear_secrets: Optional[list] = None,
) -> Tuple[Dict[str, Any], bool]:
    """Apply a validated patch. Returns ``(record, changed)``."""
    clear = list(clear_secrets or [])
    changed = bool(config_updates or secret_updates or clear)
    with _LOCK:
        data = _load_integrations()
        record = _normalize_record(data["integrations"].get(integration_type))
        if not changed:
            return copy.deepcopy(record), False
        for name in clear:
            record["secrets"].pop(name, None)
        for name, value in secret_updates.items():
            record["secrets"][name] = value
        for name, value in config_updates.items():
            record["config"][name] = value
        # Configuration changed: previous test results no longer apply.
        record["last_test"] = None
        record["last_checked_at"] = None
        data["integrations"][integration_type] = record
        _write_json(integrations_path(), data)
        return copy.deepcopy(record), True


def set_test_result(
    integration_type: str, result: Dict[str, Any], checked_at: Optional[str] = None
) -> Dict[str, Any]:
    checked_at = checked_at or utc_now()
    stored_result = dict(result)
    stored_result["at"] = checked_at
    with _LOCK:
        data = _load_integrations()
        record = _normalize_record(data["integrations"].get(integration_type))
        record["last_checked_at"] = checked_at
        record["last_test"] = stored_result
        data["integrations"][integration_type] = record
        _write_json(integrations_path(), data)
        return copy.deepcopy(record)


# ---------------------------------------------------------------------------
# File metadata index
# ---------------------------------------------------------------------------


def _load_files() -> Dict[str, Any]:
    data = _read_json(files_index_path(), _empty_files)
    if not isinstance(data.get("files"), dict):
        data["files"] = {}
    return data


def list_file_records() -> Dict[str, Dict[str, Any]]:
    with _LOCK:
        data = _load_files()
        return {
            file_id: dict(meta)
            for file_id, meta in data["files"].items()
            if isinstance(meta, dict)
        }


def get_file_record(file_id: str) -> Optional[Dict[str, Any]]:
    with _LOCK:
        data = _load_files()
        meta = data["files"].get(file_id)
        return dict(meta) if isinstance(meta, dict) else None


def add_file_record(meta: Dict[str, Any]) -> Dict[str, Any]:
    with _LOCK:
        data = _load_files()
        data["files"][meta["id"]] = dict(meta)
        _write_json(files_index_path(), data)
        return dict(meta)


def remove_file_record(file_id: str) -> Optional[Dict[str, Any]]:
    with _LOCK:
        data = _load_files()
        meta = data["files"].pop(file_id, None)
        if meta is None:
            return None
        _write_json(files_index_path(), data)
        return dict(meta)
