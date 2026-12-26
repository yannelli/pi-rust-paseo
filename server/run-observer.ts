// Follows the subagent runs of one pi session and publishes each one as a Paseo provider
// subsession: opened beneath the session (or the run that started it) next to its tool call, with
// its pi transcript as the timeline, and one turn that ends with the run.
import path from "node:path";
import type { AcpSessionObserver, AcpSessionObserverContext, AcpSessionObserverEvent } from "@getpaseo/plugin/server/acp";
import { listDir, readJson } from "./fsutil";
import { childDescription, childOf, childTitle, finalState, isActive, processAlive, sessionTree, type ChildRun, type RawChild } from "./children";
import { TranscriptFollower } from "./transcript";

const ACTIVE_TICK_MS = 1000;
const IDLE_TICK_MS = 3000;
/** The extension writes state files twice a second, so a short run can appear after its call. */
const SETTLE_MS = 10_000;
const SUBAGENT_TOOLS = new Set(["subagent", "subagent_workflow"]);

/** pi's ACP mode names the tool in the call's title. */
export function toolName(toolCall: { name?: string; title: string }): string {
  return toolCall.name ?? toolCall.title;
}

export function childSessionId(runId: string): string {
  return `subagent:${runId}`;
}

interface Opened {
  run: ChildRun;
  follower: TranscriptFollower | null;
  ended: boolean;
}

export interface FollowerOptions {
  root: string;
  activeTickMs?: number;
  idleTickMs?: number;
}

/** Reads the runs root once per tick: new runs, and the runs that are still active. */
export class SessionRuns {
  private readonly foreign = new Set<string>();
  private readonly known = new Map<string, ChildRun>();

  constructor(
    private readonly root: string,
    private readonly sessionId: string,
  ) {}

  async read(): Promise<ChildRun[]> {
    for (const id of await listDir(this.root)) {
      if (this.foreign.has(id)) continue;
      const known = this.known.get(id);
      if (known && !isActive(known)) continue;
      const run = childOf(await readJson<RawChild>(path.join(this.root, id, "state.json")).catch(() => null));
      if (!run) continue;
      this.known.set(id, run);
    }
    const tree = sessionTree([...this.known.values()], this.sessionId);
    const mine = new Set(tree.map((run) => run.id));
    // A run whose owner chain does not reach this session never will: owners do not change.
    for (const [id, run] of this.known) {
      if (mine.has(id) || this.known.has(run.owner)) continue;
      if (run.owner === this.sessionId) continue;
      this.known.delete(id);
      this.foreign.add(id);
    }
    return tree;
  }
}

export class RunObserver implements AcpSessionObserver {
  private readonly runs: SessionRuns;
  private readonly opened = new Map<string, Opened>();
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private closed = false;
  private readonly runningTools = new Set<string>();
  private settleUntil = 0;

  constructor(
    private readonly context: Pick<AcpSessionObserverContext, "sessionId" | "nativeSessionId" | "cwd" | "history" | "emit">,
    private readonly options: FollowerOptions,
  ) {
    this.runs = new SessionRuns(options.root, context.nativeSessionId);
  }

  onToolCall(toolCall: { id: string; name?: string; title: string; status: string }): void {
    if (!SUBAGENT_TOOLS.has(toolName(toolCall))) return;
    if (toolCall.status === "in_progress" || toolCall.status === "pending") this.runningTools.add(toolCall.id);
    else this.runningTools.delete(toolCall.id);
    this.settleUntil = Date.now() + SETTLE_MS;
    void this.tick();
  }

  onTurnEnd(): void {
    this.runningTools.clear();
    this.settleUntil = Date.now() + SETTLE_MS;
    void this.tick();
  }

  async onReady(): Promise<void> {
    // A loaded session shows its earlier runs before the first prompt can arrive.
    await this.tick();
    this.schedule();
  }

  async onClose(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    await this.ticking?.catch(() => undefined);
    for (const entry of this.opened.values()) {
      if (entry.ended) continue;
      this.emit({ type: "session.turn", sessionId: childSessionId(entry.run.id), turnId: turnId(entry.run), state: "canceled" });
    }
    for (const entry of this.opened.values()) {
      if (this.opened.has(entry.run.owner)) continue;
      this.emit({ type: "session.closed", sessionId: childSessionId(entry.run.id) });
    }
    this.opened.clear();
  }

  /** One pass: open new runs, add transcript rows, end finished runs. Passes never overlap. */
  tick(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.ticking ??= this.pass().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private schedule(): void {
    if (this.closed) return;
    const active = this.runningTools.size > 0 || Date.now() < this.settleUntil || [...this.opened.values()].some((entry) => !entry.ended);
    const delay = active ? (this.options.activeTickMs ?? ACTIVE_TICK_MS) : (this.options.idleTickMs ?? IDLE_TICK_MS);
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule());
    }, delay);
    this.timer.unref?.();
  }

  private async pass(): Promise<void> {
    for (const run of await this.runs.read()) {
      if (this.closed) return;
      let entry = this.opened.get(run.id);
      if (!entry) {
        const parent = run.owner === this.context.nativeSessionId ? this.context.sessionId : this.opened.has(run.owner) ? childSessionId(run.owner) : null;
        if (!parent) continue;
        entry = { run, follower: run.sessionFile ? new TranscriptFollower(run.sessionFile) : null, ended: false };
        this.opened.set(run.id, entry);
        this.emit({
          type: "session.opened",
          sessionId: childSessionId(run.id),
          parentSessionId: parent,
          ...(run.toolCallId ? { toolCallId: run.toolCallId } : {}),
          capabilities: ["session.subsession"],
          restoration: "parent",
          title: childTitle(run),
          description: childDescription(run),
          cwd: run.cwd ?? this.context.cwd,
        });
        this.emit({ type: "session.turn", sessionId: childSessionId(run.id), turnId: turnId(run), state: "started" });
      }
      entry.run = run;
      if (!entry.follower && run.sessionFile) entry.follower = new TranscriptFollower(run.sessionFile);
      if (entry.ended) continue;
      for (const item of (await entry.follower?.readNew()) ?? []) {
        this.emit({ type: "timeline.item", sessionId: childSessionId(run.id), item });
      }
      // A run whose writer is gone without finishing it is lost.
      const lost = isActive(run) && run.pid !== null && !processAlive(run.pid);
      if (!isActive(run) || lost) {
        entry.ended = true;
        this.emit({ type: "session.turn", sessionId: childSessionId(run.id), turnId: turnId(run), state: lost ? "failed" : finalState(run) });
      }
    }
  }

  private emit(event: AcpSessionObserverEvent): void {
    if (this.closed && event.type !== "session.turn" && event.type !== "session.closed") return;
    this.context.emit(event);
  }
}

function turnId(run: ChildRun): string {
  return `${childSessionId(run.id)}:turn`;
}
