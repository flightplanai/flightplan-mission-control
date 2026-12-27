import { describe, expect, it } from "vitest";
import { canSubmitReview, filterReviewItems, formatReviewCost } from "./reviews";

describe("canSubmitReview", () => {
  it("allows approve with or without feedback", () => {
    expect(canSubmitReview("approve", "")).toBe(true);
    expect(canSubmitReview("approve", "   ")).toBe(true);
    expect(canSubmitReview("approve", "Looks great")).toBe(true);
    expect(canSubmitReview("approve", undefined)).toBe(true);
  });

  it("requires non-blank feedback for reject", () => {
    expect(canSubmitReview("reject", "")).toBe(false);
    expect(canSubmitReview("reject", "   \n\t")).toBe(false);
    expect(canSubmitReview("reject", null)).toBe(false);
    expect(canSubmitReview("reject", "Fix edge cases")).toBe(true);
  });

  it("rejects unknown decisions", () => {
    expect(canSubmitReview("maybe", "feedback")).toBe(false);
    expect(canSubmitReview("", "feedback")).toBe(false);
    expect(canSubmitReview(undefined, "feedback")).toBe(false);
  });
});

describe("formatReviewCost", () => {
  it("formats finite USD numbers and numeric strings", () => {
    expect(formatReviewCost(0)).toBe("$0.00");
    expect(formatReviewCost(0.0625)).toBe("$0.06");
    expect(formatReviewCost(0.0025)).toBe("$0.0025");
    expect(formatReviewCost(12.5)).toBe("$12.50");
    expect(formatReviewCost("0.25")).toBe("$0.25");
  });

  it("handles missing or invalid values gracefully", () => {
    expect(formatReviewCost(null)).toBe("—");
    expect(formatReviewCost(undefined)).toBe("—");
    expect(formatReviewCost("")).toBe("—");
    expect(formatReviewCost("abc")).toBe("—");
    expect(formatReviewCost(Number.NaN)).toBe("—");
    expect(formatReviewCost(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("filterReviewItems", () => {
  const items = [
    { id: "t1", title: "Draft release notes", result: "Added changelog", summary: "Docs update" },
    { id: "t2", title: "Fix login redirect", result: "Patched auth flow", summary: "Bugfix" },
    { id: "t3", title: "Optimize SQL query", result: null, summary: "Database tuning" },
  ];

  it("returns all items for blank queries without mutating input", () => {
    const out = filterReviewItems(items, "   ");
    expect(out).toHaveLength(3);
    expect(out).not.toBe(items);
    expect(filterReviewItems(null, "x")).toEqual([]);
    expect(filterReviewItems(undefined)).toEqual([]);
  });

  it("matches case-insensitively across title, result, summary and id", () => {
    expect(filterReviewItems(items, "changelog").map((i) => i.id)).toEqual(["t1"]);
    expect(filterReviewItems(items, "LOGIN").map((i) => i.id)).toEqual(["t2"]);
    expect(filterReviewItems(items, "tuning").map((i) => i.id)).toEqual(["t3"]);
    expect(filterReviewItems(items, "t1").map((i) => i.id)).toEqual(["t1"]);
    expect(filterReviewItems(items, "sql database").map((i) => i.id)).toEqual(["t3"]);
    expect(filterReviewItems(items, "nonexistent")).toEqual([]);
  });
});
