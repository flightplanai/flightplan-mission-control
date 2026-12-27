"use client";

/**
 * FlightPlan.ai logo: the "Classic" winged mark and wordmark.
 *
 * The artwork is the supplied FlightPlan-Classic SVG set, drawn inline as
 * paths (no image requests, no font dependency, crisp at any size):
 *   - the wing, a blue-to-cyan gradient;
 *   - the "F" that the wing flies into;
 *   - the rest of the wordmark, "lightPlan" in white and ".ai" in cyan.
 *
 * Variants
 *   - `variant="full"` (default): wing + "FlightPlan.ai" wordmark.
 *   - `variant="mark"`: wing + "F" only (collapsed sidebar rail, tight
 *     spaces). `"prompt-only"` is accepted as an alias for older call sites.
 *
 * Animation
 *   - `animate="once"`: the logo fades and settles in once on first paint
 *     (pure CSS, see `.fp-logo-in` in globals.css). Skipped entirely under
 *     `prefers-reduced-motion: reduce`.
 *   - `animate="settled"` (default): static.
 *
 * Accessibility
 *   - The whole logo is one `role="img"` with the accessible name
 *     "FlightPlan.ai"; the SVG inside is aria-hidden.
 *   - Pass `decorative` when visible text next to the logo already names
 *     the product (the logo is then aria-hidden entirely).
 *
 * Usage
 *   <Logo />                  // static, full wordmark
 *   <Logo animate="once" />   // settles in on mount
 *   <Logo variant="mark" />   // just the mark
 *   <Logo size={18} />        // wordmark text size (px); the art scales
 */
import { useId } from "react";
export const BRAND = {
  name: "FlightPlan",
  fullName: "FlightPlan.ai",
  domain: "flightplan.ai",
} as const;

type Animate = "once" | "settled";
type Variant = "full" | "mark" | "prompt-only";

/** Accessible name; single source is `BRAND` in components/brand/brand.ts. */
export const BRAND_NAME = BRAND.fullName;

export interface LogoProps {
  /** Wordmark text size in pixels; the artwork is ~1.3x this tall. Default 18. */
  size?: number;
  /** "once" settles the logo in on mount; "settled" is static. */
  animate?: Animate;
  /** "full" = mark + wordmark; "mark" (alias "prompt-only") = mark only. */
  variant?: Variant;
  className?: string;
  /** Hide from assistive tech when adjacent text already names the brand. */
  decorative?: boolean;
  /** Kept for API compatibility with older Logo call sites. Unused. */
  alt?: string;
  /** Kept for API compatibility with older Logo call sites. Unused. */
  priority?: boolean;
}

const INK = "#f3f7fc";
const ACCENT = "#68d9f3";

const WING = [
  "M1 5C23 13 48 4 61 12C69 17 61 29 86 35V43C71 38 63 31 61 21C59 9 34 18 14 12C21 16 29 16 35 16C27 22 10 18 1 5Z",
  "M10 19Q22 23 32 20Q37 19 40 17L52 16C48 21 41 23 33 23Q37 24 40 24C35 29 19 29 10 19Z",
  "M22 29Q36 31 43 25L50 24Q40 39 22 29Z",
  "M55 15Q59 16 59 22Q62 33 77 41Q69 41 65 38Q59 41 55 36Q47 38 45 33Q54 29 56 21Q51 23 48 22Q53 19 55 15Z",
] as const;
const LETTER_F = "M84 13H112V19.5H91.5V30H109V36.5H91.5V53H84Z";

/** Wordmark glyphs after the "F": [x offset, path]. All sit at y = 13. */
const GLYPHS_INK: ReadonlyArray<readonly [number, string]> = [
  [116, "M0 -1H6.8V40H0Z"],
  [129, "M0 11H6.8V40H0ZM-.6 2.2a4 4 0 1 0 8 0a4 4 0 1 0-8 0"],
  [141, "M23.5 11H30V39Q30 51 18 51H4V45H17Q23.2 45 23.2 39V35C21 38 18 39.5 13.5 39.5C5.6 39.5 0 33.5 0 25S5.6 10.3 13.5 10.3Q20 10.3 23.5 15ZM6.9 25C6.9 30.3 10.1 33.6 15.1 33.6S23.4 30.3 23.4 25S20 16.3 15.1 16.3S6.9 19.7 6.9 25Z"],
  [177, "M0 -1H6.8V15Q9.5 10.3 16 10.3Q27 10.3 27 22.6V40H20.2V23.5Q20.2 16.4 14 16.4Q6.8 16.4 6.8 25V40H0Z"],
  [207, "M5 3H11.8V11H20V16.7H11.8V31Q11.8 34.2 15 34.2H20V40H13Q5 40 5 32V16.7H0V11H5Z"],
  [232, "M0 0H16C25 0 30.6 4.9 30.6 13.2S25 26.5 16 26.5H7V40H0ZM7 6.2V20.3H15.6Q23.5 20.3 23.5 13.2T15.6 6.2Z"],
  [268, "M0 -1H6.8V40H0Z"],
  [280, "M1.6 19Q3.7 10.3 15 10.3Q27 10.3 27 21.6V33Q27 34.7 28.7 34.7H29.5V40H26Q21.4 40 21 35.8Q17.5 40.7 10.5 40.7Q0 40.7 0 31.9Q0 22.6 12.3 22.6H20.4V21.3Q20.4 15.8 14.5 15.8Q9.3 15.8 8 20.6ZM20.4 27.4H12.8Q6.8 27.4 6.8 31.6Q6.8 35.3 11.9 35.3Q20.4 35.3 20.4 27.4Z"],
  [313, "M0 11H6.8V15Q9.5 10.3 16 10.3Q27 10.3 27 22.6V40H20.2V23.5Q20.2 16.4 14 16.4Q6.8 16.4 6.8 25V40H0Z"],
];
const GLYPHS_ACCENT: ReadonlyArray<readonly [number, string]> = [
  [345, "M0 36a4.4 4.4 0 1 0 8.8 0a4.4 4.4 0 1 0-8.8 0"],
  [358, "M1.6 19Q3.7 10.3 15 10.3Q27 10.3 27 21.6V33Q27 34.7 28.7 34.7H29.5V40H26Q21.4 40 21 35.8Q17.5 40.7 10.5 40.7Q0 40.7 0 31.9Q0 22.6 12.3 22.6H20.4V21.3Q20.4 15.8 14.5 15.8Q9.3 15.8 8 20.6ZM20.4 27.4H12.8Q6.8 27.4 6.8 31.6Q6.8 35.3 11.9 35.3Q20.4 35.3 20.4 27.4Z"],
  [392, "M0 11H6.8V40H0ZM-.6 2.2a4 4 0 1 0 8 0a4 4 0 1 0-8 0"],
];

/** Mark alone is 114 x 56; the full lockup is 401 x 66. */
const MARK_BOX = { w: 114, h: 56 } as const;
const FULL_BOX = { w: 401, h: 66 } as const;

function Wing({ gradientId }: { gradientId: string }) {
  return (
    <>
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="45" y1="45" x2="42" y2="8">
          <stop stopColor="#326eff" />
          <stop offset=".53" stopColor="#39b8ff" />
          <stop offset="1" stopColor="#89edfc" />
        </linearGradient>
      </defs>
      <g fill={`url(#${gradientId})`}>
        {WING.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <path fill={INK} d={LETTER_F} />
    </>
  );
}

/**
 * The FlightPlan.ai mark on its own (wing + "F"), as an SVG. `size` is its
 * height in pixels; it is about twice as wide as it is tall. Always
 * aria-hidden: the caller supplies the accessible name (see `Logo`).
 */
export function FlightPlanMark({
  size = 24,
  animate = "settled",
  className,
}: {
  size?: number;
  animate?: Animate;
  className?: string;
}) {
  const id = useId().replace(/:/g, "");
  const cls = [animate === "once" ? "fp-logo-in" : null, className].filter(Boolean).join(" ") || undefined;
  return (
    <svg
      viewBox={`0 0 ${MARK_BOX.w} ${MARK_BOX.h}`}
      width={Math.round((size * MARK_BOX.w) / MARK_BOX.h)}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={cls}
    >
      <Wing gradientId={`fp-wing-${id}`} />
    </svg>
  );
}

export default function Logo({
  size = 18,
  animate = "settled",
  variant = "full",
  className,
  decorative = false,
}: LogoProps) {
  const id = useId().replace(/:/g, "");
  const markOnly = variant === "mark" || variant === "prompt-only";
  const a11y = decorative
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": BRAND_NAME } as const);
  const height = Math.round(size * 1.3);

  return (
    <span
      {...a11y}
      className={className}
      style={{ display: "inline-flex", alignItems: "center", lineHeight: 1, whiteSpace: "nowrap" }}
    >
      {markOnly ? (
        <FlightPlanMark size={height} animate={animate} />
      ) : (
        <svg
          viewBox={`0 0 ${FULL_BOX.w} ${FULL_BOX.h}`}
          width={Math.round((height * FULL_BOX.w) / FULL_BOX.h)}
          height={height}
          aria-hidden="true"
          focusable="false"
          className={animate === "once" ? "fp-logo-in" : undefined}
        >
          <Wing gradientId={`fp-wing-${id}`} />
          <g fillRule="evenodd">
            <g fill={INK}>
              {GLYPHS_INK.map(([x, d]) => (
                <path key={x} transform={`translate(${x} 13)`} d={d} />
              ))}
            </g>
            <g fill={ACCENT}>
              {GLYPHS_ACCENT.map(([x, d]) => (
                <path key={x} transform={`translate(${x} 13)`} d={d} />
              ))}
            </g>
          </g>
        </svg>
      )}
    </span>
  );
}
