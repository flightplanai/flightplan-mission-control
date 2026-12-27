"use client";

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import {
  filesApi,
  fileDisplayName,
  formatBytes,
  formatWhen,
  type ArtifactFile,
} from "@/lib/integrations";
import {
  Alert,
  IconDownload,
  IconFolder,
  IconRefresh,
  IconSpinner,
  IconTrash,
  IconUpload,
  btnDangerCls,
  btnGhostCls,
  btnSecondaryCls,
  cn,
  inputCls,
} from "./ui";

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === "string" && err ? err : "Something went wrong.";
}

/**
 * Browse, upload, download and delete artifact files via `/api/mc/files`.
 * The API applies the configured storage driver and key prefix.
 */
export default function FileBrowser({ enabled = false }: { enabled?: boolean }) {
  const [files, setFiles] = useState<ArtifactFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [prefix, setPrefix] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prefixId = useId();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setFiles(await filesApi.list());
    } catch (err) {
      setFiles(null);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      void load();
    } else {
      setFiles(null);
      setError(null);
    }
  }, [enabled, load]);

  const onPickFile = () => {
    setNotice(null);
    setError(null);
    inputRef.current?.click();
  };

  const onFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!picked) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      await filesApi.upload(picked, prefix.trim() || undefined);
      setNotice(`Uploaded “${picked.name}”.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const onDownload = async (file: ArtifactFile) => {
    setBusyId(file.id);
    setError(null);
    setNotice(null);
    try {
      const blob = await filesApi.download(file.id);
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileDisplayName(file).split("/").pop() || file.id;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setNotice(`Downloaded “${fileDisplayName(file)}”.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const onDelete = async (file: ArtifactFile) => {
    setBusyId(file.id);
    setError(null);
    setNotice(null);
    try {
      await filesApi.remove(file.id);
      setConfirmId(null);
      setNotice(`Deleted “${fileDisplayName(file)}”.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const count = files ? files.length : 0;

  return (
    <section
      aria-labelledby="artifact-files-heading"
      data-testid="s3-files"
      className="mt-5 border-t border-white/10 pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="artifact-files-heading" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <IconFolder className="h-4 w-4 text-muted" />
            Artifact files
            {files ? (
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-muted">
                {count}
              </span>
            ) : null}
          </h3>
          <p className="mt-1 text-xs text-muted">
            Files are stored through the saved driver and prefix. Uploads, downloads and deletes go through{" "}
            <code className="rounded bg-surface/80 px-1 py-0.5 font-mono text-[11px] text-ink/80">/api/mc/files</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => void load()}
            disabled={loading || uploading}
            data-testid="s3-files-refresh"
          >
            <IconRefresh className={cn("h-4 w-4", loading && "animate-spin motion-reduce:animate-none")} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-3">
          <Alert tone="error" testId="s3-files-error">
            {error}
            <button
              type="button"
              onClick={() => void load()}
              className="ml-2 underline underline-offset-2 hover:text-white"
            >
              Retry
            </button>
          </Alert>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="mt-3 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
          {notice}
        </p>
      ) : null}

      {!enabled ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-3 text-sm text-ink/80">
          <span>Enable and save this integration to browse your stored files.</span>
          <button type="button" className={btnSecondaryCls} onClick={() => void load()} disabled={loading}>
            {loading ? <IconSpinner /> : null}
            Try loading files
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-[180px] flex-1">
              <label htmlFor={prefixId} className="mb-1 block text-xs font-medium text-muted">
                Upload prefix <span className="font-normal text-faint">(optional)</span>
              </label>
              <input
                id={prefixId}
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="artifacts/run-42/"
                className={inputCls}
                data-testid="s3-upload-prefix"
                disabled={uploading}
              />
            </div>
            <input
              ref={inputRef}
              type="file"
              className="sr-only"
              onChange={(e) => void onFileSelected(e)}
              data-testid="s3-file-upload-input"
              tabIndex={-1}
            />
            <button
              type="button"
              className={btnSecondaryCls}
              onClick={onPickFile}
              disabled={uploading}
              data-testid="s3-file-upload-button"
            >
              {uploading ? <IconSpinner /> : <IconUpload className="h-4 w-4" />}
              {uploading ? "Uploading…" : "Upload file"}
            </button>
          </div>

          <div className="mt-4">
            {loading && !files ? (
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-6 text-sm text-muted">
                <IconSpinner />
                Loading files…
              </div>
            ) : files && files.length > 0 ? (
              <ul
                className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-bg/40"
                data-testid="s3-files-list"
              >
                {files.map((file) => {
                  const name = fileDisplayName(file);
                  const busy = busyId === file.id;
                  const confirming = confirmId === file.id;
                  return (
                    <li
                      key={file.id}
                      data-testid="s3-file-row"
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-ink/80">
                        <IconFolder className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="truncate text-sm font-medium text-ink" title={name}>
                          {name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                          <span>{formatBytes(file.size)}</span>
                          {file.content_type ? <span className="truncate">{file.content_type}</span> : null}
                          {file.created_at ? <span>{formatWhen(file.created_at)}</span> : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {confirming ? (
                          <>
                            <span className="text-xs text-rose-200">Delete this file?</span>
                            <button
                              type="button"
                              className={btnDangerCls}
                              onClick={() => void onDelete(file)}
                              disabled={busy}
                              data-testid="s3-file-delete-confirm"
                            >
                              {busy ? <IconSpinner /> : <IconTrash className="h-4 w-4" />}
                              Confirm
                            </button>
                            <button
                              type="button"
                              className={btnGhostCls}
                              onClick={() => setConfirmId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={btnGhostCls}
                              onClick={() => void onDownload(file)}
                              disabled={busy}
                              data-testid="s3-file-download"
                              aria-label={`Download ${name}`}
                            >
                              {busy ? <IconSpinner /> : <IconDownload className="h-4 w-4" />}
                              <span className="hidden sm:inline">Download</span>
                            </button>
                            <button
                              type="button"
                              className={cn(btnGhostCls, "text-rose-200 hover:bg-rose-500/10 hover:text-rose-100")}
                              onClick={() => setConfirmId(file.id)}
                              disabled={busy}
                              data-testid="s3-file-delete"
                              aria-label={`Delete ${name}`}
                            >
                              <IconTrash className="h-4 w-4" />
                              <span className="hidden sm:inline">Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div
                className="rounded-lg border border-dashed border-white/15 bg-white/[0.02] px-3 py-6 text-center text-sm text-muted"
                data-testid="s3-files-empty"
              >
                No files yet. Upload one to get started.
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
