// What an extension offers, from `pi-rust-ext <name> --describe` (docs/describe.md in
// pi-rust-extensions) or inferred from its config files, README, and command descriptions.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { isObject, type JsonSchema } from "./schema";

export const ArgSchema = z.object({
  name: z.string(),
  description: z.string().nullish(),
  type: z.enum(["string", "integer", "number", "text"]),
  required: z.boolean(),
  choices: z.array(z.object({ value: z.string(), description: z.string().nullish() })).optional(),
  suggest: z.string().nullish(),
  default: z.string().nullish(),
});
export type Arg = z.infer<typeof ArgSchema>;

export const OptSchema = z.object({
  name: z.string().regex(/^--[A-Za-z0-9][A-Za-z0-9-]*$/),
  description: z.string().nullish(),
  value: ArgSchema.nullish(),
  group: z.string().nullish(),
});
export type Opt = z.infer<typeof OptSchema>;

export interface Usage {
  args?: Arg[];
  options?: Opt[];
  subcommands?: Subcommand[];
  panel?: boolean;
  agent?: boolean;
  changes?: boolean;
}
export interface Subcommand extends Usage {
  name: string;
  description?: string | null;
}

export const UsageSchema: z.ZodType<Usage, Usage> = z.lazy(() =>
  z.object({
    args: z.array(ArgSchema).optional(),
    options: z.array(OptSchema).optional(),
    subcommands: z.array(SubcommandSchema).optional(),
    panel: z.boolean().optional(),
    agent: z.boolean().optional(),
    changes: z.boolean().optional(),
  }),
);
const SubcommandSchema: z.ZodType<Subcommand, Subcommand> = z.lazy(() =>
  z.object({
    name: z.string().regex(/^[^\s]+$/),
    description: z.string().nullish(),
    args: z.array(ArgSchema).optional(),
    options: z.array(OptSchema).optional(),
    subcommands: z.array(SubcommandSchema).optional(),
    panel: z.boolean().optional(),
    agent: z.boolean().optional(),
    changes: z.boolean().optional(),
  }),
);

const JsonSchemaValue = z.custom<JsonSchema>((value) => isObject(value), "a JSON schema object");

export const LocationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), path: z.string() }),
  z.object({ kind: z.literal("setting"), key: z.string() }),
]);
export type Location = z.infer<typeof LocationSchema>;

export const SettingsDocSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  description: z.string().nullish(),
  location: LocationSchema,
  scopes: z.array(z.enum(["global", "project"])).min(1),
  schema: JsonSchemaValue,
  reload: z.string().nullish(),
});
export type SettingsDoc = z.infer<typeof SettingsDocSchema>;

/** The `--describe` document, version 1. Unknown fields are ignored. */
export const DescribeSchema = z.object({
  describeVersion: z.number().int().min(1),
  name: z.string(),
  sdkVersion: z.string().nullish(),
  commands: z
    .array(z.object({ name: z.string(), description: z.string().nullish(), completions: z.boolean().optional(), usage: UsageSchema.optional() }))
    .default([]),
  tools: z.array(z.object({ name: z.string(), label: z.string().nullish(), description: z.string().nullish() })).default([]),
  flags: z.array(z.object({ name: z.string(), description: z.string().nullish(), type: z.string(), default: z.unknown().optional() })).default([]),
  shortcuts: z.array(z.object({ shortcut: z.string(), description: z.string().nullish() })).default([]),
  settings: z.array(z.unknown()).default([]),
});
export type Describe = z.infer<typeof DescribeSchema>;

export const ExtensionRefSchema = z.object({
  /** `pi extensions list` reference, such as `native:@pi-rust-extensions/deferred/deferred`. */
  reference: z.string().min(1),
  /** The source in parentheses there, such as `marketplace:deferred` or `auto`. */
  source: z.string(),
  /** The extension name, which config files use. */
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i),
  cwd: z.string().optional(),
});

export const DescribedSettingsSchema = SettingsDocSchema.extend({ inferred: z.boolean() });
export type DescribedSettings = z.infer<typeof DescribedSettingsSchema>;

export const extensionDescribeRpc = defineRpc({
  name: "ext.describe",
  input: ExtensionRefSchema.extend({ refresh: z.boolean().optional() }),
  output: z.object({
    /** `extension` when the extension described itself; `inferred` when the plugin built it. */
    source: z.enum(["extension", "inferred"]),
    /** Why the plugin inferred it; null for a description. */
    note: z.string().nullable(),
    sdkVersion: z.string().nullable(),
    commands: z.array(z.object({ name: z.string(), usage: UsageSchema.nullable(), inferred: z.boolean() })),
    tools: z.array(z.object({ name: z.string(), label: z.string().nullable(), description: z.string() })),
    flags: z.array(z.object({ name: z.string(), description: z.string().nullable(), type: z.string() })),
    shortcuts: z.array(z.object({ shortcut: z.string(), description: z.string().nullable() })),
    settings: z.array(DescribedSettingsSchema),
    /** Settings entries the plugin dropped, with why. */
    problems: z.array(z.string()),
  }),
});

export const SettingsFileSchema = z.object({
  scope: z.enum(["global", "project"]),
  path: z.string(),
  exists: z.boolean(),
  /** The document; null when it is missing or does not parse. */
  value: z.unknown(),
  /** The file's text, so a file that does not parse can be fixed; null for a settings.json key. */
  text: z.string().nullable(),
  error: z.string().nullable(),
  /** Why it cannot be saved here, such as an untrusted workspace; null when it can. */
  readOnly: z.string().nullable(),
  /** Changes when the file changes; a save with an old version fails. */
  version: z.string(),
});
export type SettingsFile = z.infer<typeof SettingsFileSchema>;

export const extensionSettingsReadRpc = defineRpc({
  name: "ext.settings.read",
  input: ExtensionRefSchema.extend({ id: z.string() }),
  output: z.object({ files: z.array(SettingsFileSchema) }),
});

export const extensionSettingsWriteRpc = defineRpc({
  name: "ext.settings.write",
  input: ExtensionRefSchema.extend({
    id: z.string(),
    scope: z.enum(["global", "project"]),
    /** The whole document. For a settings.json key, null removes the key. */
    value: z.unknown(),
    version: z.string(),
  }),
  output: z.object({ path: z.string(), version: z.string() }),
});

// Command lines ----------------------------------------------------------------------------------

export interface CommandInput {
  /** Subcommand names from the top, such as `["set"]`. */
  path: string[];
  args: Record<string, string>;
  /** `true` for a flag that is on; a string for an option with a value. */
  options: Record<string, string | boolean>;
}

/** The usage of the subcommand at `path`, or null when it does not exist. */
export function usageAt(usage: Usage, path: string[]): Usage | null {
  let current: Usage = usage;
  for (const name of path) {
    const next = current.subcommands?.find((sub) => sub.name === name);
    if (!next) return null;
    current = next;
  }
  return current;
}

/** The text after `/<command>` for `input`, and what stops it from running. */
export function commandArgs(usage: Usage, input: CommandInput): { text: string; problems: string[] } {
  const at = usageAt(usage, input.path);
  if (!at) return { text: input.path.join(" "), problems: [`Unknown subcommand ${input.path.join(" ")}`] };
  const words: string[] = [...input.path];
  const problems: string[] = [];
  let skipped: string | null = null;
  for (const arg of at.args ?? []) {
    const raw = (input.args[arg.name] ?? "").trim();
    const value = raw || (arg.default ?? "");
    if (!value) {
      if (arg.required) problems.push(`${arg.name} is required`);
      else skipped ??= arg.name;
      continue;
    }
    if (skipped) problems.push(`${arg.name} needs ${skipped} first`);
    problems.push(...argProblems(arg, value));
    words.push(value);
  }
  const groups = new Map<string, string>();
  for (const opt of at.options ?? []) {
    const value = input.options[opt.name];
    if (value === undefined || value === false) continue;
    if (opt.group) {
      const other = groups.get(opt.group);
      if (other) problems.push(`${opt.name} and ${other} exclude each other`);
      groups.set(opt.group, opt.name);
    }
    words.push(opt.name);
    if (opt.value && typeof value === "string" && value.trim()) {
      problems.push(...argProblems(opt.value, value.trim()));
      words.push(value.trim());
    } else if (opt.value?.required) problems.push(`${opt.name} needs ${opt.value.name}`);
  }
  return { text: words.join(" "), problems };
}

function argProblems(arg: Arg, value: string): string[] {
  if (arg.type !== "text" && /\s/.test(value)) return [`${arg.name} is one word`];
  if (arg.type === "integer" && !/^-?\d+$/.test(value)) return [`${arg.name} is a whole number`];
  if (arg.type === "number" && !Number.isFinite(Number(value))) return [`${arg.name} is a number`];
  if (arg.choices?.length && !arg.choices.some((choice) => choice.value === value)) return [`${arg.name} is one of ${arg.choices.map((c) => c.value).join(", ")}`];
  return [];
}
