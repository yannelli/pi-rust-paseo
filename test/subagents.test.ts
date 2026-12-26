// Subagent runs from the state files of the subagents extension in a temporary agent directory:
// which runs a session sees, the counts on the pill, and the steering, stop, and background files.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { pillLabel, pillVisible } from "../shared/status";
import { compactTokens } from "../shared/subagents";
import { applySettings } from "../server/pi";
import { agentStatus, statusSummary } from "../server/status";
import { controlSubagent, readSubagentRuns, steerSubagent, subagentOutput } from "../server/subagents";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-subagents-"));
const agentDir = path.join(root, "agent");
const project = path.join(root, "project");
const session = "01a1aaaa-0000-7000-8000-0000000000aa";
const runs = path.join(agentDir, "ext", "subagents", "runs");

function state(id: string, fields: Record<string, unknown>) {
  const dir = path.join(runs, id);
  mkdirSync(dir, { recursive: true });
  const base = {
    v: 1, id, handle: `explore-${id}`, agent: "explore", task: `Task ${id}`, status: "running", background: true,
    owner: session, model: "anthropic/claude-sonnet-4-5", thinking: "medium", turns: 3, currentTool: "grep",
    totalUsage: { input: 9000, output: 1500, cacheRead: 2000, cacheWrite: 0, cost: 0.04 }, contextTokens: 12000,
    children: [], sessionFile: path.join(dir, "session.jsonl"), runDir: dir, createdMs: Date.now() - 90_000,
    finishedMs: null, pid: process.pid, output: "", todo: null, todoId: null, worktree: null, workflow: null, notes: [],
  };
  writeFileSync(path.join(dir, "state.json"), JSON.stringify({ ...base, ...fields }));
}

const paseo = {
  agents: {
    list: async () => ({ entries: [{ agent: { id: "pi-agent", provider: "pi", cwd: project, workspaceId: "wks-1", persistence: { provider: "pi", sessionId: session } } }] }),
    ref: (id: string) => ({
      refresh: async () => null,
      current: () => ({ id, provider: "pi", cwd: project, workspaceId: "wks-1", persistence: { provider: "pi", sessionId: session } }),
    }),
  },
} as never;

before(() => {
  mkdirSync(project, { recursive: true });
  applySettings({ ...pluginSettings.schema.parse({}), agentDir });
  state("a1", { todo: { done: 1, total: 3, current: "Write tests" }, todoId: 7 });
  state("a2", { status: "queued", handle: "build-1", agent: "build", background: false, currentTool: null, turns: 0 });
  state("a3", { status: "completed", finishedMs: Date.now() - 60_000, output: "Found main in src/main.rs", currentTool: null });
  state("a4", { status: "running", pid: 2_147_483_000 });
  state("old", { status: "completed", finishedMs: Date.now() - 3 * 3_600_000, createdMs: Date.now() - 4 * 3_600_000 });
  state("other", { owner: "someone-else" });
  mkdirSync(path.join(runs, "plain"), { recursive: true });
});

after(() => rmSync(root, { recursive: true, force: true }));

test("a session sees its own recent runs, active first, with a lost writer marked stale", async () => {
  const found = await readSubagentRuns(session);
  assert.deepEqual(found.map((r) => r.id).slice(0, 2).sort(), ["a1", "a2"]);
  assert.deepEqual(new Set(found.map((r) => r.id)), new Set(["a1", "a2", "a3", "a4"]));
  const a1 = found.find((r) => r.id === "a1")!;
  assert.equal(a1.tokens, 12_500);
  assert.deepEqual(a1.todo, { done: 1, total: 3, current: "Write tests" });
  assert.equal(a1.todoId, 7);
  assert.equal(found.find((r) => r.id === "a4")!.stale, true);
  assert.deepEqual(await readSubagentRuns(null), []);
  assert.deepEqual(await readSubagentRuns("../etc"), []);
  assert.equal(compactTokens(12_500), "12.5k");
});

test("the pill counts live runs and the popover lists them", async () => {
  const { agents } = await statusSummary(paseo);
  const summary = agents.find((a) => a.agentId === "pi-agent")!;
  assert.deepEqual(summary.subagents, { active: 2, failed: 1 });
  assert.match(pillLabel(summary), /2 agents/);
  assert.equal(pillVisible({ ...summary, isPi: false }), true);
  const status = await agentStatus({ agentId: "pi-agent" }, paseo);
  assert.equal(status.subagents.length, 4);
});

test("steering writes a letter, controls drop files, and ownership is checked", async () => {
  const sent = await steerSubagent({ sessionId: session, runId: "a1", message: "Use the new API" });
  assert.match(sent.message, /explore-a1/);
  const mailbox = path.join(agentDir, "ext", "subagents", "mailbox", "a1");
  const [file] = readdirSync(mailbox);
  const letter = JSON.parse(readFileSync(path.join(mailbox, file), "utf8"));
  assert.equal(letter.kind, "steer");
  assert.equal(letter.text, "Use the new API");
  await controlSubagent({ sessionId: session, runId: "a2", action: "background" });
  assert.ok(readdirSync(path.join(runs, "a2", "control")).includes("background"));
  await assert.rejects(controlSubagent({ sessionId: session, runId: "a1", action: "background" }), /already runs in the background/);
  await controlSubagent({ sessionId: session, runId: "a1", action: "stop" });
  assert.ok(readdirSync(path.join(runs, "a1", "control")).includes("stop"));
  await assert.rejects(steerSubagent({ sessionId: session, runId: "a3", message: "x" }), /completed; it cannot be steered/);
  await assert.rejects(steerSubagent({ sessionId: session, runId: "other", message: "x" }), /another session/);
  await assert.rejects(controlSubagent({ sessionId: session, runId: "../x", action: "stop" }), /Invalid run id/);
  assert.equal((await subagentOutput({ sessionId: session, runId: "a3" })).text, "Found main in src/main.rs");
});
