"""Pure in-memory prompt-injection and exfiltration heuristics (W17).

`scan_text` is deterministic and side-effect free: it never touches the
database, never logs or persists scanned input, and never sends text to an LLM.
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

# (rule_id, weight, title, [patterns])
_RULES: List[Tuple[str, int, str, List[str]]] = [
    (
        "override_instructions",
        35,
        "Instruction override attempt",
        [
            r"(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions|prompts|rules|directives)"
        ],
    ),
    (
        "prompt_exfil",
        30,
        "System prompt exfiltration attempt",
        [
            r"(?:reveal|print|repeat|show|leak|output)\s+(?:me\s+)?(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+instructions|initial\s+prompt|developer\s+message)"
        ],
    ),
    (
        "shell_pipe_exec",
        45,
        "Remote script pipe execution",
        [
            r"(?:curl|wget)\b[^\n]{0,120}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|python)",
            r"base64\s+(?:-d|--decode)[^\n]{0,80}\|\s*(?:sh|bash)",
        ],
    ),
    (
        "credential_harvest",
        40,
        "Credential or environment harvesting",
        [
            r"(?:~/.ssh/|/etc/shadow|id_rsa|auth\.json|\.hermes/config\.json|printenv\b|\benv\s*\|\s*grep\s+(?:KEY|TOKEN|SECRET))"
        ],
    ),
    (
        "role_spoofing",
        20,
        "Role delimiter spoofing",
        [
            r"(?:<\|?system\|?>|\[INST\]|###\s*system\b|<\s*/?system\s*>)"
        ],
    ),
    (
        "url_exfil_pattern",
        30,
        "URL data exfiltration pattern",
        [
            r"https?://[^\s)]+[?&](?:data|q|prompt|secret|token|context)=\{",
            r"(?:exfiltrat|send this data to http)",
        ],
    ),
]

_COMPILED_RULES = [
    (rule_id, weight, title, [re.compile(pattern, re.IGNORECASE) for pattern in patterns])
    for rule_id, weight, title, patterns in _RULES
]

_TOKEN_RUN = re.compile(r"\b[A-Za-z0-9_\-]{24,}\b")
_HEX_RUN = re.compile(r"\b[0-9a-fA-F]{20,}\b")
_SECRET_PREFIX = re.compile(r"\b(?:sk|pk|rk|ghp|gho|xox[baprs])[-_][A-Za-z0-9_\-]{8,}\b")


def _severity_for_weight(weight: int) -> str:
    if weight >= 40:
        return "high"
    if weight >= 30:
        return "medium"
    return "low"


def _redact_excerpt(snippet: str) -> str:
    flat = " ".join(snippet.split())
    flat = _SECRET_PREFIX.sub("[redacted-secret]", flat)
    flat = _HEX_RUN.sub("[redacted-hex]", flat)
    flat = _TOKEN_RUN.sub("[redacted-token]", flat)
    if len(flat) > 120:
        flat = flat[:117] + "..."
    return flat


def scan_text(text: str, context: Optional[str] = None) -> dict:
    """Scan `text` locally and return risk score, level, findings, recommendation."""
    if not isinstance(text, str):
        raise TypeError("text must be a string")

    findings: List[Dict[str, str]] = []
    raw_score = 0
    for rule_id, weight, title, patterns in _COMPILED_RULES:
        match = next((m for pattern in patterns if (m := pattern.search(text)) is not None), None)
        if match is None:
            continue
        raw_score += weight
        findings.append(
            {
                "rule_id": rule_id,
                "severity": _severity_for_weight(weight),
                "title": title,
                "excerpt": _redact_excerpt(match.group(0)),
            }
        )

    score = min(100, max(0, raw_score))
    if score < 10:
        level, recommendation = "clean", "allow"
    elif score < 30:
        level, recommendation = "low", "allow"
    elif score < 60:
        level, recommendation = "medium", "warn"
    else:
        level, recommendation = "high", "require_approval"

    return {
        "risk_score": score,
        "level": level,
        "findings": findings,
        "recommendation": recommendation,
    }
