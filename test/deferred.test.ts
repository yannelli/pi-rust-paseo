// deferred rule edits in batches (renames, moves, bulk changes, deferred.json files) and the state
// files of running sessions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { pluginSettings } from "../shared/contracts";
import { deferredConfig, deferredEdit, deferredLive, liveDir } from "../server/deferred";
import { applySettings } from "../server/pi";

const root = mkdtempSync(path.join(tmpdir(), "pi-rust-deferred-"));
const agentDir = path.join(root, "agent");
const project = path.join(root, "project");

before(() => {
  mkdirSync(path.join(agentDir, "ext"), { recursive: true });
  mkdirSync(project, { recursive: true });
  execFileSync("git", ["-C", project, "init", "-q"]);
  execFileSync("git", ["-C", project, "remote", "add", "origin", "https://github.com/acme/api.git"]);
  applySettings({ ...pluginSettings.schema.parse({}), agentDir, piPath: path.join(root, "no-pi") });
});

const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

test("a batch renames, moves, and changes rules with one write per file", async () => {
  writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ defaultModel: "m", deferred: { tools: { "mcp__*": "names", web_fetch: "off" } } }));
  writeFileSync(path.join(agentDir, "ext", "deferred.json"), JSON.stringify({ skills: { "*": "names" }, maxResults: 7 }));
  const result = await deferredEdit({
    cwd: project,
    edits: [
      { scope: "global", origin: "settings", kind: "tools", pattern: "mcp__*", mode: null },
      { scope: "global", origin: "settings", kind: "tools", pattern: "mcp__github__*", mode: "deferred" },
      { scope: "global", origin: "settings", kind: "tools", pattern: "web_fetch", mode: null },
      { scope: "repo", origin: "settings", kind: "tools", pattern: "web_fetch", mode: "off" },
      { scope: "global", origin: "file", kind: "skills", pattern: "*", mode: "user" },
      { scope: "repo", repo: "acme/*", origin: "file", kind: "context", pattern: "docs/AGENTS.md", mode: "deferred" },
    ],
  });
  assert.deepEqual(result.paths, [path.join(agentDir, "settings.json"), path.join(agentDir, "ext", "deferred.json")]);
  assert.deepEqual(read(path.join(agentDir, "settings.json")), {
    defaultModel: "m",
    deferred: { tools: { "mcp__github__*": "deferred" }, repos: { "acme/api": { tools: { web_fetch: "off" } } } },
  });
  assert.deepEqual(read(path.join(agentDir, "ext", "deferred.json")), {
    skills: { "*": "user" },
    maxResults: 7,
    repos: { "acme/*": { context: { "docs/AGENTS.md": "deferred" } } },
  });
  const config = await deferredConfig({ cwd: project });
  assert.deepEqual(config.rules.map((r) => `${r.scope}:${r.origin}:${r.kind}:${r.pattern}=${r.mode}`), [
    "global:file:skills:*=user",
    "global:settings:tools:mcp__github__*=deferred",
    "repo:file:context:docs/AGENTS.md=deferred",
    "repo:settings:tools:web_fetch=off",
  ]);
  assert.ok(config.sources.every((source) => source.editable));
});

test("a batch with a bad edit writes nothing", async () => {
  const before = readFileSync(path.join(agentDir, "settings.json"), "utf8");
  await assert.rejects(
    deferredEdit({
      cwd: project,
      edits: [
        { scope: "global", origin: "settings", kind: "tools", pattern: "a", mode: "off" },
        { scope: "global", origin: "settings", kind: "tools", pattern: "b", mode: "user" },
      ],
    }),
    /Only skills/,
  );
  assert.equal(readFileSync(path.join(agentDir, "settings.json"), "utf8"), before);
  writeFileSync(path.join(agentDir, "ext", "deferred.json"), "{ not json");
  await assert.rejects(deferredEdit({ edits: [{ scope: "global", origin: "file", kind: "tools", pattern: "a", mode: "off" }] }), /is not valid JSON, so it was not changed/);
});

test("workspace edits need trust and land in the workspace files", async () => {
  mkdirSync(path.join(project, ".pi"), { recursive: true });
  writeFileSync(path.join(project, ".pi", "settings.json"), JSON.stringify({ deferred: { skills: { x: "on" } } }));
  const edit = { scope: "project" as const, origin: "file" as const, kind: "tools" as const, pattern: "bash", mode: "names" as const };
  await assert.rejects(deferredEdit({ cwd: project, edits: [edit] }), /does not trust/);
  writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [project]: true }));
  await deferredEdit({ cwd: project, edits: [edit, { scope: "project", origin: "settings", kind: "skills", pattern: "x", mode: null }] });
  assert.deepEqual(read(path.join(project, ".pi", "ext", "deferred.json")), { tools: { bash: "names" } });
  assert.deepEqual(read(path.join(project, ".pi", "settings.json")), {});
});

test("live state lists sessions of the workspace, newest first, and skips broken files", async () => {
  mkdirSync(liveDir(), { recursive: true });
  const state = (id: string, cwd: string, updatedAt: number) => ({
    version: 1,
    sessionId: id,
    cwd,
    repo: "acme/api",
    sources: ["setting `deferred`"],
    autoPercent: 10,
    auto: false,
    prompted: true,
    items: [{ kind: "tools", name: "mcp__gh__pr", mode: "names", tokens: 120 }],
    off: [{ kind: "tools", name: "bash", tokens: 30 }],
    user: [],
    loaded: ["mcp__gh__issue"],
    tokensKeptOut: 150,
    warnings: [],
    updatedAt,
  });
  writeFileSync(path.join(liveDir(), "a.json"), JSON.stringify(state("a", project, 100)));
  writeFileSync(path.join(liveDir(), "b.json"), JSON.stringify(state("b", project, 200)));
  writeFileSync(path.join(liveDir(), "c.json"), JSON.stringify(state("c", "/elsewhere", 300)));
  writeFileSync(path.join(liveDir(), "broken.json"), "{");
  writeFileSync(path.join(liveDir(), ".d.json.tmp"), "{}");
  const here = await deferredLive({ cwd: project });
  assert.deepEqual(here.sessions.map((s) => s.sessionId), ["b", "a"]);
  assert.equal(here.unreadable, 1);
  assert.equal(here.sessions[0]?.items?.[0]?.tokens, 120);
  const all = await deferredLive({});
  assert.deepEqual(all.sessions.map((s) => s.sessionId), ["c", "b", "a"]);
});

test("edits outside repos leave an empty repo block alone", async () => {
  writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ deferred: { tools: { a: "on" }, repos: { "x/y": {} } } }));
  await deferredEdit({ edits: [{ scope: "global", origin: "settings", kind: "tools", pattern: "a", mode: "off" }] });
  assert.deepEqual(read(path.join(agentDir, "settings.json")), { deferred: { tools: { a: "off" }, repos: { "x/y": {} } } });
  await deferredEdit({ cwd: project, edits: [{ scope: "repo", origin: "settings", kind: "tools", pattern: "b", mode: null }] });
  assert.deepEqual(read(path.join(agentDir, "settings.json")), { deferred: { tools: { a: "off" } } });
});
