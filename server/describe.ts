// What an extension offers: `<program> <args> --describe` for native extensions
// (docs/describe.md in pi-rust-extensions), else settings and usage inferred from its config
// files and the README of its package.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { DescribeSchema, SettingsDocSchema, type DescribedSettings, type Usage, type extensionDescribeRpc } from "../shared/describe";
import { inferSchema, settingsHelpFromReadme, usageFromReadme, withHelp } from "../shared/infer";
import { checkSchema, isObject } from "../shared/schema";
import { readJson, readText } from "./fsutil";
import { parsePackageList } from "./parse";
import { agentDir, projectDir, runPi, runProgram } from "./pi";
import { projectTrusted } from "./trust";
import { projectFile } from "./where";

type Input = RpcInput<typeof extensionDescribeRpc>;
type Output = RpcOutput<typeof extensionDescribeRpc>;

export interface NativeProgram {
  program: string;
  args: string[];
  env: Record<string, string>;
  /** The package directory, whose README may document the extension. */
  packageDir: string;
  /** `piMarketplace.tag` of a marketplace package, such as `v0.5.38`. */
  tag: string | null;
}

const DESCRIBE_TIMEOUT_MS = 5000;
const PACKAGES_TTL_MS = 60_000;

/** Keys of pi's settings.json that the plugin or pi manage; a description cannot claim them. */
const RESERVED_KEYS = new Set([
  "packages", "extensions", "skills", "prompts", "themes", "defaultProvider", "defaultModel", "defaultThinkingLevel",
  "enabledModels", "fastMode", "trustedProjects",
]);

const packageCache = new Map<string, { at: number; dirs: string[] }>();

/** Installed package directories, from `pi list`, cached for a minute. */
async function packageDirs(cwd: string | undefined): Promise<string[]> {
  const key = cwd ?? "";
  const cached = packageCache.get(key);
  if (cached && Date.now() - cached.at < PACKAGES_TTL_MS) return cached.dirs;
  const trusted = cwd ? projectTrusted(cwd) : false;
  const result = await runPi(["list", ...(trusted ? [] : ["--no-approve"])], { cwd, timeoutMs: 30_000, env: { PI_OFFLINE: "1" } });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "pi list failed");
  const dirs = parsePackageList(result.stdout).flatMap((entry) => (entry.path ? [entry.path] : []));
  packageCache.set(key, { at: Date.now(), dirs });
  return dirs;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** The `pi.native` entries of a package with the `native:<package>/<label>` path pi gives each (packages/manifest.rs). */
async function nativeEntries(dir: string): Promise<(NativeProgram & { reference: string })[]> {
  const manifest = await readJson<Record<string, unknown>>(path.join(dir, "package.json")).catch(() => null);
  if (!isObject(manifest)) return [];
  const name = typeof manifest.name === "string" ? manifest.name : path.basename(dir);
  const pi = isObject(manifest.pi) ? manifest.pi : {};
  const market = isObject(manifest.piMarketplace) ? manifest.piMarketplace : {};
  const entries = Array.isArray(pi.native) ? pi.native.filter(isObject) : [];
  return entries.flatMap((entry) => {
    if (typeof entry.command !== "string") return [];
    const program = path.resolve(dir, entry.command);
    const args = strings(entry.args);
    const label = args[0] ? path.basename(args[0]) : path.parse(program).name;
    const env = isObject(entry.env) ? Object.fromEntries(Object.entries(entry.env).filter((pair): pair is [string, string] => typeof pair[1] === "string")) : {};
    return [{ reference: `native:${name}/${label}`, program, args, env, packageDir: dir, tag: typeof market.tag === "string" ? market.tag : null }];
  });
}

/** The program pi starts for `reference`: an entry of an installed package, or an executable in an extensions folder. */
export async function nativeProgram(reference: string, cwd?: string): Promise<NativeProgram | null> {
  if (!reference.startsWith("native:")) return null;
  for (const dir of await packageDirs(cwd)) {
    const match = (await nativeEntries(dir)).find((entry) => entry.reference === reference);
    if (match) return match;
  }
  const stem = reference.slice("native:".length);
  if (stem.includes("/")) return null;
  const folders = [path.join(agentDir(), "extensions"), ...(cwd && projectTrusted(cwd) ? [path.join(projectDir(cwd), "extensions")] : [])];
  for (const folder of folders) {
    for (const file of await fs.readdir(folder).catch((): string[] => [])) {
      if (path.parse(file).name !== stem || /\.(ts|js|mjs|cjs|mts|cts)$/.test(file)) continue;
      const program = path.join(folder, file);
      const stat = await fs.stat(program).catch(() => null);
      if (stat?.isFile() && stat.mode & 0o111) return { program, args: [], env: {}, packageDir: folder, tag: null };
    }
  }
  return null;
}

const describeCache = new Map<string, { raw: unknown }>();

/** The parsed `--describe` output; null when the program prints nothing (a build before the flag). */
async function runDescribe(native: NativeProgram, cwd: string | undefined, refresh: boolean): Promise<unknown> {
  const stat = await fs.stat(native.program);
  const key = [native.program, ...native.args, stat.mtimeMs, stat.size].join("\0");
  const cached = describeCache.get(key);
  if (cached && !refresh) return cached.raw;
  const result = await runProgram(native.program, [...native.args, "--describe"], { cwd, timeoutMs: DESCRIBE_TIMEOUT_MS, env: native.env });
  if (result.timedOut) throw new Error(`${path.basename(native.program)} --describe did not answer in ${DESCRIBE_TIMEOUT_MS / 1000} seconds`);
  if (result.code !== 0) throw new Error(result.stderr.trim().split("\n").slice(-3).join("\n") || `--describe exited with ${result.code}`);
  const text = result.stdout.trim();
  let raw: unknown = null;
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error("--describe printed something that is not JSON");
    }
  }
  describeCache.set(key, { raw });
  return raw;
}

/** Why a settings location is unsafe to write, or null. Files stay under `ext/`; keys avoid pi's own settings. */
export function locationProblem(location: DescribedSettings["location"]): string | null {
  if (location.kind === "setting") {
    if (!/^[A-Za-z][\w-]*$/.test(location.key)) return `setting key ${location.key} is not a plain name`;
    return RESERVED_KEYS.has(location.key) ? `setting key ${location.key} belongs to pi` : null;
  }
  const parts = location.path.split("/");
  if (path.isAbsolute(location.path) || location.path.includes("\\") || parts[0] !== "ext" || parts.some((part) => !part || part === "." || part === "..") || !location.path.endsWith(".json")) {
    return `file ${location.path} is not a .json file under ext/`;
  }
  return null;
}

function emptyOutput(source: Output["source"], note: string | null): Output {
  return { source, note, sdkVersion: null, commands: [], tools: [], flags: [], shortcuts: [], settings: [], problems: [] };
}

function fromDescription(raw: unknown): Output {
  const doc = DescribeSchema.parse(raw);
  const out = emptyOutput("extension", null);
  out.sdkVersion = doc.sdkVersion ?? null;
  out.commands = doc.commands.map((command) => ({ name: command.name, usage: command.usage ?? null, inferred: false }));
  out.tools = doc.tools.map((tool) => ({ name: tool.name, label: tool.label ?? null, description: tool.description ?? "" }));
  out.flags = doc.flags.map((flag) => ({ name: flag.name, description: flag.description ?? null, type: flag.type }));
  out.shortcuts = doc.shortcuts.map((shortcut) => ({ shortcut: shortcut.shortcut, description: shortcut.description ?? null }));
  for (const entry of doc.settings) {
    const parsed = SettingsDocSchema.safeParse(entry);
    const id = isObject(entry) && typeof entry.id === "string" ? entry.id : "?";
    if (!parsed.success) {
      out.problems.push(`settings ${id}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      continue;
    }
    const problem = checkSchema(parsed.data.schema) ?? (parsed.data.schema.type === "object" ? null : "/: settings must be an object schema") ?? locationProblem(parsed.data.location);
    if (problem) out.problems.push(`settings ${id}: ${problem}`);
    else if (out.settings.some((known) => known.id === id)) out.problems.push(`settings ${id}: appears twice`);
    else out.settings.push({ ...parsed.data, inferred: false });
  }
  return out;
}

async function readme(dir: string | null): Promise<string> {
  if (!dir) return "";
  for (const name of ["README.md", "readme.md", "Readme.md"]) {
    const text = await readText(path.join(dir, name)).catch(() => null);
    if (text) return text;
  }
  return "";
}

/** Settings from the shape of `ext/<name>.json`, with help from the README; usage from its command tables. */
async function inferred(name: string, cwd: string | undefined, dir: string | null, note: string): Promise<Output> {
  const out = emptyOutput("inferred", note);
  const rel = `ext/${name}.json`;
  const files = [path.join(agentDir(), rel), ...(cwd ? [projectFile(cwd, rel)] : [])];
  const documents: unknown[] = [];
  for (const file of files) {
    const value = await readJson(file).catch(() => null);
    if (isObject(value)) documents.push(value);
  }
  const text = await readme(dir);
  if (documents.length) {
    out.settings.push({
      id: "config",
      title: `${name}.json`,
      description: "The form follows the keys in the existing files. Not every extension reads the workspace copy; see its docs.",
      location: { kind: "file", path: rel },
      scopes: ["global", "project"],
      schema: withHelp(inferSchema(documents), settingsHelpFromReadme(text)),
      reload: null,
      inferred: true,
    });
  }
  out.commands = Object.entries(usageFromReadme(text)).map(([command, usage]: [string, Usage]) => ({ name: command, usage, inferred: true }));
  return out;
}

const NO_DESCRIBE = "does not describe its settings and commands. Update it for full settings forms and command menus; until then the plugin infers them.";

export async function describeExtension({ reference, name, cwd, refresh }: Input): Promise<Output> {
  let native: NativeProgram | null;
  try {
    native = await nativeProgram(reference, cwd);
  } catch (error) {
    return inferred(name, cwd, null, `Could not find its program: ${(error as Error).message}`);
  }
  if (!native) {
    const builtin = reference.startsWith("builtin:");
    return inferred(name, cwd, null, builtin ? "Built into pi; it has no settings file of its own." : "Only native extensions describe themselves; the plugin infers the rest.");
  }
  if (cwd && native.program.startsWith(projectDir(cwd) + path.sep) && !projectTrusted(cwd)) {
    return inferred(name, cwd, native.packageDir, "pi does not trust this workspace, so the plugin does not run its extensions.");
  }
  let raw: unknown;
  try {
    raw = await runDescribe(native, cwd, Boolean(refresh));
  } catch (error) {
    return inferred(name, cwd, native.packageDir, `Could not read its description: ${(error as Error).message}`);
  }
  if (raw === null) return inferred(name, cwd, native.packageDir, `${native.tag ? `Version ${native.tag}` : "This version"} ${NO_DESCRIBE}`);
  try {
    return fromDescription(raw);
  } catch (error) {
    return inferred(name, cwd, native.packageDir, `Its description is invalid: ${(error as Error).message.split("\n")[0]}`);
  }
}

/** Drops cached package lists and descriptions, after an install, update, or removal. */
export function forgetDescriptions(): void {
  packageCache.clear();
  describeCache.clear();
}
