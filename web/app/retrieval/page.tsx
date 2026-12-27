"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";
import {
  buildSearchPath,
  modeDescription,
  normalizeScoreForBar,
  scoreDistribution,
  sourceBadgeLabel,
  type RetrievalMode,
  type RetrievalSource,
  type VectorIndexStatus,
  type VectorReindexResponse,
  type VectorSearchForm,
  type VectorSearchResponse,
  type VectorSearchResult,
} from "@/lib/vectorSearch";

interface ProjectOption {
  id: string;
  name: string;
}

const SUGGESTIONS = ["canary rollout", "deployment checklist", "incident response"];

export default function RetrievalPage() {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<RetrievalMode>("hybrid");
  const [vectorWeight, setVectorWeight] = useState(0.5);
  const [projectId, setProjectId] = useState("");
  const [source, setSource] = useState<RetrievalSource>("all");

  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [status, setStatus] = useState<VectorIndexStatus | null>(null);
  const [results, setResults] = useState<VectorSearchResult[]>([]);
  const [searched, setSearched] = useState(false);
  const [lastSearch, setLastSearch] = useState<{ total: number; mode: string } | null>(null);

  const [loading, setLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const st = await apiFetch<VectorIndexStatus>("/api/mc/memory/vector/status");
      setStatus(st);
    } catch {
      // Status strip falls back to a neutral message; search errors surface separately.
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    let cancelled = false;
    apiFetch<{ items: ProjectOption[]; total: number }>("/api/mc/projects")
      .then((data) => {
        if (!cancelled && Array.isArray(data?.items)) setProjects(data.items);
      })
      .catch(() => {
        // Project dropdown still offers "All accessible projects".
      });
    return () => {
      cancelled = true;
    };
  }, [refreshStatus]);

  const runSearch = useCallback(
    async (overrideQuery?: string) => {
      const q = (overrideQuery !== undefined ? overrideQuery : query).trim();
      if (!q) {
        setError("Enter a search query to run hybrid retrieval.");
        return;
      }
      if (overrideQuery !== undefined) setQuery(overrideQuery);
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const form: VectorSearchForm = {
          query: q,
          mode,
          vectorWeight,
          projectId,
          source,
        };
        const data = await apiFetch<VectorSearchResponse>(buildSearchPath(form));
        setResults(Array.isArray(data.results) ? data.results : []);
        setLastSearch({ total: data.total ?? data.results?.length ?? 0, mode: data.mode || mode });
        setSearched(true);
        void refreshStatus();
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          setError("You do not have permission to search this project.");
        } else {
          setError(errorMessage(err, "Search failed. Please try again."));
        }
      } finally {
        setLoading(false);
      }
    },
    [query, mode, vectorWeight, projectId, source, refreshStatus],
  );

  const runReindex = useCallback(async () => {
    setReindexing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<VectorReindexResponse>("/api/mc/memory/vector/reindex", {
        method: "POST",
        body: { source: "all" },
      });
      setNotice(
        `Reindexed ${res.indexed} items (${res.updated} updated, ${res.unchanged} unchanged, ${res.removed} removed).`,
      );
      await refreshStatus();
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setError("Reindexing is only available to human operators.");
      } else {
        setError(errorMessage(err, "Reindex failed. Please try again."));
      }
    } finally {
      setReindexing(false);
    }
  }, [refreshStatus]);

  const dist = scoreDistribution(results);
  const statusLine = searched && lastSearch
    ? `Found ${lastSearch.total} results in ${lastSearch.mode} mode`
    : status
      ? `Index ready — ${status.indexed_count} vectors indexed (${status.backend}, ${status.dim}d)`
      : "Checking local index status…";

  return (
    <div data-testid="retrieval-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Memory & Knowledge"
        title="Hybrid retrieval"
        description="Combines SQLite FTS5 keyword ranking with offline vector embeddings across memories and knowledge you can access."
      />

      <Card className="min-w-0">
        <CardHeader
          title="Search workspace memory & knowledge"
          description="Embeddings are deterministic 256-d local feature-hashing vectors computed on this server — zero model downloads, zero network calls."
        />
        <CardBody className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className="flex flex-col gap-1.5 md:col-span-2 xl:col-span-2">
              <label htmlFor="retrieval-q" className="text-xs font-medium text-muted">
                Query
              </label>
              <Input
                id="retrieval-q"
                data-testid="retrieval-query-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void runSearch();
                  }
                }}
                placeholder="Search runbooks, preferences, deployment notes…"
                maxLength={300}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="retrieval-mode" className="text-xs font-medium text-muted">
                Mode
              </label>
              <Select
                id="retrieval-mode"
                wrapperClassName="w-full"
                data-testid="retrieval-mode-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as RetrievalMode)}
              >
                <option value="hybrid">Hybrid (default)</option>
                <option value="fts">Keyword FTS5</option>
                <option value="vector">Vector only</option>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="retrieval-weight" className="flex items-center justify-between text-xs font-medium text-muted">
                <span>Vector weight</span>
                <span data-testid="retrieval-weight-value" className="tabular text-sky-300">
                  {vectorWeight.toFixed(1)}
                </span>
              </label>
              <div className="flex h-10 items-center rounded-lg border border-line/20 bg-bg/70 px-3">
                <input
                  id="retrieval-weight"
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  data-testid="retrieval-weight-slider"
                  value={vectorWeight}
                  disabled={mode !== "hybrid"}
                  onChange={(e) => setVectorWeight(Number(e.target.value))}
                  className="w-full accent-cyan-300 disabled:opacity-50"
                  aria-label="Vector weight"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="retrieval-project" className="text-xs font-medium text-muted">
                Project
              </label>
              <Select
                id="retrieval-project"
                wrapperClassName="w-full"
                data-testid="retrieval-project-select"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">All accessible projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="retrieval-source" className="text-xs font-medium text-muted">
                Source
              </label>
              <Select
                id="retrieval-source"
                wrapperClassName="w-full"
                data-testid="retrieval-source-select"
                value={source}
                onChange={(e) => setSource(e.target.value as RetrievalSource)}
              >
                <option value="all">All sources</option>
                <option value="memory">Memory</option>
                <option value="knowledge">Knowledge</option>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              data-testid="retrieval-search-button"
              onClick={() => void runSearch()}
              loading={loading}
              disabled={loading}
            >
              <Search className="h-4 w-4" aria-hidden />
              Search
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="retrieval-reindex-button"
              onClick={() => void runReindex()}
              loading={reindexing}
              disabled={reindexing}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Rebuild index
            </Button>
          </div>

          <div
            data-testid="retrieval-status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-400/20 bg-sky-400/[0.05] px-3.5 py-2.5 text-xs text-sky-200"
          >
            <span>{statusLine}</span>
            {searched && status && (
              <span className="text-slate-300">
                {status.indexed_count} vectors indexed ({status.backend}, {status.dim}d)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-faint">Try:</span>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                data-testid="retrieval-suggestion-chip"
                onClick={() => void runSearch(s)}
                className="rounded-full border border-cyan-400/25 bg-cyan-400/10 px-3 py-1 text-xs text-cyan-200 transition-colors hover:border-cyan-400/50 hover:bg-cyan-400/20"
              >
                {s}
              </button>
            ))}
          </div>

          {error && <Alert tone="error">{error}</Alert>}
          {notice && <Alert tone="info">{notice}</Alert>}
        </CardBody>
      </Card>

      <div data-testid="retrieval-results" className="min-w-0">
        {searched && !loading && results.length > 0 && (
          <div className="min-w-0 space-y-3">
            <p className="text-xs text-muted">
              Score range {dist.min.toFixed(3)} – {dist.max.toFixed(3)} · avg {dist.avg.toFixed(3)} ·{" "}
              {modeDescription(mode)}
            </p>
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {results.map((r) => {
                const isKnowledge = r.source_type === "knowledge";
                return (
                  <Card key={`${r.source_type}-${r.id}`} data-testid="retrieval-result-card" className="min-w-0">
                    <CardBody className="flex h-full flex-col gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={isKnowledge ? "sky" : "accent"}>
                          {sourceBadgeLabel(r.source_type)}
                        </Badge>
                        <Badge tone="neutral">{r.project_name}</Badge>
                        <span className="text-xs text-faint">{r.kind}</span>
                      </div>

                      <h3 className="break-words text-base font-bold text-slate-100">{r.title}</h3>
                      <p className="text-sm text-muted break-words">{r.excerpt}</p>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="rounded-md border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 text-xs tabular text-cyan-200">
                          Score {r.score.toFixed(3)}
                        </span>
                        <span className="rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 text-xs tabular text-sky-200">
                          FTS {r.fts_score.toFixed(3)}
                        </span>
                        <span className="rounded-md border border-line/20 bg-raised/60 px-2 py-0.5 text-xs tabular text-slate-200">
                          Vec {r.vector_score.toFixed(3)}
                        </span>
                      </div>

                      <div className="mt-auto h-1.5 overflow-hidden rounded-full bg-raised/80" aria-hidden>
                        <div
                          className="h-full rounded-full bg-sky-400"
                          style={{ width: `${Math.round(normalizeScoreForBar(r.score) * 100)}%` }}
                        />
                      </div>

                      <Link
                        href={isKnowledge ? "/knowledge" : "/memory"}
                        className="mt-1 inline-flex text-xs font-medium text-accent hover:underline"
                      >
                        {isKnowledge ? "Open in Knowledge →" : "Open in Memory →"}
                      </Link>
                    </CardBody>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {searched && !loading && results.length === 0 && (
          <Card data-testid="retrieval-empty" className="min-w-0">
            <CardBody className="space-y-2 text-center">
              <p className="text-sm font-medium text-ink">No matching memories or knowledge documents found.</p>
              <p className="text-xs text-muted">
                Try fewer keywords, switch between Hybrid / Keyword FTS5 / Vector modes, or click Reindex index to refresh embeddings.
              </p>
            </CardBody>
          </Card>
        )}

        {!searched && (
          <Card className="min-w-0">
            <CardBody className="space-y-1.5">
              <p className="text-sm font-medium text-ink">Ready to search your accessible context</p>
              <p className="text-xs text-muted">
                Enter a query above or pick a suggestion chip. Results are automatically filtered to projects and items your account can access.
              </p>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
