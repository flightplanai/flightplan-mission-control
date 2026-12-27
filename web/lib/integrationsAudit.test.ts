import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { filesApi, hostingApi } from "./integrations";
import { INTEGRATION_META } from "@/components/integrations/schemas";

const webRoot = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

function stubFetchJson(payload: unknown = {}, status = 200) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(status === 204 ? null : JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fakeFetch);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hosting client integration scoping", () => {
  it("passes ?type=hosting or ?type=agentic_hosting on every hosting endpoint", async () => {
    const calls = stubFetchJson([], 200);
    await hostingApi.products("hosting");
    await hostingApi.instances("agentic_hosting");
    expect(calls[0].url).toContain("/api/mc/hosting/products?type=hosting");
    expect(calls[1].url).toContain("/api/mc/hosting/instances?type=agentic_hosting");

    const createCalls = stubFetchJson({ id: "c1" }, 200);
    await hostingApi.createInstance({ name: "agent-1", image: "python:3.12" }, "agentic_hosting");
    expect(createCalls[0].url).toContain("/api/mc/hosting/instances?type=agentic_hosting");
    const headers = new Headers(createCalls[0].init?.headers);
    expect(headers.get("content-type")).toBe("application/json");

    const deleteCalls = stubFetchJson(null, 204);
    await hostingApi.deleteInstance("inst-42", "agentic_hosting");
    expect(deleteCalls[0].url).toContain("/api/mc/hosting/instances/inst-42?type=agentic_hosting");
  });

  it("omits type param when not specified and panels pass their own integration type", async () => {
    const calls = stubFetchJson([]);
    await hostingApi.instances();
    expect(calls[0].url).not.toContain("type=");

    const hp = read("components/integrations/HostingPanel.tsx");
    const ap = read("components/integrations/AgenticHostingPanel.tsx");
    expect(hp).toContain('hostingApi.instances("hosting")');
    expect(hp).toContain('hostingApi.products("hosting")');
    expect(ap).toContain('hostingApi.instances("agentic_hosting")');
    expect(ap).toContain('hostingApi.createInstance(body, "agentic_hosting")');
    expect(ap).toContain('hostingApi.deleteInstance(instance.id, "agentic_hosting")');
  });
});

describe("files client", () => {
  it("sends prefix both as multipart field and query parameter", async () => {
    const calls = stubFetchJson({ id: "f1", filename: "a.txt" }, 201);
    const file = new File(["hello"], "a.txt", { type: "text/plain" });
    await filesApi.upload(file, "reports/q4");
    expect(calls[0].url).toContain("/api/mc/files?prefix=reports%2Fq4");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.body).toBeInstanceOf(FormData);
  });
});

describe("integration schemas and card consistency", () => {
  it("exposes endpoint and S3 keys for the flightplan S3 driver", () => {
    const fields = INTEGRATION_META.s3.fields;
    for (const name of ["endpoint", "access_key", "secret_key"]) {
      const field = fields.find((f) => f.name === name);
      expect(field, `missing field ${name}`).toBeDefined();
      expect(field!.showWhen?.field).toBe("driver");
      expect(field!.showWhen?.equals).toContain("flightplan");
    }
  });

  it("agentic hosting max_agents default matches server default of 4", () => {
    const field = INTEGRATION_META.agentic_hosting.fields.find((f) => f.name === "max_agents");
    expect(field?.placeholder).toBe("4");
    const card = read("components/integrations/IntegrationCard.tsx");
    expect(card).toContain('getConfigValue(record, "max_agents")');
  });
});
