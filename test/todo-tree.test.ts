import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { agentStatusRpc, pillLabel, todoEditRpc } from "../shared/status";
import { applySettings } from "../server/pi";
import { agentStatus, editTodo, statusSummary } from "../server/status";
import { readTodos } from "../server/todo-tree";

const agentDir = mkdtempSync(path.join(tmpdir(), "pi-rust-todos-"));
applySettings({ ...pluginSettings.schema.parse({}), agentDir });
after(() => rmSync(agentDir, { recursive: true, force: true }));
const sessionId = "session-1_A";
const agentId = "pi-agent";
const fixture = readFileSync(path.join(__dirname, "../../test/fixtures/todo-tree.json"), "utf8");
const board = JSON.parse(fixture);
const file = path.join(agentDir, "ext", "todo-tree", "sessions", sessionId, "board.json");
mkdirSync(path.dirname(file), { recursive: true });

function daemon(session = sessionId, provider = "pi") {
  const agent = { id: agentId, provider, workspaceId: "workspace", persistence: { provider, sessionId: session } };
  return {
    agents: {
      list: async () => ({ entries: [{ agent }] }),
      ref: () => ({ refresh: async () => null, current: () => agent }),
    },
  } as never;
}

test("only a well-formed session board contributes to status", async () => {
  assert.equal((await agentStatus({ agentId }, daemon())).todos, null);
  const task = { subject: "Task", status: "pending" };
  for (const invalid of [
    "{",
    JSON.stringify({ tasks: [] }),
    ...[
      [{ ...task, id: 1, comments: [{}] }],
      [{ ...task, id: 1, parentId: 2 }],
      [{ ...task, id: 1, parentId: 1 }],
      [{ ...task, id: 1 }, { ...task, id: 1 }],
      [1, 2, 3, 4, 5].map((id) => ({ ...task, id, parentId: id > 1 ? id - 1 : undefined })),
    ].map((tasks) => JSON.stringify({ ...board, tasks })),
  ]) {
    writeFileSync(file, invalid);
    assert.equal(await readTodos(sessionId), null);
  }
  writeFileSync(file, JSON.stringify({ ...board, tasks: [] }));
  assert.equal((await agentStatus({ agentId }, daemon())).todos, null);
  writeFileSync(file, fixture);
  assert.equal(await readTodos(`./${sessionId}`), null);
  assert.equal((await agentStatus({ agentId }, daemon(sessionId, "claude"))).todos, null);
});

test("the pill counts leaves and the popover preserves tree order, owners and notes", async () => {
  writeFileSync(file, fixture);
  const paseo = daemon();
  const [summary] = (await statusSummary(paseo)).agents;
  assert.equal(pillLabel(summary), "todos 2/4");
  const { todos } = agentStatusRpc.output.parse(await agentStatus({ agentId }, paseo));
  assert.ok(todos);
  assert.equal(todos.editable, false);
  assert.deepEqual(todos.tasks.map((t) => [t.id, t.depth]), [[1, 0], [3, 1], [4, 1], [5, 2], [6, 2], [2, 0]]);
  assert.deepEqual(todos.tasks[0].progress, { done: 2, total: 3 });
  assert.deepEqual(todos.tasks[2].progress, { done: 1, total: 2 });
  assert.equal(todos.tasks[4].progress, undefined);
  assert.equal(todos.tasks[4].owner, "test");
  assert.deepEqual(todos.tasks[4].comments, board.tasks[5].comments);
});

test("edits resolve the agent again and pass only the user operation to the installed extension", async () => {
  writeFileSync(file, fixture);
  const paseo = daemon();
  const target = { agentId, epoch: board.epoch };
  const change = { action: "comment", id: 6, text: "Check the logs.\nThanks!" } as const;
  const input = { ...target, change };
  assert.throws(() => todoEditRpc.input.parse({ ...input, change: { ...change, author: "lead" } }));
  assert.throws(() => todoEditRpc.input.parse({ ...input, sessionId }));
  await assert.rejects(editTodo(input, paseo), /marketplace:todo-tree/);
  const command = path.join(agentDir, "marketplace", "bin", "pi-rust-ext");
  const manifest = path.join(agentDir, "marketplace", "packages", "todo-tree", "package.json");
  mkdirSync(path.dirname(command), { recursive: true });
  mkdirSync(path.dirname(manifest), { recursive: true });
  writeFileSync(command, `#!${process.execPath}
const fs = require("node:fs");
const request = JSON.parse(fs.readFileSync(0, "utf8"));
fs.writeFileSync(process.env.PI_CODING_AGENT_DIR + "/edit.json", JSON.stringify({ args: process.argv.slice(2), request }));
if (request.id === 1) { console.error("Parent status follows its children."); process.exit(1); }
console.log(JSON.stringify({ message: "Saved." }));
`, { mode: 0o755 });
  const pi = { native: [{ command, args: ["todo-tree"] }] };
  writeFileSync(manifest, JSON.stringify({ piMarketplace: { name: "other" }, pi }));
  await assert.rejects(editTodo(input, paseo), /marketplace:todo-tree/);
  writeFileSync(manifest, JSON.stringify({ piMarketplace: { name: "todo-tree" }, pi }));
  assert.equal((await agentStatus({ agentId }, paseo)).todos?.editable, true);
  await assert.rejects(editTodo(input, daemon("another-session")), /board changed/);
  await assert.rejects(editTodo({ ...input, epoch: "old" }, paseo), /board changed/);
  for (const operation of [change, { action: "create", subject: "Root" }, { action: "create", subject: "Child", parentId: 6 }, { action: "update", id: 5, status: "pending" }]) {
    const parsed = todoEditRpc.input.parse({ ...target, change: operation });
    assert.deepEqual(await editTodo(parsed, paseo), { message: "Saved." });
    assert.deepEqual(JSON.parse(readFileSync(path.join(agentDir, "edit.json"), "utf8")), {
      args: ["todo-tree", "--user", sessionId], request: { epoch: target.epoch, ...operation },
    });
  }
  await assert.rejects(editTodo({ ...target, change: { action: "update", id: 1, status: "pending" } }, paseo), /Parent status follows/);
  assert.equal(readFileSync(file, "utf8"), fixture);
});
