import type { Metadata } from "next";
import Link from "next/link";
import OssGuidesHub from "@/components/docs/OssGuidesHub";

export const metadata: Metadata = {
  title: "Documentation & How-To Guides | FlightPlan Mission Control",
  description:
    "Beginner-friendly step-by-step Mission Control walkthroughs with real screenshots, plus the reference manual for self-hosted operators.",
};

export default function DocsLandingPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 pb-24 pt-8 sm:px-6">
      <header className="rounded-2xl border border-white/10 bg-gradient-to-br from-cyan-500/10 via-white/[0.03] to-transparent p-6 sm:p-8">
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-cyan-300">Docs &amp; guides</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Learn Mission Control one step at a time
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
          Short, practical how-to guides with real screenshots of your self-hosted panel. No jargon walls — just click-by-click steps, what you should see, and quick answers when something looks different.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/setup"
            className="inline-flex min-h-[42px] items-center rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
          >
            First-time setup →
          </Link>
          <Link
            href="/docs/reference"
            className="inline-flex min-h-[42px] items-center rounded-lg border border-white/15 bg-white/[0.04] px-4 text-xs font-medium text-white hover:bg-white/10"
          >
            Reference manual
          </Link>
          <Link
            href="/docs/guides/install-with-docker-compose"
            className="inline-flex min-h-[42px] items-center rounded-lg border border-cyan-400/35 bg-cyan-400/10 px-4 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20"
          >
            Install with Docker Compose
          </Link>
          <Link
            href="/docs/guides/connect-flightplan-assistant-token"
            className="inline-flex min-h-[42px] items-center rounded-lg border border-white/15 bg-white/[0.04] px-4 text-xs font-medium text-white hover:bg-white/10"
          >
            Set up the FlightPlan Assistant
          </Link>
        </div>
      </header>

      <OssGuidesHub />
    </div>
  );
}
