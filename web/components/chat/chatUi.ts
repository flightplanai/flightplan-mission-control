export function presenceDotClass(status: string | null | undefined): string {
  switch (String(status ?? "")) {
    case "online":
      return "bg-accent shadow-[0_0_0_3px_rgb(var(--accent)/0.16)]";
    case "stale":
      return "bg-amber-300";
    case "offline":
      return "bg-rose-400";
    default:
      return "bg-faint";
  }
}

export function presenceLabel(status: string | null | undefined): string {
  switch (String(status ?? "")) {
    case "online":
      return "Online";
    case "stale":
      return "Stale";
    case "offline":
      return "Offline";
    case "never_connected":
      return "Never connected";
    case "disabled":
      return "Disabled";
    default:
      return status || "Unknown";
  }
}

export function agentModelOrRole(agent: {
  role?: string | null;
  model_id?: string | null;
  model_provider?: string | null;
}): string {
  if (agent.role?.trim()) return agent.role.trim();
  if (agent.model_id) return agent.model_id;
  return "Agent";
}
