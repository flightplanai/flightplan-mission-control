import test from "node:test";
import assert from "node:assert/strict";

import {
  FMCApiError,
  FMCClient,
  FMCAdapter,
  createLangGraphNode,
  createCrewAICallback,
  AutoGenBridge,
  OpenClawBridge,
} from "../src/index.ts";

function makeFakeFetch(handler) {
  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    calls.push({
      url: String(url),
      method: init.method || "GET",
      headers: init.headers || {},
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    return handler(calls[calls.length - 1], calls.length);
  };
  return { calls, fakeFetch };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("FMCAdapter.connect exchanges code publicly and calls real routes with bearer token", async () => {
  const { calls, fakeFetch } = makeFakeFetch((call) => {
    if (call.url.endsWith("/api/mc/connect")) {
      assert.equal(call.headers.Authorization, undefined);
      assert.deepEqual(call.body, { code: "fpair_code_123", framework: "langgraph", name: "TS Worker" });
      return jsonResponse({
        token: "fmc_secret_token_1",
        agent_id: "ag-ts-1",
        name: "TS Worker",
        scopes: ["tasks:read", "tasks:write"],
        project_ids: ["p-1"],
        framework: "langgraph",
        urls: {
          heartbeat: "/api/mc/agents/ag-ts-1/heartbeat",
          claim_next: "/api/mc/tasks/claim-next",
          tasks: "/api/mc/tasks",
          mcp: "/api/mc/mcp",
        },
      });
    }
    if (call.url.endsWith("/heartbeat")) return jsonResponse({ id: "ag-ts-1", status: "online" });
    if (call.url.endsWith("/claim-next")) {
      if (call.body.project_id === "empty") return jsonResponse({ detail: "No eligible queued task available" }, 404);
      return jsonResponse({ id: "task-1", status: "in_progress" });
    }
    if (call.method === "PATCH") return jsonResponse({ id: "task-1", status: call.body.status, result: call.body.result });
    if (call.url.endsWith("/messages")) return jsonResponse({ id: "m-1", body: call.body.body }, 201);
    throw new Error("Unexpected call " + call.url);
  });

  const adapter = await FMCAdapter.connect("http://panel.local:8000/", "fpair_code_123", {
    framework: "langgraph",
    name: "TS Worker",
    fetchImpl: fakeFetch,
  });
  assert.equal(adapter.agentId, "ag-ts-1");
  assert.equal(adapter.client.token, "fmc_secret_token_1");

  const hb = await adapter.heartbeat();
  assert.equal(hb.status, "online");
  assert.equal(calls[1].url, "http://panel.local:8000/api/mc/agents/ag-ts-1/heartbeat");
  assert.equal(calls[1].headers.Authorization, "Bearer fmc_secret_token_1");

  assert.equal(await adapter.claimNextTask("empty"), null);
  assert.deepEqual(await adapter.claimNextTask(), { id: "task-1", status: "in_progress" });
  assert.deepEqual(calls.find((c) => c.url.endsWith("/claim-next") && Object.keys(c.body).length === 0).body, {});

  const done = await adapter.reportResult("task-1", "done text");
  assert.equal(done.result, "done text");
  const failed = await adapter.reportResult("task-1", "Error: nope", "failed");
  assert.equal(failed.status, "failed");

  const progress = await adapter.reportProgress("task-1", "working");
  assert.equal(progress.body, "working");
});

test("FMCAdapter.claimNextTask only treats 404 as empty queue and surfaces other errors", async () => {
  const { fakeFetch } = makeFakeFetch((call) => {
    if (call.body.project_id === "p1") return jsonResponse({ id: "t-1" });
    if (call.body.project_id === "boom") return jsonResponse({ detail: "Forbidden" }, 403);
    return jsonResponse({ detail: "Not found" }, 404);
  });
  const adapter = new FMCAdapter(new FMCClient("http://localhost:8000", "fmc_tok", { fetchImpl: fakeFetch }), "a1");
  assert.deepEqual(await adapter.claimNextTask("p1"), { id: "t-1" });
  assert.equal(await adapter.claimNextTask(), null);
  await assert.rejects(adapter.claimNextTask("boom"), (err) => {
    assert.ok(err instanceof FMCApiError);
    assert.equal(err.statusCode, 403);
    return true;
  });
});

test("TypeScript bridges work with duck-typed fakes and fake fetch", async () => {
  const events = [];
  const fakeAdapter = {
    agentId: "ag-bridge",
    name: "BridgeBot",
    async heartbeat() {
      events.push("heartbeat");
      return { status: "online" };
    },
    async reportProgress(taskId, message) {
      events.push(["progress", taskId, message]);
      return { body: message };
    },
    async createTask(title, description, projectId) {
      events.push(["create", title, projectId]);
      return { id: "task-new", status: "queued", title };
    },
  };

  const node = createLangGraphNode(fakeAdapter, (s) => ({ ...s, count: s.count + 1 }));
  const out = await node({ count: 1, task_id: "task-9" });
  assert.equal(out.count, 2);
  assert.ok(events.includes("heartbeat"));
  assert.ok(events.some((e) => Array.isArray(e) && e[0] === "progress" && e[1] === "task-9"));

  const cb = createCrewAICallback(fakeAdapter);
  const msg = await cb("Analyze logs\nExtra detail", "proj-7");
  assert.match(msg, /task-new/);

  const bridge = new AutoGenBridge(fakeAdapter, async (m) => `REPLY(${m})`);
  assert.equal(await bridge.run("ping"), "REPLY(ping)");
  const handler = bridge.asTaskHandler();
  assert.equal(await handler({ title: "T", description: "D" }), "REPLY(T\nD)");

  const oc = new OpenClawBridge(fakeAdapter);
  const envReply = await oc.handleEnvelope({ text: "hello openclaw", session_id: "s1", metadata: { project_id: "proj-1" } });
  assert.equal(envReply.agent_id, "ag-bridge");
  assert.match(envReply.reply, /task-new/);

  const failingAdapter = {
    ...fakeAdapter,
    async createTask() {
      throw new Error("403 human required");
    },
  };
  const fallback = await new OpenClawBridge(failingAdapter).handleEnvelope({ text: "ping", session_id: "s2" });
  assert.equal(fallback.agent_id, "ag-bridge");
  assert.match(fallback.reply, /Acknowledged/);
});
