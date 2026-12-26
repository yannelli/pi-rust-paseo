// The `deferred` extension (extensions/deferred in pi-rust-extensions): its rules from every
// source in the order they apply, edits to the `deferred` setting and the deferred.json files,
// its options, and what running sessions keep out of the prompt.
import { execFile } from "node:child_process";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  canonicalMode,
  DEFERRED_KINDS,
  LiveSessionSchema,
  type DeferredEdit,
  type LiveSession,
  type Rule,
  type deferredConfigRpc,
  type deferredEditRpc,
  type deferredLiveRpc,
  type deferredOptionsRpc,
  type deferredSetRpc,
} from "../shared/deferred";
import { listDir, prettyJson, readJson, readText, writeAtomic } from "./fsutil";
import { readSettingsObject, settingsPath } from "./manage";
import { agentDir } from "./pi";
import { projectTrusted } from "./trust";
import { projectFile } from "./where";

type Block = Partial<Record<(typeof DEFERRED_KINDS)[number], Record<string, unknown>>> & {
  repos?: Record<string, Block>;
  auto?: unknown;
  maxResults?: unknown;
};

function asBlock(value: unknown): Block {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Block) : {};
}

/** `owner/name` of the `origin` remote, from https, ssh, git, and scp-style URLs. */
export function repoFromRemote(url: string): string | null {
  const cleaned = url.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const parts = cleaned.split(/[/:]/).filter(Boolean);
  return parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : null;
}

function originRepo(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, "remote", "get-url", "origin"], { timeout: 5000, encoding: "utf8" }, (error, stdout) => {
      resolve(error ? null : repoFromRemote(stdout));
    });
  });
}

function globalFile(): string {
  return path.join(agentDir(), "ext", "deferred.json");
}

function projectRulesFile(cwd: string): string {
  return projectFile(cwd, "ext/deferred.json");
}

function rulesOf(block: Block, scope: Rule["scope"], origin: Rule["origin"], applies: boolean, repo: string | null, warnings: string[], label: string): Rule[] {
  const rules: Rule[] = [];
  for (const kind of DEFERRED_KINDS) {
    for (const [pattern, value] of Object.entries(asBlock(block[kind]) as Record<string, unknown>)) {
      const mode = canonicalMode(value);
      if (!mode) {
        warnings.push(`${label}: ${kind} ${pattern} has an unknown mode ${JSON.stringify(value)}`);
        continue;
      }
      rules.push({ kind, pattern, mode, scope, repo, origin, applies });
    }
  }
  return rules;
}

function repoBlocks(block: Block): [string, Block][] {
  return Object.entries(asBlock(block.repos) as Record<string, Block>).map(([key, value]) => [key, asBlock(value)]);
}

function repoApplies(pattern: string, repo: string | null): boolean {
  if (!repo) return false;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i").test(repo);
}

export async function deferredConfig({ cwd }: RpcInput<typeof deferredConfigRpc>): Promise<RpcOutput<typeof deferredConfigRpc>> {
  const warnings: string[] = [];
  const trusted = cwd ? projectTrusted(cwd) : false;
  const repo = cwd ? await originRepo(cwd) : null;
  const projectPath = cwd ? projectRulesFile(cwd) : null;
  const read = async (file: string, label: string) => {
    try {
      return asBlock(await readJson(file));
    } catch (error) {
      warnings.push(`${label}: ${(error as Error).message}`);
      return {};
    }
  };
  const fileBlock = await read(globalFile(), "ext/deferred.json");
  const settingsOf = (scope: "global" | "project") => readSettingsObject(scope, cwd).catch((): Record<string, unknown> => ({}));
  const globalSetting = asBlock((await settingsOf("global")).deferred);
  const projectSetting: Block = cwd ? asBlock((await settingsOf("project")).deferred) : {};
  const projectBlock = projectPath ? await read(projectPath, ".pi/ext/deferred.json") : {};

  // The order the extension applies them in; later rules win.
  const rules: Rule[] = [
    ...rulesOf(fileBlock, "global", "file", true, null, warnings, "ext/deferred.json"),
    ...rulesOf(globalSetting, "global", "settings", true, null, warnings, "settings.json"),
  ];
  for (const [source, origin] of [
    [fileBlock, "file"],
    [globalSetting, "settings"],
  ] as const) {
    for (const [key, block] of repoBlocks(source)) {
      rules.push(...rulesOf(block, "repo", origin, repoApplies(key, repo), key, warnings, `repos.${key}`));
    }
  }
  if (cwd) {
    rules.push(...rulesOf(projectSetting, "project", "settings", trusted, null, warnings, ".pi/settings.json"));
    rules.push(...rulesOf(projectBlock, "project", "file", trusted, null, warnings, ".pi/ext/deferred.json"));
  }

  const pick = <T>(key: "auto" | "maxResults", fallback: T): unknown => {
    let value: unknown = fallback;
    for (const block of [fileBlock, globalSetting, ...(cwd && trusted ? [projectSetting, projectBlock] : [])]) {
      if (block[key] !== undefined) value = block[key];
    }
    return value;
  };
  const autoValue = pick("auto", 10);
  const maxValue = pick("maxResults", 5);
  const sources = [
    { label: "ext/deferred.json", path: globalFile(), exists: (await readText(globalFile())) !== null, editable: true },
    { label: "Global settings", path: settingsPath("global"), exists: true, editable: true },
  ];
  if (cwd && projectPath) {
    sources.push({ label: "Workspace settings", path: settingsPath("project", cwd), exists: (await readText(settingsPath("project", cwd))) !== null, editable: trusted });
    sources.push({ label: "Workspace ext/deferred.json", path: projectPath, exists: (await readText(projectPath)) !== null, editable: trusted });
  }
  return {
    rules,
    auto: autoValue === false || autoValue === 0 ? false : autoValue === true ? 10 : typeof autoValue === "number" ? autoValue : 10,
    maxResults: typeof maxValue === "number" ? Math.min(50, Math.max(1, maxValue)) : 5,
    repo,
    trusted,
    sources,
    warnings,
  };
}

/** Sets or removes one rule in a rule block, as `/deferred set` and `unset` do. */
function applyEdit(doc: Block, edit: DeferredEdit, repo: string | null): void {
  if (edit.mode === "user" && edit.kind !== "skills") throw new Error("Only skills have the user mode.");
  let block: Block = doc;
  if (edit.scope === "repo") {
    if (!repo) throw new Error("Name a repository as owner/name.");
    doc.repos = asBlock(doc.repos) as Record<string, Block>;
    doc.repos[repo] = asBlock(doc.repos[repo]);
    block = doc.repos[repo];
  }
  const rules = asBlock(block[edit.kind]) as Record<string, unknown>;
  if (edit.mode === null) delete rules[edit.pattern];
  else rules[edit.pattern] = edit.mode;
  if (Object.keys(rules).length) block[edit.kind] = rules;
  else delete block[edit.kind];
  // Only a repo edit tidies `repos`, as `/deferred set --repo` does; other edits leave it alone.
  if (edit.scope === "repo" && doc.repos) {
    for (const [key, value] of Object.entries(doc.repos)) if (Object.keys(asBlock(value)).length === 0) delete doc.repos[key];
    if (Object.keys(doc.repos).length === 0) delete doc.repos;
  }
}

/** One document the edits change: a settings.json with its `deferred` key, or a deferred.json. */
interface Target {
  file: string;
  /** The rule block the edits change. */
  block: Block;
  /** The whole file to write. */
  whole: () => unknown;
}

async function target(edit: DeferredEdit, cwd: string | undefined): Promise<{ key: string; load: () => Promise<Target> }> {
  // Repo rules live in global documents: `repos` of a project document is ignored.
  const project = edit.scope === "project";
  if (project) {
    if (!cwd) throw new Error("A workspace rule needs a working directory.");
    if (!projectTrusted(cwd)) throw new Error("pi does not trust this workspace, so it would ignore its rules.");
  }
  if (edit.origin === "settings") {
    const scope = project ? "project" : "global";
    const file = settingsPath(scope, cwd);
    return {
      key: file,
      load: async () => {
        const settings = await readSettingsObject(scope, cwd);
        const block = asBlock(settings.deferred);
        // A settings.json without rules left drops the key; an emptied deferred.json stays an object.
        const whole = () => {
          const out = { ...settings };
          if (Object.keys(block).length) out.deferred = block;
          else delete out.deferred;
          return out;
        };
        return { file, block, whole };
      },
    };
  }
  const file = project ? projectRulesFile(cwd!) : globalFile();
  return {
    key: file,
    load: async () => {
      let block: Block;
      try {
        block = asBlock(await readJson(file));
      } catch (error) {
        throw new Error(`${file} is not valid JSON, so it was not changed: ${(error as Error).message}`);
      }
      return { file, block, whole: () => block };
    },
  };
}

export async function deferredEdit({ cwd, edits }: RpcInput<typeof deferredEditRpc>): Promise<RpcOutput<typeof deferredEditRpc>> {
  const repo = cwd ? await originRepo(cwd) : null;
  const targets = new Map<string, Target>();
  for (const edit of edits) {
    const { key, load } = await target(edit, cwd);
    if (!targets.has(key)) targets.set(key, await load());
    applyEdit(targets.get(key)!.block, edit, edit.scope === "repo" ? (edit.repo ?? repo) : null);
  }
  for (const doc of targets.values()) await writeAtomic(doc.file, prettyJson(doc.whole()));
  return { paths: [...targets.keys()] };
}

/** Writes or removes one rule in the `deferred` setting. */
export async function deferredSet({ cwd, scope, repo, kind, pattern, mode }: RpcInput<typeof deferredSetRpc>): Promise<RpcOutput<typeof deferredSetRpc>> {
  const { paths } = await deferredEdit({ cwd, edits: [{ scope, repo, origin: "settings", kind, pattern, mode }] });
  return { path: paths[0] };
}

export async function deferredOptions({ auto, maxResults }: RpcInput<typeof deferredOptionsRpc>): Promise<RpcOutput<typeof deferredOptionsRpc>> {
  const settings = await readSettingsObject("global");
  const deferred = asBlock(settings.deferred);
  deferred.auto = auto;
  deferred.maxResults = maxResults;
  settings.deferred = deferred;
  const file = settingsPath("global");
  await writeAtomic(file, prettyJson(settings));
  return { path: file };
}

const LIVE_LIMIT = 20;

export function liveDir(): string {
  return path.join(agentDir(), "ext", "deferred", "sessions");
}

/** The sessions' state files, newest first; with `cwd`, only sessions in that directory. */
export async function deferredLive({ cwd }: RpcInput<typeof deferredLiveRpc>): Promise<RpcOutput<typeof deferredLiveRpc>> {
  const dir = liveDir();
  const sessions: LiveSession[] = [];
  let unreadable = 0;
  const want = cwd ? path.resolve(cwd) : null;
  for (const name of await listDir(dir)) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    const raw = await readJson(path.join(dir, name)).catch(() => undefined);
    const parsed = LiveSessionSchema.safeParse(raw);
    if (!parsed.success) {
      unreadable++;
      continue;
    }
    if (want && path.resolve(parsed.data.cwd) !== want) continue;
    sessions.push(parsed.data);
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions: sessions.slice(0, LIVE_LIMIT), unreadable };
}
