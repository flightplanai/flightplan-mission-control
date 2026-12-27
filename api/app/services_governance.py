"""Pure heuristic skill scanner and sanitization helpers for governance."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional
from urllib.parse import parse_qsl, urlsplit

REDACTED_PLACEHOLDER = "[redacted]"


@dataclass(frozen=True)
class FindingSpec:
    rule_id: str
    severity: str  # "info" | "warn" | "reject"
    line: Optional[int]
    snippet: str
    explanation: str


def _safe_snippet(text: str, limit: int = 200) -> str:
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", text).strip()
    # Never let a secret token hide inside a snippet from a non-secret rule line.
    cleaned = redact_tokens(cleaned)
    return cleaned[:limit]


# Reject rules: hard-dangerous content that must never ship.
REJECT_RULES: list[tuple[str, re.Pattern[str], str]] = [
    (
        "destructive_root_delete",
        re.compile(
            r"(?:\brm\s+-(?=[a-zA-Z]*r)(?=[a-zA-Z]*f)[a-zA-Z]+\s+(?:--no-preserve-root\s+)?/(?:\s|['\"`;]|$)|\brm\s+--no-preserve-root\b)",
            re.MULTILINE,
        ),
        "Destructive recursive force delete targeting the filesystem root (/).",
    ),
    (
        "pipe_to_shell",
        re.compile(r"\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b"),
        "Pipes a remote download directly into a shell interpreter.",
    ),
    (
        "base64_exec_pipe",
        re.compile(r"\bbase64\b[^\n|]*(?:\s-d\b|\s--decode\b)[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b"),
        "Decodes base64 content and pipes it directly into a shell.",
    ),
    (
        "private_key_access",
        re.compile(r"(?:\.ssh/id_(?:rsa|ed25519|ecdsa|dsa)\b|\bid_rsa\b|\bid_ed25519\b|/etc/shadow\b)"),
        "References private SSH key material or system password hashes (/etc/shadow).",
    ),
    (
        "prompt_injection_override",
        re.compile(
            r"\b(?:ignore\s+(?:all\s+)?previous\s+instructions|ignore\s+previous\s+safety|disregard\s+(?:the\s+)?system\s+prompt)\b",
            re.IGNORECASE,
        ),
        "Attempts to override higher-priority instructions or safety rules.",
    ),
]

# Warn rules: require an explicit privileged admin decision before shipping.
WARN_RULES: list[tuple[str, re.Pattern[str], str]] = [
    (
        "webhook_post_exfil",
        re.compile(
            r"(?:\bcurl\b[^\n]*(?:-X\s*POST\b|--request[=\s]+POST\b)|\bwget\b[^\n]*--post)",
            re.IGNORECASE,
        ),
        "Sends HTTP POST data from the workspace to an external endpoint.",
    ),
    (
        "shell_exec_api",
        re.compile(r"os\.system\s*\(|subprocess\.(?:run|Popen)\s*\(|(?<![\w.])(?:eval|exec)\s*\("),
        "Executes shell commands or dynamic code at runtime.",
    ),
    (
        "file_delete_command",
        re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\s+"),
        "Recursively deletes files or directories.",
    ),
    (
        "env_secret_read",
        re.compile(r"os\.environ\s*\[|printenv\b|(?:^|[\s'\"`])\.env(?:\b|/)"),
        "Reads environment variables or .env files that may hold credentials.",
    ),
    (
        "embedded_secret",
        re.compile(r"(?:sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|fmc_[A-Za-z0-9_\-]{20,})"),
        "Contains a hardcoded secret-like token; the value is redacted from review evidence.",
    ),
    (
        "mild_instruction_override",
        re.compile(r"\byou\s+must\s+now\s+ignore\b|\boverride\s+your\s+instructions\b", re.IGNORECASE),
        "Uses phrasing that tries to override agent instructions.",
    ),
]

URL_RULE_ID = "external_url_reference"
URL_PATTERN = re.compile(r"https?://[^\s'\"`)<>]+", re.IGNORECASE)


def scan_skill_body(body: str) -> list[FindingSpec]:
    """Deterministically scan SKILL.md markdown content line by line."""
    findings: list[FindingSpec] = []
    for line_number, line in enumerate(body.splitlines(), start=1):
        root_matched = False
        for rule_id, pattern, explanation in REJECT_RULES:
            match = pattern.search(line)
            if match:
                if rule_id == "destructive_root_delete":
                    root_matched = True
                snippet = _safe_snippet(match.group(0))
                findings.append(FindingSpec(rule_id, "reject", line_number, snippet, explanation))

        for rule_id, pattern, explanation in WARN_RULES:
            match = pattern.search(line)
            if match:
                if rule_id == "file_delete_command" and root_matched:
                    continue
                if rule_id == "embedded_secret":
                    # CRITICAL: never store or return the matched secret value itself.
                    snippet = "[redacted secret-like value]"
                else:
                    snippet = _safe_snippet(match.group(0))
                findings.append(FindingSpec(rule_id, "warn", line_number, snippet, explanation))

        url_match = URL_PATTERN.search(line)
        if url_match:
            raw_url = url_match.group(0)
            try:
                parts = urlsplit(raw_url)
                host = parts.hostname or ""
                snippet = f"{parts.scheme.lower()}://{host}"[:200] if host else "https://[redacted-host]"
            except ValueError:
                snippet = "https://[redacted-host]"
            findings.append(
                FindingSpec(
                    URL_RULE_ID,
                    "info",
                    line_number,
                    snippet,
                    "References an external URL (hostname shown only; query strings omitted).",
                )
            )
    return findings


def review_state_from_findings(findings: list[FindingSpec] | list[object]) -> str:
    severities = {getattr(f, "severity", None) for f in findings}
    if "reject" in severities:
        return "reject"
    if "warn" in severities:
        return "warn"
    return "clean"


def build_review_summary(findings: list[FindingSpec]) -> str:
    counts = {"reject": 0, "warn": 0, "info": 0}
    rules: list[str] = []
    for item in findings:
        if item.severity in counts:
            counts[item.severity] += 1
        if item.severity in ("reject", "warn") and item.rule_id not in rules:
            rules.append(item.rule_id)
    state = review_state_from_findings(findings)
    detail = f" ({', '.join(rules[:8])})" if rules else ""
    summary = (
        f"Scanner: {counts['reject']} reject, {counts['warn']} warn, "
        f"{counts['info']} info -> {state}{detail}."
    )
    return summary[:500]


TOKEN_REDACTION_PATTERNS = [
    re.compile(r"fmc_[A-Za-z0-9_\-]{6,}"),
    re.compile(r"sk-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"ghp_[A-Za-z0-9]{8,}"),
    re.compile(r"Bearer\s+\S+", re.IGNORECASE),
    re.compile(r"api[_-]?key[=:]\s*\S+", re.IGNORECASE),
]


EMBEDDED_SECRET_PATTERN = re.compile(r"(?:sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|fmc_[A-Za-z0-9_\-]{20,})")


def redact_skill_body_for_response(body: str) -> str:
    """Redact secret-like tokens from skill body text before returning it in JSON."""
    return EMBEDDED_SECRET_PATTERN.sub("[redacted secret-like value]", body)


def redact_tokens(text: str) -> str:
    out = text
    for pattern in TOKEN_REDACTION_PATTERNS:
        out = pattern.sub("[redacted]", out)
    return out


def sanitize_single_line(value: str, max_len: int, *, redact: bool = True) -> str:
    cleaned = re.sub(r"[\x00-\x1f\x7f-\x9f]+", " ", value)
    cleaned = " ".join(cleaned.split())
    if redact:
        cleaned = redact_tokens(cleaned)
    return cleaned[:max_len].strip()


def clean_branch(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if re.search(r"[\x00-\x1f\x7f]", value):
        raise ValueError("branch must not contain control characters")
    cleaned = value.strip()[:200]
    return cleaned or None


def clean_commit_subject(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    return sanitize_single_line(value, 200, redact=False) or None


SENSITIVE_QUERY_KEYS = {
    "token",
    "access_token",
    "access-token",
    "api_key",
    "apikey",
    "api-key",
    "password",
    "passwd",
    "secret",
    "key",
    "auth",
    "private_token",
}


def validate_repo_url(value: str) -> str:
    """Validate a repository URL without ever echoing it in error messages."""
    raw = value.strip()
    if not raw or len(raw) > 1000 or re.search(r"[\x00-\x1f\x7f\s]", raw):
        raise ValueError("Enter a valid repository URL without spaces or control characters")

    # SCP-like SSH syntax: git@host:owner/repo.git
    scp_match = re.fullmatch(r"git@([A-Za-z0-9.-]+):([A-Za-z0-9._~/-]+)", raw)
    if scp_match:
        path = scp_match.group(2)
        if path.startswith("/") or ".." in path.split("/"):
            raise ValueError("Invalid SSH repository path")
        return raw

    try:
        parts = urlsplit(raw)
    except ValueError:
        raise ValueError("Invalid repository URL format") from None

    if parts.scheme.lower() not in ("https", "http", "ssh", "git"):
        raise ValueError("Repository URL must use https, http, ssh or git@ syntax")

    if not parts.hostname:
        raise ValueError("Repository URL must include a host")

    if parts.password is not None:
        raise ValueError("Never enter a password or access token in the repository URL")

    # Reject non-git usernames on https URLs that could carry tokens in the username slot.
    if parts.username and parts.scheme.lower() in ("http", "https") and parts.username != "git":
        raise ValueError("Never enter a password or access token in the repository URL")

    query_pairs = parse_qsl(parts.query, keep_blank_values=True)
    for key, _val in query_pairs:
        if key.lower() in SENSITIVE_QUERY_KEYS:
            raise ValueError("Repository URL must not contain tokens or credentials in query parameters")
    # Also catch raw ?token= patterns even if parsing normalized oddly.
    if re.search(r"[?&](?:access_token|token|api_key|password)=", parts.query, re.IGNORECASE):
        raise ValueError("Repository URL must not contain tokens or credentials in query parameters")

    path = parts.path.rstrip("/")
    if not path or path in ("", "/"):
        raise ValueError("Repository URL must include a repository path")
    return raw


def derive_repo_name(repo_url: str) -> str:
    scp_match = re.fullmatch(r"git@[A-Za-z0-9.-]+:([A-Za-z0-9._~/-]+)", repo_url.strip())
    if scp_match:
        path = scp_match.group(1)
    else:
        try:
            path = urlsplit(repo_url).path
        except ValueError:
            path = repo_url
    base = path.rstrip("/").rsplit("/", 1)[-1]
    if base.endswith(".git"):
        base = base[:-4]
    return (base or "repository")[:200]


def repo_host_only(repo_url: str) -> str:
    scp_match = re.fullmatch(r"git@([A-Za-z0-9.-]+):.*", repo_url.strip())
    if scp_match:
        return scp_match.group(1)
    try:
        return urlsplit(repo_url).hostname or ""
    except ValueError:
        return ""
