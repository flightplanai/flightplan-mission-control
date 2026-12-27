import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getCategoryNeighbors,
  getOssGuideBySlug,
  getRelatedOssGuides,
  totalGuideCount,
} from "@/lib/ossGuides";
import GuideStepsClient from "./GuideStepsClient";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const guide = getOssGuideBySlug(slug);
  if (!guide) return { title: "Guide not found" };
  return {
    title: `${guide.title} | Mission Control How-To Guides`,
    description: guide.summary,
  };
}

export default async function OssGuideDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const guide = getOssGuideBySlug(slug);
  if (!guide) notFound();

  const related = getRelatedOssGuides(guide, 3);
  const { prev, next } = getCategoryNeighbors(guide);

  return (
    <article className="mx-auto max-w-4xl space-y-6 px-4 pb-24 pt-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Link href="/docs" className="text-cyan-300 hover:text-cyan-200">How-to guides</Link>
        <span aria-hidden>/</span>
        <Link href={`/docs?category=${encodeURIComponent(guide.category)}`} className="hover:text-white">{guide.category}</Link>
        <span aria-hidden>/</span>
        <span className="text-white/80">{guide.title}</span>
      </nav>

      <header className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2.5 py-0.5 text-cyan-200">{guide.category}</span>
          <span>{guide.readingMinutes} min read</span>
          <span aria-hidden>·</span>
          <span className="capitalize">{guide.audience}</span>
          <span aria-hidden>·</span>
          <span>{guide.steps.length} steps with screenshots</span>
        </div>
        <h1 className="mt-3 text-2xl font-semibold leading-tight text-white sm:text-3xl">{guide.title}</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">{guide.summary}</p>
        {guide.prerequisites && guide.prerequisites.length > 0 ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-surface/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-cyan-200">Before you start</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-300">
              {guide.prerequisites.map((p, i) => (
                <li key={`pr-${i}`}>{p}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </header>

      <GuideStepsClient guide={guide} related={related} />

      <div className="flex flex-wrap items-stretch justify-between gap-3 border-t border-white/10 pt-6">
        {prev ? (
          <Link href={`/docs/guides/${prev.slug}`} className="min-h-[44px] rounded-lg border border-white/10 px-4 py-2.5 text-xs text-cyan-200 hover:bg-white/5">
            ← Previous: {prev.title}
          </Link>
        ) : <span />}
        {next ? (
          <Link href={`/docs/guides/${next.slug}`} className="min-h-[44px] rounded-lg border border-white/10 px-4 py-2.5 text-xs text-cyan-200 hover:bg-white/5">
            Next: {next.title} →
          </Link>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <Link href="/docs" className="text-cyan-300 hover:text-cyan-200">← Browse all {totalGuideCount()} how-to guides</Link>
        <Link href="/docs/reference" className="hover:text-white">Open reference manual</Link>
      </div>
    </article>
  );
}
