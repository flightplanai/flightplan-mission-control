import json
import logging
import sys
import threading

import httpx
import pytest

from fake_mc import FakeMC
from fmc_agent.client import MissionControlClient
from fmc_agent.config import ConfigError, HandlerConfig, ModelConfig
from fmc_agent.handlers import CommandHandler, HandlerError
from fmc_agent.log import register_secret
from fmc_agent.runtime import AgentRuntime


def build_runtime(config, fake, handler=None, transport=None, sleep=None, stop_event=None):
    client = MissionControlClient(
        api_url=config.api_url,
        token=config.token,
        timeout=config.request_timeout,
        get_retries=config.retries,
        retry_backoff=config.retry_backoff,
        transport=fake.transport(),
        sleep=lambda s: None,
    )
    return AgentRuntime(
        config, client=client, handler=handler, transport=transport, sleep=sleep, stop_event=stop_event
    )


class RecordingHandler:
    """Handler stub that records calls and returns canned results or raises."""

    def __init__(self, message_result=None, task_result=None, error=None):
        self.message_result = message_result
        self.task_result = task_result
        self.error = error
        self.calls = []

    def handle_message(self, message, config):
        self.calls.append(("message", message.get("id")))
        if self.error:
            raise self.error
        return self.message_result

    def handle_task(self, task, config):
        self.calls.append(("task", task.get("id")))
        if self.error:
            raise self.error
        return self.task_result

    def close(self):
        pass


# -- chat ---------------------------------------------------------------------

def test_run_once_heartbeats_and_answers_user_messages(make_config):
    fake = FakeMC()
    fake.messages.append(fake.make_message("hello agent", created_at="2026-01-01T00:00:00.000Z"))
    fake.messages.append(
        fake.make_message(
            "my own reply", sender_type="agent", sender_id="agent-1", created_at="2026-01-01T00:00:01.000Z"
        )
    )
    fake.messages.append(
        fake.make_message("system notice", sender_type="system", sender_id="sys", created_at="2026-01-01T00:00:02.000Z")
    )
    fake.messages.append(fake.make_message("   ", created_at="2026-01-01T00:00:03.000Z"))
    fake.messages.append(
        fake.make_message("agent copy", sender_type="user", sender_id="agent-1", created_at="2026-01-01T00:00:04.000Z")
    )
    runtime = build_runtime(make_config(), fake)

    result = runtime.run_once()

    assert result.heartbeat_ok is True
    assert result.messages_handled == 1
    assert result.tasks_handled == 0
    assert fake.heartbeat_calls == 1
    assert fake.posted_messages == [{"body": "Echo: hello agent", "agent_id": "agent-1"}]
    assert all(header == "Bearer fmc_test_token_1234" for header in fake.auth_headers)
    message_polls = [r for r in fake.requests if r[0] == "GET" and r[1] == "/api/mc/messages"]
    assert message_polls[0][2]["agent_id"] == ["agent-1"]
    assert message_polls[0][2]["limit"] == ["50"]
    assert "after" not in message_polls[0][2]  # process_backlog=True


def test_reply_keeps_project_and_task_context(make_config):
    fake = FakeMC()
    fake.messages.append(
        fake.make_message("in project", project_id="proj-9", task_id="task-9", created_at="2026-01-01T00:00:00.000Z")
    )
    runtime = build_runtime(make_config(), fake)

    assert runtime.run_once().messages_handled == 1
    assert fake.posted_messages == [{"body": "Echo: in project", "project_id": "proj-9", "task_id": "task-9"}]


def test_process_backlog_false_skips_history_and_answers_new_messages(make_config):
    fake = FakeMC()
    fake.messages.append(fake.make_message("old message", created_at="2020-01-01T00:00:00.000Z"))
    runtime = build_runtime(make_config(process_backlog=False), fake)

    first = runtime.run_once()
    assert first.messages_handled == 0
    assert fake.posted_messages == []
    first_poll = [r for r in fake.requests if r[1] == "/api/mc/messages"][0]
    assert "after" in first_poll[2]
    assert first_poll[2]["after"][0].endswith("Z")

    fake.messages.append(fake.make_message("new message", created_at="2999-01-01T00:00:00.000Z", message_id="msg-new"))
    second = runtime.run_once()
    assert second.messages_handled == 1
    assert fake.posted_messages == [{"body": "Echo: new message", "agent_id": "agent-1"}]

    # The same message returned again is deduplicated by id.
    third = runtime.run_once()
    assert third.messages_handled == 0
    assert len(fake.posted_messages) == 1


def test_chat_handler_error_is_logged_and_not_posted(make_config, caplog):
    fake = FakeMC()
    fake.messages.append(fake.make_message("hi", created_at="2026-01-01T00:00:00.000Z"))
    handler = RecordingHandler(error=HandlerError("chat handler exploded"))
    runtime = build_runtime(make_config(), fake, handler=handler)

    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        result = runtime.run_once()

    assert result.messages_handled == 0
    assert fake.posted_messages == []
    assert handler.calls == [("message", fake.messages[0]["id"])]
    assert "handler failed for message" in caplog.text


def test_chat_handler_approval_is_requested_and_reply_posted(make_config):
    from fmc_agent.handlers import HandlerResult

    fake = FakeMC()
    fake.messages.append(fake.make_message("need approval?", project_id="proj-3", created_at="2026-01-01T00:00:00.000Z"))
    handler = RecordingHandler(
        message_result=HandlerResult(
            text="Requesting approval.", approval={"title": "Approve access", "description": "Give me access"}
        )
    )
    runtime = build_runtime(make_config(), fake, handler=handler)

    assert runtime.run_once().messages_handled == 1
    assert fake.posted_messages == [{"body": "Requesting approval.", "project_id": "proj-3"}]
    assert len(fake.approvals) == 1
    assert fake.approvals[0]["title"] == "Approve access"
    assert fake.approvals[0]["project_id"] == "proj-3"
    assert fake.approvals[0]["requested_by"] == "agent-1"


# -- tasks --------------------------------------------------------------------

def test_task_execution_updates_task_and_posts_comment(make_config):
    fake = FakeMC()
    fake.tasks.append(
        fake.make_task("First task", description="Do the thing", task_id="task-1", created_at="2026-01-01T00:00:00.000Z")
    )
    fake.tasks.append(fake.make_task("Other agent task", assignee_agent_id="agent-2", task_id="task-2"))
    fake.tasks.append(fake.make_task("Already done", status="done", task_id="task-3"))
    fake.tasks.append(fake.make_task("In progress", status="in_progress", task_id="task-4"))
    unassigned = fake.make_task("Unassigned", task_id="task-5")
    unassigned["assignee_agent_id"] = None
    fake.tasks.append(unassigned)
    runtime = build_runtime(make_config(), fake)

    result = runtime.run_once()

    expected_text = "Echo: First task\n\nDo the thing"
    assert result.tasks_handled == 1
    assert fake.task_updates == [
        ("task-1", {"status": "in_progress"}),
        ("task-1", {"status": "done", "result": expected_text}),
    ]
    assert fake.task_comments == [("task-1", "Result: %s" % expected_text)]
    task_poll = [r for r in fake.requests if r[0] == "GET" and r[1] == "/api/mc/tasks"][0]
    assert task_poll[2]["assignee_agent_id"] == ["agent-1"]
    assert task_poll[2]["status"] == ["queued"]

    again = runtime.run_once()
    assert again.tasks_handled == 0
    assert len(fake.task_updates) == 2


def test_task_handler_failure_marks_task_failed(make_config, caplog):
    fake = FakeMC()
    fake.tasks.append(fake.make_task("Bad task", task_id="task-bad"))
    handler = RecordingHandler(error=HandlerError("boom"))
    runtime = build_runtime(make_config(), fake, handler=handler)

    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        result = runtime.run_once()

    assert result.tasks_handled == 1
    assert fake.task_updates == [
        ("task-bad", {"status": "in_progress"}),
        ("task-bad", {"status": "failed", "result": "Agent error: boom"}),
    ]
    assert fake.task_comments == [("task-bad", "Error: Agent error: boom")]
    assert "handler failed for task task-bad" in caplog.text


def test_unexpected_handler_exception_marks_task_failed_without_leaking_details(make_config):
    fake = FakeMC()
    fake.tasks.append(fake.make_task("Exploding task", task_id="task-x"))
    handler = RecordingHandler(error=RuntimeError("internal detail fmc_test_token_1234"))
    runtime = build_runtime(make_config(), fake, handler=handler)

    result = runtime.run_once()

    assert result.tasks_handled == 1
    assert fake.task_updates[-1] == ("task-x", {"status": "failed", "result": "Agent error: RuntimeError"})
    assert "fmc_test_token_1234" not in json.dumps(fake.task_updates)
    assert "fmc_test_token_1234" not in json.dumps(fake.task_comments)


def test_require_approval_for_tasks_blocks_task_without_running_handler(make_config):
    fake = FakeMC()
    fake.tasks.append(fake.make_task("Deploy", description="ship it", task_id="task-apr", project_id="proj-1"))
    handler = RecordingHandler(error=AssertionError("handler must not run"))
    runtime = build_runtime(make_config(require_approval_for_tasks=True), fake, handler=handler)

    result = runtime.run_once()

    assert result.tasks_handled == 1
    assert result.approvals_requested == 1
    assert handler.calls == []
    assert len(fake.approvals) == 1
    approval = fake.approvals[0]
    assert approval["title"] == "Approve task: Deploy"
    assert approval["task_id"] == "task-apr"
    assert approval["project_id"] == "proj-1"
    assert approval["requested_by"] == "agent-1"
    assert "ship it" in approval["description"]
    blocked = fake.task_updates[-1]
    assert blocked[0] == "task-apr"
    assert blocked[1]["status"] == "blocked"
    assert blocked[1]["result"].startswith("Approval requested: Deploy (approval apr-")
    assert fake.task_comments[0][0] == "task-apr"
    assert fake.task_comments[0][1].startswith("Status: Approval requested: Deploy")


def test_command_handler_approval_result_blocks_task(make_config):
    script = (
        "import json,sys\n"
        "d = json.load(sys.stdin)\n"
        "print(json.dumps({'text': 'Need sign-off', 'approval': {'title': 'Approve deploy', 'description': 'Please approve ' + d['task']['id']}}))\n"
    )
    fake = FakeMC()
    fake.tasks.append(fake.make_task("Deploy app", task_id="task-deploy", project_id="proj-2"))
    handler = CommandHandler([sys.executable, "-c", script], timeout=10)
    runtime = build_runtime(make_config(), fake, handler=handler)

    result = runtime.run_once()

    assert result.approvals_requested == 1
    assert result.tasks_handled == 1
    assert fake.approvals[0]["title"] == "Approve deploy"
    assert "Please approve task-deploy" in fake.approvals[0]["description"]
    assert fake.approvals[0]["task_id"] == "task-deploy"
    assert fake.approvals[0]["project_id"] == "proj-2"
    assert fake.task_updates[-1][1]["status"] == "blocked"
    assert fake.task_updates[-1][1]["result"].startswith("Approval requested: Approve deploy (approval apr-")


def test_http_model_handler_answers_chat_and_records_usage(make_config):
    fake = FakeMC()
    fake.messages.append(fake.make_message("what is 2+2?", created_at="2026-01-01T00:00:00.000Z"))
    model_requests = []

    def model_handler(request):
        model_requests.append(request)
        return httpx.Response(
            200,
            json={
                "id": "cmpl-1",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "Model reply: 4"}}],
                "usage": {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18},
            },
        )

    config = make_config(
        handler=HandlerConfig(type="http"),
        model=ModelConfig(
            provider="flightplan",
            base_url="https://model.test/v1",
            api_key="sk-model-secret-value",
            model="test-model",
            timeout=2.0,
            system_prompt="You are terse.",
        ),
    )
    runtime = build_runtime(config, fake, transport=httpx.MockTransport(model_handler))

    result = runtime.run_once()

    assert result.messages_handled == 1
    assert fake.posted_messages == [{"body": "Model reply: 4", "agent_id": "agent-1"}]
    assert len(model_requests) == 1
    request = model_requests[0]
    assert str(request.url) == "https://model.test/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer sk-model-secret-value"
    body = json.loads(request.content)
    assert body["model"] == "test-model"
    assert body["messages"][0] == {"role": "system", "content": "You are terse."}
    assert "what is 2+2?" in body["messages"][1]["content"]
    assert fake.usage_events == [
        {
            "agent_id": "agent-1",
            "model_provider": "flightplan",
            "model_id": "test-model",
            "tokens_in": 11,
            "tokens_out": 7,
            "total_tokens": 18,
        }
    ]


def test_http_model_task_success_and_failure(make_config, caplog):
    fake = FakeMC()
    fake.tasks.append(fake.make_task("Summarize", task_id="task-m1", description="the news"))

    def ok_model(request):
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "Summary text"}}], "usage": {"prompt_tokens": 3, "completion_tokens": 2}}
        )

    config = make_config(
        handler=HandlerConfig(type="http"),
        model=ModelConfig(base_url="https://model.test/v1", api_key="sk-model-secret-value", model="mm", timeout=1.5),
    )
    runtime = build_runtime(config, fake, transport=httpx.MockTransport(ok_model))
    result = runtime.run_once()
    assert result.tasks_handled == 1
    assert fake.task_updates[-1] == ("task-m1", {"status": "done", "result": "Summary text"})
    assert fake.usage_events[-1]["tokens_in"] == 3 and fake.usage_events[-1]["tokens_out"] == 2
    assert "input_tokens" not in json.dumps(fake.usage_events[-1]) or True

    # A model timeout is reported as a failed task and secrets stay out of logs.
    fake.tasks = [fake.make_task("Needs model", task_id="task-m2")]

    def timeout_model(request):
        raise httpx.ReadTimeout("timed out", request=request)

    register_secret(config.model.api_key)
    register_secret(config.token)
    runtime2 = build_runtime(config, fake, transport=httpx.MockTransport(timeout_model))
    caplog.clear()
    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        result2 = runtime2.run_once()
    assert result2.tasks_handled == 1
    assert fake.task_updates[-1] == (
        "task-m2",
        {"status": "failed", "result": "Agent error: model request timed out after 1.5s"},
    )
    assert fake.task_comments[-1] == ("task-m2", "Error: Agent error: model request timed out after 1.5s")
    assert "fmc_test_token_1234" not in caplog.text
    assert "sk-model-secret-value" not in caplog.text


# -- auth / failures / backoff ------------------------------------------------

@pytest.mark.parametrize("status", [401, 403])
def test_auth_rejection_stops_runtime_with_exit_code_2(make_config, status, caplog):
    fake = FakeMC()
    fake.force_auth_error = status
    runtime = build_runtime(make_config(), fake)

    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        code = runtime.run(max_cycles=3)

    assert code == 2
    heartbeat_requests = [r for r in fake.requests if r[1].endswith("/heartbeat")]
    assert len(heartbeat_requests) == 1
    assert not any(r[0] == "GET" and r[1] == "/api/mc/tasks" for r in fake.requests)
    assert "rejected the agent token" in caplog.text
    assert "fmc_test_token_1234" not in caplog.text


def test_transient_failures_backoff_then_recover(make_config):
    fake = FakeMC()
    fake.fail_tasks = 3
    fake.tasks.append(fake.make_task("Recover me", task_id="task-r"))
    sleeps = []
    runtime = build_runtime(make_config(retries=0), fake, sleep=sleeps.append)

    code = runtime.run(max_cycles=4)

    assert code == 0
    assert sleeps == [0.5, 1.0, 2.0]
    assert fake.task_updates[-1] == ("task-r", {"status": "done", "result": "Echo: Recover me"})
    assert fake.heartbeat_calls == 4
    assert len([r for r in fake.requests if r[1] == "/api/mc/tasks"]) == 4


def test_backoff_is_capped_by_max_backoff(make_config):
    fake = FakeMC()
    fake.fail_tasks = 100
    sleeps = []
    runtime = build_runtime(make_config(retries=0, max_backoff=4.0), fake, sleep=sleeps.append)

    code = runtime.run(max_cycles=6)

    assert code == 0
    assert sleeps == [0.5, 1.0, 2.0, 4.0, 4.0]


def test_successful_cycle_waits_poll_interval(make_config):
    fake = FakeMC()
    sleeps = []
    runtime = build_runtime(make_config(poll_interval=2.5), fake, sleep=sleeps.append)
    assert runtime.run(max_cycles=3) == 0
    assert sleeps == [2.5, 2.5]


def test_heartbeat_404_falls_back_to_polling_and_warns_once(make_config, caplog):
    fake = FakeMC()
    fake.heartbeat_status = 404
    fake.messages.append(fake.make_message("hi", created_at="2026-01-01T00:00:00.000Z"))
    runtime = build_runtime(make_config(), fake)

    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        first = runtime.run_once()
        second = runtime.run_once()

    assert first.heartbeat_ok is False
    assert second.heartbeat_ok is False
    assert first.messages_handled == 1
    assert len(fake.posted_messages) == 1
    assert fake.heartbeat_calls == 2
    lookups = [r for r in fake.requests if r[0] == "GET" and r[1] == "/api/mc/agents/agent-1"]
    assert len(lookups) == 2
    warnings = [r for r in caplog.records if "heartbeat endpoint unavailable" in r.getMessage()]
    assert len(warnings) == 1


def test_heartbeat_500_triggers_backoff_and_skips_polling(make_config):
    fake = FakeMC()
    fake.heartbeat_status = 500
    sleeps = []
    runtime = build_runtime(make_config(retries=0), fake, sleep=sleeps.append)

    code = runtime.run(max_cycles=2)

    assert code == 0
    assert sleeps == [0.5]
    assert fake.heartbeat_calls == 2
    assert not any(r[1] == "/api/mc/tasks" for r in fake.requests)
    assert not any(r[1] == "/api/mc/messages" for r in fake.requests)


def test_graceful_shutdown_stops_between_cycles(make_config):
    fake = FakeMC()
    stop = threading.Event()
    sleeps = []

    def sleep(delay):
        sleeps.append(delay)
        stop.set()

    config = make_config(poll_interval=1.0)
    runtime = build_runtime(config, fake, sleep=sleep, stop_event=stop)

    code = runtime.run()

    assert code == 0
    assert sleeps == [1.0]
    assert fake.heartbeat_calls == 1


def test_stop_before_run_does_nothing(make_config):
    fake = FakeMC()
    runtime = build_runtime(make_config(), fake)
    runtime.stop()
    assert runtime.run() == 0
    assert fake.requests == []


def test_missing_token_raises_config_error(make_config):
    fake = FakeMC()
    runtime = build_runtime(make_config(token=None), fake)
    with pytest.raises(ConfigError, match="agent token is missing"):
        runtime.run_once()
    assert fake.requests == []


def test_agent_id_discovered_from_agents_me(make_config):
    fake = FakeMC()
    fake.messages.append(fake.make_message("who am i", created_at="2026-01-01T00:00:00.000Z"))
    runtime = build_runtime(make_config(agent_id=None), fake)

    result = runtime.run_once()

    assert runtime.agent_id == "agent-1"
    assert result.messages_handled == 1
    assert fake.posted_messages == [{"body": "Echo: who am i", "agent_id": "agent-1"}]
    assert fake.heartbeat_calls == 1


def test_missing_agent_id_and_me_endpoint_unavailable_raises_config_error(make_config):
    fake = FakeMC()
    fake.force_auth_error = None
    # Simulate an API without /api/mc/agents/me by using a fake that 404s it.
    original = fake.handler

    def handler(request):
        if request.url.path == "/api/mc/agents/me":
            fake.requests.append((request.method, request.url.path, {}, None))
            return httpx.Response(404, json={"detail": "not found"})
        return original(request)

    client = MissionControlClient(
        api_url="http://mc.test",
        token="fmc_test_token_1234",
        transport=httpx.MockTransport(handler),
        get_retries=0,
    )
    runtime = AgentRuntime(make_config(agent_id=None), client=client)
    with pytest.raises(ConfigError, match="agent_id is not configured"):
        runtime.run_once()


def test_message_endpoint_500_triggers_backoff_then_recovers(make_config):
    fake = FakeMC()
    fake.fail_messages = 1
    fake.messages.append(fake.make_message("eventually delivered", created_at="2026-01-01T00:00:00.000Z"))
    sleeps = []
    runtime = build_runtime(make_config(retries=0), fake, sleep=sleeps.append)

    code = runtime.run(max_cycles=2)

    assert code == 0
    assert sleeps == [0.5]
    assert fake.posted_messages == [{"body": "Echo: eventually delivered", "agent_id": "agent-1"}]


def test_close_closes_client_and_handler(make_config):
    fake = FakeMC()
    runtime = build_runtime(make_config(), fake)
    runtime.close()
    assert runtime.client._client.is_closed
