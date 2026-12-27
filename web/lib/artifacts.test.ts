import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import {
  MAX_UPLOAD_BYTES,
  artifactIconKind,
  artifactsApi,
  buildArtifactQuery,
  buildArtifactUploadFormData,
  downloadArtifact,
  filenameFromContentDisposition,
  formatBytes,
  isAllowedMimeType,
  previewKindFromMime,
  truncatePreviewText,
} from "./artifacts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("formatBytes", () => {
  it("formats byte and binary-unit boundaries deterministically", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1)).toBe("1 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(10 * 1024)).toBe("10 KB");
    expect(formatBytes(8 * 1024 * 1024)).toBe("8 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3 GB");
  });

  it("handles invalid, negative and nullish inputs safely", () => {
    expect(formatBytes(null)).toBe("0 B");
    expect(formatBytes(undefined)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(-50)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
  });
});

describe("previewKindFromMime", () => {
  it("detects markdown, json and text from mime and safe extensions", () => {
    expect(previewKindFromMime("text/markdown", "a.bin")).toBe("markdown");
    expect(previewKindFromMime("application/markdown", "a")).toBe("markdown");
    expect(previewKindFromMime("application/octet-stream", "README.md")).toBe("markdown");
    expect(previewKindFromMime("", "notes.markdown")).toBe("markdown");
    expect(previewKindFromMime("application/json; charset=utf-8", "data.txt")).toBe("json");
    expect(previewKindFromMime("", "payload.json")).toBe("json");
    expect(previewKindFromMime("text/plain", "notes.txt")).toBe("text");
    expect(previewKindFromMime("", "build.log")).toBe("text");
    expect(previewKindFromMime("text/csv", "rows.csv")).toBe("text");
  });

  it("never treats HTML or binary MIME types as executable/inline previews", () => {
    // HTML is exposed only as plain source text (rendered in a <pre>, never innerHTML).
    expect(previewKindFromMime("text/html", "index.html")).toBe("text");
    expect(previewKindFromMime("application/pdf", "report.pdf")).toBe("none");
    expect(previewKindFromMime("image/svg+xml", "vector.svg")).toBe("none");
    expect(previewKindFromMime("image/png", "shot.png")).toBe("none");
    expect(previewKindFromMime("application/octet-stream", "archive.bin")).toBe("none");
    expect(previewKindFromMime(undefined, undefined)).toBe("none");
  });
});

describe("isAllowedMimeType", () => {
  it("accepts text, image, PDF and JSON/Markdown types and rejects active executables", () => {
    for (const mime of [
      "text/plain",
      "text/html",
      "application/json",
      "application/markdown",
      "application/pdf",
      "image/png",
      "image/svg+xml",
    ]) {
      expect(isAllowedMimeType(mime)).toBe(true);
    }
    for (const mime of ["", null, undefined, "text/", "application/javascript", "application/x-msdownload"]) {
      expect(isAllowedMimeType(mime)).toBe(false);
    }
  });
});

describe("truncatePreviewText", () => {
  it("returns exact short text and flags only oversized text as truncated", () => {
    expect(truncatePreviewText("abc", 3)).toEqual({ text: "abc", truncated: false });
    expect(truncatePreviewText("abcd", 3)).toEqual({ text: "abc", truncated: true });
    expect(truncatePreviewText("", 0)).toEqual({ text: "", truncated: false });
  });

  it("avoids splitting surrogate pairs or CRLF sequences at the cut point", () => {
    const emojiCut = truncatePreviewText("😀rest", 1);
    expect(emojiCut.text).toBe("");
    expect(emojiCut.truncated).toBe(true);
    expect(/[\uD800-\uDFFF]/.test(emojiCut.text)).toBe(false);

    const crlfCut = truncatePreviewText("ab\r\ncd", 3);
    expect(crlfCut.text).toBe("ab");
    expect(crlfCut.truncated).toBe(true);

    // Markdown/script content is preserved verbatim as inert source characters.
    const script = "a".repeat(10) + "<script>alert(1)</script>";
    expect(truncatePreviewText(script, 20).text).toBe(script.slice(0, 20));
  });
});

describe("buildArtifactQuery", () => {
  it("builds encoded query strings omitting empty filters and preserving zero offsets", () => {
    expect(buildArtifactQuery({})).toBe("");
    expect(buildArtifactQuery({ project_id: undefined, task_id: "", agent_id: null })).toBe("");
    expect(
      buildArtifactQuery({ project_id: "p 1/2", task_id: "t?x", agent_id: "a&b", limit: 25, offset: 0 }),
    ).toBe("?project_id=p+1%2F2&task_id=t%3Fx&agent_id=a%26b&limit=25&offset=0");
  });
});

describe("buildArtifactUploadFormData", () => {
  it("creates multipart FormData with optional associations and filename override", async () => {
    const file = new File(["hello"], "original.txt", { type: "text/plain" });
    const form = buildArtifactUploadFormData({
      file,
      project_id: " proj-1 ",
      task_id: " task-1 ",
      agent_id: "  ",
      filename: "renamed report.txt",
    });
    expect(form.get("project_id")).toBe("proj-1");
    expect(form.get("task_id")).toBe("task-1");
    expect(form.has("agent_id")).toBe(false);
    const sent = form.get("file") as File;
    expect(sent.name).toBe("renamed report.txt");
    expect(await sent.text()).toBe("hello");
  });

  it("omits absent optional links and rejects missing file/project or >8 MiB files", () => {
    const file = new File(["ok"], "a.md", { type: "text/markdown" });
    const form = buildArtifactUploadFormData({ file, project_id: "p1" });
    expect(form.has("task_id")).toBe(false);
    expect(form.has("agent_id")).toBe(false);

    expect(() => buildArtifactUploadFormData({ file, project_id: "  " })).toThrow(/project/i);
    expect(() => buildArtifactUploadFormData({ file: null as unknown as File, project_id: "p1" })).toThrow(/file/i);

    const oversized = new File([new Uint8Array(10)], "big.bin");
    Object.defineProperty(oversized, "size", { value: MAX_UPLOAD_BYTES + 1 });
    expect(() => buildArtifactUploadFormData({ file: oversized, project_id: "p1" })).toThrow(/8 MiB/i);
  });
});

describe("filenameFromContentDisposition", () => {
  it("parses RFC 5987 UTF-8 and quoted filenames while stripping path traversal", () => {
    expect(
      filenameFromContentDisposition("attachment; filename=\"fallback.txt\"; filename*=UTF-8''r%C3%A9sum%C3%A9%20v2.pdf"),
    ).toBe("résumé v2.pdf");
    expect(filenameFromContentDisposition('attachment; filename="../../evil.sh"')).toBe("evil.sh");
    expect(filenameFromContentDisposition("attachment; filename=data.json")).toBe("data.json");
    expect(filenameFromContentDisposition(null, "fallback.bin")).toBe("fallback.bin");
    expect(filenameFromContentDisposition("attachment; filename*=UTF-8''%E0%A4%A", "safe.bin")).toBe("safe.bin");
  });

  it("rejects control characters and falls back for empty header filenames", () => {
    expect(filenameFromContentDisposition('attachment; filename="bad\r\nname.txt"')).toBe("badname.txt");
    expect(filenameFromContentDisposition('attachment; filename=""', "fallback.bin")).toBe("fallback.bin");
  });
});

describe("artifactIconKind", () => {
  it("maps common deliverables to stable icon categories", () => {
    expect(artifactIconKind("text/markdown", "a.md")).toBe("markdown");
    expect(artifactIconKind("application/json", "a.json")).toBe("json");
    expect(artifactIconKind("image/png", "a.png")).toBe("image");
    expect(artifactIconKind("application/pdf", "a.pdf")).toBe("pdf");
    expect(artifactIconKind("application/zip", "a.zip")).toBe("archive");
    expect(artifactIconKind("application/octet-stream", "a.sh")).toBe("code");
    expect(artifactIconKind("application/octet-stream", "a.bin")).toBe("file");
  });
});

describe("artifactsApi", () => {
  it("list calls the exact query URL", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await artifactsApi.list({ project_id: "p1", limit: 50, offset: 10 });
    expect(result).toEqual({ items: [], total: 0 });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/mc/artifacts?project_id=p1&limit=50&offset=10");
  });

  it("upload sends FormData via fetch without a manually set Content-Type header", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            id: "a1",
            project_id: "p1",
            task_id: null,
            agent_id: null,
            filename: "a.md",
            content_type: "text/markdown",
            size_bytes: 2,
            sha256: "ab",
            uploaded_by_type: "user",
            uploaded_by_id: "u1",
            created_at: "2026-12-24T00:00:00Z",
            preview_kind: "markdown",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const created = await artifactsApi.upload({
      file: new File(["ok"], "a.md", { type: "text/markdown" }),
      project_id: "p1",
    });
    expect(created.id).toBe("a1");
    expect(calls[0].url).toMatch(/\/api\/mc\/artifacts$/);
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.body).toBeInstanceOf(FormData);
    expect(new Headers(calls[0].init?.headers).has("content-type")).toBe(false);
  });
});

describe("downloadArtifact", () => {
  it("fetches bytes with Bearer auth, uses server filename, clicks an object URL and revokes it", async () => {
    const click = vi.fn();
    const remove = vi.fn();
    const anchor = { href: "", download: "", click, remove };
    vi.stubGlobal("window", { localStorage: { getItem: () => "session-token" } });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn() },
    });
    const createObjectURL = vi.fn(() => "blob:mock-download");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL, revokeObjectURL }));

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response("file-bytes", {
        status: 200,
        headers: { "Content-Disposition": "attachment; filename*=UTF-8''deliverable.md" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadArtifact("artifact-1", "fallback.md");
    expect(result).toBe("deliverable.md");
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/mc/artifacts/artifact-1/content");
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer session-token");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe("deliverable.md");
    expect(click).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 1050));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-download");
  });

  it("raises ApiError on failed download and never clicks a download link", async () => {
    const click = vi.fn();
    vi.stubGlobal("window", { localStorage: { getItem: () => null } });
    vi.stubGlobal("document", { createElement: () => ({ click }), body: { appendChild: vi.fn() } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "Artifact not found" }), { status: 404 })));
    const createObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL, revokeObjectURL: vi.fn() }));

    await expect(downloadArtifact("missing")).rejects.toBeInstanceOf(ApiError);
    expect(click).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
