import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

describe("owned page audit fixes", () => {
  it("approvals pass trimmed note, trust server state, hide buttons once decided, and reload on 409", () => {
    const src = read("app/approvals/page.tsx");
    expect(src).toContain("note: note.trim() || undefined");
    expect(src).toContain("status: serverUpdated?.status");
    expect(src).toContain("err instanceof ApiError && err.status === 409");
    expect(src).toContain("{pending && (");
    expect(src).not.toContain("mirrored in the audit log");
  });

  it("audit page ignores stale responses and documents exact-match filters", () => {
    const src = read("app/audit/page.tsx");
    expect(src).toContain("latestRequestRef");
    expect(src).toContain("requestId !== latestRequestRef.current");
    expect(src).not.toContain("Try a partial action name");
    expect(src).toContain("matches exact action names");
  });

  it("usage breakdown renders model_provider and model_id returned by backend", () => {
    const src = read("app/usage/page.tsx");
    expect(src).toContain('typeof row.model_provider === "string" ? row.model_provider');
    expect(src).toContain("row.model_id ?? row.model");
  });

  it("coordinator surfaces delegation API errors (including 4xx) in an alert and keeps form values", () => {
    const src = read("app/coordinator/page.tsx");
    expect(src).toContain('setDelegateError(errorMessage(err, "Could not delegate the task."))');
    expect(src).toContain('{delegateError && <Alert tone="error">{delegateError}</Alert>}');
  });
});
