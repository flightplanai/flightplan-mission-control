import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROVIDER_BASE_URLS,
  PROVIDER_NAMES,
  baseUrlError,
  buildModelPolicyPayload,
  countContextBullets,
  effectiveSourceLabel,
  formatContextSummary,
  formatEffectivePreview,
  formatTags,
  maskSecretHint,
  memoryKindBadgeTone,
  memoryKindLabel,
  memoryModelsApi,
  parseTags,
  providerLabel,
  validateRoleName,
} from "./memoryModels";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("memory kind presentation helpers", () => {
  it("maps each kind to its badge tone and label", () => {
    expect(memoryKindBadgeTone("preference")).toBe("violet");
    expect(memoryKindBadgeTone("decision")).toBe("accent");
    expect(memoryKindBadgeTone("fact")).toBe("sky");
    expect(memoryKindBadgeTone("context")).toBe("neutral");
    expect(memoryKindLabel("preference")).toBe("Preference");
    expect(memoryKindLabel("decision")).toBe("Decision");
  });

  it("falls back safely on unknown kinds", () => {
    expect(memoryKindBadgeTone("unknown-kind")).toBe("neutral");
    expect(memoryKindBadgeTone(null)).toBe("neutral");
    expect(memoryKindLabel("custom")).toBe("Custom");
    expect(memoryKindLabel("")).toBe("Context");
  });
});

describe("tag parsing and formatting", () => {
  it("round-trips tags cleanly", () => {
    const formatted = formatTags(["alpha", "beta"]);
    expect(parseTags(formatted)).toEqual(["alpha", "beta"]);
  });

  it("trims, drops empty tokens, dedupes, and caps at 10 tags", () => {
    expect(parseTags(" a, b , a, ,c ")).toEqual(["a", "b", "c"]);
    const many = Array.from({ length: 15 }, (_, i) => `t${i}`).join(",");
    expect(parseTags(many)).toHaveLength(10);
    expect(parseTags("")).toEqual([]);
    expect(parseTags(null)).toEqual([]);
    expect(parseTags("x".repeat(41) + ",ok")).toEqual(["ok"]);
  });
});

describe("provider secret masking", () => {
  it("masks last four digits and never exposes more than 4 characters", () => {
    expect(maskSecretHint("7890")).toBe("•••• 7890");
    const masked = maskSecretHint("sk-test-supersecret-1234567890");
    expect(masked).not.toContain("sk-test");
    expect(masked).not.toContain("supersecret");
    expect(masked).toBe("•••• 7890");
  });

  it("handles empty or non-alphanumeric hints", () => {
    expect(maskSecretHint("")).toBe("•••• ••••");
    expect(maskSecretHint(null)).toBe("•••• ••••");
    expect(maskSecretHint("ab")).toBe("•••• ab");
  });
});

describe("provider defaults and labels", () => {
  it("defines a default base URL for all six providers", () => {
    expect(PROVIDER_NAMES).toHaveLength(6);
    for (const p of PROVIDER_NAMES) {
      expect(DEFAULT_PROVIDER_BASE_URLS[p]).toMatch(/^https?:\/\//);
    }
    expect(DEFAULT_PROVIDER_BASE_URLS.openai).toBe("https://api.openai.com/v1");
    expect(DEFAULT_PROVIDER_BASE_URLS.local_models).toContain("127.0.0.1");
  });

  it("formats friendly provider labels", () => {
    expect(providerLabel("kimi")).toBe("Kimi / Moonshot");
    expect(providerLabel("local_models")).toBe("Local models");
    expect(providerLabel("custom")).toBe("Custom OpenAI-compatible");
    expect(providerLabel("other")).toBe("other");
  });
});

describe("role and base URL validation", () => {
  it("validates role names", () => {
    expect(validateRoleName("coordinator")).toBe(true);
    expect(validateRoleName("custom_role-1")).toBe(true);
    expect(validateRoleName("has space")).toBe(false);
    expect(validateRoleName("")).toBe(false);
    expect(validateRoleName("a".repeat(41))).toBe(false);
    expect(validateRoleName("role;drop")).toBe(false);
  });

  it("validates base URLs rejecting credentials and bad schemes", () => {
    expect(baseUrlError("https://api.openai.com/v1")).toBeNull();
    expect(baseUrlError("http://127.0.0.1:11434/v1")).toBeNull();
    expect(baseUrlError("")).toBeNull();
    expect(baseUrlError("ftp://host")).toBeTruthy();
    expect(baseUrlError("http://u:p@host/v1")).toBeTruthy();
    expect(baseUrlError("http://host/with space")).toBeTruthy();
  });
});

describe("model policy payload builder", () => {
  it("strips blank strings, trims values, and omits empty overrides", () => {
    const payload = buildModelPolicyPayload({
      default_provider: "  openai  ",
      default_model: "   ",
      credential_profile_id: "",
      role_overrides: {
        worker: { provider: "anthropic", model: "  claude-sonnet-4 ", base_url: "", credential_profile_id: "  " },
        reviewer: { model: "  " },
        "bad role!": { model: "nope" },
      },
    });
    expect(payload.default_provider).toBe("openai");
    expect(payload.default_model).toBeNull();
    expect(payload.credential_profile_id).toBeNull();
    expect(payload.role_overrides).toEqual({
      worker: { provider: "anthropic", model: "claude-sonnet-4" },
    });
  });
});

describe("context and effective preview helpers", () => {
  it("counts bullets and formats summary strings", () => {
    const text = "PREFERENCES:\n- one\n\nFACTS:\n- two";
    expect(countContextBullets(text)).toBe(2);
    expect(formatContextSummary(2, text)).toBe(`2 memories · ${text.length} chars`);
    expect(formatContextSummary(1, "- a")).toBe("1 memory · 3 chars");
    expect(formatContextSummary(0, "")).toBe("0 memories · 0 chars");
  });

  it("formats effective model pairs and source labels", () => {
    expect(formatEffectivePreview({ provider: "openai", model: "gpt-4o" })).toBe("openai / gpt-4o");
    expect(formatEffectivePreview({ provider: null, model: null })).toBe("— / —");
    expect(formatEffectivePreview(null)).toBe("— / —");
    expect(effectiveSourceLabel("role_override")).toBe("Role override");
    expect(effectiveSourceLabel("none")).toBe("No default configured");
  });
});

describe("API client endpoints", () => {
  it("calls memory list, create, context and policy endpoints with correct URLs and bodies", async () => {
    const fetchMock = vi.fn(async () => ({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => JSON.stringify({ context_text: "", items: [], count: 0 }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    await memoryModelsApi.memories.list({ q: "50%", kind: "fact", archived: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/mc/memory?");
    expect(decodeURIComponent(url)).toContain("q=50%");
    expect(init.method).toBe("GET");

    await memoryModelsApi.memories.context("proj-1");
    const ctxCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(ctxCall[0]).toContain("/api/mc/memory/context?project_id=proj-1");

    await memoryModelsApi.modelPolicy.put("proj 1", buildModelPolicyPayload({ default_model: "m" }));
    const putCall = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect(putCall[0]).toContain("/api/mc/projects/proj%201/model-policy");
    expect(putCall[1].method).toBe("PUT");
    expect(JSON.parse(String(putCall[1].body))).toEqual({
      default_provider: null,
      default_model: "m",
      credential_profile_id: null,
      role_overrides: {},
    });

    await memoryModelsApi.modelPolicy.effective("proj-1", { role: "reviewer" });
    const effCall = fetchMock.mock.calls[3] as unknown as [string, RequestInit];
    expect(effCall[0]).toContain("/api/mc/projects/proj-1/model-policy/effective?role=reviewer");

    await memoryModelsApi.providerProfiles.create({
      label: "Test",
      provider: "openai",
      secret: "sk-abc",
    });
    const profCall = fetchMock.mock.calls[4] as unknown as [string, RequestInit];
    expect(profCall[0]).toContain("/api/mc/provider-profiles");
    expect(profCall[1].method).toBe("POST");
  });
});
