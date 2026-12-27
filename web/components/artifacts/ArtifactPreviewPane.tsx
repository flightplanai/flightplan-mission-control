"use client";

import { Download, Trash2 } from "lucide-react";

import { type Artifact, type ArtifactPreview, formatBytes } from "@/lib/artifacts";
import { formatDateTime } from "@/lib/format";
import { Badge, Button, Card, CopyButton, EmptyState, ErrorState, LoadingState, MetaItem } from "@/components/ui";
import { ArtifactKindIcon } from "./ArtifactIcon";

export function ArtifactPreviewPane({
  artifact,
  projectName,
  taskTitle,
  preview,
  previewLoading,
  previewError,
  onRetryPreview,
  onDownload,
  downloadingId,
  onRequestDelete,
}: {
  artifact: Artifact | null;
  projectName?: string;
  taskTitle?: string;
  preview: ArtifactPreview | null;
  previewLoading: boolean;
  previewError: string | null;
  onRetryPreview: () => void;
  onDownload: (artifact: Artifact) => void;
  downloadingId: string | null;
  onRequestDelete: (artifact: Artifact) => void;
}) {
  if (!artifact) {
    return (
      <Card className="min-w-0 overflow-hidden" data-testid="artifact-detail-empty">
        <EmptyState
          title="Select an artifact"
          description="Choose a deliverable from the list to inspect its metadata, preview text or download the original bytes."
          className="m-5 py-16"
        />
      </Card>
    );
  }

  const isPreviewable = artifact.preview_kind !== "none";

  return (
    <Card className="min-w-0 overflow-hidden" data-testid={`artifact-detail-${artifact.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line/10 p-4 sm:p-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line/15 bg-raised/60 text-accent">
            <ArtifactKindIcon contentType={artifact.content_type} filename={artifact.filename} className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="break-all text-base font-semibold tracking-tight text-ink">{artifact.filename}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge tone={artifact.preview_kind === "none" ? "neutral" : "accent"}>{artifact.preview_kind}</Badge>
              <span className="break-all font-mono text-[11px] text-faint">{artifact.content_type}</span>
            </div>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onDownload(artifact)}
            loading={downloadingId === artifact.id}
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            Download
          </Button>
          <Button variant="danger" size="sm" onClick={() => onRequestDelete(artifact)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Delete
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-3">
        <MetaItem label="Size">{formatBytes(artifact.size_bytes)}</MetaItem>
        <MetaItem label="SHA-256">
          <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
            <code className="break-all font-mono text-xs" title={artifact.sha256}>
              {artifact.sha256.slice(0, 16)}…
            </code>
            <CopyButton text={artifact.sha256} label="Copy hash" variant="ghost" className="h-6 px-1.5 text-[11px]" />
          </span>
        </MetaItem>
        <MetaItem label="Created">
          <span title={artifact.created_at}>{formatDateTime(artifact.created_at)}</span>
        </MetaItem>
        <MetaItem label="Uploaded by">
          <span className="break-all" title={artifact.uploaded_by_id}>
            {artifact.uploaded_by_type} · {artifact.uploaded_by_id.slice(0, 8)}
          </span>
        </MetaItem>
        <MetaItem label="Project">{projectName ?? artifact.project_id.slice(0, 8)}</MetaItem>
        <MetaItem label="Task">{artifact.task_id ? taskTitle ?? artifact.task_id.slice(0, 8) : "No task association"}</MetaItem>
      </dl>

      <div className="border-t border-line/10 p-4 sm:p-5">
        {!isPreviewable ? (
          <div className="rounded-xl border border-dashed border-line/20 bg-bg/40 px-5 py-10 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-line/15 bg-raised/60 text-muted">
              <ArtifactKindIcon contentType={artifact.content_type} filename={artifact.filename} className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-ink">Preview not available for this file type</p>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              Images, PDFs and binary deliverables are never rendered inline. Download the file to inspect it with a trusted viewer.
            </p>
            <div className="mt-5 flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => onDownload(artifact)} loading={downloadingId === artifact.id}>
                <Download className="h-3.5 w-3.5" aria-hidden />
                Download {formatBytes(artifact.size_bytes)} file
              </Button>
            </div>
          </div>
        ) : (
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="mc-label">Source preview</p>
              <span className="text-[11px] text-faint">Rendered as plain text · never executed</span>
            </div>
            {preview?.truncated && (
              <div className="mb-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
                Truncated preview — showing the first 64 KiB. Download the file for the complete content.
              </div>
            )}
            {previewLoading ? (
              <LoadingState label="Loading preview" />
            ) : previewError ? (
              <ErrorState message={previewError} onRetry={onRetryPreview} />
            ) : preview?.text ? (
              <pre className="max-h-[60vh] max-w-full overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line/15 bg-bg/60 p-4 font-mono text-xs leading-relaxed text-ink">
                {preview.text}
              </pre>
            ) : (
              <div className="rounded-xl border border-dashed border-line/20 bg-bg/30 px-4 py-8 text-center text-xs text-muted">
                This file is empty.
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
