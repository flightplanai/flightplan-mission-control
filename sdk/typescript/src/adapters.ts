/** Framework bridges for the FlightPlan TypeScript SDK (no framework deps required). */

import type { FMCAdapter } from "./index.ts";

type TaskLike = Record<string, unknown>;

/**
 * Wrap a LangGraph node step with FlightPlan heartbeat and task progress tracking.
 * Tracking errors are swallowed so Mission Control outages never fail graph runs.
 */
export function createLangGraphNode(
  adapter: FMCAdapter,
  stepFn?: (state: Record<string, unknown>) => Record<string, unknown>,
): (state: Record<string, unknown>) => Promise<Record<string, unknown>> {
  return async (state: Record<string, unknown>) => {
    const output = stepFn ? stepFn(state) : { ...state };
    try {
      await adapter.heartbeat();
      const taskId = state && typeof state === "object" ? state.task_id : undefined;
      if (taskId) {
        await adapter.reportProgress(String(taskId), "LangGraph node finished");
      }
    } catch {
      // Observability must never break the graph step.
    }
    return output ?? {};
  };
}

/**
 * Return a CrewAI-style callback `(taskDescription, projectId?) => Promise<string>`
 * that creates a FlightPlan task and returns its tracking string.
 */
export function createCrewAICallback(
  adapter: FMCAdapter,
): (taskDescription: string, projectId?: string | null) => Promise<string> {
  return async (taskDescription: string, projectId?: string | null) => {
    const title = (taskDescription || "").trim().split(/\r?\n/)[0]?.slice(0, 120) || "CrewAI task";
    const task = (await adapter.createTask(title, taskDescription, projectId)) || {};
    const id = task.id != null ? String(task.id) : "unknown";
    const status = task.status != null ? String(task.status) : "queued";
    return `FlightPlan task ${id} (${status}): ${title}`;
  };
}

/** Bridge an AutoGen-style responder callable to FlightPlan tasks. */
export class AutoGenBridge {
  adapter: FMCAdapter;
  responder?: (message: string) => string | Promise<string>;

  constructor(adapter: FMCAdapter, responder?: (message: string) => string | Promise<string>) {
    this.adapter = adapter;
    this.responder = responder;
  }

  async run(message: string): Promise<string> {
    if (this.responder) return String(await this.responder(message));
    return `${this.adapter.name || this.adapter.agentId} received: ${message}`;
  }

  asTaskHandler(): (task: TaskLike) => Promise<string> {
    return async (task: TaskLike) => {
      const title = task.title != null ? String(task.title) : "";
      const description = task.description != null ? String(task.description) : "";
      const prompt = description ? `${title}\n${description}` : title;
      return this.run(prompt);
    };
  }
}

/** Bridge OpenClaw gateway envelopes `{text, session_id, metadata}` into FlightPlan. */
export class OpenClawBridge {
  adapter: FMCAdapter;

  constructor(adapter: FMCAdapter) {
    this.adapter = adapter;
  }

  async handleEnvelope(envelope: {
    text?: string;
    session_id?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ reply: string; agent_id: string }> {
    const text = envelope && envelope.text != null ? String(envelope.text) : "";
    const projectId = envelope?.metadata?.project_id;
    try {
      const task =
        (await adapterCreateTask(this.adapter, text, projectId as string | undefined)) || {};
      return {
        reply: `Tracked in FlightPlan task ${String(task.id ?? "unknown")}: ${text}`,
        agent_id: this.adapter.agentId,
      };
    } catch {
      await this.adapter.heartbeat();
      return {
        reply: `Acknowledged on ${this.adapter.agentId} (session ${envelope?.session_id || "default"}): ${text}`,
        agent_id: this.adapter.agentId,
      };
    }
  }
}

function adapterCreateTask(adapter: FMCAdapter, text: string, projectId?: string) {
  return adapter.createTask(text.slice(0, 80) || "OpenClaw message", text, projectId);
}
