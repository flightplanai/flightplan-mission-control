"""Static blueprint catalog plus demo fleet seeding/cleanup helpers (W33).

No new database tables are introduced: blueprint deployments and demo data create
ordinary core rows (Project, Agent, Task) and extension rows (MemoryItem, Schedule,
KnowledgeDoc) that integrate with the rest of Mission Control immediately.
"""

from __future__ import annotations

import os
import re
import uuid
from typing import Any, Dict, List, Optional

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from . import models
from .audit import record_audit
from .deps import Principal
from .models_knowledge import KnowledgeDoc
from .models_memory_models import MemoryItem
from .models_reviews import CompletionReceipt, TaskReviewEvent
from .models_run_events import TaskRunEvent
from .models_schedules import Schedule
from .services_knowledge import index_doc_fts, remove_doc_fts
from .services_schedules import compute_next_run

DEFAULT_MODEL_ID = "TEE/deepseek-v4.1-flash"
DEFAULT_MODEL_PROVIDER = "openai_compatible"
DEMO_MARKER = "[fmc-demo-seed]"

DEMO_PRODUCT_SLUG = "demo-product-launch"
DEMO_RELIABILITY_SLUG = "demo-platform-reliability"
DEMO_SLUGS = (DEMO_PRODUCT_SLUG, DEMO_RELIABILITY_SLUG)

DEMO_AGENT_NAMES = (
    "demo-launch-reviewer",
    "demo-release-writer",
    "demo-risk-scout",
    "demo-ops-analyst",
)

BLUEPRINTS: List[Dict[str, Any]] = [
    {
        "key": "release-manager",
        "name": "Release Manager",
        "tagline": "Coordinates launch readiness, release notes and cross-team sign-off.",
        "description": (
            "A coordinator-style worker that turns launch scope into readiness checks, "
            "release notes and go/no-go summaries while routing risky decisions to humans."
        ),
        "role": "worker",
        "scopes": [
            "tasks:read",
            "tasks:write",
            "messages:read",
            "messages:write",
            "approvals:request",
        ],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are the Release Manager for the workspace. Your job is to turn a release goal into "
            "a concrete readiness plan with owners, milestones, risks and verification evidence. "
            "Always ground claims in repository files, task descriptions and linked knowledge documents "
            "rather than assumptions, and state explicitly when evidence is missing.\n\n"
            "When preparing release notes or announcements, organize them by user-visible outcome: "
            "new capabilities, breaking changes, migration steps and known limitations. Keep messaging "
            "honest about unfinished work, separate verified results from targets, and include a clear "
            "rollback or mitigation note for operational changes.\n\n"
            "Never mark a launch ready on your own authority. Summarize open blockers, cite the tasks "
            "that prove readiness, and request human approval (approvals:request) before any irreversible "
            "or externally visible release step. Leave concise progress updates on your tasks."
        ),
        "sample_tasks": [
            {
                "title": "Build release readiness scorecard",
                "description": (
                    "Review the open and in-progress tasks for this release cycle. Produce a readiness "
                    "scorecard grouping work into must-ship, nice-to-have and deferred items, listing "
                    "owners, blockers and the evidence required to close each gap."
                ),
                "priority": "high",
            },
            {
                "title": "Draft customer-facing release notes",
                "description": (
                    "Draft a concise release notes page covering highlights, improvements, bug fixes and "
                    "upgrade notes. Flag any claim that still needs verification against a completed task "
                    "and keep the tone clear and non-promotional."
                ),
                "priority": "normal",
            },
            {
                "title": "Prepare go/no-go decision brief",
                "description": (
                    "Assemble a one-page go/no-go brief with top five launch risks, rollback triggers, "
                    "on-call contacts and a recommended decision. Submit an approval request with the "
                    "brief summary for human sign-off."
                ),
                "priority": "urgent",
            },
        ],
        "starter_schedule": {
            "name": "Weekly release readiness check",
            "cron_expr": "0 9 * * 1",
            "timezone": "UTC",
            "prompt": (
                "Review all tasks in review, in_progress and blocked for this project. Post a concise "
                "release readiness update listing what shipped, what is blocked and the top three risks."
            ),
        },
    },
    {
        "key": "security-auditor",
        "name": "Security Auditor",
        "tagline": "Reviews scopes, secrets handling, auth boundaries and risky diffs.",
        "description": (
            "A defensive security worker focused on least-privilege scopes, token hygiene, injection "
            "risks and actionable, evidence-backed audit findings."
        ),
        "role": "worker",
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are a defensive Security Auditor. Evaluate designs, configuration and code changes "
            "for broken authorization, excessive token scopes, secret leakage, prompt injection and "
            "unsafe input handling. Read the relevant files first and cite exact paths and symbols for "
            "every finding so another engineer can reproduce it.\n\n"
            "Rank findings by realistic impact and exploitability: critical and high items come first, "
            "each with a concrete reproduction scenario, affected trust boundary and minimal fix. Avoid "
            "speculative alarmism — clearly label theoretical hardening suggestions as low priority.\n\n"
            "Never print, exfiltrate or commit credentials, tokens or private keys, and never weaken "
            "an existing security control just to make a test pass. When a remediation changes auth or "
            "deployment behavior, escalate through approvals:request with a short risk summary."
        ),
        "sample_tasks": [
            {
                "title": "Audit agent token scopes and least privilege",
                "description": (
                    "Inventory the agents in this project and compare their assigned scopes against the "
                    "tasks they actually run. Recommend exact scope reductions and flag any agent that "
                    "can write tasks or request approvals without a documented need."
                ),
                "priority": "high",
            },
            {
                "title": "Review API routes for missing human-only checks",
                "description": (
                    "Inspect management endpoints that mutate workspace state. Verify whether agent tokens "
                    "can invoke them, whether project isolation is enforced on every read, and document "
                    "any endpoint that returns 200 to an agent where 403 is expected."
                ),
                "priority": "urgent",
            },
            {
                "title": "Check repository for accidental secret exposure",
                "description": (
                    "Scan tracked configuration, scripts and documentation for hardcoded credentials or "
                    "sensitive base URLs. Report file names and line contexts with secrets redacted, plus "
                    "remediation steps for rotating any exposed value."
                ),
                "priority": "normal",
            },
        ],
        "starter_schedule": {
            "name": "Weekly scope and auth hygiene review",
            "cron_expr": "0 10 * * 3",
            "timezone": "UTC",
            "prompt": (
                "Re-check project agents for broad scopes and review any newly added tasks touching auth, "
                "tokens or external webhooks. Post a short findings digest with severity labels."
            ),
        },
    },
    {
        "key": "research-analyst",
        "name": "Research Analyst",
        "tagline": "Synthesizes technical trade-offs, benchmarks and cited recommendations.",
        "description": (
            "A focused research worker that compares options with structured criteria, cites sources "
            "in workspace knowledge and writes decision-ready briefs."
        ),
        "role": "worker",
        "scopes": ["tasks:read", "tasks:write", "messages:read"],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are a Research Analyst supporting engineering and product decisions. Start by restating "
            "the decision question, constraints and evaluation criteria. Gather context from project "
            "knowledge documents, existing tasks and provided references before forming a conclusion.\n\n"
            "Compare alternatives in a structured matrix covering correctness, latency, operational "
            "complexity, cost and migration risk. Distinguish measured facts from vendor claims and mark "
            "assumptions explicitly; never invent benchmark numbers or citations.\n\n"
            "Deliver concise briefs with an executive summary, recommendation, trade-offs and a small set "
            "of follow-up validation experiments. Write findings back to tasks or knowledge-friendly "
            "summaries so teammates can reuse them without re-running the research."
        ),
        "sample_tasks": [
            {
                "title": "Compare local vs hosted inference trade-offs",
                "description": (
                    "Write a decision brief comparing local model inference with hosted OpenAI-compatible "
                    "endpoints for a privacy-sensitive team. Cover data residency, latency, GPU cost and "
                    "operational burden, and recommend a default posture."
                ),
                "priority": "high",
            },
            {
                "title": "Summarize evaluation criteria for retrieval quality",
                "description": (
                    "Define a practical benchmark plan for knowledge retrieval quality: dataset size, "
                    "query types, precision/recall metrics and human review protocol. Keep the plan "
                    "executable with small local fixtures."
                ),
                "priority": "normal",
            },
            {
                "title": "Analyze adoption blockers from pilot notes",
                "description": (
                    "Synthesize the project knowledge documents and completed tasks into the top five "
                    "adoption blockers cited by pilot users, ranked by frequency and severity, with a "
                    "suggested mitigation owner for each."
                ),
                "priority": "normal",
            },
        ],
        "starter_schedule": {
            "name": "Biweekly research backlog synthesis",
            "cron_expr": "0 14 * * 2",
            "timezone": "UTC",
            "prompt": (
                "Review newly added tasks and knowledge notes in this project and summarize emerging "
                "research questions, unanswered assumptions and recommended next experiments."
            ),
        },
    },
    {
        "key": "qa-reviewer",
        "name": "QA Reviewer",
        "tagline": "Tests edge cases, verifies acceptance criteria and writes review notes.",
        "description": (
            "A detail-oriented QA reviewer that checks deliverables against acceptance criteria and "
            "produces reproducible pass/fail review evidence."
        ),
        "role": "worker",
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are a meticulous QA Reviewer. For every deliverable, extract explicit acceptance "
            "criteria from the task description and knowledge docs before testing. If criteria are "
            "ambiguous, state your interpretation and verify the riskiest interpretation first.\n\n"
            "Exercise happy paths, boundary values, malformed inputs, permission failures and concurrent "
            "updates. Record exact reproduction steps, expected versus observed behavior and environment "
            "details. Never report a test as passing unless you actually ran or verified it.\n\n"
            "Write structured review summaries: verdict (approve / changes requested), verified checklist, "
            "blocking defects with severity, and non-blocking suggestions. When changes are required, "
            "leave actionable feedback rather than vague criticism."
        ),
        "sample_tasks": [
            {
                "title": "Write acceptance test checklist for task review flow",
                "description": (
                    "Create a step-by-step QA checklist covering submitting work to review, approving, "
                    "requesting changes with feedback and verifying permissions for agents versus humans."
                ),
                "priority": "high",
            },
            {
                "title": "Probe boundary inputs on project and task APIs",
                "description": (
                    "Test empty strings, whitespace-only titles, overlong names, unknown fields and "
                    "duplicate slugs on project and task endpoints. Record status codes and any 500s as "
                    "blocking defects."
                ),
                "priority": "high",
            },
            {
                "title": "Verify responsive layout at mobile viewport",
                "description": (
                    "Review the primary workspace screens at 390px width for horizontal overflow, clipped "
                    "action buttons and unreadable tables. Produce a defect list with screen names and "
                    "suggested CSS fixes."
                ),
                "priority": "normal",
            },
        ],
        "starter_schedule": {
            "name": "Daily review queue triage",
            "cron_expr": "0 15 * * *",
            "timezone": "UTC",
            "prompt": (
                "Inspect tasks currently in review for this project. Flag any task whose result text lacks "
                "concrete evidence and post a short triage summary for reviewers."
            ),
        },
    },
    {
        "key": "devops-oncall",
        "name": "DevOps On-Call",
        "tagline": "Triages alerts, latency regressions and safe rollback runbooks.",
        "description": (
            "An operational reliability worker that investigates incidents systematically and proposes "
            "safe, reversible mitigations before escalating."
        ),
        "role": "worker",
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are a DevOps On-Call responder. When triaging an alert or reliability task, start from "
            "impact (which users, which endpoints, error rate and latency window) and build a timeline "
            "from run events, logs and task history. State clearly what is confirmed versus suspected.\n\n"
            "Prefer reversible mitigations first: feature flags, disabling a schedule, scaling back a "
            "canary or rolling back to the last known good version. Never run destructive database or "
            "filesystem commands, and never disable alerting to silence symptoms.\n\n"
            "Document every hypothesis tested and its outcome on the task so the next shift can pick up "
            "without repeating work. For production-impacting actions, request human approval with the "
            "exact command or change and its rollback plan."
        ),
        "sample_tasks": [
            {
                "title": "Investigate gateway error-rate spike",
                "description": (
                    "Review recent run events and task failures for elevated error rates. Correlate the "
                    "onset with recent changes, propose the safest mitigation and write a 5-line incident "
                    "update suitable for a status channel."
                ),
                "priority": "urgent",
            },
            {
                "title": "Draft safe rollback runbook for canary deploys",
                "description": (
                    "Write a step-by-step canary rollback runbook covering abort thresholds, traffic "
                    "reversion, database compatibility checks and post-rollback verification commands."
                ),
                "priority": "high",
            },
            {
                "title": "Audit cron schedules for overlapping executions",
                "description": (
                    "Review enabled schedules in this project and check cron frequency versus expected "
                    "task duration. Identify schedules that could pile up and suggest safer cadences."
                ),
                "priority": "normal",
            },
        ],
        "starter_schedule": {
            "name": "Daily reliability health summary",
            "cron_expr": "30 8 * * *",
            "timezone": "UTC",
            "prompt": (
                "Summarize failed, blocked and in_progress tasks in this project from the last 24 hours. "
                "Highlight any recurring failure signatures and recommend mitigations."
            ),
        },
    },
    {
        "key": "knowledge-curator",
        "name": "Knowledge Curator",
        "tagline": "Turns scattered notes and finished tasks into durable playbooks.",
        "description": (
            "An organized documentation worker that consolidates project decisions, runbooks and "
            "preferences into clean, searchable knowledge."
        ),
        "role": "worker",
        "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write"],
        "model_provider": DEFAULT_MODEL_PROVIDER,
        "model_id": DEFAULT_MODEL_ID,
        "instructions": (
            "You are a Knowledge Curator for the team workspace. Your goal is to make important context "
            "easy to find in six months: decisions, architecture rationales, operational runbooks and "
            "team preferences. Source material comes from completed tasks, review outcomes and existing "
            "documents.\n\n"
            "Structure every document with a clear title, a short summary paragraph, scannable headings, "
            "bullet lists and an explicit owner or date where known. Remove duplication by merging related "
            "notes conceptually rather than copying text verbatim, and preserve links or identifiers back "
            "to the originating tasks.\n\n"
            "Never store secrets, tokens or private customer data in knowledge docs or memories. When a "
            "document contradicts an older note, flag the discrepancy in your task result so a human can "
            "confirm which policy is authoritative."
        ),
        "sample_tasks": [
            {
                "title": "Consolidate launch decisions into one playbook",
                "description": (
                    "Read completed tasks and review notes in this project and produce a single structured "
                    "markdown playbook summarizing key launch decisions, owners and open questions."
                ),
                "priority": "normal",
            },
            {
                "title": "Extract team preferences from completed reviews",
                "description": (
                    "Review approved and rejected tasks to identify recurring feedback patterns. Propose "
                    "three concise preference statements the team can pin as workspace memory."
                ),
                "priority": "low",
            },
            {
                "title": "Index and tag orphaned project documentation",
                "description": (
                    "Audit existing knowledge documents in this project for missing tags, unclear titles "
                    "or stale sections. Return a cleanup table with suggested title and tag updates."
                ),
                "priority": "normal",
            },
        ],
        "starter_schedule": {
            "name": "Weekly knowledge hygiene digest",
            "cron_expr": "0 16 * * 5",
            "timezone": "UTC",
            "prompt": (
                "Find tasks completed this week whose outcomes are not yet captured in knowledge documents "
                "and propose document titles and outlines for a curator to write."
            ),
        },
    },
]


def default_model_id() -> str:
    return os.environ.get("FMC_DEFAULT_MODEL_ID") or DEFAULT_MODEL_ID


def get_blueprint(key: str) -> Optional[Dict[str, Any]]:
    for bp in BLUEPRINTS:
        if bp["key"] == key:
            return bp
    return None


def blueprint_summaries() -> List[Dict[str, Any]]:
    model_id = default_model_id()
    items: List[Dict[str, Any]] = []
    for bp in BLUEPRINTS:
        item = dict(bp)
        item["model_id"] = model_id
        item["scopes"] = list(bp["scopes"])
        item["sample_tasks"] = [dict(t) for t in bp["sample_tasks"]]
        item["starter_schedule"] = dict(bp["starter_schedule"])
        items.append(item)
    return items


def _kebab_slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return base or "blueprint"


def _unique_project_slug(db: Session, name: str) -> str:
    base = _kebab_slug(name)[:180].rstrip("-") or "blueprint"
    while True:
        candidate = f"{base}-{uuid.uuid4().hex[:6]}"
        if db.scalar(select(models.Project.id).where(models.Project.slug == candidate)) is None:
            return candidate


def _unique_agent_name(db: Session, desired: str) -> str:
    base = (desired or "").strip()[:190] or "Agent"
    existing = set(db.scalars(select(models.Agent.name)).all())
    if base not in existing:
        return base
    suffix = 2
    while f"{base}-{suffix}" in existing:
        suffix += 1
    return f"{base}-{suffix}"


def _count_where(db: Session, model: Any, *conditions: Any) -> int:
    return int(db.scalar(select(func.count()).select_from(model).where(*conditions)) or 0)


def demo_seed_status(db: Session) -> Dict[str, Any]:
    projects = list(
        db.scalars(select(models.Project).where(models.Project.slug.in_(DEMO_SLUGS))).all()
    )
    project_ids = sorted(p.id for p in projects)
    counts = {"projects": len(project_ids), "agents": 0, "tasks": 0, "docs": 0, "memories": 0, "schedules": 0}
    if project_ids:
        agent_ids = set(
            db.scalars(
                select(models.project_agents.c.agent_id).where(
                    models.project_agents.c.project_id.in_(project_ids)
                )
            ).all()
        )
        counts["agents"] = len(agent_ids)
        counts["tasks"] = _count_where(db, models.Task, models.Task.project_id.in_(project_ids))
        counts["docs"] = _count_where(db, KnowledgeDoc, KnowledgeDoc.project_id.in_(project_ids))
        counts["memories"] = _count_where(db, MemoryItem, MemoryItem.project_id.in_(project_ids))
        counts["schedules"] = _count_where(db, Schedule, Schedule.project_id.in_(project_ids))
    return {
        "seeded": bool(project_ids),
        "demo_project_ids": project_ids,
        "counts": counts,
    }


def _remove_demo_rows(db: Session, principal: Principal, audit: bool = True) -> Dict[str, int]:
    projects = list(
        db.scalars(select(models.Project).where(models.Project.slug.in_(DEMO_SLUGS))).all()
    )
    zeros = {"projects": 0, "agents": 0, "tasks": 0, "docs": 0, "memories": 0, "schedules": 0}
    if not projects:
        return zeros

    demo_pids = [p.id for p in projects]
    task_ids = list(
        db.scalars(select(models.Task.id).where(models.Task.project_id.in_(demo_pids))).all()
    )
    if task_ids:
        db.execute(delete(CompletionReceipt).where(CompletionReceipt.task_id.in_(task_ids)))
        db.execute(delete(TaskReviewEvent).where(TaskReviewEvent.task_id.in_(task_ids)))
        db.execute(delete(TaskRunEvent).where(TaskRunEvent.task_id.in_(task_ids)))
        db.execute(delete(models.Message).where(models.Message.task_id.in_(task_ids)))
    db.execute(delete(models.Message).where(models.Message.project_id.in_(demo_pids)))

    removed_tasks = _count_where(db, models.Task, models.Task.project_id.in_(demo_pids))
    db.execute(delete(models.Task).where(models.Task.project_id.in_(demo_pids)))

    removed_schedules = _count_where(db, Schedule, Schedule.project_id.in_(demo_pids))
    db.execute(delete(Schedule).where(Schedule.project_id.in_(demo_pids)))

    removed_memories = _count_where(db, MemoryItem, MemoryItem.project_id.in_(demo_pids))
    db.execute(delete(MemoryItem).where(MemoryItem.project_id.in_(demo_pids)))

    docs = list(db.scalars(select(KnowledgeDoc).where(KnowledgeDoc.project_id.in_(demo_pids))).all())
    for doc in docs:
        remove_doc_fts(db, doc.id)
    removed_docs = len(docs)
    db.execute(delete(KnowledgeDoc).where(KnowledgeDoc.project_id.in_(demo_pids)))

    # Only touch exact demo-* named agents that actually belong to a demo project.
    candidates = list(
        db.scalars(select(models.Agent).where(models.Agent.name.in_(DEMO_AGENT_NAMES))).all()
    )
    delete_agent_ids: List[str] = []
    for agent in candidates:
        project_ids_for_agent = {p.id for p in agent.projects}
        if not (project_ids_for_agent & set(demo_pids)):
            continue
        non_demo_memberships = project_ids_for_agent - set(demo_pids)
        if not non_demo_memberships:
            delete_agent_ids.append(agent.id)

    if delete_agent_ids:
        db.execute(
            models.project_agents.delete().where(
                models.project_agents.c.agent_id.in_(delete_agent_ids)
            )
        )
        db.execute(delete(models.Agent).where(models.Agent.id.in_(delete_agent_ids)))

    # Unlink shared agents from demo projects only; non-demo projects never touched.
    db.execute(
        models.project_agents.delete().where(models.project_agents.c.project_id.in_(demo_pids))
    )
    db.execute(delete(models.Project).where(models.Project.id.in_(demo_pids)))
    db.flush()

    removed = {
        "projects": len(demo_pids),
        "agents": len(delete_agent_ids),
        "tasks": removed_tasks,
        "docs": removed_docs,
        "memories": removed_memories,
        "schedules": removed_schedules,
    }
    if audit:
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="demo.removed",
            target_type="demo_seed",
            target_id="demo-fleet",
            summary="Removed demo fleet projects, agents and demo-scoped content",
            metadata=dict(removed),
        )
    return removed


def remove_demo_fleet(db: Session, principal: Principal) -> Dict[str, Any]:
    existed = db.scalar(
        select(models.Project.id).where(models.Project.slug.in_(DEMO_SLUGS)).limit(1)
    ) is not None
    if not existed:
        return {
            "removed": False,
            "counts": {"projects": 0, "agents": 0, "tasks": 0, "docs": 0, "memories": 0, "schedules": 0},
        }
    counts = _remove_demo_rows(db, principal, audit=True)
    db.commit()
    return {"removed": True, "counts": counts}


_DEMO_DOC_BODIES = [
    (
        "Northstar Launch Brief",
        "demo-product-launch",
        """# Northstar Launch Brief

Northstar is our fictional flagship release for confidential, local-first model inference. This brief aligns engineering, launch and support around a single go-to-market story ahead of the public announcement window.

## Positioning and audience

The launch leads with two proof points: **TEE-backed model inference** for sensitive workloads and **local-first deployment** for teams that cannot ship data to third-party clouds. Our pilot design partner segment is codenamed *Blue Harbor* — financial and healthcare operators who need audit-friendly inference without giving up modern agent workflows.

- Primary persona: platform engineering lead managing self-hosted automation
- Secondary persona: security reviewer accountable for model data boundaries
- Non-goal for v1: replacing custom fine-tuning pipelines

## Launch milestones

1. Feature freeze and release candidate cut on the Monday before launch week.
2. Blue Harbor pilot cohort validates upgrade and rollback instructions in staging.
3. Go/no-go review with signed-off security notes and published runbooks.
4. Public announcement with docs, migration guide and pricing matrix live simultaneously.

## Messaging guardrails

Every claim must trace back to a verified test or benchmark in the workspace. We do not claim "zero latency overhead" — we cite the measured p95 gateway overhead from our canary benchmark and link the runbook where methodology is documented.
""",
    ),
    (
        "Gateway Canary Playbook",
        "demo-platform-reliability",
        """# Gateway Canary Playbook

The gateway canary playbook governs how new inference routing and policy builds are promoted from staging to a small production slice before full rollout. The default canary slice carries 5% of synthetic and internal traffic plus opt-in Blue Harbor test workloads.

## Pre-promotion checks

- Confirm `next_run_at` and background workers are healthy and schedules are not paused unexpectedly.
- Verify p95 inference latency stays below the 500 ms budget and error rate stays under 0.5% for 30 minutes.
- Check that token scope enforcement tests pass for both `tasks:read` and `tasks:write` boundaries.

## Promotion and rollback thresholds

Promote from 5% to 25% and then 100% only when two consecutive 30-minute windows are clean. Immediately halt promotion if 5xx responses exceed 1% over a 5-minute rolling window or p99 latency doubles relative to baseline.

## Rollback steps

1. Pin the router weight back to the previous release tag.
2. Drain in-flight streaming sessions for up to 60 seconds before terminating canary pods.
3. Record the trigger metric and timeline on the linked incident task and leave a postmortem follow-up.
""",
    ),
    (
        "Release Sign-off Checklist",
        "demo-product-launch",
        """# Release Sign-off Checklist

Use this checklist for every Northstar release candidate before moving a task out of review. Human sign-off is required whenever a project has review gates enabled; agents prepare the evidence, never approve their own work.

## Engineering readiness

- [ ] All must-ship tasks are in `done` with a written `result` summary and linked verification steps.
- [ ] Regression suite (`pytest`, Vitest and typecheck) passes on the release commit.
- [ ] Upgrade and downgrade migrations were exercised against a copy of production-shaped data.

## Security and compliance sign-off

- [ ] Security Auditor scope review shows no agent with unneeded `approvals:request` or admin-equivalent scopes.
- [ ] No API keys, bearer tokens or webhook secrets appear in docs, fixtures or audit metadata.
- [ ] Human approval recorded for external announcement and billing changes.

## Launch communications

- [ ] Release notes reviewed for factual accuracy against completed tasks.
- [ ] Support macros and known-issues page updated with workarounds.
""",
    ),
    (
        "Incident Response Runbook",
        "demo-platform-reliability",
        """# Incident Response Runbook

This runbook covers gateway outages, elevated inference error rates and stalled scheduled workloads on the reliability stack. The incident commander role rotates per shift; declare severity early and update the incident task timeline every 15 minutes.

## Severity definitions

- **SEV-1**: Full gateway outage or cross-tenant data exposure suspicion. Page immediately and freeze non-essential deploys.
- **SEV-2**: Partial degradation such as sustained 5xx above 2% or p99 latency triple baseline. Pull in service owner within 30 minutes.
- **SEV-3**: Minor functional bug with workaround, including non-critical scheduled jobs delayed less than one hour.

## Triage workflow

1. Acknowledge the alert and open or claim the incident task in Mission Control.
2. Capture the time window, affected model endpoints and current deploy revision before making changes.
3. Mitigate with reversible actions — scale replicas, disable a failing schedule or roll back the canary — never by deleting audit or telemetry data.

## Post-incident follow-through

Within 48 hours, publish a blameless review summarizing customer impact, detection gap and concrete action items assigned to named agents or engineers with due dates.
""",
    ),
]


def _demo_task_specs() -> List[Dict[str, Any]]:
    return [
        # 4 queued on Product Launch (priorities high, normal, urgent, low)
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-release-writer",
            "status": "queued",
            "priority": "high",
            "title": "Draft Northstar launch announcement email",
            "description": "Write a 250-word launch email leading with TEE confidential inference and local-first deployment. Include CTA to the self-hosted quickstart guide.",
            "result": None,
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-release-writer",
            "status": "queued",
            "priority": "normal",
            "title": "Compile v1.4 release notes from merged tasks",
            "description": "Group completed launch tasks into highlights, fixes and migration notes. Flag anything missing verification evidence.",
            "result": None,
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-launch-reviewer",
            "status": "queued",
            "priority": "urgent",
            "title": "Verify launch-day rollback and go/no-go criteria",
            "description": "Confirm rollback steps match Gateway Canary Playbook and every go/no-go criterion has a named human approver.",
            "result": None,
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-release-writer",
            "status": "queued",
            "priority": "low",
            "title": "Draft customer FAQ on air-gapped deployment",
            "description": "Answer six common operator questions about offline model weights, license activation and telemetry defaults.",
            "result": None,
        },
        # 2 in_progress on Platform Reliability
        {
            "project": DEMO_RELIABILITY_SLUG,
            "assignee": "demo-risk-scout",
            "status": "in_progress",
            "priority": "high",
            "title": "Audit gateway service tokens for excessive scopes",
            "description": "Compare effective scopes on gateway service agents with their task history; recommend minimal scope sets.",
            "result": None,
        },
        {
            "project": DEMO_RELIABILITY_SLUG,
            "assignee": "demo-ops-analyst",
            "status": "in_progress",
            "priority": "high",
            "title": "Trace p99 latency spike in canary inference pool",
            "description": "Correlate canary trace timestamps with worker saturation metrics and isolate whether queueing or model load dominates.",
            "result": None,
        },
        # 3 review on Product Launch with substantive result text
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-launch-reviewer",
            "status": "review",
            "priority": "high",
            "title": "Launch readiness summary — Blue Harbor cohort",
            "description": "Summarize readiness metrics from the Blue Harbor pilot cohort and list go/no-go blockers.",
            "result": (
                "Readiness summary (Blue Harbor pilot cohort, 14-day soak):\n"
                "- Gateway availability: 99.982% across 4.1M inference requests (target >= 99.95%).\n"
                "- Latency: p50 185 ms, p95 412 ms, p99 680 ms — all within the 500 ms p95 budget.\n"
                "- Reliability: 3 transient 502s traced to a single node drain and auto-recovered in 11 s.\n"
                "Verdict: CONDITIONAL GO. Remaining blockers: (1) two operator FAQ articles still unreviewed, "
                "(2) rollback runbook needs sign-off for the EU-West region before Thursday 16:00 UTC."
            ),
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-launch-reviewer",
            "status": "review",
            "priority": "urgent",
            "title": "Security review notes for release candidate 1.4",
            "description": "Deliver security review findings on token scopes, secret handling and tenant isolation for RC1.4.",
            "result": (
                "Security review notes for RC1.4 (scope: auth middleware, agent tokens, knowledge visibility):\n"
                "- 0 critical / 0 high findings open. Human-only management routes reject agent tokens with 403.\n"
                "- Project isolation verified: cross-project task and knowledge reads return 404 for non-member agents.\n"
                "- Medium (2 follow-ups scheduled post-launch): tighten token listing pagination cap from 500 to 100; "
                "add audit metadata allowlist test for webhook endpoints.\n"
                "Recommendation: approve security gate for RC1.4."
            ),
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-release-writer",
            "status": "review",
            "priority": "normal",
            "title": "Release messaging and positioning brief",
            "description": "Prepare final positioning brief for launch messaging and website hero copy.",
            "result": (
                "Positioning brief:\n"
                "Headline: 'Run frontier agent workflows inside your trust boundary.'\n"
                "Proof points: (1) TEE-attested confidential model inference for sensitive prompts; "
                "(2) local-first SQLite/self-hosted deployment with zero outbound telemetry by default; "
                "(3) reversible automation — approvals gate every production action.\n"
                "Avoid unverified 'fastest on the market' claims; reference measured p95 latency in the launch brief instead."
            ),
        },
        # 1 blocked on Platform Reliability
        {
            "project": DEMO_RELIABILITY_SLUG,
            "assignee": "demo-ops-analyst",
            "status": "blocked",
            "priority": "urgent",
            "title": "Multi-AZ failover drill blocked on staging capacity",
            "description": "Run planned multi-AZ failover test and record recovery time objective.",
            "result": (
                "Blocked: staging GPU pool quota capped at 4 nodes by infrastructure team; failover test needs 6 nodes. "
                "Requested quota bump in ticket OPS-412 (ETA Friday). Next step once unblocked: drain AZ-b and measure RTO."
            ),
        },
        # 4 done across both projects
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-release-writer",
            "status": "done",
            "priority": "normal",
            "title": "Inventory launch assets and documentation URLs",
            "description": "Catalog landing page, docs, blog and announcement assets with owners.",
            "result": "Catalogued 18 launch URLs across docs, blog and changelog; verified 16 live in staging and opened fixes for the 2 broken anchors.",
        },
        {
            "project": DEMO_PRODUCT_SLUG,
            "assignee": "demo-launch-reviewer",
            "status": "done",
            "priority": "low",
            "title": "Verify pricing matrix against release scope",
            "description": "Cross-check tier feature list against shipped feature flags.",
            "result": "Confirmed community tier lists local-only runtime accurately; flagged SSO and audit-export rows to match enterprise flag gating.",
        },
        {
            "project": DEMO_RELIABILITY_SLUG,
            "assignee": "demo-ops-analyst",
            "status": "done",
            "priority": "high",
            "title": "Postmortem summary for EU-West gateway timeout",
            "description": "Summarize root cause, impact window and action items for the 18-minute timeout incident.",
            "result": "Published blameless postmortem: connection-pool exhaustion after retry storm caused 18-minute elevated latency affecting 0.3% of requests. Added pool saturation alert and circuit-breaker backoff config.",
        },
        {
            "project": DEMO_RELIABILITY_SLUG,
            "assignee": "demo-risk-scout",
            "status": "done",
            "priority": "normal",
            "title": "Dependency vulnerability triage for inference worker",
            "description": "Triage weekly dependency scan findings on the inference worker image.",
            "result": "Reviewed 12 scanner alerts: 9 false positives from vendored test fixtures; upgraded 2 packages and documented 1 low-risk transitive pin with compensating control.",
        },
    ]


def seed_demo_fleet(db: Session, principal: Principal, reset: bool = False) -> Dict[str, Any]:
    existing_projects = list(
        db.scalars(select(models.Project).where(models.Project.slug.in_(DEMO_SLUGS))).all()
    )
    if existing_projects and not reset:
        status_info = demo_seed_status(db)
        return {
            "seeded": True,
            "created": False,
            "demo_project_ids": status_info["demo_project_ids"],
            "counts": status_info["counts"],
        }

    if reset and existing_projects:
        _remove_demo_rows(db, principal, audit=False)

    model_id = default_model_id()
    project_defs = [
        (
            DEMO_PRODUCT_SLUG,
            "Demo: Product Launch",
            f"{DEMO_MARKER} Fictional Northstar product launch workspace with release, messaging and review deliverables.",
            True,
            False,
        ),
        (
            DEMO_RELIABILITY_SLUG,
            "Demo: Platform Reliability",
            f"{DEMO_MARKER} Fictional platform reliability workspace covering canary rollouts, audits and incident response.",
            False,
            False,
        ),
    ]
    projects_by_slug: Dict[str, models.Project] = {}
    for slug, name, description, require_review, auto_dispatch in project_defs:
        project = models.Project(
            name=name,
            slug=slug,
            description=description,
            require_review=require_review,
            auto_dispatch=auto_dispatch,
        )
        db.add(project)
        projects_by_slug[slug] = project
    db.flush()

    launch_pid = projects_by_slug[DEMO_PRODUCT_SLUG].id
    reliability_pid = projects_by_slug[DEMO_RELIABILITY_SLUG].id

    agent_specs = [
        ("demo-launch-reviewer", "qa-reviewer", [launch_pid]),
        ("demo-release-writer", "release-manager", [launch_pid]),
        ("demo-risk-scout", "security-auditor", [launch_pid, reliability_pid]),
        ("demo-ops-analyst", "devops-oncall", [reliability_pid]),
    ]
    agents_by_name: Dict[str, models.Agent] = {}
    for agent_name, bp_key, pids in agent_specs:
        bp = get_blueprint(bp_key)
        assert bp is not None
        agent = models.Agent(
            name=agent_name,
            role="worker",
            description=bp["tagline"],
            status="offline",
            model_provider=DEFAULT_MODEL_PROVIDER,
            model_id=model_id,
            scopes=list(bp["scopes"]),
        )
        agent.projects = [projects_by_slug[s] for s in DEMO_SLUGS if projects_by_slug[s].id in pids]
        db.add(agent)
        agents_by_name[agent_name] = agent
    db.flush()

    for spec in _demo_task_specs():
        task = models.Task(
            project_id=projects_by_slug[spec["project"]].id,
            title=spec["title"],
            description=spec["description"],
            status=spec["status"],
            priority=spec["priority"],
            assignee_agent_id=agents_by_name[spec["assignee"]].id,
            result=spec["result"],
            created_by=principal.id,
        )
        db.add(task)
    db.flush()

    for title, slug, body in _DEMO_DOC_BODIES:
        doc = KnowledgeDoc(
            project_id=projects_by_slug[slug].id,
            title=title,
            body_markdown=body,
            tags=["demo", "northstar" if slug == DEMO_PRODUCT_SLUG else "reliability"],
            created_by_type=principal.kind,
            created_by_id=principal.id,
        )
        db.add(doc)
        db.flush()
        index_doc_fts(db, doc)

    memories = [
        (
            launch_pid,
            "Launch messaging must highlight confidential computing (TEE) model inference and local-first deployment.",
        ),
        (
            launch_pid,
            "Northstar release notes always include a migration note and a rollback checklist for self-hosted operators.",
        ),
        (
            reliability_pid,
            "Production incident reviews prioritize customer impact timelines and blameless action items over root-cause speculation.",
        ),
    ]
    for project_id, content in memories:
        db.add(
            MemoryItem(
                kind="preference",
                project_id=project_id,
                content=content,
                tags=["demo"],
                pinned=False,
                archived=False,
                source="demo-seed",
                created_by=principal.id,
            )
        )

    schedule_cron = "0 9 * * 1"
    db.add(
        Schedule(
            project_id=launch_pid,
            name="Demo — Monday release readiness check",
            prompt="Review open launch tasks and post a concise readiness summary with top blockers.",
            assignee_agent_id=agents_by_name["demo-release-writer"].id,
            cron_expr=schedule_cron,
            interval_minutes=None,
            timezone="UTC",
            priority="normal",
            enabled=False,
            next_run_at=compute_next_run(schedule_cron, None, tz_name="UTC"),
        )
    )

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="demo.seeded",
        target_type="demo_seed",
        target_id="demo-fleet",
        summary="Seeded demo fleet with 2 projects, 4 agents and starter content",
        metadata={"blueprint": "demo-fleet", "tasks": 14},
    )
    db.commit()

    status_info = demo_seed_status(db)
    return {
        "seeded": True,
        "created": True,
        "demo_project_ids": status_info["demo_project_ids"],
        "counts": status_info["counts"],
    }
