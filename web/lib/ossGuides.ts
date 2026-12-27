import { OSS_GUIDES, type OssGuide } from "./ossGuidesData";

export type { OssGuide };

export interface OssGuideSearchOptions {
  category?: string;
  audience?: string;
}

function norm(s: string): string {
  return String(s || "").toLowerCase().trim();
}

function guideHaystacks(g: OssGuide): string[] {
  const bodyParts: string[] = [];
  for (const st of g.steps || []) {
    bodyParts.push(st.title, st.body, st.expectedResult, st.caption, ...(st.callouts || []));
  }
  const faqParts: string[] = [];
  for (const f of g.faq || []) faqParts.push(f.q, f.a);
  return [norm(g.title), norm((g.keywords || []).join(" ")), norm(g.summary), norm(bodyParts.join(" ")), norm(faqParts.join(" ")), norm(g.category)];
}

export function scoreOssGuide(g: OssGuide, rawQuery: string): number {
  const q = norm(rawQuery);
  if (!q) return 1;
  const tokens = q.split(/[^a-z0-9]+/).filter(Boolean);
  if (!tokens.length) return 1;
  const hs = guideHaystacks(g);
  const allMatch = tokens.every((t) => hs.some((h) => h.includes(t)));
  if (!allMatch) {
    const anyCount = tokens.filter((t) => hs.some((h) => h.includes(t))).length;
    return anyCount > 0 ? anyCount * 0.5 : 0;
  }
  let score = 10;
  if (hs[0].includes(q)) score += 30;
  for (const t of tokens) {
    if (hs[0].includes(t)) score += 10;
    if (hs[1].includes(t)) score += 6;
    if (hs[2].includes(t)) score += 3;
    if (hs[3].includes(t)) score += 1;
  }
  return score;
}

export function searchOssGuides(rawQuery: string, opts: OssGuideSearchOptions = {}): OssGuide[] {
  const cat = opts.category && opts.category !== "All" ? opts.category : null;
  const aud = opts.audience && opts.audience !== "all" ? opts.audience : null;
  return OSS_GUIDES
    .filter((g) => (cat ? g.category === cat : true))
    .filter((g) => (aud ? g.audience === aud : true))
    .map((g) => ({ g, s: scoreOssGuide(g, rawQuery) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.g.title.localeCompare(b.g.title))
    .map((x) => x.g);
}

export function getOssGuideBySlug(slug: string): OssGuide | null {
  return OSS_GUIDES.find((g) => g.slug === slug) || null;
}

export function getOssGuideCategories(): string[] {
  const set = new Set<string>();
  for (const g of OSS_GUIDES) set.add(g.category);
  return Array.from(set).sort();
}

export function getRelatedOssGuides(guide: OssGuide, max = 4): OssGuide[] {
  const out: OssGuide[] = [];
  for (const s of guide.relatedSlugs || []) {
    const g = getOssGuideBySlug(s);
    if (g && g.slug !== guide.slug && !out.some((x) => x.slug === g.slug)) out.push(g);
  }
  if (out.length < 2) {
    for (const g of OSS_GUIDES) {
      if (g.slug !== guide.slug && g.category === guide.category && !out.some((x) => x.slug === g.slug)) {
        out.push(g);
        if (out.length >= max) break;
      }
    }
  }
  return out.slice(0, max);
}

export function getCategoryNeighbors(guide: OssGuide): { prev: OssGuide | null; next: OssGuide | null } {
  const same = OSS_GUIDES.filter((g) => g.category === guide.category);
  const idx = same.findIndex((g) => g.slug === guide.slug);
  if (idx === -1) return { prev: null, next: null };
  return { prev: idx > 0 ? same[idx - 1] : null, next: idx < same.length - 1 ? same[idx + 1] : null };
}

export function totalGuideCount(): number {
  return OSS_GUIDES.length;
}

export type OssInlineToken =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "bold"; text: string };

export function parseOssInline(input: string): OssInlineToken[] {
  const src = String(input || "");
  const re = /(`([^`]+)`)|(\*\*([^*]+)\*\*)/g;
  const out: OssInlineToken[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m.index > last) out.push({ type: "text", text: src.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ type: "code", text: m[2] });
    else if (m[4] !== undefined) out.push({ type: "bold", text: m[4] });
    last = re.lastIndex;
  }
  if (last < src.length) out.push({ type: "text", text: src.slice(last) });
  return out.length ? out : [{ type: "text", text: src }];
}
