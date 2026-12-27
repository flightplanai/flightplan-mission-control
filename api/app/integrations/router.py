"""Optional local/FlightPlan integrations backend.

Exposes every ``/api/mc/integrations`` route plus the artifact (``/api/mc/files``)
and hosting (``/api/mc/hosting``) routes described in docs/CONTRACTS.md.
"""

from __future__ import annotations

import email
import email.policy
import json
import os
from typing import Any, Optional, Tuple
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response

from . import hosting, probes, service, storage, store
from .config import ensure_known_type
from .errors import ConfigValidationError, IntegrationError, NotFoundError

try:  # pragma: no cover - supplied by api-core in the assembled app
    from ..deps import get_current_user  # type: ignore
except ImportError:  # standalone worktree: tests override this dependency

    def get_current_user() -> Any:  # type: ignore
        raise HTTPException(status_code=401, detail="Not authenticated")


router = APIRouter()

DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024


def register(app) -> None:
    """Convenience hook for apps that prefer explicit registration."""
    app.include_router(router)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _raise_http(exc: IntegrationError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail)


async def _json_body(request: Request) -> Any:
    raw = await request.body()
    if not raw or not raw.strip():
        raise ConfigValidationError("Request body must be a JSON object.")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise ConfigValidationError("Request body must be valid JSON.")
    return payload


def _max_upload_bytes() -> int:
    raw = os.environ.get("FMC_MAX_UPLOAD_BYTES")
    if raw:
        try:
            value = int(raw)
            if value > 0:
                return value
        except ValueError:
            pass
    return DEFAULT_MAX_UPLOAD_BYTES


def _user_id(user: Any) -> Optional[str]:
    if isinstance(user, dict):
        value = user.get("id") or user.get("user_id") or user.get("email")
    else:
        value = (
            getattr(user, "id", None)
            or getattr(user, "user_id", None)
            or getattr(user, "email", None)
        )
    return str(value) if value is not None else None


def _ascii_filename(filename: str) -> str:
    safe = "".join(
        ch if 32 <= ord(ch) < 127 and ch not in '"\\' else "_" for ch in filename
    )
    return safe or "file"


def _parse_multipart_fallback(
    raw: bytes, content_type_header: str
) -> Tuple[str, str, bytes]:
    """Parse a multipart/form-data body with the stdlib only.

    Used when ``python-multipart`` is not installed, so artifact uploads keep
    working with the default API dependencies.
    """
    header = (
        "Content-Type: %s\r\nMIME-Version: 1.0\r\n\r\n" % content_type_header
    ).encode("latin-1", "replace")
    try:
        message = email.message_from_bytes(header + raw, policy=email.policy.default)
    except Exception:
        raise ConfigValidationError("Could not parse multipart form data.")
    if not message.is_multipart():
        raise ConfigValidationError("Could not parse multipart form data.")
    file_part = None
    form_filename = None
    for part in message.iter_parts():
        try:
            name = part.get_param("name", header="content-disposition")
            filename = part.get_filename()
        except Exception:
            continue
        if name == "filename" and filename is None:
            payload = part.get_payload(decode=True)
            if not isinstance(payload, bytes):
                payload = b""
            form_filename = payload.decode("utf-8", "replace").strip() or None
            continue
        if file_part is None and (name == "file" or filename is not None):
            payload = part.get_payload(decode=True)
            if not isinstance(payload, bytes):
                payload = b""
            explicit_type = part.get("Content-Type")
            part_type = (
                part.get_content_type() if explicit_type else "application/octet-stream"
            )
            file_part = (filename or "file", part_type, payload)
    if file_part is None:
        raise ConfigValidationError("Multipart upload requires a 'file' field.")
    filename, file_content_type, data = file_part
    if filename in ("", "file") and form_filename:
        filename = form_filename
    return filename, file_content_type, data


def _too_large(max_bytes: int) -> HTTPException:
    return HTTPException(
        status_code=413,
        detail="Upload exceeds the maximum allowed size of %d bytes." % max_bytes,
    )


async def _read_multipart_upload(
    request: Request, max_bytes: int, content_type_header: str
) -> Tuple[str, str, bytes]:
    form = None
    try:
        form = await request.form()
    except Exception:
        form = None

    if form is not None:
        upload = form.get("file")
        if upload is None:
            for value in form.values():
                if hasattr(value, "read") and hasattr(value, "filename"):
                    upload = value
                    break
        if upload is None:
            raise ConfigValidationError("Multipart upload requires a 'file' field.")
        read_fn = getattr(upload, "read", None)
        if not callable(read_fn):
            raise ConfigValidationError("The 'file' field must be an uploaded file.")
        filename = str(
            getattr(upload, "filename", None) or form.get("filename") or "file"
        )
        file_content_type = str(
            getattr(upload, "content_type", None) or "application/octet-stream"
        )
        data = await read_fn(max_bytes + 1)
        close_fn = getattr(upload, "close", None)
        if callable(close_fn):
            try:
                maybe_awaitable = close_fn()
                if hasattr(maybe_awaitable, "__await__"):
                    await maybe_awaitable
            except Exception:
                pass
        if len(data) > max_bytes:
            raise _too_large(max_bytes)
        return filename, file_content_type, data

    # python-multipart is not installed (or form parsing failed): use the stdlib
    # parser. The raw body includes multipart boundaries/headers, so compare the
    # size limit against the extracted file payload rather than the envelope.
    try:
        raw = await request.body()
    except Exception:
        raise ConfigValidationError("Could not parse multipart form data.")
    if len(raw) > max_bytes + 65536:
        raise _too_large(max_bytes)
    filename, file_content_type, data = _parse_multipart_fallback(raw, content_type_header)
    if len(data) > max_bytes:
        raise _too_large(max_bytes)
    return filename, file_content_type, data


# ---------------------------------------------------------------------------
# Integrations config
# ---------------------------------------------------------------------------


@router.get("/api/mc/integrations")
def list_integrations(user: Any = Depends(get_current_user)):
    return service.list_views()


@router.post("/api/mc/integrations/{integration_type}/test")
def test_integration(integration_type: str, user: Any = Depends(get_current_user)):
    try:
        ensure_known_type(integration_type)
        return probes.run_test(integration_type)
    except IntegrationError as exc:
        _raise_http(exc)


@router.get("/api/mc/integrations/{integration_type}")
def get_integration(integration_type: str, user: Any = Depends(get_current_user)):
    try:
        return service.get_view(integration_type)
    except IntegrationError as exc:
        _raise_http(exc)


@router.patch("/api/mc/integrations/{integration_type}")
async def patch_integration(
    integration_type: str, request: Request, user: Any = Depends(get_current_user)
):
    try:
        ensure_known_type(integration_type)
        payload = await _json_body(request)
        return service.patch_integration(integration_type, payload)
    except IntegrationError as exc:
        _raise_http(exc)


# ---------------------------------------------------------------------------
# Artifact files (/api/mc/files)
# ---------------------------------------------------------------------------


@router.get("/api/mc/files")
def list_files(
    limit: Optional[int] = Query(None, ge=1, le=1000),
    offset: Optional[int] = Query(None, ge=0),
    user: Any = Depends(get_current_user),
):
    records = list(store.list_file_records().values())
    records.sort(key=lambda item: (item.get("created_at") or "", item.get("id") or ""), reverse=True)
    total = len(records)
    start = offset or 0
    end = start + limit if limit is not None else None
    window = records[start:end]
    return {
        "items": [storage.public_file_meta(meta) for meta in window],
        "total": total,
    }


@router.post("/api/mc/files", status_code=201)
async def upload_file(request: Request, user: Any = Depends(get_current_user)):
    try:
        max_bytes = _max_upload_bytes()
        content_type_header = request.headers.get("content-type") or ""
        media_type = content_type_header.split(";")[0].strip() or "application/octet-stream"

        if media_type.lower() == "multipart/form-data":
            filename, file_content_type, data = await _read_multipart_upload(
                request, max_bytes, content_type_header
            )
        else:
            filename = (
                request.query_params.get("filename")
                or request.query_params.get("name")
                or request.headers.get("x-filename")
                or "file"
            )
            file_content_type = media_type
            chunks = []
            total = 0
            async for chunk in request.stream():
                total += len(chunk)
                if total > max_bytes:
                    raise _too_large(max_bytes)
                chunks.append(chunk)
            data = b"".join(chunks)

        return storage.create_file(
            filename=filename,
            content_type=file_content_type,
            data=data,
            uploaded_by=_user_id(user),
            prefix=request.query_params.get("prefix"),
        )
    except HTTPException:
        raise
    except IntegrationError as exc:
        _raise_http(exc)


@router.get("/api/mc/files/{file_id}/download")
def download_file(file_id: str, user: Any = Depends(get_current_user)):
    try:
        meta = store.get_file_record(file_id)
        if not meta:
            raise NotFoundError("File not found.")
        data = storage.read_file_bytes(meta)
        filename = str(meta.get("filename") or "file")
        headers = {
            "Content-Disposition": "attachment; filename=\"%s\"; filename*=UTF-8''%s"
            % (_ascii_filename(filename), quote(filename, safe="")),
            "X-Content-Type-Options": "nosniff",
            "Content-Length": str(len(data)),
        }
        return Response(
            content=data,
            media_type=meta.get("content_type") or "application/octet-stream",
            headers=headers,
        )
    except IntegrationError as exc:
        _raise_http(exc)


@router.get("/api/mc/files/{file_id}")
def get_file_metadata(file_id: str, user: Any = Depends(get_current_user)):
    meta = store.get_file_record(file_id)
    if not meta:
        raise HTTPException(status_code=404, detail="File not found.")
    return storage.public_file_meta(meta)


@router.delete("/api/mc/files/{file_id}")
def delete_file(file_id: str, user: Any = Depends(get_current_user)):
    try:
        meta = store.get_file_record(file_id)
        if not meta:
            raise NotFoundError("File not found.")
        storage.delete_file_blob(meta)
        store.remove_file_record(file_id)
        return Response(status_code=204)
    except IntegrationError as exc:
        _raise_http(exc)


# ---------------------------------------------------------------------------
# Hosting (/api/mc/hosting)
# ---------------------------------------------------------------------------


@router.get("/api/mc/hosting/products")
def hosting_products(
    requested: Optional[str] = Query(None, alias="type"),
    user: Any = Depends(get_current_user),
):
    try:
        return hosting.list_products(requested)
    except IntegrationError as exc:
        _raise_http(exc)


@router.get("/api/mc/hosting/instances")
def hosting_instances(
    requested: Optional[str] = Query(None, alias="type"),
    user: Any = Depends(get_current_user),
):
    try:
        return hosting.list_instances(requested)
    except IntegrationError as exc:
        _raise_http(exc)


@router.post("/api/mc/hosting/instances", status_code=201)
async def create_hosting_instance(
    request: Request,
    requested: Optional[str] = Query(None, alias="type"),
    user: Any = Depends(get_current_user),
):
    try:
        payload = await _json_body(request)
        return hosting.create_instance(payload, requested)
    except IntegrationError as exc:
        _raise_http(exc)


@router.delete("/api/mc/hosting/instances/{instance_id}")
def delete_hosting_instance(
    instance_id: str,
    requested: Optional[str] = Query(None, alias="type"),
    user: Any = Depends(get_current_user),
):
    try:
        hosting.delete_instance(instance_id, requested)
        return Response(status_code=204)
    except IntegrationError as exc:
        _raise_http(exc)
