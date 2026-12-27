"""Logging setup with secret scrubbing.

Every log record emitted through a :class:`ScrubFormatter` has registered
secrets, bearer headers and token-shaped strings replaced by ``***``.
"""
from __future__ import annotations

import logging
import re
import sys
import threading
from typing import Optional, Set, TextIO, Union

_LOCK = threading.Lock()
_SECRETS: Set[str] = set()

_PATTERNS = (
    # fmc_ tokens that contain at least one digit and are reasonably long
    (re.compile(r"fmc_(?=[A-Za-z0-9_\-]*\d)[A-Za-z0-9_\-]{8,}"), "fmc_***"),
    (re.compile(r"(?i)(authorization\s*[:=]\s*bearer\s+)(\S+)"), r"\1***"),
    (re.compile(r"(?i)(bearer\s+)([A-Za-z0-9._\-]{8,})"), r"\1***"),
)


def register_secret(value: Optional[str]) -> None:
    """Register a literal secret that must never appear in logs."""
    if not value:
        return
    text = str(value).strip()
    if len(text) < 4:
        return
    with _LOCK:
        _SECRETS.add(text)


def clear_secrets() -> None:
    with _LOCK:
        _SECRETS.clear()


def scrub(text: str) -> str:
    """Return ``text`` with known secrets masked."""
    if not text:
        return text
    with _LOCK:
        secrets = sorted(_SECRETS, key=len, reverse=True)
    for secret in secrets:
        text = text.replace(secret, "***")
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


class ScrubFormatter(logging.Formatter):
    """Formatter that scrubs secrets from the fully formatted record."""

    def format(self, record: logging.LogRecord) -> str:
        return scrub(super().format(record))


def _coerce_level(level: Union[str, int]) -> int:
    if isinstance(level, int):
        return level
    resolved = getattr(logging, str(level).upper(), None)
    return resolved if isinstance(resolved, int) else logging.INFO


def setup_logging(level: Union[str, int] = "INFO", stream: Optional[TextIO] = None) -> logging.Logger:
    """Configure the ``fmc_agent`` logger (idempotent)."""
    logger = logging.getLogger("fmc_agent")
    logger.setLevel(_coerce_level(level))
    for existing in list(logger.handlers):
        if getattr(existing, "_fmc_handler", False):
            logger.removeHandler(existing)
    handler = logging.StreamHandler(stream or sys.stderr)
    handler._fmc_handler = True  # type: ignore[attr-defined]
    handler.setFormatter(
        ScrubFormatter("%(asctime)s %(levelname)s %(name)s: %(message)s", datefmt="%Y-%m-%dT%H:%M:%S")
    )
    logger.addHandler(handler)
    return logger
