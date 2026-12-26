// Extension descriptions through a fake pi and fake native extensions, inference for those that
// print nothing, and reads and writes of their settings documents.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { SECRET_MASK } from "../shared/schema";
import { describeExtension, forgetDescriptions, locationProblem, nativeProgram } from "../server/describe";
import { readExtensionSettings, writeExtensionSettings } from "../server/ext-settings";
import { applySettings } from "../server/pi";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-describe-"));
const agentDir = path.join(root, "agent");
const project = path.join(root, "project");
const demoDir = path.join(agentDir, "marketplace", "packages", "demo");
const oldDir = path.join(agentDir, "marketplace", "packages", "old");
const binDir = path.join(agentDir, "marketplace", "bin");
const runs = path.join(root, "runs");

const DESCRIBE = {
  describeVersion: 1,
  name: "demo",
  sdkVersion: "0.5.39",
  protocolVersion: 1,
  commands: [{ name: "demo", description: "Manage the demo", completions: false, usage: { subcommands: [{ name: "status" }, { name: "set", changes: true, args: [{ name: "value", type: "text", required: true }] }] } }],
  tools: [{ name: "demo_tool", label: null, description: "Does a thing" }],
  flags: [],
  shortcuts: [],
  settings: [
    {
      id: "config",
      title: "Settings",
      location: { kind: "file", path: "ext/demo.json" },
      scopes: ["global", "project"],
      schema: { type: "object", properties: { enabled: { type: "boolean", default: true }, limit: { type: "integer", minimum: 1, maximum: 9 } } },
      reload: "/demo reload",
    },
    { id: "rules", title: "Rules", location: { kind: "setting", key: "demo" }, scopes: ["global"], schema: { type: "object", additionalProperties: { type: "string", enum: ["on", "off"] } } },
    { id: "keys", title: "Keys", location: { kind: "file", path: "ext/demo/keys.json" }, scopes: ["global"], schema: { type: "object", properties: { token: { type: "string", "x-secret": true }, region: { type: "string" } } } },
    { id: "escape", title: "Bad", location: { kind: "file", path: "../auth.json" }, scopes: ["global"], schema: { type: "object", properties: {} } },
    { id: "odd", title: "Odd", location: { kind: "file", path: "ext/odd.json" }, scopes: ["global"], schema: { type: "object", properties: { a: { type: "string", format: "uri" } } } },
  ],
};

// Prints the description for `demo --describe` and nothing for `old`, like a build before the flag.
const FAKE_EXT = `#!/usr/bin/env node
const fs = require("fs");
fs.appendFileSync(${JSON.stringify(runs)}, process.argv.slice(2).join(" ") + "\\n");
if (process.argv[2] === "demo" && process.argv.includes("--describe")) console.log(${JSON.stringify(JSON.stringify(DESCRIBE))});
`;

const FAKE_PI = `#!/usr/bin/env node
if (process.argv[2] === "list") {
  console.log("User packages:\\n  marketplace:demo\\n    ${demoDir}\\n  marketplace:old\\n    ${oldDir}");
  process.exit(0);
}
process.exit(1);
`;

function packageJson(dir: string, name: string, tag: string) {
  mkdirSync(dir, { recursive: true });
  const manifest = { name: `@pi-rust-extensions/${name}`, version: "0.5.0", pi: { native: [{ command: "../../bin/pi-rust-ext", args: [name], env: {} }] }, piMarketplace: { name, tag } };
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest));
}

before(() => {
  mkdirSync(project, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  writeFileSync(path.join(binDir, "pi-rust-ext"), FAKE_EXT);
  chmodSync(path.join(binDir, "pi-rust-ext"), 0o755);
  packageJson(demoDir, "demo", "v0.5.39");
  packageJson(oldDir, "old", "v0.5.38");
  writeFileSync(
    path.join(oldDir, "README.md"),
    "| Command | Use |\n| --- | --- |\n| `/old list` | Lists things. |\n| `/old add <name>` | Adds one. |\n\n| Key | Default | Use |\n| --- | --- | --- |\n| `theme` | `quiet` | Color theme. |\n",
  );
  writeFileSync(path.join(root, "pi"), FAKE_PI);
  chmodSync(path.join(root, "pi"), 0o755);
  applySettings({ ...pluginSettings.schema.parse({}), agentDir, piPath: path.join(root, "pi") });
});

const demo = { reference: "native:@pi-rust-extensions/demo/demo", source: "marketplace:demo", name: "demo" };
const old = { reference: "native:@pi-rust-extensions/old/old", source: "marketplace:old", name: "old" };

function describeRuns(): number {
  return readFileSync(runs, "utf8").split("\n").filter((line) => line === "demo --describe").length;
}

test("the program of a native reference comes from its package", async () => {
  const native = await nativeProgram(demo.reference);
  assert.deepEqual(native, { program: path.join(binDir, "pi-rust-ext"), args: ["demo"], env: {}, packageDir: demoDir, tag: "v0.5.39", reference: demo.reference });
  assert.equal(await nativeProgram("native:@pi-rust-extensions/none/none"), null);
  assert.equal(await nativeProgram("/x/beacon.ts"), null);
});

test("a description gives settings, usage, and tools, and drops unsafe settings", async () => {
  const out = await describeExtension({ ...demo, cwd: project });
  assert.equal(out.source, "extension");
  assert.equal(out.note, null);
  assert.equal(out.sdkVersion, "0.5.39");
  assert.deepEqual(out.settings.map((s) => [s.id, s.inferred]), [["config", false], ["rules", false], ["keys", false]]);
  assert.deepEqual(out.problems, ["settings escape: file ../auth.json is not a .json file under ext/", "settings odd: /a: unsupported keyword format"]);
  assert.deepEqual(out.commands[0].usage?.subcommands?.map((s) => s.name), ["status", "set"]);
  assert.deepEqual(out.tools, [{ name: "demo_tool", label: null, description: "Does a thing" }]);
});

test("descriptions are cached until the binary changes", async () => {
  forgetDescriptions();
  const first = describeRuns();
  await describeExtension({ ...demo });
  await describeExtension({ ...demo });
  assert.equal(describeRuns(), first + 1);
  const later = new Date(Date.now() + 5000);
  utimesSync(path.join(binDir, "pi-rust-ext"), later, later);
  await describeExtension({ ...demo });
  assert.equal(describeRuns(), first + 2);
  await describeExtension({ ...demo, refresh: true });
  assert.equal(describeRuns(), first + 3);
});

test("an extension that prints nothing gets inferred settings and README usage", async () => {
  mkdirSync(path.join(agentDir, "ext"), { recursive: true });
  writeFileSync(path.join(agentDir, "ext", "old.json"), JSON.stringify({ enabled: true, theme: "loud", colors: { done: "#00ff00" } }));
  const out = await describeExtension({ ...old, cwd: project });
  assert.equal(out.source, "inferred");
  assert.match(out.note!, /^Version v0\.5\.38 does not describe its settings/);
  assert.equal(out.settings.length, 1);
  const [settings] = out.settings;
  assert.deepEqual([settings.id, settings.inferred, settings.location], ["config", true, { kind: "file", path: "ext/old.json" }]);
  assert.deepEqual(settings.schema.properties!.theme, { type: "string", description: "Color theme.", default: "quiet" });
  assert.deepEqual(out.commands, [
    { name: "old", inferred: true, usage: { subcommands: [{ name: "list", description: "Lists things." }, { name: "add", description: "Adds one.", args: [{ name: "name", type: "string", required: true }] }] } },
  ]);
  const plain = await describeExtension({ reference: "/x/beacon.ts", source: "auto", name: "beacon" });
  assert.deepEqual([plain.source, plain.settings.length, plain.note], ["inferred", 0, "Only native extensions describe themselves; the plugin infers the rest."]);
});

test("settings locations stay under ext/ and away from pi's own keys", () => {
  assert.equal(locationProblem({ kind: "file", path: "ext/a/b.json" }), null);
  for (const bad of ["ext/../auth.json", "/etc/x.json", "auth.json", "ext/a.txt", "ext//a.json"]) assert.notEqual(locationProblem({ kind: "file", path: bad }), null, bad);
  assert.equal(locationProblem({ kind: "setting", key: "deferred" }), null);
  assert.match(locationProblem({ kind: "setting", key: "packages" })!, /belongs to pi/);
  assert.match(locationProblem({ kind: "setting", key: "a.b" })!, /not a plain name/);
});

test("settings files read, validate, keep unknown keys, and refuse stale writes", async () => {
  const ref = { ...demo, id: "config", cwd: project };
  const read = await readExtensionSettings(ref);
  assert.deepEqual(read.files.map((f) => [f.scope, f.exists, f.readOnly, f.version]), [["global", false, null, "missing"], ["project", false, null, "missing"]]);
  const global = read.files[0];
  await assert.rejects(writeExtensionSettings({ ...ref, scope: "global", value: { limit: 12 }, version: global.version }), /\/limit: must be at most 9/);
  const saved = await writeExtensionSettings({ ...ref, scope: "global", value: { enabled: false, limit: 3, future: "kept" }, version: global.version });
  assert.equal(saved.path, path.join(agentDir, "ext", "demo.json"));
  assert.deepEqual(JSON.parse(readFileSync(saved.path, "utf8")), { enabled: false, limit: 3, future: "kept" });
  await assert.rejects(writeExtensionSettings({ ...ref, scope: "global", value: { limit: 4 }, version: global.version }), /changed since you opened them/);
  const again = await writeExtensionSettings({ ...ref, scope: "global", value: { limit: 4 }, version: saved.version });
  assert.notEqual(again.version, saved.version);
  const after = await readExtensionSettings(ref);
  assert.deepEqual(after.files[0].value, { limit: 4 });
});

test("workspace settings follow pi's trust", async () => {
  const ref = { ...demo, id: "config", cwd: project };
  mkdirSync(path.join(project, ".pi"), { recursive: true });
  writeFileSync(path.join(project, ".pi", "settings.json"), "{}");
  const untrusted = await readExtensionSettings(ref);
  assert.match(untrusted.files[1].readOnly!, /does not trust/);
  await assert.rejects(writeExtensionSettings({ ...ref, scope: "project", value: {}, version: "missing" }), /does not trust/);
  writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [project]: true }));
  const trusted = await readExtensionSettings(ref);
  assert.equal(trusted.files[1].readOnly, null);
  const saved = await writeExtensionSettings({ ...ref, scope: "project", value: { enabled: true }, version: "missing" });
  assert.equal(saved.path, path.join(project, ".pi", "ext", "demo.json"));
});

test("a settings.json key keeps the other settings and can be removed", async () => {
  writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultModel: "m", demo: { a: "on" } }));
  const ref = { ...demo, id: "rules" };
  const read = await readExtensionSettings(ref);
  assert.deepEqual(read.files.map((f) => [f.scope, f.value]), [["global", { a: "on" }]]);
  await assert.rejects(writeExtensionSettings({ ...ref, scope: "project", value: {}, version: "missing" }), /does not read workspace settings rules/);
  await assert.rejects(writeExtensionSettings({ ...ref, scope: "global", value: { a: "maybe" }, version: read.files[0].version }), /must be one of/);
  const saved = await writeExtensionSettings({ ...ref, scope: "global", value: { a: "off", b: "on" }, version: read.files[0].version });
  assert.deepEqual(JSON.parse(readFileSync(path.join(agentDir, "settings.json"), "utf8")), { defaultModel: "m", demo: { a: "off", b: "on" } });
  await writeExtensionSettings({ ...ref, scope: "global", value: null, version: saved.version });
  assert.deepEqual(JSON.parse(readFileSync(path.join(agentDir, "settings.json"), "utf8")), { defaultModel: "m" });
  await assert.rejects(readExtensionSettings({ ...demo, id: "nope" }), /has no settings nope/);
});

test("secrets reach the app masked and stay when saved back", async () => {
  const ref = { ...demo, id: "keys" };
  const saved = await writeExtensionSettings({ ...ref, scope: "global", value: { token: "sk-123", region: "eu" }, version: "missing" });
  assert.equal(statSync(saved.path).mode & 0o777, 0o600);
  const read = await readExtensionSettings(ref);
  assert.deepEqual(read.files[0].value, { token: SECRET_MASK, region: "eu" });
  assert.equal(read.files[0].text, null);
  await writeExtensionSettings({ ...ref, scope: "global", value: { token: SECRET_MASK, region: "us" }, version: read.files[0].version });
  assert.deepEqual(JSON.parse(readFileSync(saved.path, "utf8")), { token: "sk-123", region: "us" });
});

test("a failing pi list falls back to inference instead of failing the page", async () => {
  forgetDescriptions();
  const broken = path.join(root, "broken-pi");
  writeFileSync(broken, "#!/bin/sh\necho 'no settings' >&2\nexit 3\n");
  chmodSync(broken, 0o755);
  applySettings({ ...pluginSettings.schema.parse({}), agentDir, piPath: broken });
  try {
    const out = await describeExtension({ ...demo });
    assert.equal(out.source, "inferred");
    assert.match(out.note!, /^Could not find its program: no settings/);
  } finally {
    applySettings({ ...pluginSettings.schema.parse({}), agentDir, piPath: path.join(root, "pi") });
    forgetDescriptions();
  }
});
