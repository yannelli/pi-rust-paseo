// Live status of the pi work around an agent: todos, background tasks, timers, goals, and workflow runs.
import { LiveSessionSchema } from "./deferred";
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { RunSummarySchema } from "./runs";
import { SubagentRunSchema } from "./subagents";

export function isPiProvider(provider: string | null | undefined): boolean {
  const base = provider?.split("/", 1)[0];
  return base === "pi" || base === "pi-rust";
}

/**
 * An agent as the app sees it. Paseo hides agents of workspaces without a project from a plugin's
 * server, so the app sends these fields for them.
 */
export const AppAgentSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  provider: z.string(),
  cwd: z.string(),
  sessionId: z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/).nullable(),
});
export type AppAgent = z.infer<typeof AppAgentSchema>;

export const BG_STATUSES = ["running", "completed", "failed", "killed", "timed_out", "lost"] as const;
export type BgStatus = (typeof BG_STATUSES)[number];

export const BgTaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  command: z.string(),
  cwd: z.string(),
  status: z.enum(BG_STATUSES),
  exitCode: z.number().nullable(),
  error: z.string().nullable(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  timeoutSeconds: z.number().nullable(),
  isAgent: z.boolean(),
  outputBytes: z.number(),
});
export type BgTask = z.infer<typeof BgTaskSchema>;

export const TimerSchema = z.object({
  id: z.string(),
  kind: z.enum(["heartbeat", "schedule"]),
  label: z.string(),
  detail: z.string(),
  nextAt: z.number().nullable(),
  count: z.number(),
  max: z.number().nullable(),
});
export type Timer = z.infer<typeof TimerSchema>;

export const GoalSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  tasksDone: z.number(),
  taskCount: z.number(),
  currentTask: z.string().nullable(),
  waitReason: z.string().nullable(),
  waitUntil: z.number().nullable(),
  activeSeconds: z.number().nullable(),
  tokensUsed: z.number().nullable(),
  updatedAt: z.number().nullable(),
});
export type Goal = z.infer<typeof GoalSchema>;

export const TODO_LEVELS = 4;
const TodoId = z.number().int().positive();
const TodoStatus = z.enum(["pending", "in_progress", "completed"]);
const TodoProgress = z.object({ done: z.number(), total: z.number() });
export const TodoTaskSchema = z.object({
  id: TodoId,
  parentId: TodoId.optional(),
  subject: z.string().min(1),
  status: TodoStatus,
  owner: z.string().optional(),
  comments: z.array(z.object({ id: TodoId, author: z.string(), text: z.string(), at: z.number().int().nonnegative() })).optional(),
});
const TodoBoardSchema = z.object({
  epoch: z.string(),
  progress: TodoProgress,
  tasks: z.array(TodoTaskSchema.extend({ depth: z.number(), progress: TodoProgress.optional() })),
});
export type TodoBoard = z.infer<typeof TodoBoardSchema>;

export const todoEditRpc = defineRpc({
  name: "status.todo.edit",
  input: z.strictObject({
    agentId: z.string().min(1),
    agent: AppAgentSchema.optional(),
    epoch: z.string().min(1),
    change: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("create"), subject: z.string().trim().min(1), parentId: TodoId.optional() }),
      z.strictObject({ action: z.literal("update"), id: TodoId, status: TodoStatus }),
      z.strictObject({ action: z.literal("comment"), id: TodoId, text: z.string().trim().min(1) }),
    ]),
  }),
  output: z.object({ message: z.string() }),
});

/** The counts a composer pill shows for one agent. */
export const AgentStatusSummarySchema = z.object({
  agentId: z.string(),
  workspaceId: z.string(),
  /** pi or pi-rust: the agent has a pi session with background tasks and timers. */
  isPi: z.boolean(),
  tasks: z.object({ running: z.number(), failed: z.number(), total: z.number() }),
  todos: TodoProgress.nullable(),
  timers: z.number(),
  goal: z.object({ status: z.string(), done: z.number(), total: z.number() }).nullable(),
  runs: z.object({ active: z.number(), approvals: z.number() }),
  /** Runs of the subagents extension that the agent started. */
  subagents: z.object({ active: z.number(), failed: z.number() }),
});
export type AgentStatusSummary = z.infer<typeof AgentStatusSummarySchema>;

export const statusSummaryRpc = defineRpc({
  name: "status.summary",
  /** With `agent`, only that agent. */
  input: z.object({ agent: AppAgentSchema.optional() }),
  output: z.object({ agents: z.array(AgentStatusSummarySchema) }),
});

export const agentStatusRpc = defineRpc({
  name: "status.agent",
  input: z.object({ agentId: z.string().min(1), agent: AppAgentSchema.optional() }),
  output: z.object({
    agent: z.object({ id: z.string(), provider: z.string(), cwd: z.string(), sessionId: z.string().nullable(), isPi: z.boolean() }),
    todos: TodoBoardSchema.extend({ editable: z.boolean() }).nullable(),
    tasks: z.array(BgTaskSchema),
    timers: z.array(TimerSchema),
    goals: z.array(GoalSchema),
    runs: z.array(RunSummarySchema),
    subagents: z.array(SubagentRunSchema),
    /** What `deferred` kept out of this session's last prompt; null without a state file. */
    deferred: LiveSessionSchema.nullable(),
  }),
});

export const taskLogRpc = defineRpc({
  name: "status.task.log",
  input: z.object({ sessionId: z.string().min(1), taskId: z.string().min(1), maxBytes: z.number().int().positive().optional() }),
  output: z.object({ text: z.string(), bytes: z.number(), truncated: z.boolean() }),
});

export const taskStopRpc = defineRpc({
  name: "status.task.stop",
  input: z.object({ sessionId: z.string().min(1), taskId: z.string().min(1) }),
  output: z.object({ message: z.string() }),
});

/** Background tasks that ended badly within this window still count on the pill. */
export const RECENT_FAILURE_MS = 30 * 60_000;

export function isBad(status: BgStatus): boolean {
  return status === "failed" || status === "timed_out" || status === "lost";
}

export function bgLabel(status: BgStatus): string {
  return status === "timed_out" ? "timed out" : status === "killed" ? "stopped" : status;
}

/** The short label of a composer pill: what needs you, then what runs, at most three parts. */
export function pillLabel(summary: AgentStatusSummary): string {
  const parts: string[] = [];
  if (summary.runs.approvals > 0) parts.push(summary.runs.approvals === 1 ? "Approve" : `Approve ${summary.runs.approvals}`);
  if (summary.todos?.total) parts.push(`todos ${summary.todos.done}/${summary.todos.total}`);
  if (summary.subagents.active > 0) parts.push(`${summary.subagents.active} agent${summary.subagents.active === 1 ? "" : "s"}`);
  if (summary.tasks.running > 0) parts.push(`${summary.tasks.running} bg`);
  if (summary.runs.active > 0) parts.push(`${summary.runs.active} run${summary.runs.active === 1 ? "" : "s"}`);
  if (summary.goal && summary.goal.status !== "complete") parts.push(summary.goal.total ? `goal ${summary.goal.done}/${summary.goal.total}` : "goal");
  if (summary.timers > 0) parts.push(`${summary.timers} timer${summary.timers === 1 ? "" : "s"}`);
  if (summary.tasks.failed > 0) parts.push(`${summary.tasks.failed} failed`);
  return parts.length ? parts.slice(0, 3).join(" · ") : "Pi Rust";
}

/** Whether the pill has anything to show; pi agents always show it as their status hub. */
export function pillVisible(summary: AgentStatusSummary): boolean {
  return (
    summary.isPi ||
    summary.runs.active > 0 ||
    summary.runs.approvals > 0 ||
    summary.tasks.running > 0 ||
    summary.tasks.failed > 0 ||
    summary.subagents.active > 0 ||
    summary.timers > 0 ||
    (summary.goal !== null && summary.goal.status !== "complete")
  );
}
