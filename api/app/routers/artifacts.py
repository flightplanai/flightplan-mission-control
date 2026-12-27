"""Task artifacts & deliverables (W4). Local-first filesystem storage under FMC_DATA_DIR."""

from __future__ import annotations

import base64
import binascii
import hashlib
import importlib.util
import json
import os
import re
from dataclasses import dataclass, field
from json import JSONDecodeError
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from pydantic import ValidationError
from sqlalchemy import func, or_, select, true
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..config import get_settings
from ..deps import Principal, get_current_user, get_db, get_principal, require_scope
from ..models import new_id
from ..models_artifacts import Artifact
from ..schemas_artifacts import (
    ArtifactJsonCreate,
    ArtifactListOut,
    ArtifactOut,
    ArtifactPreviewOut,
    PreviewKind,
)

router = APIRouter(tags=["artifacts"])

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_BASE64_CHARS = 12 * 1024 * 1024
MAX_JSON_BODY_BYTES = 12 * 1024 * 1024
MAX_MULTIPART_BODY_BYTES = MAX_UPLOAD_BYTES + 64 * 1024
PREVIEW_MAX_BYTES = 64 * 1024

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
_MIME_RE = re.compile(r"^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$")
_JSON_BASE64_LIMIT_RE = re.compile(r"^[A-Za-z0-9+/=\s]*$")
_SAFE_EXTRA_PREVIEW_EXTS = {"txt", "log"}


@dataclass
class _MultipartUpload:
    filename: str
    content_type: str
    data: bytes


@dataclass
class _ParsedForm:
    fields: dict[str, str] = field(default_factory=dict)
    file: Optional[_MultipartUpload] = None


def _storage_dir() -> Path:
    root = Path(get_settings().data_dir).expanduser().resolve()
    directory = (root / "artifacts").resolve()
    if directory != root and root not in directory.parents:
        raise HTTPException(status_code=500, detail="Invalid artifact storage directory")
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _storage_path(storage_key: str, directory: Optional[Path] = None) -> Path:
    directory = (directory or _storage_dir()).resolve()
    if (
        not storage_key
        or storage_key in (".", "..")
        or os.path.basename(storage_key) != storage_key
        or "/" in storage_key
        or "\\" in storage_key
    ):
        raise HTTPException(status_code=404, detail="Artifact content not found")
    target = (directory / storage_key).resolve()
    if target.parent != directory:
        raise HTTPException(status_code=404, detail="Artifact content not found")
    return target


def _sanitize_filename(raw: Any) -> str:
    value = raw if isinstance(raw, str) else ""
    value = value.replace("\\", "/")
    base = os.path.basename(value)
    cleaned = _CONTROL_CHARS_RE.sub("", base).strip()
    if cleaned in ("", ".", ".."):
        return "artifact.bin"
    return cleaned[:255]


def _clean_content_type(raw: Optional[str]) -> str:
    if not raw or not isinstance(raw, str):
        return "application/octet-stream"
    base = raw.split(";", 1)[0].strip().lower()
    base = _CONTROL_CHARS_RE.sub("", base)[:120]
    if not _MIME_RE.match(base):
        return "application/octet-stream"
    if (
        base.startswith("text/")
        or base.startswith("image/")
        or base in ("application/json", "application/markdown", "application/pdf")
    ):
        return base
    return "application/octet-stream"


def _preview_kind(content_type: str, filename: str) -> PreviewKind:
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    ext = os.path.splitext(filename.lower())[1].lstrip(".")
    if mime in ("text/markdown", "application/markdown") or ext in ("md", "markdown"):
        return "markdown"
    if mime == "application/json" or mime.endswith("+json") or ext == "json":
        return "json"
    if mime.startswith("text/") or ext in _SAFE_EXTRA_PREVIEW_EXTS:
        return "text"
    return "none"


def _out(row: Artifact) -> ArtifactOut:
    return ArtifactOut(
        id=row.id,
        project_id=row.project_id,
        task_id=row.task_id,
        agent_id=row.agent_id,
        filename=row.filename,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        sha256=row.sha256,
        uploaded_by_type=row.uploaded_by_type,
        uploaded_by_id=row.uploaded_by_id,
        created_at=row.created_at,
        preview_kind=_preview_kind(row.content_type, row.filename),
    )


def _artifact_visibility(db: Session, principal: Principal):
    if principal.kind == "user":
        return true()
    member_project_ids = services.agent_project_ids(db, principal.id)
    return or_(
        Artifact.agent_id == principal.id,
        Artifact.project_id.in_(list(member_project_ids)),
    )


def _get_artifact_or_404(db: Session, principal: Principal, artifact_id: str) -> Artifact:
    row = db.scalar(
        select(Artifact).where(Artifact.id == artifact_id, _artifact_visibility(db, principal))
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Artifact not found")
    return row


def _optional_text(value: Any) -> Optional[str]:
    if value is None or not isinstance(value, str):
        return None
    cleaned = value.strip()
    return cleaned or None


def _parse_boundary(content_type_header: str) -> bytes:
    match = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type_header, re.IGNORECASE)
    boundary = (match.group(1) or match.group(2)) if match else None
    if not boundary or len(boundary) > 200 or _CONTROL_CHARS_RE.search(boundary):
        raise HTTPException(status_code=400, detail="Invalid multipart boundary")
    return boundary.encode("utf-8")


def _parse_content_disposition(value: str) -> tuple[Optional[str], Optional[str]]:
    name_match = re.search(r'name="([^"]*)"', value)
    filename_match = re.search(r'filename="([^"]*)"', value)
    if not name_match:
        unquoted_name = re.search(r"(?:^|;)\s*name=([^;\s]+)", value)
        name = unquoted_name.group(1) if unquoted_name else None
    else:
        name = name_match.group(1)
    if not filename_match:
        unquoted_filename = re.search(r"(?:^|;)\s*filename=([^;\s]+)", value)
        filename = unquoted_filename.group(1) if unquoted_filename else None
    else:
        filename = filename_match.group(1)
    return name, filename


def _parse_multipart_fallback(raw: bytes, content_type_header: str) -> _ParsedForm:
    boundary = _parse_boundary(content_type_header)
    delimiter = b"--" + boundary
    parsed = _ParsedForm()
    for segment in raw.split(delimiter)[1:]:
        if segment.startswith(b"--"):
            break
        if segment.startswith(b"\r\n"):
            segment = segment[2:]
        elif segment.startswith(b"\n"):
            segment = segment[1:]
        if b"\r\n\r\n" in segment:
            header_bytes, body = segment.split(b"\r\n\r\n", 1)
        elif b"\n\n" in segment:
            header_bytes, body = segment.split(b"\n\n", 1)
        else:
            continue
        if body.endswith(b"\r\n"):
            body = body[:-2]
        elif body.endswith(b"\n"):
            body = body[:-1]
        headers: dict[str, str] = {}
        for line in header_bytes.decode("latin-1", "replace").splitlines():
            if ":" in line:
                key, val = line.split(":", 1)
                headers[key.strip().lower()] = val.strip()
        disposition = headers.get("content-disposition", "")
        name, filename = _parse_content_disposition(disposition)
        if not name:
            continue
        part_type = headers.get("content-type", "application/octet-stream")
        if filename is not None and parsed.file is None:
            if len(body) > MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail="Upload exceeds the 8 MiB size limit")
            parsed.file = _MultipartUpload(filename=filename or "artifact.bin", content_type=part_type, data=body)
        elif len(body) <= 16384:
            parsed.fields[name] = body.decode("utf-8", "replace")
    return parsed


async def _read_body_capped(request: Request, limit: int) -> bytes:
    """Stream request body incrementally, aborting with 413 as soon as limit is exceeded."""
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        if not chunk:
            continue
        total += len(chunk)
        if total > limit:
            raise HTTPException(status_code=413, detail="Upload request is too large")
        chunks.append(chunk)
    return b"".join(chunks)


async def _read_multipart(request: Request, content_type_header: str) -> _ParsedForm:
    raw_length = request.headers.get("content-length")
    if raw_length and raw_length.isdigit() and int(raw_length) > MAX_MULTIPART_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Upload request is too large")

    if importlib.util.find_spec("multipart") is not None:
        try:
            form = await request.form()
        except Exception as exc:  # noqa: BLE001 - malformed form rejected below
            raise HTTPException(status_code=400, detail="Could not parse multipart form data") from exc
        parsed = _ParsedForm()
        for key, value in form.multi_items():
            if isinstance(value, str):
                if len(value) > 4096:
                    raise HTTPException(status_code=413, detail="Form field value too large")
                parsed.fields[key] = value
            elif key == "file" and hasattr(value, "read") and hasattr(value, "filename"):
                data = await value.read(MAX_UPLOAD_BYTES + 1)
                close_fn = getattr(value, "close", None)
                if callable(close_fn):
                    result = close_fn()
                    if hasattr(result, "__await__"):
                        await result
                if len(data) > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Upload exceeds the 8 MiB size limit")
                parsed.file = _MultipartUpload(
                    filename=str(getattr(value, "filename", None) or "artifact.bin"),
                    content_type=str(getattr(value, "content_type", None) or "application/octet-stream"),
                    data=data,
                )
        return parsed

    # python-multipart is intentionally not a runtime dependency; parse bounded stdlib multipart.
    raw = await _read_body_capped(request, MAX_MULTIPART_BODY_BYTES)
    if len(raw) > MAX_MULTIPART_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Upload request is too large")
    return _parse_multipart_fallback(raw, content_type_header)


async def _parse_upload_request(request: Request) -> tuple[dict[str, Any], bytes, Optional[str]]:
    content_type_header = request.headers.get("content-type", "")
    raw_length = request.headers.get("content-length")
    is_json = content_type_header.lower().startswith("application/json")
    max_envelope = MAX_JSON_BODY_BYTES if is_json else MAX_MULTIPART_BODY_BYTES
    if raw_length and raw_length.isdigit() and int(raw_length) > max_envelope:
        raise HTTPException(status_code=413, detail="Upload request is too large")

    if is_json:
        raw_body = await _read_body_capped(request, MAX_JSON_BODY_BYTES)
        if len(raw_body) > MAX_JSON_BODY_BYTES:
            raise HTTPException(status_code=413, detail="JSON request body is too large")
        try:
            decoded = json.loads(raw_body)
        except (JSONDecodeError, UnicodeDecodeError) as exc:
            raise HTTPException(status_code=422, detail="Invalid JSON body") from exc
        if not isinstance(decoded, dict):
            raise HTTPException(status_code=422, detail="JSON body must be an object")
        try:
            payload = ArtifactJsonCreate.model_validate(decoded)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail="Invalid artifact upload fields") from exc

        encoded = payload.content_base64
        if len(encoded) > MAX_BASE64_CHARS:
            raise HTTPException(status_code=413, detail="Base64 upload exceeds size limit")
        if not _JSON_BASE64_LIMIT_RE.match(encoded):
            raise HTTPException(status_code=422, detail="content_base64 must be valid base64")
        try:
            data = base64.b64decode(encoded.encode("ascii"), validate=True)
        except (binascii.Error, ValueError, UnicodeEncodeError) as exc:
            raise HTTPException(status_code=422, detail="content_base64 must be valid base64") from exc
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Upload exceeds the 8 MiB size limit")
        fields = {
            "project_id": payload.project_id,
            "task_id": payload.task_id,
            "agent_id": payload.agent_id,
            "content_type": payload.content_type,
        }
        return fields, data, _sanitize_filename(payload.filename) if payload.filename else "artifact.bin"

    parsed_form = await _read_multipart(request, content_type_header)
    if parsed_form.file is None:
        raise HTTPException(status_code=422, detail="Multipart upload requires a 'file' field")
    data = parsed_form.file.data
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload exceeds the 8 MiB size limit")
    filename_raw = _optional_text(parsed_form.fields.get("filename")) or parsed_form.file.filename
    fields_out = dict(parsed_form.fields)
    fields_out.setdefault("content_type", parsed_form.file.content_type)
    return fields_out, data, _sanitize_filename(filename_raw)


def _content_disposition(filename: str) -> str:
    safe = _sanitize_filename(filename)
    ascii_fallback = "".join(
        ch if 32 <= ord(ch) < 127 and ch not in ('"', "\\") else "_" for ch in safe
    ) or "artifact.bin"
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{quote(safe, safe='')}"


@router.post("/api/mc/artifacts", response_model=ArtifactOut, status_code=status.HTTP_201_CREATED)
async def upload_artifact(
    request: Request,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ArtifactOut:
    require_scope(principal, "tasks:write")
    fields, data, filename = await _parse_upload_request(request)

    project_id = _optional_text(fields.get("project_id"))
    if not project_id:
        raise HTTPException(status_code=422, detail="project_id is required")
    project = services.get_project_for_principal(db, principal, project_id)

    task_id = _optional_text(fields.get("task_id"))
    if task_id:
        task = services.get_task_for_principal(db, principal, task_id)
        if task.project_id != project.id:
            raise HTTPException(status_code=400, detail="task_id does not belong to project_id")
    else:
        task_id = None

    supplied_agent_id = _optional_text(fields.get("agent_id"))
    if principal.kind == "agent":
        if supplied_agent_id and supplied_agent_id != principal.id:
            raise HTTPException(status_code=403, detail="Agents may only attribute artifacts to themselves")
        agent_id: Optional[str] = principal.id
    else:
        if supplied_agent_id:
            if db.get(models.Agent, supplied_agent_id) is None:
                raise HTTPException(status_code=404, detail="Agent not found")
            agent_id = supplied_agent_id
        else:
            agent_id = None

    digest = hashlib.sha256(data).hexdigest()
    size = len(data)
    artifact_id = new_id()
    storage_key = f"{artifact_id}.bin"
    content_type = _clean_content_type(
        fields.get("content_type") if isinstance(fields.get("content_type"), str) else None
    )
    directory = _storage_dir()
    target = _storage_path(storage_key, directory)
    row = Artifact(
        id=artifact_id,
        project_id=project.id,
        task_id=task_id,
        agent_id=agent_id,
        filename=filename or "artifact.bin",
        content_type=content_type,
        size_bytes=size,
        sha256=digest,
        storage_key=storage_key,
        uploaded_by_type=principal.kind,
        uploaded_by_id=principal.id,
    )
    db.add(row)
    try:
        target.write_bytes(data)
        db.flush()
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="artifact.created",
            target_type="artifact",
            target_id=row.id,
            summary=f"Artifact '{row.filename}' uploaded",
            metadata={
                "filename": row.filename,
                "size_bytes": row.size_bytes,
                "content_type": row.content_type,
                "project_id": row.project_id,
                "task_id": row.task_id,
                "agent_id": row.agent_id,
            },
        )
        db.commit()
    except Exception:
        db.rollback()
        try:
            target.unlink(missing_ok=True)
        except OSError:
            pass
        raise

    try:
        db.refresh(row)
    except Exception:  # pragma: no cover - attributes already loaded
        pass
    events.publish(
        "artifact.created",
        {
            "id": row.id,
            "project_id": row.project_id,
            "task_id": row.task_id,
            "agent_id": row.agent_id,
            "filename": row.filename,
            "size_bytes": row.size_bytes,
            "preview_kind": _preview_kind(row.content_type, row.filename),
        },
        agent_id=row.agent_id,
    )
    return _out(row)


@router.get("/api/mc/artifacts", response_model=ArtifactListOut)
def list_artifacts(
    project_id: Optional[str] = None,
    task_id: Optional[str] = None,
    agent_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ArtifactListOut:
    require_scope(principal, "tasks:read")
    conditions = [_artifact_visibility(db, principal)]
    if project_id:
        project = services.get_project_for_principal(db, principal, project_id)
        conditions.append(Artifact.project_id == project.id)
    if task_id:
        conditions.append(Artifact.task_id == task_id)
    if agent_id:
        conditions.append(Artifact.agent_id == agent_id)

    total = db.scalar(select(func.count()).select_from(Artifact).where(*conditions)) or 0
    rows = db.scalars(
        select(Artifact)
        .where(*conditions)
        .order_by(Artifact.created_at.desc(), Artifact.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return ArtifactListOut(items=[_out(row) for row in rows], total=total)


@router.get("/api/mc/artifacts/{artifact_id}", response_model=ArtifactOut)
def get_artifact(
    artifact_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ArtifactOut:
    require_scope(principal, "tasks:read")
    return _out(_get_artifact_or_404(db, principal, artifact_id))


def _read_file_bounded(row: Artifact, max_bytes: int) -> bytes:
    path = _storage_path(row.storage_key)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Artifact content not found")
    try:
        with path.open("rb") as handle:
            return handle.read(max_bytes)
    except OSError as exc:
        raise HTTPException(status_code=404, detail="Artifact content not found") from exc


@router.get("/api/mc/artifacts/{artifact_id}/content", response_model=None)
def download_artifact(
    artifact_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Response:
    require_scope(principal, "tasks:read")
    row = _get_artifact_or_404(db, principal, artifact_id)
    limit = max(0, min(int(row.size_bytes or 0), MAX_UPLOAD_BYTES))
    data = _read_file_bounded(row, limit)
    content_type = _clean_content_type(row.content_type)
    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Content-Disposition": _content_disposition(row.filename),
            "Content-Length": str(len(data)),
        },
    )


@router.get("/api/mc/artifacts/{artifact_id}/preview", response_model=ArtifactPreviewOut)
def preview_artifact(
    artifact_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ArtifactPreviewOut:
    require_scope(principal, "tasks:read")
    row = _get_artifact_or_404(db, principal, artifact_id)
    kind = _preview_kind(row.content_type, row.filename)
    if kind == "none":
        return ArtifactPreviewOut(
            artifact_id=row.id, preview_kind="none", text=None, truncated=False
        )
    raw = _read_file_bounded(row, PREVIEW_MAX_BYTES + 1)
    truncated = len(raw) > PREVIEW_MAX_BYTES
    chunk = raw[:PREVIEW_MAX_BYTES] if truncated else raw
    text = chunk.decode("utf-8", errors="replace")
    while len(text.encode("utf-8")) > PREVIEW_MAX_BYTES:
        text = text[:-1]
    return ArtifactPreviewOut(
        artifact_id=row.id,
        preview_kind=kind,
        text=text,
        truncated=truncated,
    )


@router.delete("/api/mc/artifacts/{artifact_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
def delete_artifact(
    artifact_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    principal = Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )
    row = _get_artifact_or_404(db, principal, artifact_id)
    filename, size, storage_key, project_id = row.filename, row.size_bytes, row.storage_key, row.project_id
    db.delete(row)
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="artifact.deleted",
        target_type="artifact",
        target_id=artifact_id,
        summary=f"Artifact '{filename}' deleted",
        metadata={"filename": filename, "size_bytes": size},
    )
    db.commit()
    try:
        _storage_path(storage_key).unlink(missing_ok=True)
    except (OSError, HTTPException):
        pass
    events.publish(
        "artifact.deleted",
        {"id": artifact_id, "project_id": project_id, "filename": filename},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
