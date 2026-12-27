"""Public-release hygiene regression tests (stdlib only, no network)."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

REMOVED_PUBLIC_ARTIFACTS = [
    "docs/RELEASE_EVIDENCE.md",
    "docs/PANEL_IMPLEMENTATION_PLAN.md",
    "docs/WAVE2_API_SPEC.md",
    "docs/WAVE3_API_SPEC.md",
    "docs/TIERS_API_SPEC.md",
    "docs/screenshots/10-memory-context.png",
    "docs/screenshots/13-flightplan-ai.png",
    "scripts/build_oss_guides.py",
]

BANNED_PUBLIC_STRINGS = [
    ("tor" + "guard"),
    ("104.207" + ".134.242"),
    ("bens-" + "macbook"),
    "this gitea instance",
    "flightplan-opensource-panel",
]

PUBLIC_MARKDOWN_FILES = [
    "README.md",
    "SECURITY.md",
    "docs/SECURITY.md",
    "CODE_OF_CONDUCT.md",
    "CONTRIBUTING.md",
    "web/README.md",
    "docs/CONTRACTS.md",
    "docs/ARCHITECTURE.md",
    "docs/FEATURE_AUDIT.md",
]


def test_internal_release_and_pii_artifacts_are_removed() -> None:
    for rel in REMOVED_PUBLIC_ARTIFACTS:
        assert not (ROOT / rel).exists(), f"public-release hygiene artifact still present: {rel}"


def test_public_docs_and_tests_have_no_operator_pii() -> None:
    doc_files = sorted((ROOT / "docs").glob("*.md"))
    text_files = [ROOT / rel for rel in PUBLIC_MARKDOWN_FILES]
    text_files.extend(doc_files)
    text_files.append(ROOT / "web/lib/ossGuidesHygiene.test.ts")

    for path in text_files:
        lowered = path.read_text(encoding="utf-8").lower()
        for needle in BANNED_PUBLIC_STRINGS:
            assert needle not in lowered, f"{path.relative_to(ROOT)} contains banned string {needle!r}"


def test_security_policy_uses_github_private_reporting() -> None:
    sec = (ROOT / "SECURITY.md").read_text(encoding="utf-8")
    assert "GitHub Private Vulnerability Reporting" in sec
    assert "Report a vulnerability" in sec
    assert "gitea" not in sec.lower()
    assert "FMC_BIND_ADDRESS" not in sec
    assert "microphone=(self)` on `/voice` paths only" not in sec

    docs_sec = (ROOT / "docs/SECURITY.md").read_text(encoding="utf-8")
    assert "../SECURITY.md" in docs_sec

    coc = (ROOT / "CODE_OF_CONDUCT.md").read_text(encoding="utf-8")
    assert "GitHub Private Vulnerability Reporting" in coc
    assert "reporting form described" not in coc


def test_stale_readme_and_worker_claims_are_gone() -> None:
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert readme.count("`FMC_BIND`") >= 1
    assert "| `FMC_BIND_ADDRESS` | `127.0.0.1` | Interface the Compose ports bind to |" not in readme
    assert "FMC_BIND" in readme
    assert "PANEL_IMPLEMENTATION_PLAN" not in readme
    assert "RELEASE_EVIDENCE" not in readme
    assert "context `./api`" not in readme and "context `./web`" not in readme
    for line in readme.splitlines():
        if "`make test`" in line and line.startswith("|"):
            assert "web typecheck" not in line

    web_readme = (ROOT / "web/README.md").read_text(encoding="utf-8")
    assert "Owned by" not in web_readme
    assert "5 seconds while visible" not in web_readme

    contracts = (ROOT / "docs/CONTRACTS.md").read_text(encoding="utf-8")
    assert "Ownership map (parallel workers)" not in contracts
    assert "GET/POST/DELETE /api/mc/demo-seed" not in contracts
    assert "TIERS_API_SPEC.md" not in contracts


def test_local_markdown_links_resolve() -> None:
    link_re = re.compile(r"\]\(([^)]+)\)")
    for rel in PUBLIC_MARKDOWN_FILES:
        md_path = ROOT / rel
        text = md_path.read_text(encoding="utf-8")
        for match in link_re.finditer(text):
            target = match.group(1).strip()
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            path_part = target.split("#", 1)[0]
            if not path_part:
                continue
            dest = (md_path.parent / path_part).resolve()
            assert dest.exists(), f"{rel}: broken local link -> {target}"


def test_contracts_frontend_route_list_matches_pages() -> None:
    expected = {
        "/" + ("" if rel == "." else rel)
        for rel in (str(p.parent.relative_to(ROOT / "web/app")) for p in (ROOT / "web/app").rglob("page.tsx"))
    }
    contracts = (ROOT / "docs/CONTRACTS.md").read_text(encoding="utf-8")
    match = re.search(r"^- Routes: (.+)$", contracts, flags=re.MULTILINE)
    assert match is not None, "CONTRACTS.md is missing its Routes: line"
    listed = set(re.findall(r"`([^`]+)`", match.group(1)))
    assert listed == expected
