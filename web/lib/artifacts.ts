/** Typed client and pure helpers for Tier 1.5 artifacts. */

import { ApiError, apiFetch, apiUrl, getToken } from "./api";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const PREVIEW_MAX_CHARS = 64 * 1024;

export type ArtifactPreviewKind = "text" | "markdown" | "json" | "none";
export type ArtifactIconKind = "markdown" | "json" | "text" | "image" | "pdf" | "code" | "archive" | "file";

export interface Artifact {
  id: string;
  project_id: string;
  task_id: string | null;
  agent_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  uploaded_by_type: string;
  uploaded_by_id: string;
  created_at: string;
  preview_kind: ArtifactPreviewKind;
}

export interface ArtifactListResult {
  items: Artifact[];
  total: number;
}

export interface ArtifactPreview {
  artifact_id: string;
  preview_kind: ArtifactPreviewKind;
  text: string | null;
  truncated: boolean;
}

export interface ArtifactListParams {
  project_id?: string | null;
  task_id?: string | null;
  agent_id?: string | null;
  limit?: number | null;
  offset?: number | null;
}

export interface ArtifactUploadInput {
  file: Blob | null | undefined;
  project_id: string;
  task_id?: string | null;
  agent_id?: string | null;
  filename?: string;
}

const ALLOWED_EXACT_MIMES = new Set([
  "application/json",
  "application/markdown",
  "application/pdf",
]);
const MIME_TOKEN_RE = /^[a-z0-9!#$&^_.+-]+$/i;
const CODE_EXTENSIONS = new Set(["sh", "py", "ts", "tsx", "js", "jsx", "yml", "yaml", "toml", "xml", "html", "css"]);
const ARCHIVE_EXTENSIONS = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z"]);

function baseMime(mime: string | null | undefined): string {
  return (mime ?? "").split(";", 1)[0].trim().toLowerCase();
}

function extensionOf(filename: string | null | undefined): string {
  const clean = (filename ?? "").split("?")[0].toLowerCase();
  const base = clean.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1) : "";
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unitIndex]}`;
}

export function previewKindFromMime(
  mime: string | null | undefined,
  filename?: string | null,
): ArtifactPreviewKind {
  const type = baseMime(mime);
  const ext = extensionOf(filename);
  if (type === "text/markdown" || type === "application/markdown" || ext === "md" || ext === "markdown") {
    return "markdown";
  }
  if (type === "application/json" || type.endsWith("+json") || ext === "json") {
    return "json";
  }
  if (type.startsWith("text/") || ext === "txt" || ext === "log") {
    // Includes text/html: callers render preview text inside plain <pre> only.
    return "text";
  }
  return "none";
}

export function isAllowedMimeType(mime: string | null | undefined): boolean {
  const type = baseMime(mime);
  const [major, minor, extra] = type.split("/");
  if (!major || !minor || extra !== undefined || !MIME_TOKEN_RE.test(major) || !MIME_TOKEN_RE.test(minor)) {
    return false;
  }
  return type.startsWith("text/") || type.startsWith("image/") || ALLOWED_EXACT_MIMES.has(type);
}

export function truncatePreviewText(
  text: string,
  maxLength: number = PREVIEW_MAX_CHARS,
): { text: string; truncated: boolean } {
  const source = String(text ?? "");
  const limit = Math.max(0, Math.floor(Number.isFinite(maxLength) ? maxLength : PREVIEW_MAX_CHARS));
  if (source.length <= limit) return { text: source, truncated: false };
  let end = limit;
  if (end > 0) {
    const code = source.charCodeAt(end - 1);
    const next = source.charCodeAt(end);
    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      end -= 1;
    }
  }
  let sliced = source.slice(0, end);
  if (sliced.endsWith("\r") && source.charAt(end) === "\n") {
    sliced = sliced.slice(0, -1);
  }
  return { text: sliced, truncated: true };
}

export function buildArtifactQuery(params: ArtifactListParams = {}): string {
  const search = new URLSearchParams();
  const ordered: Array<[string, string | number | null | undefined]> = [
    ["project_id", params.project_id],
    ["task_id", params.task_id],
    ["agent_id", params.agent_id],
    ["limit", params.limit],
    ["offset", params.offset],
  ];
  for (const [key, value] of ordered) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

function cleanFilenamePart(value: string | null | undefined): string {
  const withoutPaths = (value ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  return withoutPaths.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
}

export function buildArtifactUploadFormData(input: ArtifactUploadInput): FormData {
  const projectId = (input.project_id ?? "").trim();
  if (!projectId) throw new Error("A project is required to upload an artifact.");
  if (!input.file || typeof input.file.size !== "number") {
    throw new Error("Choose a file to upload.");
  }
  if (input.file.size > MAX_UPLOAD_BYTES) {
    throw new Error("File exceeds the 8 MiB upload limit.");
  }
  const namedFile = input.file as unknown as { name?: unknown };
  const blobName = typeof namedFile.name === "string" ? namedFile.name : "";
  const filename = cleanFilenamePart(input.filename) || cleanFilenamePart(blobName) || "artifact.bin";

  const form = new FormData();
  form.append("file", input.file, filename);
  form.append("project_id", projectId);
  const taskId = input.task_id?.trim();
  if (taskId) form.append("task_id", taskId);
  const agentId = input.agent_id?.trim();
  if (agentId) form.append("agent_id", agentId);
  return form;
}

export function filenameFromContentDisposition(
  header: string | null | undefined,
  fallback = "artifact.bin",
): string {
  const safeFallback = cleanFilenamePart(fallback) || "artifact.bin";
  if (!header) return safeFallback;

  const encodedMatch = /(?:^|;)\s*filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encodedMatch) {
    try {
      const decoded = cleanFilenamePart(decodeURIComponent(encodedMatch[1].trim()));
      if (decoded) return decoded;
    } catch {
      // Fall through to plain filename or safe fallback.
    }
  }
  const quotedMatch = /(?:^|;)\s*filename="((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quotedMatch) {
    const unescaped = quotedMatch[1].replace(/\\(.)/g, "$1");
    return cleanFilenamePart(unescaped) || safeFallback;
  }
  const plainMatch = /(?:^|;)\s*filename=([^;]+)/i.exec(header);
  if (plainMatch) {
    return cleanFilenamePart(plainMatch[1].replace(/^"|"$/g, "")) || safeFallback;
  }
  return safeFallback;
}

export function artifactIconKind(mime: string | null | undefined, filename?: string | null): ArtifactIconKind {
  const type = baseMime(mime);
  const ext = extensionOf(filename);
  const preview = previewKindFromMime(type, filename);
  if (preview === "markdown") return "markdown";
  if (preview === "json") return "json";
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (ARCHIVE_EXTENSIONS.has(ext) || type === "application/zip" || type === "application/gzip") return "archive";
  if (preview === "text") return "text";
  if (CODE_EXTENSIONS.has(ext)) return "code";
  return "file";
}

export async function uploadArtifactForm(formData: FormData): Promise<Artifact> {
  return apiFetch<Artifact>("/api/mc/artifacts", { method: "POST", body: formData });
}

export const artifactsApi = {
  list: async (params: ArtifactListParams = {}): Promise<ArtifactListResult> => {
    const result = await apiFetch<ArtifactListResult | null>(`/api/mc/artifacts${buildArtifactQuery(params)}`);
    const items = result && Array.isArray(result.items) ? result.items : [];
    const total = result && typeof result.total === "number" ? result.total : items.length;
    return { items, total };
  },
  get: (id: string) => apiFetch<Artifact>(`/api/mc/artifacts/${encodeURIComponent(id)}`),
  preview: (id: string) => apiFetch<ArtifactPreview>(`/api/mc/artifacts/${encodeURIComponent(id)}/preview`),
  upload: (input: ArtifactUploadInput) => uploadArtifactForm(buildArtifactUploadFormData(input)),
  uploadForm: uploadArtifactForm,
  remove: (id: string) => apiFetch<void>(`/api/mc/artifacts/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export async function downloadArtifact(id: string, fallbackFilename = "artifact.bin"): Promise<string> {
  const headers: Record<string, string> = { Accept: "*/*" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(apiUrl(`/api/mc/artifacts/${encodeURIComponent(id)}/content`), {
    method: "GET",
    headers,
    cache: "no-store",
  });
  if (!response.ok) {
    let body: unknown;
    let detail = `Download failed with status ${response.status}`;
    try {
      body = await response.json();
      const candidate = body && typeof body === "object" ? (body as { detail?: unknown }).detail : null;
      if (typeof candidate === "string" && candidate.trim()) detail = candidate;
    } catch {
      // Keep status-based message for non-JSON error responses.
    }
    throw new ApiError(response.status, detail, body);
  }

  const blob = await response.blob();
  const filename = filenameFromContentDisposition(
    response.headers.get("content-disposition"),
    fallbackFilename,
  );
  const objectUrl = URL.createObjectURL(blob);
  let anchor: HTMLAnchorElement | null = null;
  try {
    anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor?.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  return filename;
}
