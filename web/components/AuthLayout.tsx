import Link from "next/link";
import Logo from "@/components/Logo";

const POINTS = [
  { k: "01", title: "Projects & tasks", body: "Break work into tasks, assign agents and follow status as it moves." },
  { k: "02", title: "Agents & tokens", body: "Register local agents, bind models and issue scoped bearer tokens." },
  { k: "03", title: "Approvals & audit", body: "Keep a human in the loop and every action on the record." },
];

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="px-5 py-5 sm:px-8">
        <Link href="/" className="inline-flex items-center rounded-lg" aria-label="FlightPlan Mission Control home">
          <span className="inline-flex flex-col items-start gap-1.5">
            <Logo size={21} animate="once" />
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-faint">
              Mission Control · Open Source
            </span>
          </span>
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-10 sm:px-6">
        <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-line/15 bg-surface/80 shadow-pop lg:grid-cols-[1.05fr_1fr]">
          <section className="relative hidden flex-col justify-between gap-10 border-r border-line/10 p-10 lg:flex">
            <div>
              <p className="mc-label">Local-first control plane</p>
              <h2 className="mt-4 text-3xl font-semibold leading-[1.15] tracking-tight text-ink text-pretty">
                Your agent fleet, on your own infrastructure.
              </h2>
              <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted text-pretty">
                A self-hosted mission control for projects, agents, tasks, chat, approvals and usage. Runs locally
                with SQLite; connect FlightPlan or local models only if you want to.
              </p>
            </div>
            <ul className="space-y-5">
              {POINTS.map((point) => (
                <li key={point.k} className="flex gap-4">
                  <span className="mt-0.5 font-mono text-[11px] text-accent">{point.k}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{point.title}</span>
                    <span className="mt-0.5 block text-sm leading-relaxed text-muted">{point.body}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-faint">
              Local-first · Open source · MIT
            </p>
          </section>

          <section className="p-6 sm:p-10">
            <p className="mc-label lg:hidden">FlightPlan Mission Control</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink lg:mt-0">{title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted text-pretty">{subtitle}</p>
            <div className="mt-7">{children}</div>
            {footer && <div className="mt-7 border-t border-line/10 pt-5 text-sm text-muted">{footer}</div>}
          </section>
        </div>
      </main>

      <footer className="px-5 py-5 text-center text-[11px] text-faint sm:px-8">
        Mission Control stores credentials locally. Nothing leaves your installation unless you configure a connector.
      </footer>
    </div>
  );
}

export default AuthLayout;
