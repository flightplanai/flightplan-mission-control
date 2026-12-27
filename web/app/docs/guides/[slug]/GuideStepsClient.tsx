"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { OssGuide } from "@/lib/ossGuides";
import { parseOssInline } from "@/lib/ossGuides";

function renderInlineProse(text: string) {
  return parseOssInline(text).map((t, i) => {
    if (t.type === "code") {
      return <code key={i} className="rounded bg-cyan-400/10 px-1.5 py-0.5 font-mono text-[0.9em] text-cyan-100">{t.text}</code>;
    }
    if (t.type === "bold") {
      return <strong key={i} className="font-semibold text-white">{t.text}</strong>;
    }
    return <span key={i}>{t.text}</span>;
  });
}

export default function GuideStepsClient({
  guide,
  related,
}: {
  guide: OssGuide;
  related: OssGuide[];
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  const close = useCallback(() => setOpenIdx(null), []);
  const stepPrev = useCallback(() => {
    setOpenIdx((cur) => (cur === null ? null : (cur - 1 + guide.steps.length) % guide.steps.length));
  }, [guide.steps.length]);
  const stepNext = useCallback(() => {
    setOpenIdx((cur) => (cur === null ? null : (cur + 1) % guide.steps.length));
  }, [guide.steps.length]);

  useEffect(() => {
    if (openIdx === null) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") stepPrev();
      else if (e.key === "ArrowRight") stepNext();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [openIdx, close, stepPrev, stepNext]);

  const active = openIdx !== null ? guide.steps[openIdx] : null;

  return (
    <div className="space-y-8">
      <ol className="space-y-6">
        {guide.steps.map((st, idx) => (
          <li key={`${guide.slug}-step-${idx}`} className="scroll-mt-28 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-400/15 font-mono text-xs font-bold text-cyan-200">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold leading-snug text-white">{st.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-200/90">{renderInlineProse(st.body)}</p>

                <figure className="mt-4">
                  <button
                    type="button"
                    onClick={() => setOpenIdx(idx)}
                    className="block w-full cursor-zoom-in overflow-hidden rounded-xl border border-white/10 bg-black/30 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    aria-label={`Enlarge screenshot: ${st.imageAlt}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={st.image} alt={st.imageAlt} loading="lazy" className="h-auto w-full" />
                  </button>
                  <figcaption className="mt-2 text-xs text-muted">{st.caption}</figcaption>
                </figure>

                {st.callouts && st.callouts.length > 0 ? (
                  <ul className="mt-3 space-y-1.5 pl-1">
                    {st.callouts.map((c, ci) => (
                      <li key={`c-${ci}`} className="flex items-start gap-2 text-xs leading-relaxed text-slate-300">
                        <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                        <span>{renderInlineProse(c)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="mt-4 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.07] px-4 py-3 text-xs leading-relaxed text-cyan-100">
                  <span className="font-semibold text-cyan-200">Expected result: </span>
                  {renderInlineProse(st.expectedResult)}
                </div>
              </div>
            </div>
          </li>
        ))}
      </ol>

      {guide.faq && guide.faq.length > 0 ? (
        <section aria-labelledby="faq-heading" className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6">
          <h2 id="faq-heading" className="text-lg font-semibold text-white">Common questions</h2>
          <div className="mt-4 space-y-2">
            {guide.faq.map((f, i) => (
              <details key={`faq-${i}`} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                <summary className="min-h-[28px] cursor-pointer text-sm font-medium text-white">{f.q}</summary>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      ) : null}

      {related.length > 0 ? (
        <section aria-labelledby="related-heading" className="space-y-3">
          <h2 id="related-heading" className="text-lg font-semibold text-white">Related guides</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {related.map((r) => (
              <Link
                key={r.slug}
                href={`/docs/guides/${r.slug}`}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-cyan-400/40"
              >
                <div className="text-[11px] text-cyan-300">{r.category}</div>
                <div className="mt-1.5 text-sm font-medium leading-snug text-white">{r.title}</div>
                <div className="mt-2 text-[11px] text-muted">{r.readingMinutes} min read</div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {openIdx !== null && active ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Screenshot preview: ${active.imageAlt}`}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-3 sm:p-8"
          onClick={close}
        >
          <div className="flex w-full max-w-6xl items-center justify-between pb-3 text-xs text-white/80" onClick={(e) => e.stopPropagation()}>
            <span>Step {openIdx + 1} of {guide.steps.length} — {active.title}</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={stepPrev} className="min-h-[36px] rounded-md border border-white/20 bg-white/10 px-3 text-white hover:bg-white/20" aria-label="Previous screenshot">← Prev</button>
              <button type="button" onClick={stepNext} className="min-h-[36px] rounded-md border border-white/20 bg-white/10 px-3 text-white hover:bg-white/20" aria-label="Next screenshot">Next →</button>
              <button type="button" onClick={close} aria-label="Close screenshot preview" className="min-h-[36px] rounded-md bg-white px-3 font-medium text-black hover:bg-slate-200">Close</button>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={active.image}
            alt={active.imageAlt}
            className="max-h-[80vh] w-auto max-w-full rounded-lg border border-white/20 object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}
    </div>
  );
}
