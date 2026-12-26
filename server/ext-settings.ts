// Reads and writes the settings documents an extension describes: a JSON file under the agent
// directory or the workspace's `.pi`, or one key of pi's settings.json. Writes keep keys the
// schema does not name, check the schema, and refuse a file that changed since it was read.
import { createHash } from "node:crypto";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { DescribedSettings, SettingsFile, extensionSettingsReadRpc, extensionSettingsWriteRpc } from "../shared/describe";
import { hasSecret, isObject, maskSecrets, restoreSecrets, validate } from "../shared/schema";
import { describeExtension, locationProblem } from "./describe";
import { prettyJson, readText, writeAtomic } from "./fsutil";
import { readSettingsObject, settingsPath } from "./manage";
import { agentDir } from "./pi";
import { projectTrusted } from "./trust";
import { projectFile } from "./where";

type Scope = "global" | "project";
type Ref = RpcInput<typeof extensionSettingsReadRpc>;

async function settingsDoc(ref: Ref): Promise<DescribedSettings> {
  const described = await describeExtension({ reference: ref.reference, source: ref.source, name: ref.name, cwd: ref.cwd });
  const doc = described.settings.find((entry) => entry.id === ref.id);
  if (!doc) throw new Error(`${ref.name} has no settings ${ref.id}.`);
  const problem = locationProblem(doc.location);
  if (problem) throw new Error(`${ref.name} settings ${ref.id}: ${problem}.`);
  return doc;
}

function hash(text: string | null): string {
  return text === null ? "missing" : createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function filePath(doc: DescribedSettings, scope: Scope, cwd?: string): string {
  if (doc.location.kind !== "file") throw new Error("not a file location");
  if (scope === "global") return path.join(agentDir(), doc.location.path);
  if (!cwd) throw new Error("Workspace settings need a workspace.");
  return projectFile(cwd, doc.location.path);
}

function readOnlyReason(doc: DescribedSettings, scope: Scope, cwd?: string): string | null {
  if (scope === "project" && cwd && !projectTrusted(cwd)) return "pi does not trust this workspace, so it ignores this file.";
  if (doc.schema.readOnly) return "The extension writes these settings itself.";
  return null;
}

async function readOne(doc: DescribedSettings, scope: Scope, cwd?: string): Promise<SettingsFile> {
  const readOnly = readOnlyReason(doc, scope, cwd);
  if (doc.location.kind === "file") {
    const file = filePath(doc, scope, cwd);
    const text = await readText(file);
    let value: unknown = null;
    let error: string | null = null;
    if (text !== null && text.trim()) {
      try {
        value = JSON.parse(text);
        if (!isObject(value)) error = "The file is not a JSON object.";
      } catch (cause) {
        error = `The file is not valid JSON: ${(cause as Error).message}`;
      }
    }
    return { scope, path: file, exists: text !== null, value: error ? null : value, text, error, readOnly, version: hash(text) };
  }
  const file = settingsPath(scope, cwd);
  try {
    const settings = await readSettingsObject(scope, cwd);
    const value = settings[doc.location.key];
    return { scope, path: file, exists: value !== undefined, value: value ?? null, text: null, error: null, readOnly, version: hash(value === undefined ? null : JSON.stringify(value)) };
  } catch (cause) {
    return { scope, path: file, exists: true, value: null, text: null, error: (cause as Error).message, readOnly: "Fix settings.json first.", version: "broken" };
  }
}

function scopesOf(doc: DescribedSettings, cwd?: string): Scope[] {
  return doc.scopes.filter((scope) => scope === "global" || Boolean(cwd));
}

/** What the app gets: secrets masked, and no raw text for a document with secrets. */
function forApp(doc: DescribedSettings, file: SettingsFile): SettingsFile {
  if (!hasSecret(doc.schema)) return file;
  return { ...file, value: maskSecrets(doc.schema, file.value), text: null };
}

export async function readExtensionSettings(input: Ref): Promise<RpcOutput<typeof extensionSettingsReadRpc>> {
  const doc = await settingsDoc(input);
  const files: SettingsFile[] = [];
  for (const scope of scopesOf(doc, input.cwd)) files.push(forApp(doc, await readOne(doc, scope, input.cwd)));
  return { files };
}

export async function writeExtensionSettings(input: RpcInput<typeof extensionSettingsWriteRpc>): Promise<RpcOutput<typeof extensionSettingsWriteRpc>> {
  const doc = await settingsDoc(input);
  const { scope, cwd, version } = input;
  if (!scopesOf(doc, cwd).includes(scope)) throw new Error(`${input.name} does not read ${scope === "project" ? "workspace" : "global"} settings ${input.id}.`);
  const current = await readOne(doc, scope, cwd);
  if (current.readOnly) throw new Error(current.readOnly);
  if (current.version !== version) throw new Error("The settings changed since you opened them. Reload to see the new version.");
  const removing = input.value === null && doc.location.kind === "setting";
  const value = removing ? null : restoreSecrets(doc.schema, input.value, current.value);
  if (!removing) {
    if (!isObject(value)) throw new Error("The settings must be a JSON object.");
    const problems = validate(doc.schema, value);
    if (problems.length) throw new Error(`The settings have problems: ${problems.slice(0, 5).join("; ")}`);
  }
  if (doc.location.kind === "file") {
    const file = current.path;
    const text = prettyJson(value);
    await writeAtomic(file, text, hasSecret(doc.schema) ? 0o600 : undefined);
    return { path: file, version: hash(text) };
  }
  const settings = await readSettingsObject(scope, cwd);
  if (removing) delete settings[doc.location.key];
  else settings[doc.location.key] = value;
  const file = settingsPath(scope, cwd);
  await writeAtomic(file, prettyJson(settings));
  return { path: file, version: hash(removing ? null : JSON.stringify(value)) };
}
