"""Wave-2 runtime hook foundation tests: priority ordering, auto-claim, progress callback."""

from __future__ import annotations

import threading

from typing import Any, cast
from fmc_agent.client import ApiError
from fmc_agent.handlers import BaseHandler
from fmc_agent.config import load_agent_config
from fmc_agent.handlers import HandlerResult
from fmc_agent.runtime import AgentRuntime


def test_new_config_fields_parse_from_env():
    cfg = load_agent_config(path=None, env={
        'FMC_HANDLER_TYPE': 'cli', 'FMC_AUTO_CLAIM_UNASSIGNED': 'true',
        'FMC_CLI_TOOL': 'codex', 'FMC_CLI_WORKSPACE_ROOT': '/tmp',
        'FMC_CLI_TIMEOUT': '120', 'FMC_MODEL_INPUT_PRICE_PER_M': '2.5', 'FMC_MODEL_OUTPUT_PRICE_PER_M': '10',
    }, overrides={'token': 't', 'agent_id': 'a1'})
    assert cfg.handler.type == 'cli'
    assert cfg.auto_claim_unassigned is True
    assert cfg.cli_tool == 'codex' and cfg.cli_workspace_root == '/tmp' and cfg.cli_timeout_seconds == 120.0
    assert cfg.model.input_price_per_m == 2.5 and cfg.model.output_price_per_m == 10.0


def test_runtime_auto_claim_and_priority_and_progress(tmp_path):
    cfg = load_agent_config(path=None, env={'FMC_HANDLER_TYPE': 'echo', 'FMC_AUTO_CLAIM_UNASSIGNED': 'true'},
                            overrides={'token': 'fmc_live_testtoken_0123456789abcdef', 'agent_id': 'agent-1', 'api_url': 'http://x'})

    class FakeClient:
        def __init__(self):
            self.events = []
            self.updates = []
            self.claims = 0

        def get_me(self):
            return {'id': 'agent-1', 'role': 'worker', 'scopes': ['tasks:read', 'tasks:write'], 'project_ids': ['p1']}

        def list_tasks(self, params):
            if params.get('assignee_agent_id') == 'agent-1':
                return [{'id': 't-low', 'title': 'Low task', 'description': '', 'status': 'queued',
                         'assignee_agent_id': 'agent-1', 'priority': 'low', 'project_id': 'p1', 'created_at': '2026-01-01T00:00:00Z'}]
            return []

        def claim_next_task(self, project_id=None):
            self.claims += 1
            if self.claims == 1:
                return {'id': 't-auto', 'title': 'Auto task', 'description': '', 'status': 'in_progress',
                        'assignee_agent_id': 'agent-1', 'priority': 'normal', 'project_id': 'p1'}
            return None

        def update_task(self, task_id, payload):
            self.updates.append((task_id, dict(payload)))
            return {'id': task_id, **payload}

        def post_task_message(self, task_id, body):
            return {"ok": True}

        def post_usage(self, payload):
            return {"ok": True}

        def post_run_event(self, task_id, payload):
            self.events.append((task_id, payload))
            return {'ok': True}

    rt = AgentRuntime(cfg)
    fc = FakeClient()
    rt.client = cast(Any, fc)

    class ProgressHandler:
        def __init__(self):
            self.cb = None
            self.seen_lines = []

        def set_progress_callback(self, cb):
            self.cb = cb

        def handle_task(self, task, config):
            if self.cb:
                self.cb('line from tool output')
            return HandlerResult(text='done', usage={})

    ph = ProgressHandler()
    rt.handler = cast(BaseHandler, ph)

    handled, _ = rt.poll_tasks()
    # Assigned low task handled + auto-claimed normal task handled
    assert handled == 2
    assert fc.claims == 2
    updated_ids = [u[0] for u in fc.updates]
    assert 't-low' in updated_ids and 't-auto' in updated_ids
    # Progress callback fired output run events and cleared afterward
    out_events = [e for e in fc.events if e[1]['event_type'] == 'output' and 'line from tool output' in e[1]['body']]
    assert len(out_events) >= 1
    assert ph.cb is None
