"""Recursive filtering for credential-shaped values in JSON-compatible data."""

from __future__ import annotations

import json
import re
from typing import Any, Dict


_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_EXACT_SENSITIVE_KEYS = {
    "accesskey",
    "accesstoken",
    "apikey",
    "apisecret",
    "auth",
    "authorization",
    "authorizationheader",
    "authtoken",
    "bearertoken",
    "clientcredentials",
    "clientsecret",
    "connectionstring",
    "cookie",
    "cookieheader",
    "credential",
    "credentials",
    "encryptionkey",
    "masterkey",
    "passphrase",
    "passphrases",
    "passwd",
    "password",
    "passwordhash",
    "privatekey",
    "privatekeypem",
    "refreshtoken",
    "secret",
    "secretaccesskey",
    "secretkey",
    "secrets",
    "sessionkey",
    "sessiontoken",
    "signingkey",
    "token",
    "tokens",
    "vaultpassphrase",
}
_SENSITIVE_SUFFIXES = {
    "authorization",
    "cookie",
    "cookies",
    "credential",
    "credentials",
    "passphrase",
    "passphrases",
    "passwd",
    "password",
    "secret",
    "secrets",
    "token",
    "tokens",
}
_SENSITIVE_KEY_PREFIXES = {"access", "api", "encryption", "master", "private", "secret", "session", "signing"}
_CREDENTIAL_WORDS = _SENSITIVE_SUFFIXES | {"auth"}
_VALUE_SUFFIXES = {"json", "material", "string", "text", "value"}
_CREDENTIAL_FORMAT_SUFFIXES = {"base64", "der", "digest", "hash", "hex", "pem"}


def _key_words(key: Any) -> list[str]:
    separated = _CAMEL_BOUNDARY.sub(" ", str(key))
    return [word.lower() for word in re.split(r"[^a-zA-Z0-9]+", separated) if word]


def _is_sensitive_key(key: Any) -> bool:
    words = _key_words(key)
    if not words:
        return False
    compact = "".join(words)
    if compact in _EXACT_SENSITIVE_KEYS or compact.endswith(("passphrase", "passphrases")):
        return True
    if len(words) > 1 and words[-1] in _SENSITIVE_SUFFIXES:
        return True
    if len(words) > 1 and words[-2:] == ["pass", "phrase"]:
        return True
    if len(words) > 1 and words[-2:] == ["connection", "string"]:
        return True
    if len(words) > 1 and words[-1] == "key" and words[-2] in _SENSITIVE_KEY_PREFIXES:
        return True
    if len(words) > 1 and words[-1] in _CREDENTIAL_FORMAT_SUFFIXES:
        return _is_sensitive_key("_".join(words[:-1]))
    if len(words) > 1 and words[-1] in _VALUE_SUFFIXES:
        prefix = words[:-1]
        if _CREDENTIAL_WORDS.intersection(prefix):
            return True
        for index in range(len(prefix) - 1):
            pair = prefix[index : index + 2]
            if pair == ["connection", "string"] or (
                pair[1] == "key" and pair[0] in _SENSITIVE_KEY_PREFIXES
            ):
                return True
    return False


def filter_sensitive_data(value: Any) -> Any:
    """Return a copy without credential-shaped mapping keys at any depth."""

    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for key, item in value.items():
            if _is_sensitive_key(key):
                continue
            cleaned[str(key)] = filter_sensitive_data(item)
        return cleaned
    if isinstance(value, list):
        return [filter_sensitive_data(item) for item in value]
    if isinstance(value, str) and value.lstrip().startswith(("{", "[")):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return value
        if isinstance(parsed, (dict, list)):
            cleaned = filter_sensitive_data(parsed)
            if cleaned != parsed:
                return json.dumps(cleaned, separators=(",", ":"))
    return value
