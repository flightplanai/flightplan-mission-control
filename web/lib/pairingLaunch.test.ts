import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE } from "./api";
import {
  DEFAULT_RUNTIME_SCOPES,
  DEFAULT_WIZARD_DRAFT,
  advanceWizard,
  backWizardStep,
  buildFirstTaskInput,
  buildLaunchSummary,
  draftFromLaunchState,
  enrollmentStatusMeta,
  launchStatePayload,
  pairingClient,
  pairingCommand,
  validateWizardStep,
  type LaunchState,
  type WizardDraft,
} from "./pairingLaunch";

function mockJson(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sampleDraft: WizardDraft = {
  projectId: "proj-1",
  newProjectName: "",
  agentId: "agent-1",
  taskTitle: "Write launch notes",
  taskDescription: "Draft a concise summary",
  taskId: "task-1",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pairingClient", () => {
  it("mints enrollment codes with POST and expected body", async () => {
    const responseBody = {
      id: "ec-1",
      code: "fpair_raw_once",
      code_prefix: "fpair_ra",
      label: "worker",
      agent_id: null,
      scopes: DEFAULT_RUNTIME_SCOPES,
      expires_at: "2026-12-24T12:30:00Z",
      created_at: "2026-12-24T12:00:00Z",
      status: "active",
    };
    const fetchMock = mockJson(responseBody, 201);
    const result = await pairingClient.createEnrollmentCode({
      label: "worker",
      name: "worker",
      scopes: DEFAULT_RUNTIME_SCOPES,
      ttl_minutes: 30,
    });
    expect(result.code).toBe("fpair_raw_once");
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`${API_BASE}/api/mc/enrollment-codes`);
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(String(call[1].body))).toEqual({
      label: "worker",
      name: "worker",
      scopes: DEFAULT_RUNTIME_SCOPES,
      ttl_minutes: 30,
    });
  });

  it("lists codes using query strings", async () => {
    const fetchMock = mockJson({ items: [], total: 0 });
    await pairingClient.listEnrollmentCodes({ limit: 25, offset: 50 });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`${API_BASE}/api/mc/enrollment-codes?limit=25&offset=50`);
    expect(call[1].method ?? "GET").toBe("GET");
  });

  it("revokes by POST to the encoded code id", async () => {
    const fetchMock = mockJson({ id: "ec-9", status: "revoked" });
    await pairingClient.revokeEnrollmentCode("ec/9");
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`${API_BASE}/api/mc/enrollment-codes/ec%2F9/revoke`);
    expect(call[1].method).toBe("POST");
  });

  it("loads and saves per-user launch state", async () => {
    const state: LaunchState = {
      step: 3,
      state: { project_id: "p1", agent_id: "a1" },
      completed: false,
      updated_at: "2026-12-24T12:00:00Z",
    };
    let fetchMock = mockJson(state);
    expect(await pairingClient.getLaunchState()).toEqual(state);
    let call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`${API_BASE}/api/mc/launch-state`);
    expect(call[1].method ?? "GET").toBe("GET");

    fetchMock = mockJson(state);
    await pairingClient.saveLaunchState({ step: 3, state: state.state, completed: false });
    call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[1].method).toBe("PUT");
    expect(JSON.parse(String(call[1].body))).toEqual({ step: 3, state: state.state, completed: false });
  });
});

describe("pairing and status formatting", () => {
  it("formats the CLI one-liner without any bearer token", () => {
    const command = pairingCommand("fpair_abc123", "https://mc.example.test/");
    expect(command).toBe(
      "fmc agent pair --code fpair_abc123 --api-url https://mc.example.test",
    );
    expect(command).not.toContain("fmc_");
  });

  it("shell-quotes unsafe values in pairing commands", () => {
    const command = pairingCommand("code with space; rm -rf /", "https://example.test");
    expect(command).toContain("'code with space; rm -rf /'");
    expect(command).not.toMatch(/--code code with/);
  });

  it("maps enrollment statuses to labels and theme tones", () => {
    expect(enrollmentStatusMeta("active")).toEqual({ label: "Active", tone: "accent" });
    expect(enrollmentStatusMeta("claimed")).toEqual({ label: "Claimed", tone: "sky" });
    expect(enrollmentStatusMeta("expired")).toEqual({ label: "Expired", tone: "amber" });
    expect(enrollmentStatusMeta("revoked")).toEqual({ label: "Revoked", tone: "rose" });
  });
});

describe("launch wizard pure state and transitions", () => {
  it("validates each step with actionable errors", () => {
    expect(validateWizardStep(1, DEFAULT_WIZARD_DRAFT).valid).toBe(false);
    expect(validateWizardStep(1, { ...sampleDraft, projectId: "", newProjectName: "New mission" }).valid).toBe(true);
    expect(validateWizardStep(2, { ...sampleDraft, agentId: "" }).valid).toBe(false);
    expect(validateWizardStep(3, { ...sampleDraft, taskTitle: "  " }).valid).toBe(false);
    expect(validateWizardStep(3, { ...sampleDraft, projectId: "" }).valid).toBe(false);
    expect(validateWizardStep(4, sampleDraft).valid).toBe(true);
  });

  it("advances and backs up within 1..4 and refuses invalid next steps", () => {
    expect(advanceWizard(1, { ...sampleDraft, projectId: "" }).step).toBe(1);
    expect(advanceWizard(1, { ...sampleDraft, projectId: "" }).error).toBeTruthy();
    expect(advanceWizard(2, sampleDraft).step).toBe(3);
    expect(advanceWizard(4, sampleDraft).step).toBe(4);
    expect(backWizardStep(4)).toBe(3);
    expect(backWizardStep(1)).toBe(1);
  });

  it("maps saved state to wizard draft and back without secret keys", () => {
    const mapped = draftFromLaunchState({
      step: 99,
      completed: true,
      updated_at: null,
      state: {
        project_id: "p9",
        agent_id: "a9",
        task_id: "t9",
        task_title: "Safe title",
        token: "fmc_should_never_survive",
        api_key: "sk-also-secret",
        unknown: "ignored",
      },
    });
    expect(mapped.step).toBe(4);
    expect(mapped.completed).toBe(true);
    expect(mapped.draft.projectId).toBe("p9");
    const payload = launchStatePayload(mapped.step, mapped.draft, true);
    expect(payload).toEqual({
      step: 4,
      completed: true,
      state: {
        project_id: "p9",
        agent_id: "a9",
        task_id: "t9",
        task_title: "Safe title",
        task_description: "",
      },
    });
    expect(JSON.stringify(payload)).not.toContain("should_never_survive");
  });

  it("handles empty launch state defaults", () => {
    const mapped = draftFromLaunchState(null);
    expect(mapped.step).toBe(1);
    expect(mapped.completed).toBe(false);
    expect(mapped.draft).toEqual(DEFAULT_WIZARD_DRAFT);
  });

  it("builds queued first task payload with assignment", () => {
    expect(buildFirstTaskInput(sampleDraft)).toEqual({
      project_id: "proj-1",
      title: "Write launch notes",
      description: "Draft a concise summary",
      status: "queued",
      assignee_agent_id: "agent-1",
    });
  });

  it("never formats tokens or pairing codes into launch summary strings", () => {
    const dirty = {
      ...sampleDraft,
      token: "fmc_live_token_must_not_leak",
      code: "fpair_live_code",
      taskTitle: "Ship fmc_tokenEmbedded123456",
    } as WizardDraft & { token: string; code: string };
    const summary = buildLaunchSummary(dirty);
    const text = summary.lines.join("\n");
    expect(text).toContain("proj-1");
    expect(text).toContain("agent-1");
    expect(text).toContain("task-1");
    expect(text).not.toContain("fmc_live_token");
    expect(text).not.toContain("fpair_live_code");
    expect(text).not.toContain("fmc_tokenEmbedded123456");
  });
});
