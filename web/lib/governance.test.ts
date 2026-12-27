import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRefusalsQuery,
  buildSkillsQuery,
  deriveRepoNameClient,
  dirtyBadge,
  formatRefusalTarget,
  gitOverviewPath,
  gitStatusLabel,
  gitStatusTone,
  governanceApi,
  projectGitPath,
  refusalReasonTone,
  reviewStateLabel,
  reviewStateTone,
  severityTone,
  shippingGateHint,
  shortSha,
  skillDecisionPath,
  skillVersionPath,
  validateRepoUrlClient,
} from "./governance";

describe("governance tone and label maps", () => {
  it("maps review states to FlightPlan badge tones", () => {
    expect(reviewStateTone("clean")).toBe("accent");
    expect(reviewStateTone("warn")).toBe("amber");
    expect(reviewStateTone("reject")).toBe("rose");
    expect(reviewStateTone("unreviewed")).toBe("neutral");
    expect(reviewStateTone("mystery")).toBe("neutral");
    expect(reviewStateLabel("warn")).toBe("Warned");
    expect(reviewStateLabel("clean")).toBe("Clean");
  });

  it("maps finding severities and git statuses", () => {
    expect(severityTone("reject")).toBe("rose");
    expect(severityTone("warn")).toBe("amber");
    expect(severityTone("info")).toBe("sky");
    expect(severityTone("other")).toBe("neutral");

    expect(gitStatusTone("reporting")).toBe("accent");
    expect(gitStatusTone("stale")).toBe("amber");
    expect(gitStatusTone("configured")).toBe("neutral");
    expect(gitStatusLabel("unconfigured")).toBe("Not configured");
  });

  it("formats dirty badges and refusal reason tones", () => {
    expect(dirtyBadge(true)).toEqual({ label: "Dirty", tone: "amber" });
    expect(dirtyBadge(false)).toEqual({ label: "Clean", tone: "accent" });
    expect(dirtyBadge(null)).toEqual({ label: "Unknown", tone: "neutral" });
    expect(dirtyBadge(undefined).tone).toBe("neutral");

    expect(refusalReasonTone("scope_denied")).toBe("amber");
    expect(refusalReasonTone("permission_denied")).toBe("rose");
  });

  it("explains shipping gate rules clearly", () => {
    expect(shippingGateHint({ review_state: "reject" })).toContain("cannot ship");
    expect(shippingGateHint({ review_state: "unreviewed" })).toContain("Run review");
    expect(shippingGateHint({ review_state: "warn", privileged_override: false })).toContain("privileged");
    expect(shippingGateHint({ review_state: "warn", privileged_override: true })).toBeNull();
    expect(shippingGateHint({ review_state: "clean" })).toBeNull();
  });
});

describe("formatting helpers", () => {
  it("shortens commit SHAs safely", () => {
    expect(shortSha("abcdef1234567890")).toBe("abcdef12");
    expect(shortSha("abcdef1234567890", 12)).toBe("abcdef123456");
    expect(shortSha("")).toBe("—");
    expect(shortSha(null)).toBe("—");
    expect(shortSha(undefined)).toBe("—");
  });

  it("formats refusal targets without leaking long ids", () => {
    expect(formatRefusalTarget("task", "1234567890abcdef")).toBe("task/1234567890ab…");
    expect(formatRefusalTarget(null, "abc")).toBe("abc");
    expect(formatRefusalTarget("project", null)).toBe("project");
    expect(formatRefusalTarget(null, null)).toBe("—");
  });

  it("derives repo names from HTTPS and SSH URLs", () => {
    expect(deriveRepoNameClient("https://example.com/org/repo.git")).toBe("repo");
    expect(deriveRepoNameClient("git@github.com:org/my-app.git")).toBe("my-app");
    expect(deriveRepoNameClient("https://example.com/org/repo")).toBe("repo");
  });
});

describe("client URL validation and builders", () => {
  it("rejects passwords, tokens in query and unsupported schemes without echoing secrets", () => {
    const passCase = validateRepoUrlClient("https://user:supersecretpass@example.com/org/r.git");
    expect(passCase.valid).toBe(false);
    expect(passCase.error).toMatch(/Never enter a password or access token/);
    expect(passCase.error).not.toContain("supersecretpass");

    expect(validateRepoUrlClient("https://example.com/r.git?access_token=abc").valid).toBe(false);
    expect(validateRepoUrlClient("https://example.com/r.git?token=abc").valid).toBe(false);
    expect(validateRepoUrlClient("https://example.com/r.git?api_key=abc").valid).toBe(false);
    expect(validateRepoUrlClient("ftp://example.com/r.git").valid).toBe(false);
    expect(validateRepoUrlClient("file:///etc/passwd").valid).toBe(false);
    expect(validateRepoUrlClient("javascript:alert(1)").valid).toBe(false);
    expect(validateRepoUrlClient("").valid).toBe(false);
  });

  it("accepts HTTPS, LAN HTTP and SSH repository URLs", () => {
    expect(validateRepoUrlClient("https://example.com/org/repo.git")).toEqual({ valid: true });
    expect(validateRepoUrlClient("http://192.168.5.20:3000/team/repo.git")).toEqual({ valid: true });
    expect(validateRepoUrlClient("git@github.com:owner/repo.git")).toEqual({ valid: true });
    expect(validateRepoUrlClient("ssh://git@example.com/owner/repo.git")).toEqual({ valid: true });
  });

  it("builds encoded API query strings and paths", () => {
    expect(buildSkillsQuery({ query: " deploy tool ", limit: 25, offset: 50 })).toBe(
      "/api/mc/skills?query=deploy+tool&limit=25&offset=50",
    );
    expect(buildSkillsQuery()).toBe("/api/mc/skills");

    expect(
      buildRefusalsQuery({ agent_id: "a-1", reason: "scope_denied", limit: 50, offset: 0 }),
    ).toContain("reason=scope_denied");
    expect(buildRefusalsQuery({ reason: "   " })).toBe("/api/mc/refusals");

    expect(skillVersionPath("v/1")).toBe("/api/mc/skills/versions/v%2F1");
    expect(skillDecisionPath("v1")).toBe("/api/mc/skills/versions/v1/decision");
    expect(projectGitPath("p/1")).toBe("/api/mc/projects/p%2F1/git");
    expect(gitOverviewPath(true)).toBe("/api/mc/git/overview?configured_only=true");
  });
});

describe("governance API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends decision bodies without empty notes and parses JSON responses", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ id: "v1", decision: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await governanceApi.skills.decide("v1", "approve", "   ");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/mc/skills/versions/v1/decision");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ decision: "approve" });

    await governanceApi.skills.decide("v1", "approve", "Ship it with review");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
      decision: "approve",
      note: "Ship it with review",
    });
  });
});


describe("validateRepoUrlClient malformed percent-encoding", () => {
  it("does not throw URIError on malformed userinfo percent escapes", async () => {
    const mod = await import("./governance");
    const res = mod.validateRepoUrlClient("https://%zz@example.com/org/repo.git");
    expect(res).toBeTruthy();
  });
});
