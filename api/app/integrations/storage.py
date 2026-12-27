"""Artifact storage drivers: local filesystem and S3-compatible (boto3).

The ``s3`` integration selects the active driver. When it is disabled or its
driver is ``local``, artifacts are stored under ``FMC_DATA_DIR/files``.

Metadata always lives in the local ``files_index.json``; blobs live either on
the local filesystem or in the configured S3-compatible bucket.
"""

from __future__ import annotations

import os
import tempfile
import uuid
from typing import Any, Dict, Optional, Tuple

from . import store
from .config import effective_config, missing_fields, stored_secrets
from .errors import NotFoundError, StorageError

REMOTE_REQUIRED = ("endpoint", "bucket", "access_key", "secret_key")


def merged_config(cfg: Dict[str, Any], secrets: Dict[str, str]) -> Dict[str, Any]:
    """Private helper: non-secret config plus secret values. Never return this."""
    merged = dict(cfg or {})
    merged.update(secrets or {})
    return merged


def _load_boto3():
    try:
        import boto3
        from botocore.config import Config
    except Exception:
        return None, None
    return boto3, Config


def _error_label(exc: Exception) -> str:
    code = None
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        error = response.get("Error")
        if isinstance(error, dict):
            code = error.get("Code")
    name = type(exc).__name__
    if code:
        return "%s (%s)" % (name, code)
    return name


def make_s3_client(full_cfg: Dict[str, Any]):
    """Build a boto3 S3 client. Tests monkeypatch this function."""
    boto3, boto_config_cls = _load_boto3()
    if boto3 is None or boto_config_cls is None:
        raise StorageError(
            "S3 storage is unavailable: boto3 is not installed. "
            "Install the optional boto3 dependency to use S3-compatible storage."
        )
    endpoint = (full_cfg.get("endpoint") or "").strip()
    if not endpoint:
        raise StorageError("S3 storage is unavailable: endpoint is not configured.")
    boto_config = boto_config_cls(
        signature_version="s3v4",
        s3={"addressing_style": "path"},
        connect_timeout=3.0,
        read_timeout=8.0,
        retries={"max_attempts": 1},
    )
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=(full_cfg.get("region") or "us-east-1"),
        aws_access_key_id=full_cfg.get("access_key"),
        aws_secret_access_key=full_cfg.get("secret_key"),
        config=boto_config,
    )


def _require_remote(full_cfg: Dict[str, Any]) -> None:
    if not (full_cfg.get("endpoint") or "").strip():
        raise StorageError("S3 storage is unavailable: endpoint is not configured.")
    missing = [name for name in REMOTE_REQUIRED if not full_cfg.get(name)]
    if missing:
        raise StorageError(
            "S3 storage is not configured; missing: %s." % ", ".join(missing)
        )


def clean_filename(raw: Any) -> str:
    name = str(raw or "").replace("\\", "/").split("/")[-1]
    name = "".join(ch for ch in name if ch.isprintable() and ch not in "\r\n\t")
    name = name.strip().strip(".")
    if not name:
        name = "file"
    if len(name) > 200:
        stem, dot, ext = name.rpartition(".")
        if dot and len(ext) <= 16:
            name = stem[: 199 - len(ext)] + "." + ext
        else:
            name = name[:200]
    return name


def _object_key(prefix: str, file_id: str, filename: str) -> str:
    clean_prefix = (prefix or "").strip().strip("/")
    parts = [part for part in (clean_prefix, file_id, filename) if part]
    return "/".join(parts)


def _test_object_key(prefix: str) -> str:
    clean_prefix = (prefix or "").strip().strip("/")
    suffix = ".fmc-test/%s.txt" % uuid.uuid4().hex
    return "%s/%s" % (clean_prefix, suffix) if clean_prefix else suffix


def _s3_settings() -> Tuple[Dict[str, Any], Dict[str, str], Dict[str, Any]]:
    record = store.get_integration("s3")
    cfg = effective_config("s3", record)
    secrets = stored_secrets(record)
    return cfg, secrets, merged_config(cfg, secrets)


def file_driver() -> Tuple[str, Dict[str, Any], Dict[str, str]]:
    """Return the active driver plus effective s3 config/secrets."""
    cfg, secrets, _full = _s3_settings()
    driver = cfg.get("driver") or "local"
    if cfg.get("enabled") and driver != "local":
        return driver, cfg, secrets
    return "local", cfg, secrets


# ---------------------------------------------------------------------------
# Connection test (used by POST /api/mc/integrations/s3/test)
# ---------------------------------------------------------------------------


def test_storage(cfg: Dict[str, Any], secrets: Dict[str, str]) -> Tuple[bool, str, Dict[str, Any]]:
    driver = cfg.get("driver") or "local"
    if driver == "local":
        return _test_local_storage()
    full = merged_config(cfg, secrets)
    if not (full.get("endpoint") or "").strip():
        return (
            False,
            "S3 endpoint is not configured.",
            {"driver": driver},
        )
    missing = [name for name in REMOTE_REQUIRED if not full.get(name)]
    if missing:
        return (
            False,
            "S3 configuration is incomplete; missing: %s." % ", ".join(missing),
            {"driver": driver},
        )
    bucket = full["bucket"]
    key = _test_object_key(cfg.get("prefix") or "")
    try:
        client = make_s3_client(full)
        client.put_object(
            Bucket=bucket, Key=key, Body=b"fmc-s3-test", ContentType="text/plain"
        )
        list_prefix = key.rsplit("/", 1)[0] + "/"
        client.list_objects_v2(Bucket=bucket, Prefix=list_prefix, MaxKeys=1)
        client.delete_object(Bucket=bucket, Key=key)
    except StorageError as exc:
        return False, exc.detail, {"driver": driver}
    except Exception as exc:
        return (
            False,
            "S3 storage test failed: %s." % _error_label(exc),
            {"driver": driver},
        )
    return (
        True,
        "S3 storage test succeeded (put, list, delete).",
        {"driver": driver, "bucket": bucket},
    )


def _test_local_storage() -> Tuple[bool, str, Dict[str, Any]]:
    probe = None
    try:
        directory = store.files_dir()
        directory.mkdir(parents=True, exist_ok=True)
        probe = directory / (".fmc-test-%s.tmp" % uuid.uuid4().hex)
        probe.write_bytes(b"fmc-storage-test")
        with probe.open("rb") as handle:
            data = handle.read()
        probe.unlink()
        probe = None
        if data != b"fmc-storage-test":
            return False, "Local artifact storage test failed (content mismatch).", {"driver": "local"}
        return True, "Local artifact storage is writable.", {"driver": "local"}
    except OSError as exc:
        if probe is not None:
            try:
                probe.unlink()
            except OSError:
                pass
        return (
            False,
            "Local artifact storage is not writable (%s)." % type(exc).__name__,
            {"driver": "local"},
        )


# ---------------------------------------------------------------------------
# File operations
# ---------------------------------------------------------------------------


def _write_local_blob(file_id: str, data: bytes) -> str:
    directory = store.files_dir()
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / file_id
    fd, tmp_name = tempfile.mkstemp(prefix=".upload-", suffix=".tmp", dir=str(directory))
    try:
        try:
            os.fchmod(fd, 0o600)
        except (AttributeError, OSError):
            pass
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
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
    except OSError as exc:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise StorageError(
            "Local artifact storage is not writable (%s)." % type(exc).__name__
        )
    return file_id


def _local_blob_path(storage_key: str) -> Any:
    return store.files_dir() / storage_key


def public_file_meta(meta: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": meta.get("id"),
        "filename": meta.get("filename"),
        "name": meta.get("filename"),
        "content_type": meta.get("content_type") or "application/octet-stream",
        "size": meta.get("size"),
        "created_at": meta.get("created_at"),
        "uploaded_by": meta.get("uploaded_by"),
        "driver": meta.get("driver"),
    }


def _clean_prefix(raw: Any) -> str:
    text = str(raw or "").replace("\\", "/")
    parts = []
    for segment in text.split("/"):
        segment = segment.strip()
        if not segment or segment in (".", ".."):
            continue
        cleaned = "".join(ch for ch in segment if ch.isprintable() and ch not in "\r\n\t")
        if cleaned:
            parts.append(cleaned)
    joined = "/".join(parts)
    return joined[:200].strip("/")


def create_file(
    filename: str,
    content_type: str,
    data: bytes,
    uploaded_by: Optional[str] = None,
    prefix: Optional[str] = None,
) -> Dict[str, Any]:
    clean_name = clean_filename(filename)
    content_type = (content_type or "application/octet-stream").strip() or "application/octet-stream"
    if len(content_type) > 200:
        content_type = "application/octet-stream"
    file_id = str(uuid.uuid4())
    driver, cfg, secrets = file_driver()
    created_at = store.utc_now()

    if driver == "local":
        storage_key = _write_local_blob(file_id, data)
        stored_driver = "local"
    else:
        full = merged_config(cfg, secrets)
        missing = [name for name in REMOTE_REQUIRED if not full.get(name)]
        if missing:
            raise StorageError(
                "S3 storage is not configured; missing: %s." % ", ".join(missing)
            )
        bucket = full["bucket"]
        object_prefix = _clean_prefix(prefix) if prefix is not None and prefix.strip() else _clean_prefix(cfg.get("prefix"))
        key = _object_key(object_prefix, file_id, clean_name)
        try:
            client = make_s3_client(full)
            client.put_object(
                Bucket=bucket, Key=key, Body=data, ContentType=content_type
            )
        except StorageError:
            raise
        except Exception as exc:
            raise StorageError("S3 upload failed: %s." % _error_label(exc))
        storage_key = key
        stored_driver = driver

    meta = {
        "id": file_id,
        "filename": clean_name,
        "content_type": content_type,
        "size": len(data),
        "created_at": created_at,
        "uploaded_by": uploaded_by,
        "driver": stored_driver,
        "bucket": (cfg.get("bucket") or None) if stored_driver != "local" else None,
        "storage_key": storage_key,
    }
    store.add_file_record(meta)
    return public_file_meta(meta)


def read_file_bytes(meta: Dict[str, Any]) -> bytes:
    driver = meta.get("driver") or "local"
    storage_key = meta.get("storage_key") or meta.get("id")
    if driver == "local":
        path = _local_blob_path(str(storage_key))
        try:
            return path.read_bytes()
        except FileNotFoundError:
            raise NotFoundError("File content is missing from local storage.")
        except OSError as exc:
            raise StorageError(
                "Local artifact storage could not be read (%s)." % type(exc).__name__
            )
    cfg, secrets, full = _s3_settings()
    missing = [name for name in REMOTE_REQUIRED if not full.get(name)]
    if missing:
        raise StorageError(
            "S3 storage is not configured; missing: %s." % ", ".join(missing)
        )
    bucket = meta.get("bucket") or full.get("bucket")
    if not bucket:
        raise StorageError("S3 storage is not configured: bucket is missing.")
    try:
        client = make_s3_client(full)
        response = client.get_object(Bucket=bucket, Key=storage_key)
        body = response["Body"]
        try:
            return body.read()
        finally:
            close = getattr(body, "close", None)
            if callable(close):
                close()
    except StorageError:
        raise
    except Exception as exc:
        raise StorageError("S3 download failed: %s." % _error_label(exc))


def delete_file_blob(meta: Dict[str, Any]) -> None:
    driver = meta.get("driver") or "local"
    storage_key = meta.get("storage_key") or meta.get("id")
    if driver == "local":
        path = _local_blob_path(str(storage_key))
        try:
            path.unlink()
        except FileNotFoundError:
            return
        except OSError as exc:
            raise StorageError(
                "Local artifact storage could not be modified (%s)." % type(exc).__name__
            )
        return
    cfg, secrets, full = _s3_settings()
    missing = [name for name in REMOTE_REQUIRED if not full.get(name)]
    if missing:
        raise StorageError(
            "S3 storage is not configured; missing: %s." % ", ".join(missing)
        )
    bucket = meta.get("bucket") or full.get("bucket")
    if not bucket:
        raise StorageError("S3 storage is not configured: bucket is missing.")
    try:
        client = make_s3_client(full)
        client.delete_object(Bucket=bucket, Key=storage_key)
    except StorageError:
        raise
    except Exception as exc:
        raise StorageError("S3 delete failed: %s." % _error_label(exc))
