// Subagent runs of a pi session as Paseo provider subsessions. A run's state.json names the tool
// call that started it (`toolCallId`) and the session or run that owns it (`owner`), so each run
// opens beneath its parent and next to its tool row.
const ID = /^[A-Za-z0-9_.-]+$/;
const ACTIVE = new Set(["queued", "running"]);

export interface ChildRun {
  id: string;
  /** The session id or run id that started this run. */
  owner: string;
  agent: string;
  handle: string;
  task: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  toolCallId: string | null;
  workflow: string | null;
  workflowName: string | null;
  sessionFile: string | null;
  cwd: string | null;
  createdMs: number;
  pid: number | null;
}

export interface RawChild {
  v?: number;
  id?: string;
  owner?: string;
  agent?: string;
  handle?: string;
  task?: string;
  status?: string;
  toolCallId?: string | null;
  workflow?: string | null;
  workflowName?: string | null;
  sessionFile?: string | null;
  cwd?: string | null;
  createdMs?: number;
  pid?: number;
}

const STATUSES = new Set(["queued", "running", "completed", "failed", "cancelled"]);

export function childOf(raw: RawChild | null): ChildRun | null {
  if (!raw || raw.v !== 1 || !raw.id || !ID.test(raw.id) || !raw.owner || !raw.agent) return null;
  return {
    id: raw.id,
    owner: raw.owner,
    agent: raw.agent,
    handle: raw.handle ?? raw.id,
    task: raw.task ?? "",
    status: STATUSES.has(raw.status ?? "") ? (raw.status as ChildRun["status"]) : "failed",
    toolCallId: raw.toolCallId ?? null,
    workflow: raw.workflow ?? null,
    workflowName: raw.workflowName ?? null,
    sessionFile: raw.sessionFile ?? null,
    cwd: raw.cwd ?? null,
    createdMs: raw.createdMs ?? 0,
    pid: raw.pid ?? null,
  };
}

/** The runs whose owner chain leads to `sessionId`, parents before their children. */
export function sessionTree(runs: readonly ChildRun[], sessionId: string): ChildRun[] {
  const byOwner = new Map<string, ChildRun[]>();
  for (const run of runs) {
    const list = byOwner.get(run.owner) ?? [];
    list.push(run);
    byOwner.set(run.owner, list);
  }
  const out: ChildRun[] = [];
  const seen = new Set<string>();
  const visit = (owner: string) => {
    const list = (byOwner.get(owner) ?? []).toSorted((a, b) => a.createdMs - b.createdMs || a.id.localeCompare(b.id));
    for (const run of list) {
      if (seen.has(run.id)) continue;
      seen.add(run.id);
      out.push(run);
      visit(run.id);
    }
  };
  visit(sessionId);
  return out;
}

/** False once the process is gone; a process of another user counts as alive. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function isActive(run: ChildRun): boolean {
  return ACTIVE.has(run.status);
}

/** The Paseo turn state a run ends with. */
export function finalState(run: ChildRun): "completed" | "failed" | "canceled" {
  if (run.status === "completed") return "completed";
  if (run.status === "cancelled") return "canceled";
  return "failed";
}

export function childTitle(run: ChildRun): string {
  return run.handle && run.handle !== run.id ? `${run.agent} · ${run.handle}` : run.agent;
}

export function childDescription(run: ChildRun): string {
  const task = run.task.trim();
  const line = task.split("\n", 1)[0] ?? "";
  const short = line.length > 200 ? `${line.slice(0, 199)}…` : line;
  if (!run.workflowName) return short;
  // The extension names an unsaved script "inline".
  return `${run.workflowName === "inline" ? "workflow" : run.workflowName}: ${short}`;
}
