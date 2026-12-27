/** Pure navigation metadata shared by the shell sidebar and command palette. */
export const NAV_GROUP_ORDER = ["Workspace", "Fleet", "Insights", "System"] as const;

export type NavGroupLabel = (typeof NAV_GROUP_ORDER)[number];

export interface NavItemDefinition {
  href: string;
  label: string;
  group: NavGroupLabel;
  testId: string;
  /** Only highlight on an exact pathname match. */
  exact?: boolean;
}

export const NAV_ITEMS = [
  { href: "/", label: "Overview", group: "Workspace", testId: "nav-overview", exact: true },
  { href: "/launch", label: "Launch wizard", group: "Workspace", testId: "nav-launch" },
  { href: "/coordinator", label: "Coordinator", group: "Workspace", testId: "nav-coordinator" },
  { href: "/projects", label: "Projects", group: "Workspace", testId: "nav-projects" },
  { href: "/board", label: "Task board", group: "Workspace", testId: "nav-board" },
  { href: "/queue", label: "Queue", group: "Workspace", testId: "nav-queue" },
  { href: "/pipelines", label: "Pipelines", group: "Workspace", testId: "nav-pipelines" },
  { href: "/approvals", label: "Approvals", group: "Workspace", testId: "nav-approvals" },
  { href: "/messages", label: "Chat", group: "Workspace", testId: "nav-messages" },
  { href: "/directives", label: "Directives", group: "Workspace", testId: "nav-directives" },
  { href: "/reviews", label: "Reviews", group: "Workspace", testId: "nav-reviews" },
  { href: "/schedules", label: "Schedules", group: "Workspace", testId: "nav-schedules" },
  { href: "/standup", label: "Standup", group: "Workspace", testId: "nav-standup" },
  { href: "/blueprints", label: "Blueprints", group: "Workspace", testId: "nav-blueprints" },
  { href: "/budgets", label: "Budgets", group: "Workspace", testId: "nav-budgets" },
  { href: "/git-workflows", label: "Git workflows", group: "Workspace", testId: "nav-git-workflows" },
  { href: "/workflow-dag", label: "Workflow builder", group: "Workspace", testId: "nav-workflow-dag" },
  { href: "/reports", label: "Reports", group: "Workspace", testId: "nav-reports" },
  { href: "/agents", label: "Agents", group: "Fleet", testId: "nav-agents" },
  { href: "/live", label: "Live", group: "Fleet", testId: "nav-live" },
  { href: "/workers", label: "Roster", group: "Fleet", testId: "nav-workers" },
  { href: "/leases", label: "Leases", group: "Fleet", testId: "nav-leases" },
  { href: "/artifacts", label: "Artifacts", group: "Fleet", testId: "nav-artifacts" },
  { href: "/memory", label: "Memory", group: "Fleet", testId: "nav-memory" },
  { href: "/retrieval", label: "Hybrid search", group: "Fleet", testId: "nav-retrieval" },
  { href: "/knowledge", label: "Knowledge", group: "Fleet", testId: "nav-knowledge" },
  { href: "/skills", label: "Skills", group: "Fleet", testId: "nav-skills" },
  { href: "/voice", label: "Voice", group: "Fleet", testId: "nav-voice" },
  { href: "/office", label: "Office", group: "Fleet", testId: "nav-office" },
  { href: "/notifications", label: "Notifications", group: "Insights", testId: "nav-notifications" },
  { href: "/search", label: "Search", group: "Insights", testId: "nav-search" },
  { href: "/refusals", label: "Refusals", group: "Insights", testId: "nav-refusals" },
  { href: "/git", label: "Git", group: "Insights", testId: "nav-git" },
  { href: "/audit", label: "Audit log", group: "Insights", testId: "nav-audit" },
  { href: "/usage", label: "Usage", group: "Insights", testId: "nav-usage" },
  { href: "/settings", label: "Settings", group: "System", testId: "nav-settings", exact: true },
  { href: "/settings/alerts", label: "Alert rules", group: "System", testId: "nav-alerts" },
  { href: "/settings/providers", label: "Providers", group: "System", testId: "nav-providers" },
  { href: "/settings/integrations", label: "Integrations", group: "System", testId: "nav-integrations" },
  { href: "/settings/integrations/issues", label: "Issue import", group: "System", testId: "nav-issue-import" },
  { href: "/security", label: "Security", group: "System", testId: "nav-security" },
  { href: "/system", label: "System", group: "System", testId: "nav-system" },
  { href: "/settings/mcp", label: "MCP access", group: "System", testId: "nav-mcp" },
  { href: "/settings/coordinator-integrations", label: "ChatGPT tunnel", group: "System", testId: "nav-chatgpt-tunnel" },
  { href: "/connect", label: "Connect agent", group: "System", testId: "nav-connect" },
  { href: "/docs", label: "Docs", group: "System", testId: "nav-docs" },
] as const satisfies readonly NavItemDefinition[];
