// Subagent runs of the subagents extension, from the state file it keeps in each run directory
// (<agentDir>/ext/subagents/runs/<id>/state.json, version 1). A run's `owner` is the pi session id
// of the agent that started it. Steering writes a letter to the run's mailbox; stopping and moving
// to the background drop a file into the run's control folder, which the extension picks up.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { SubagentRun, subagentControlRpc, subagentOutputRpc, subagentSteerRpc } from "../shared/subagents";
import { listDir, readJson, readTail, writeAtomic } from "./fsutil";
import { agentDir } from "./pi";

const ID = /^[A-Za-z0-9_.-]+$/;
/** Finished runs older than this leave the pill. */
const RECENT_MS = 60 * 60_000;
const MAX_RUNS = 20;

interface RawUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: number;
}

interface RawState {
  v?: number;
  id?: string;
  handle?: string;
  agent?: string;
  task?: string;
  status?: string;
  background?: boolean;
  owner?: string;
  model?: string | null;
  thinking?: string | null;
  turns?: number;
  currentTool?: string | null;
  totalUsage?: RawUsage;
  contextTokens?: number;
  children?: unknown[];
  sessionFile?: string;
  runDir?: string;
  createdMs?: number;
  finishedMs?: number | null;
  pid?: number;
  output?: string;
  todo?: { done?: number; total?: number; current?: string | null } | null;
  todoId?: number | null;
  worktree?: { branch?: string; commit?: string | null } | null;
  workflow?: string | null;
  notes?: string[];
}

const ACTIVE = new Set(["queued", "running"]);
const STATUSES = new Set(["queued", "running", "completed", "failed", "cancelled"]);

export function runsRoot(): string {
  return path.join(agentDir(), "ext", "subagents", "runs");
}

function runDir(id: string): string {
  if (!ID.test(id)) throw new Error(`Invalid run id ${id}.`);
  return path.join(runsRoot(), id);
}

function alive(pid: number | undefined): boolean {
  if (!pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function tokens(usage: RawUsage | undefined): number {
  return (usage?.input ?? 0) + (usage?.output ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);
}

function toRun(raw: RawState): SubagentRun | null {
  if (raw.v !== 1 || !raw.id || !raw.agent) return null;
  const status = STATUSES.has(raw.status ?? "") ? (raw.status as SubagentRun["status"]) : "failed";
  // A run whose writer is gone and that never finished is lost, not running.
  const stale = ACTIVE.has(status) && !alive(raw.pid);
  const todo = raw.todo && typeof raw.todo.done === "number" && typeof raw.todo.total === "number" ? { done: raw.todo.done, total: raw.todo.total, current: raw.todo.current ?? null } : null;
  return {
    id: raw.id,
    handle: raw.handle ?? raw.id,
    agent: raw.agent,
    task: raw.task ?? "",
    status,
    stale,
    background: raw.background !== false,
    model: raw.model ?? null,
    thinking: raw.thinking ?? null,
    turns: raw.turns ?? 0,
    currentTool: raw.currentTool ?? null,
    tokens: tokens(raw.totalUsage),
    cost: raw.totalUsage?.cost ?? 0,
    contextTokens: raw.contextTokens ?? 0,
    children: Array.isArray(raw.children) ? raw.children.length : 0,
    sessionFile: raw.sessionFile ?? null,
    createdMs: raw.createdMs ?? null,
    finishedMs: raw.finishedMs ?? null,
    todo,
    todoId: raw.todoId ?? null,
    branch: raw.worktree?.branch ?? null,
    workflow: raw.workflow ?? null,
    notes: raw.notes ?? [],
  };
}

/** The runs a session started: active ones first, then the newest finished ones of the last hour. */
export async function readSubagentRuns(sessionId: string | null, now = Date.now()): Promise<SubagentRun[]> {
  if (!sessionId || !ID.test(sessionId)) return [];
  const root = runsRoot();
  const runs: SubagentRun[] = [];
  for (const id of await listDir(root)) {
    const raw = await readJson<RawState>(path.join(root, id, "state.json")).catch(() => null);
    if (!raw || raw.owner !== sessionId) continue;
    const run = toRun(raw);
    if (!run) continue;
    const active = ACTIVE.has(run.status) && !run.stale;
    const ended = run.finishedMs ?? run.createdMs ?? 0;
    if (active || now - ended < RECENT_MS) runs.push(run);
  }
  const live = (run: SubagentRun) => Number(ACTIVE.has(run.status) && !run.stale);
  runs.sort((a, b) => live(b) - live(a) || (b.createdMs ?? 0) - (a.createdMs ?? 0));
  return runs.slice(0, MAX_RUNS);
}

export function isLive(run: SubagentRun): boolean {
  return ACTIVE.has(run.status) && !run.stale;
}

async function ownedRun(sessionId: string, id: string): Promise<{ dir: string; raw: RawState }> {
  const dir = runDir(id);
  const raw = await readJson<RawState>(path.join(dir, "state.json")).catch(() => null);
  if (!raw || raw.v !== 1) throw new Error(`No subagent run ${id}.`);
  if (raw.owner !== sessionId) throw new Error(`Run ${id} belongs to another session.`);
  return { dir, raw };
}

/** The end of a run's answer, from its state file. */
export async function subagentOutput({ sessionId, runId }: RpcInput<typeof subagentOutputRpc>): Promise<RpcOutput<typeof subagentOutputRpc>> {
  const { dir, raw } = await ownedRun(sessionId, runId);
  const output = raw.output ?? "";
  if (output) return { text: output.length > 20_000 ? `…${output.slice(-20_000)}` : output };
  const stderr = await readTail(path.join(dir, "stderr.log"), 4000).catch(() => "");
  return { text: stderr };
}

/** Sends a steering message: the run reads it after its current tool call. */
export async function steerSubagent({ sessionId, runId, message }: RpcInput<typeof subagentSteerRpc>): Promise<RpcOutput<typeof subagentSteerRpc>> {
  const { raw } = await ownedRun(sessionId, runId);
  if (!ACTIVE.has(raw.status ?? "")) throw new Error(`Run ${raw.handle ?? runId} is ${raw.status}; it cannot be steered.`);
  const mailbox = path.join(agentDir(), "ext", "subagents", "mailbox", runId);
  await fs.mkdir(mailbox, { recursive: true });
  const sentAt = Date.now();
  const letter = { from: "paseo", agent: "user", text: message.trim(), sentAt, kind: "steer" };
  await writeAtomic(path.join(mailbox, `${String(sentAt).padStart(13, "0")}-paseo-${process.pid}.json`), JSON.stringify(letter));
  return { message: `Sent to ${raw.handle ?? runId}; it reads the message after its current tool call.` };
}

/** Stops a run, or moves a foreground run to the background. */
export async function controlSubagent({ sessionId, runId, action }: RpcInput<typeof subagentControlRpc>): Promise<RpcOutput<typeof subagentControlRpc>> {
  const { dir, raw } = await ownedRun(sessionId, runId);
  if (!ACTIVE.has(raw.status ?? "")) throw new Error(`Run ${raw.handle ?? runId} is not running.`);
  if (action === "background" && raw.background !== false) throw new Error(`Run ${raw.handle ?? runId} already runs in the background.`);
  const control = path.join(dir, "control");
  await fs.mkdir(control, { recursive: true });
  await writeAtomic(path.join(control, action), String(Date.now()));
  const name = raw.handle ?? runId;
  return { message: action === "stop" ? `Stopping ${name}.` : `Moving ${name} to the background.` };
}
