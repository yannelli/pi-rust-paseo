// Subagent runs of the subagents extension around an agent, and the RPCs that act on them.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const SubagentRunSchema = z.object({
  id: z.string(),
  handle: z.string(),
  agent: z.string(),
  task: z.string(),
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  /** Active in its file, but the process that wrote it is gone. */
  stale: z.boolean(),
  background: z.boolean(),
  model: z.string().nullable(),
  thinking: z.string().nullable(),
  turns: z.number(),
  currentTool: z.string().nullable(),
  tokens: z.number(),
  cost: z.number(),
  contextTokens: z.number(),
  children: z.number(),
  sessionFile: z.string().nullable(),
  createdMs: z.number().nullable(),
  finishedMs: z.number().nullable(),
  todo: z.object({ done: z.number(), total: z.number(), current: z.string().nullable() }).nullable(),
  todoId: z.number().nullable(),
  branch: z.string().nullable(),
  workflow: z.string().nullable(),
  notes: z.array(z.string()),
});
export type SubagentRun = z.infer<typeof SubagentRunSchema>;

const RunRef = { sessionId: z.string().min(1), runId: z.string().min(1) };

export const subagentOutputRpc = defineRpc({
  name: "status.subagent.output",
  input: z.object(RunRef),
  output: z.object({ text: z.string() }),
});

export const subagentSteerRpc = defineRpc({
  name: "status.subagent.steer",
  input: z.object({ ...RunRef, message: z.string().trim().min(1) }),
  output: z.object({ message: z.string() }),
});

export const subagentControlRpc = defineRpc({
  name: "status.subagent.control",
  input: z.object({ ...RunRef, action: z.enum(["stop", "background"]) }),
  output: z.object({ message: z.string() }),
});

export function subagentLive(run: SubagentRun): boolean {
  return (run.status === "running" || run.status === "queued") && !run.stale;
}

export function subagentLabel(run: SubagentRun): string {
  if (run.stale) return "lost";
  return run.status === "cancelled" ? "stopped" : run.status;
}

/** `12.3k`, `1.2M`, `950`. */
export function compactTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}
