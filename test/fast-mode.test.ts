import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fastModeSupportRpc, pluginSettings } from "../shared/contracts";
import { fastModeSupport } from "../server/manage";
import { applySettings } from "../server/pi";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-fast-"));
const fakePi = path.join(root, "pi");
const settings = path.join(root, "settings.json");
const log = path.join(root, "call.json");
const model = { provider: "custom", id: "example" };

const FAKE_PI = `#!/usr/bin/env node
const fs = require("node:fs");
const root = process.env.PI_CODING_AGENT_DIR;
const replies = JSON.parse(fs.readFileSync(root + "/replies.json", "utf8"));
const args = process.argv.slice(2);
const commands = [];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { type, id } = JSON.parse(line);
  commands.push(type);
  fs.writeFileSync(root + "/call.json", JSON.stringify({ args, commands, offline: process.env.PI_OFFLINE }));
  console.log(JSON.stringify({ type: "response", id, success: type !== replies.failed, data: replies[type] }));
});
`;

before(() => {
  writeFileSync(fakePi, FAKE_PI, { mode: 0o755 });
  applySettings({ ...pluginSettings.schema.parse({}), agentDir: root, piPath: fakePi });
});
after(() => rmSync(root, { recursive: true, force: true }));

function reply(state: unknown, models = [model], failed?: string): void {
  writeFileSync(path.join(root, "replies.json"), JSON.stringify({ get_state: state, get_available_models: { models }, failed }));
}

test("a selected model uses an offline, read-only pi with the full model ID", async () => {
  const saved = JSON.stringify({ defaultProvider: "other", defaultModel: "slow", fastMode: false });
  writeFileSync(settings, saved);
  const nested = { provider: "custom", id: "vendor/example:free" };
  reply({ model: nested, fastMode: false, fastModeAvailable: true }, [nested]);
  for (const model of ["custom/vendor/example:free", "custom:vendor/example:free"]) {
    assert.deepEqual(await fastModeSupport(fastModeSupportRpc.input.parse({ model })), { available: true });
    const { args, commands, offline } = JSON.parse(readFileSync(log, "utf8"));
    assert.equal(offline, "1");
    assert.deepEqual(args.slice(0, 2), ["--mode", "rpc"]);
    for (const flag of ["--no-session", "--no-approve", "--no-extensions", "--no-mcp"]) assert.ok(args.includes(flag));
    assert.ok(!args.includes("--approve"));
    assert.equal(args[args.indexOf("--model") + 1], "custom/vendor/example:free");
    assert.deepEqual(commands, ["get_state", "get_available_models"]);
  }
  assert.equal(readFileSync(settings, "utf8"), saved);
  assert.equal(fastModeSupportRpc.input.safeParse({ model: "--approve" }).success, false);
});

test("settings use pi's global default and reject a fallback for an invalid default", async () => {
  reply({ model, fastModeAvailable: true });
  writeFileSync(settings, "{}");
  assert.deepEqual(await fastModeSupport({}), { available: true });
  assert.ok(!JSON.parse(readFileSync(log, "utf8")).args.includes("--model"));
  writeFileSync(settings, JSON.stringify({ defaultProvider: model.provider, defaultModel: model.id }));
  assert.deepEqual(await fastModeSupport({}), { available: true });
  writeFileSync(settings, JSON.stringify({ defaultProvider: model.provider, defaultModel: "missing" }));
  assert.deepEqual(await fastModeSupport({}), { available: false });
});

test("fast mode rejects fuzzy matches, other providers and invented IDs", async () => {
  reply({ model, fastModeAvailable: true });
  assert.deepEqual(await fastModeSupport({ model: "example" }), { available: true });
  assert.deepEqual(await fastModeSupport({ model: "custom/exam" }), { available: false });
  assert.deepEqual(await fastModeSupport({ model: "other/example" }), { available: false });
  reply({ model, fastModeAvailable: true }, [{ ...model, id: "different" }, { ...model, provider: "other" }]);
  assert.deepEqual(await fastModeSupport({ model: "custom/example" }), { available: false });
});

test("fast mode requires a model, explicit support and two successful replies", async () => {
  const input = { model: "custom/example" };
  for (const state of [{ fastModeAvailable: true }, { model, fastMode: true }, { model, fastModeAvailable: false }, { model, fastModeAvailable: "true" }]) {
    reply(state);
    assert.deepEqual(await fastModeSupport(input), { available: false });
  }
  for (const failed of ["get_state", "get_available_models"]) {
    reply({ model, fastModeAvailable: true }, [model], failed);
    assert.deepEqual(await fastModeSupport(input), { available: false });
  }
});
