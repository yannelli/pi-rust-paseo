// Subagent runs as Paseo provider subsessions: the run tree of a session, pi transcripts as
// timeline items, the observer's events, and the whole path through Paseo's ACP runtime.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { AcpSessionObserverEvent, AcpToolCallSnapshot } from "@getpaseo/plugin/server/acp";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import type { ProviderEvent } from "@getpaseo/plugin/server/provider";
import { childDescription, childOf, sessionTree, type ChildRun } from "../server/children";
import { piLaunch, sessionRunsRoot, subagentRow, subagentTransformer } from "../server/provider";
import { RunObserver, childSessionId } from "../server/run-observer";
import { MAX_CHILD_ITEMS, TranscriptFollower, TranscriptMapper } from "../server/transcript";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-children-"));
after(() => rmSync(root, { recursive: true, force: true }));

let dirs = 0;
function runsDir(): string {
  const dir = path.join(root, `runs-${dirs++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeRun(dir: string, id: string, fields: Record<string, unknown>): string {
  const runDir = path.join(dir, id);
  mkdirSync(runDir, { recursive: true });
  const sessionFile = path.join(runDir, "session.jsonl");
  const state = { v: 1, id, owner: "native-1", agent: "explore", handle: `explore-${id}`, task: `Task ${id}`, status: "running", toolCallId: "call-1", sessionFile, cwd: root, createdMs: 1, pid: process.pid, ...fields };
  writeFileSync(path.join(runDir, "state.json"), JSON.stringify(state));
  return sessionFile;
}

function line(entry: unknown): string {
  return `${JSON.stringify(entry)}\n`;
}

const userLine = (id: string, text: string) => line({ type: "message", id, message: { role: "user", content: [{ type: "text", text }] } });
const assistantLine = (id: string, content: unknown[]) => line({ type: "message", id, message: { role: "assistant", content } });
const resultLine = (id: string, toolCallId: string, text: string, isError = false) => line({ type: "message", id, message: { role: "toolResult", toolCallId, toolName: "bash", content: [{ type: "text", text }], isError } });

function run(id: string, owner: string, createdMs: number): ChildRun {
  return childOf({ v: 1, id, owner, agent: "explore", createdMs })!;
}

test("a session's runs include nested runs, parents first, and leave other sessions out", () => {
  const runs = [run("b", "sess", 2), run("nested", "a", 3), run("a", "sess", 1), run("other", "sess-2", 0), run("deep", "nested", 4)];
  assert.deepEqual(sessionTree(runs, "sess").map((r) => r.id), ["a", "nested", "deep", "b"]);
  assert.equal(childOf({ v: 2, id: "x", owner: "s", agent: "a" }), null, "only version 1 state files");
  assert.equal(childOf({ v: 1, id: "../x", owner: "s", agent: "a" }), null, "run ids are plain names");
  assert.equal(childDescription({ ...run("w", "s", 0), task: "Review the diff\nmore", workflowName: "review" }), "review: Review the diff");
  assert.equal(childDescription({ ...run("w", "s", 0), task: "Check", workflowName: "inline" }), "workflow: Check", "an unsaved script");
});

test("pi transcript lines become user, assistant, reasoning, and tool rows", () => {
  const mapper = new TranscriptMapper();
  assert.deepEqual(mapper.map(userLine("u1", "Find main")), [{ type: "user_message", id: "u1:user", text: "Find main" }]);
  const call = mapper.map(assistantLine("a1", [
    { type: "thinking", thinking: "Look in src" },
    { type: "text", text: "Searching." },
    { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls src" } },
  ]));
  assert.deepEqual(call.map((item) => item.type), ["reasoning", "assistant_message", "tool_call"]);
  assert.deepEqual(call[2], { type: "tool_call", id: "tool:t1", callId: "t1", name: "bash", detail: { type: "shell", command: "ls src" }, status: "running", error: null });
  assert.deepEqual(mapper.map(resultLine("r1", "t1", "main.rs")), [
    { type: "tool_call", id: "tool:t1", callId: "t1", name: "bash", detail: { type: "shell", command: "ls src", output: "main.rs" }, status: "completed", error: null },
  ]);
  mapper.map(assistantLine("a2", [{ type: "toolCall", id: "t2", name: "read", arguments: { path: "src/x.rs" } }]));
  const failed = mapper.map(line({ type: "message", id: "r2", message: { role: "toolResult", toolCallId: "t2", toolName: "read", content: [{ type: "text", text: "no such file" }], isError: true } }));
  assert.deepEqual(failed[0], { type: "tool_call", id: "tool:t2", callId: "t2", name: "read", detail: { type: "read", filePath: "src/x.rs", content: "no such file" }, status: "failed", error: "no such file" });
  assert.deepEqual(mapper.map(line({ type: "session", id: "s" })), []);
  assert.deepEqual(mapper.map("{not json"), []);
});

test("the follower holds a partial line and stops at the item limit", async () => {
  const file = path.join(root, "follow.jsonl");
  writeFileSync(file, userLine("u1", "one") + userLine("u2", "two").slice(0, 10));
  const follower = new TranscriptFollower(file);
  assert.deepEqual((await follower.readNew()).map((item) => item.id), ["u1:user"]);
  appendFileSync(file, userLine("u2", "two").slice(10));
  assert.deepEqual((await follower.readNew()).map((item) => item.id), ["u2:user"]);
  appendFileSync(file, Array.from({ length: MAX_CHILD_ITEMS + 10 }, (_, i) => userLine(`m${i}`, "x")).join(""));
  assert.equal((await follower.readNew()).length, MAX_CHILD_ITEMS - 2);
  assert.deepEqual(await new TranscriptFollower(path.join(root, "missing.jsonl")).readNew(), []);
});

function observe(dir: string, history: "replay" | "skip" = "skip") {
  const events: AcpSessionObserverEvent[] = [];
  const observer = new RunObserver({ sessionId: "session-1", nativeSessionId: "native-1", cwd: root, history, emit: (event) => events.push(event) }, { root: dir, activeTickMs: 10_000, idleTickMs: 10_000 });
  return { events, observer };
}

function summary(events: readonly AcpSessionObserverEvent[]): string[] {
  return events.map((event) => {
    if (event.type === "session.opened") return `open ${event.sessionId} < ${event.parentSessionId} @${event.toolCallId ?? "-"} ${event.title}`;
    if (event.type === "session.turn") return `turn ${event.sessionId} ${event.state}`;
    if (event.type === "timeline.item") return `item ${event.sessionId} ${event.item.type}`;
    return `${event.type} ${event.sessionId}`;
  });
}

test("each run opens beneath the session or its parent run, streams its transcript, and ends with its status", async () => {
  const dir = runsDir();
  const file = writeRun(dir, "sa1", { handle: "explore-1" });
  writeFileSync(file, userLine("u1", "Find main"));
  writeRun(dir, "elsewhere", { owner: "native-2" });
  const { events, observer } = observe(dir);
  await observer.onReady();
  assert.deepEqual(summary(events), [
    "open subagent:sa1 < session-1 @call-1 explore · explore-1",
    "turn subagent:sa1 started",
    "item subagent:sa1 user_message",
  ]);
  events.length = 0;
  appendFileSync(file, assistantLine("a1", [{ type: "toolCall", id: "t9", name: "subagent", arguments: { agent: "build", task: "Fix" } }]));
  writeRun(dir, "sa2", { owner: "sa1", agent: "build", handle: "build-1", toolCallId: "t9", createdMs: 2 });
  writeRun(dir, "wf1", { agent: "review", handle: "review-1", toolCallId: "call-2", workflow: "wf7", workflowName: "audit", task: "Check auth", createdMs: 3 });
  await observer.tick();
  assert.deepEqual(summary(events), [
    "item subagent:sa1 tool_call",
    "open subagent:sa2 < subagent:sa1 @t9 build · build-1",
    "turn subagent:sa2 started",
    "open subagent:wf1 < session-1 @call-2 review · review-1",
    "turn subagent:wf1 started",
  ]);
  const workflowRun = events.find((event) => event.type === "session.opened" && event.sessionId === "subagent:wf1");
  assert.equal(workflowRun?.type === "session.opened" && workflowRun.description, "audit: Check auth");
  events.length = 0;
  appendFileSync(file, assistantLine("a2", [{ type: "text", text: "Done." }]));
  writeRun(dir, "sa1", { handle: "explore-1", status: "completed" });
  writeRun(dir, "sa2", { owner: "sa1", agent: "build", handle: "build-1", toolCallId: "t9", createdMs: 2, status: "cancelled" });
  await observer.tick();
  assert.deepEqual(summary(events), [
    "item subagent:sa1 assistant_message",
    "turn subagent:sa1 completed",
    "turn subagent:sa2 canceled",
  ]);
  events.length = 0;
  await observer.tick();
  assert.deepEqual(events, [], "a finished run is read once");
  await observer.onClose();
  assert.deepEqual(summary(events), ["turn subagent:wf1 canceled", "session.closed subagent:sa1", "session.closed subagent:wf1"]);
});

test("a loaded session shows its finished runs before the first prompt, and a run whose writer is gone fails", async () => {
  const dir = runsDir();
  writeFileSync(writeRun(dir, "old", { status: "failed" }), userLine("u1", "Earlier"));
  writeRun(dir, "lost", { pid: 2 ** 22 + 12345, createdMs: 5 });
  const { events, observer } = observe(dir, "replay");
  await observer.onReady();
  assert.deepEqual(summary(events), [
    "open subagent:old < session-1 @call-1 explore · explore-old",
    "turn subagent:old started",
    "item subagent:old user_message",
    "turn subagent:old failed",
    "open subagent:lost < session-1 @call-1 explore · explore-lost",
    "turn subagent:lost started",
    "turn subagent:lost failed",
  ]);
  await observer.onClose();
});

function snapshot(fields: Partial<AcpToolCallSnapshot>): AcpToolCallSnapshot {
  return { id: "c", title: "subagent", status: "in_progress", input: {}, output: null, locations: [], ...fields };
}

test("subagent and workflow calls show as subagent rows; other actions keep their row", () => {
  assert.deepEqual(subagentRow(snapshot({ input: { agent: "explore", task: "Find main" } })).detail, { type: "sub_agent", subAgentType: "explore", description: "Find main", log: "" });
  assert.deepEqual(subagentRow(snapshot({ input: { tasks: [{}, {}] } })).detail, { type: "sub_agent", subAgentType: "2 agents", log: "" });
  assert.deepEqual(subagentRow(snapshot({ title: "subagent_workflow", input: { name: "audit" } })).detail, { type: "sub_agent", subAgentType: "workflow", description: "audit", log: "" });
  assert.deepEqual(subagentRow(snapshot({ input: { action: "resume", id: "sa1", message: "More" } })).detail, { type: "sub_agent", description: "More", log: "" });
  assert.equal(subagentRow(snapshot({ input: { action: "status" } })).detail, undefined);
  assert.equal(subagentRow(snapshot({ title: "bash", input: { command: "ls" } })).detail, undefined);
});

test("the plugin's pi binary and agent directory replace the daemon's launch", () => {
  const launch = { command: "/usr/local/bin/pi", args: ["--mode", "acp"], env: { A: "1" } };
  assert.deepEqual(piLaunch(launch, { pi: null, agentDir: null }), launch);
  assert.deepEqual(piLaunch(launch, { pi: "/opt/pi", agentDir: "/data/agent" }), { command: "/opt/pi", args: ["--mode", "acp", "--agent-dir", "/data/agent"], env: { A: "1" } });
  const overridden = { ...launch, args: ["--mode", "acp", "--agent-dir", "/mine"] };
  assert.deepEqual(piLaunch(overridden, { pi: null, agentDir: "/data/agent" }).args, overridden.args, "a provider override keeps its own directory");
  assert.equal(sessionRunsRoot(overridden), "/mine/ext/subagents/runs");
  assert.equal(sessionRunsRoot({ ...launch, env: { PI_CODING_AGENT_DIR: "/env/agent" } }), "/env/agent/ext/subagents/runs", "an agent's env names its pi directory");
});

// A fake `pi --mode acp`: on a prompt it starts a `subagent` call, waits for the test to write the
// run's files, then finishes the call and the turn.
const FAKE_ACP = `
const readline = require("node:readline");
const fs = require("node:fs");
const lines = readline.createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const update = (u) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "native-1", update: u } });
lines.on("line", (raw) => {
  const message = JSON.parse(raw);
  if (message.method === "initialize") {
    send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params.protocolVersion, agentCapabilities: { loadSession: true } } });
  } else if (message.method === "session/new") {
    send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "native-1" } });
  } else if (message.method === "session/prompt") {
    update({ sessionUpdate: "tool_call", toolCallId: "call-1", title: "subagent", kind: "other", status: "in_progress", rawInput: { agent: "explore", task: "Find main" } });
    const wait = setInterval(() => {
      if (!fs.existsSync(process.env.FAKE_DONE)) return;
      clearInterval(wait);
      update({ sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed", rawOutput: { content: [] } });
      send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } });
    }, 20);
  } else if (message.method === "session/close") {
    send({ jsonrpc: "2.0", id: message.id, result: {} });
  } else if (message.id !== undefined) {
    send({ jsonrpc: "2.0", id: message.id, result: {} });
  }
});
`;

async function waitFor(events: ProviderEvent[], match: (event: ProviderEvent) => boolean, ms = 8000): Promise<ProviderEvent> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const found = events.find(match);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out; saw ${JSON.stringify(events.map((event) => event.type))}`);
}

test("through Paseo's ACP runtime, a run shows as a subsession of the subagent call", async () => {
  const dir = runsDir();
  const agent = path.join(root, "fake-acp.cjs");
  writeFileSync(agent, FAKE_ACP);
  const done = path.join(root, "fake-done");
  const registration = runAcpProvider({
    id: "pi-rust-test",
    label: "Pi Rust test",
    command: [process.execPath, agent],
    transformers: [{ toolCall: subagentTransformer.toolCall, createSessionObserver: (context) => new RunObserver(context, { root: dir, activeTickMs: 50, idleTickMs: 50 }) }],
  });
  const connection = await registration.connect({ versions: [1], capabilities: ["prompt.message", "session.subsession", "session.launch_wrap"] });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({ type: "session.open", requestId: "open-1", sessionId: "session-1", config: { cwd: root, env: { FAKE_DONE: done }, mcpServers: {}, settings: {}, persist: true }, history: "skip" });
    await waitFor(events, (event) => event.type === "session.ready");
    await connection.send({ type: "session.prompt", sessionId: "session-1", prompt: { clientMessageId: "m1", delivery: "auto", input: { type: "message", content: [{ type: "text", text: "go" }] } } });
    const row = await waitFor(events, (event) => event.type === "timeline.item" && event.item.type === "tool_call" && event.item.callId === "call-1");
    assert.equal(row.type === "timeline.item" && row.item.type === "tool_call" && row.item.detail.type, "sub_agent");
    const file = writeRun(dir, "sa1", { handle: "explore-1" });
    writeFileSync(file, userLine("u1", "Find main") + assistantLine("a1", [{ type: "text", text: "In src/main.rs." }]));
    const opened = await waitFor(events, (event) => event.type === "session.opened" && event.sessionId === childSessionId("sa1"));
    assert.deepEqual(
      opened.type === "session.opened" && { parent: opened.parentSessionId, toolCallId: opened.toolCallId, restoration: opened.restoration },
      { parent: "session-1", toolCallId: "call-1", restoration: "parent" },
    );
    const text = await waitFor(events, (event) => event.type === "timeline.item" && event.sessionId === childSessionId("sa1") && event.item.type === "assistant_message");
    assert.equal(text.type === "timeline.item" && text.item.type === "assistant_message" && text.item.text, "In src/main.rs.");
    writeRun(dir, "sa1", { handle: "explore-1", status: "completed" });
    writeFileSync(done, "");
    await waitFor(events, (event) => event.type === "session.turn" && event.sessionId === childSessionId("sa1") && event.state === "completed");
    await waitFor(events, (event) => event.type === "session.turn" && event.sessionId === "session-1" && event.state === "completed");
    await connection.send({ type: "session.close", requestId: "close-1", sessionId: "session-1" });
    await waitFor(events, (event) => event.type === "session.closed" && event.sessionId === "session-1");
    const childClosed = events.findIndex((event) => event.type === "session.closed" && event.sessionId === childSessionId("sa1"));
    const parentClosed = events.findIndex((event) => event.type === "session.closed" && event.sessionId === "session-1");
    assert.ok(childClosed > -1 && childClosed < parentClosed, "the child closes before its parent");
  } finally {
    await connection.close();
  }
});
