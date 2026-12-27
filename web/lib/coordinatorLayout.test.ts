import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("coordinator responsive containment", () => {
  it("keeps the workload table inside its own scroller without expanding grid tracks", () => {
    const source = readFileSync(fileURLToPath(new URL("../app/coordinator/page.tsx", import.meta.url)), "utf8");
    expect(source.match(/className="min-w-0 space-y-4"/g)).toHaveLength(2);
    expect(source).toContain('className="overflow-x-auto"');
    expect(source).toContain('className="w-full min-w-[620px] text-left text-sm"');
  });
});
