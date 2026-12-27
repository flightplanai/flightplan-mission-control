/**
 * Shared domain types for Mission Control. Shapes mirror docs/CONTRACTS.md;
 * optional fields are tolerated so the UI degrades gracefully when an
 * implementation omits a nullable property.
 */

export type UserRole = "admin" | "member";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole | string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface AuthStatus {
  setup_required: boolean;
  local_enabled: boolean;
}

export interface SetupInput {
  email: string;
  password: string;
  name?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface ApiErrorBody {
  detail?: string | { message?: string } | Array<{ msg?: string; loc?: Array<string | number> }>;
}

/** Collection endpoints return either a bare array or `{ items, total }`. */
export type ListResponse<T> = T[] | { items?: T[]; total?: number };

export interface ListResult<T> {
  items: T[];
  total: number;
}

export interface AuditEvent {
  id: string;
  action: string;
  actor_type: string;
  actor_id?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export interface Overview {
  projects: number;
  agents: number;
  tasks_open: number;
  approvals_pending: number;
  unread_messages: number;
  recent_audit: AuditEvent[];
}

export interface Project {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  status: string;
  require_review?: boolean;
  auto_dispatch?: boolean;
  created_at: string;
  updated_at?: string | null;
  agent_ids?: string[];
}

export interface ProjectInput {
  name: string;
  slug?: string;
  description?: string;
  status?: string;
  require_review?: boolean;
  auto_dispatch?: boolean;
  agent_ids?: string[];
}

export type AgentStatus = "online" | "stale" | "offline" | "never_connected" | "disabled";

export interface Agent {
  id: string;
  name: string;
  role?: string | null;
  description?: string | null;
  project_ids?: string[];
  status: AgentStatus | string;
  model_provider?: string | null;
  model_id?: string | null;
  scopes?: string[];
  last_seen_at?: string | null;
  created_at: string;
  token_last_four?: string | null;
}

export interface AgentInput {
  name: string;
  role?: string;
  description?: string;
  project_ids?: string[];
  model_provider?: string;
  model_id?: string;
  scopes?: string[];
}

export interface AgentToken {
  id: string;
  label?: string | null;
  scopes?: string[];
  token_last_four?: string | null;
  created_at?: string;
  last_used_at?: string | null;
  revoked_at?: string | null;
  [key: string]: unknown;
}

export interface AgentTokenCreated extends AgentToken {
  token: string;
}

export interface AgentTokenInput {
  label?: string;
  scopes?: string[];
}

export type TaskStatus = "queued" | "in_progress" | "review" | "blocked" | "done" | "failed" | "cancelled";
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export const TASK_STATUSES: TaskStatus[] = [
  "queued",
  "in_progress",
  "review",
  "blocked",
  "done",
  "failed",
  "cancelled",
];

export interface Task {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  status: TaskStatus | string;
  priority?: TaskPriority | string;
  schedule_id?: string | null;
  assignee_agent_id?: string | null;
  result?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface TaskInput {
  project_id?: string;
  title: string;
  description?: string;
  status?: TaskStatus | string;
  priority?: TaskPriority | string;
  schedule_id?: string | null;
  assignee_agent_id?: string | null;
  result?: string | null;
}

export interface Message {
  id: string;
  project_id?: string | null;
  task_id?: string | null;
  agent_id?: string | null;
  sender_type: "user" | "agent" | "system" | string;
  sender_id?: string | null;
  body: string;
  created_at: string;
}

export interface MessageInput {
  project_id?: string;
  task_id?: string;
  agent_id?: string;
  body: string;
}

export type DirectiveStatus = "pending" | "acknowledged" | "completed";

export interface Directive {
  id: string;
  agent_id: string;
  project_id: string | null;
  body: string;
  status: DirectiveStatus;
  created_by: string | null;
  created_at: string;
  acknowledged_at: string | null;
  completed_at: string | null;
  result: string | null;
}

export interface DirectiveInput {
  agent_id: string;
  body: string;
  project_id?: string | null;
}

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface Approval {
  id: string;
  project_id?: string | null;
  task_id?: string | null;
  title: string;
  description?: string | null;
  requested_by?: string | null;
  status: ApprovalStatus | string;
  decided_by?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  created_at: string;
}

export interface ApprovalInput {
  project_id?: string;
  task_id?: string;
  title: string;
  description?: string;
}

export interface ApprovalDecision {
  decision: "approve" | "reject";
  note?: string;
}

export interface UsageRow {
  agent_id?: string;
  agent_name?: string;
  name?: string;
  model?: string;
  model_id?: string;
  provider?: string;
  requests?: number;
  tokens_in?: number;
  tokens_out?: number;
  cost_usd?: number | string;
  [key: string]: unknown;
}

export interface UsageSummary {
  period?: string;
  requests: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number | string;
  by_agent?: UsageRow[];
  by_model?: UsageRow[];
}

export interface Settings {
  instance_name: string;
  default_model_provider?: string | null;
  default_model_id?: string | null;
  timezone?: string | null;
  features?: Record<string, unknown>;
}

export type SettingsInput = Partial<Omit<Settings, "features">> & {
  features?: Record<string, unknown>;
};

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  input_schema?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpInfo {
  capabilities?: unknown;
  tools?: McpTool[];
  [key: string]: unknown;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown> | unknown[];
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc?: "2.0";
  id?: string | number | null;
  result?: T;
  error?: { code?: number; message?: string; data?: unknown };
}

export interface NotificationItem {
  id: string;
  kind: string;
  severity: "info" | "warning" | "critical" | string;
  title: string;
  body?: string | null;
  href?: string | null;
  created_at: string;
}

export interface SearchResults {
  query: string;
  projects: Project[];
  tasks: Task[];
  agents: Agent[];
  messages: Message[];
}

export interface WorkspaceExport {
  format: "flightplan-oss-mission-control-export" | string;
  version: number;
  exported_at: string;
  [key: string]: unknown;
}
