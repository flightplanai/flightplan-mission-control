import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";

// Every page receives a per-request CSP nonce from proxy.ts. Prerendered HTML
// cannot carry that nonce, so the authenticated shell must render dynamically.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "Mission Control · FlightPlan.ai",
    template: "%s · FlightPlan Mission Control",
  },
  description:
    "Local-first mission control for agent fleets: projects, tasks, agents, chat, approvals, audit and MCP access.",
  applicationName: "FlightPlan Mission Control",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#050a18",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
