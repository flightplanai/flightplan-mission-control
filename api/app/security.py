"""Password hashing and token helpers.

Passwords use PBKDF2-HMAC-SHA256 with a per-password random salt and a stored
iteration count (stdlib only, no plaintext at rest). Bearer tokens are random
URL-safe strings; only their SHA-256 hash is stored in the database.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets

PBKDF2_ITERATIONS = 600_000
PBKDF2_ALGORITHM = "pbkdf2_sha256"
_HASH_PREFIX = PBKDF2_ALGORITHM


def hash_password(password: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    if not isinstance(password, str) or not password:
        raise ValueError("password must be a non-empty string")
    salt = os.urandom(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"{_HASH_PREFIX}${iterations}${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if not isinstance(password, str) or not isinstance(stored, str):
        return False
    try:
        algorithm, iterations_str, salt_hex, hash_hex = stored.split("$")
        if algorithm != _HASH_PREFIX:
            return False
        iterations = int(iterations_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False
    if iterations <= 0 or not salt or not expected:
        return False
    derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(derived, expected)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_session_token() -> str:
    """Human (web UI) session bearer token."""

    return "fms_" + secrets.token_urlsafe(32)


def new_agent_token() -> str:
    """Agent bearer token. Contract requires the ``fmc_`` prefix."""

    return "fmc_" + secrets.token_urlsafe(32)


def token_last_four(token: str) -> str:
    return token[-4:] if len(token) >= 4 else token
