import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center" data-testid="not-found">
      <p className="mc-label">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Page not found</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted text-pretty">
        The page you were looking for does not exist or has moved. Check the address, or head back to the overview.
      </p>
      <Link
        href="/"
        className="mt-5 inline-flex h-9 items-center rounded-lg border border-line/25 bg-raised/60 px-3.5 text-sm font-medium text-ink transition-colors hover:border-line/40 hover:bg-raised"
      >
        Back to overview
      </Link>
    </div>
  );
}
