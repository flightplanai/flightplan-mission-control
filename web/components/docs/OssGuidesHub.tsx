"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getOssGuideCategories, searchOssGuides, totalGuideCount } from "@/lib/ossGuides";
export default function OssGuidesHub() {
  const categories = useMemo(() => ["All", ...getOssGuideCategories()], []);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [audience, setAudience] = useState("all");

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const c = p.get("category");
      if (c && categories.includes(c)) setCategory(c);
      const q = p.get("q");
      if (q) setQuery(q);
    } catch {}
  }, [categories]);

  const results = useMemo(() => searchOssGuides(query, { category, audience }), [query, category, audience]);

  const popular = ["Docker Compose install", "agent token", "Kanban board", "approvals", "BYOK model", "schedules", "MCP", "quickstart"];

  return (
    <section aria-label="How-to guides library" className="space-y-5">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-6">
        <label htmlFor="oss-guide-search" className="block text-sm font-medium text-white">
          What do you want to do?
        </label>
        <input
          id="oss-guide-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search how-to guides (for example: install Docker, add BYOK key, approve task, create schedule)"
          className="mt-2 min-h-[46px] w-full rounded-xl border border-white/15 bg-surface px-4 text-sm text-white placeholder:text-muted focus:border-cyan-400/60 focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Popular searches">
          <span className="text-xs text-muted">Popular:</span>
          {popular.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setQuery(p)}
              className="min-h-[32px] rounded-full border border-white/10 bg-white/[0.04] px-3 text-xs text-cyan-200 hover:bg-white/10"
            >
              {p}
            </button>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by category">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className={`min-h-[36px] rounded-full border px-3 text-xs font-medium transition ${
                category === c
                  ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-100"
                  : "border-white/10 bg-white/[0.03] text-muted hover:text-white"
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-muted" role="group" aria-label="Filter by level">
            {[
              { id: "all", label: "All levels" },
              { id: "beginner", label: "Beginner" },
              { id: "intermediate", label: "Intermediate" },
            ].map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={audience === a.id}
                onClick={() => setAudience(a.id)}
                className={`min-h-[32px] rounded-md px-2.5 py-1 ${audience === a.id ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}
              >
                {a.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted" aria-live="polite">
            Showing <span className="font-semibold text-white">{results.length}</span> of {totalGuideCount()} guides
          </p>
        </div>
      </div>

      {results.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-8 text-center">
          <p className="text-sm font-medium text-white">No guides matched &ldquo;{query}&rdquo;</p>
          <p className="mt-1 text-xs text-muted">Try fewer words, or clear filters to browse every step-by-step walkthrough.</p>
          <button
            type="button"
            onClick={() => { setQuery(""); setCategory("All"); setAudience("all"); }}
            className="mt-4 min-h-[40px] rounded-lg border border-cyan-400/40 px-4 text-xs font-medium text-cyan-200 hover:bg-cyan-400/10"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {results.map((g) => (
            <Link
              key={g.slug}
              href={`/docs/guides/${g.slug}`}
              className="group flex flex-col justify-between rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-cyan-400/40 hover:bg-white/[0.05]"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                  <span className="rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 text-cyan-200">{g.category}</span>
                  <span>{g.readingMinutes} min read</span>
                </div>
                <h3 className="mt-2.5 text-[15px] font-semibold leading-snug text-white group-hover:text-cyan-200">{g.title}</h3>
                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{g.summary}</p>
              </div>
              <div className="mt-4 flex items-center justify-between text-xs text-cyan-300">
                <span>{g.steps.length} illustrated steps</span>
                <span aria-hidden>Read guide →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
