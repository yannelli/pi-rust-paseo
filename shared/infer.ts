// Settings schemas and command usage inferred for extensions that do not describe themselves:
// from the shape of their config files, the tables of a README in their package, and the
// `[a|b <arg>]` hints in their command descriptions.
import type { Arg, Opt, Subcommand, Usage } from "./describe";
import { isObject, validate, type JsonSchema } from "./schema";

/** Keys that are data rather than field names, such as `mcp__*`, `owner/name`, or `AGENTS.md`. */
function looksLikeData(key: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key);
}

function kindOf(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

function inferOne(values: unknown[]): JsonSchema {
  const present = values.filter((value) => value !== undefined);
  if (!present.length) return { type: "string" };
  const kinds = [...new Set(present.map(kindOf))];
  if (kinds.length > 1) return { anyOf: kinds.map((kind) => inferOne(present.filter((value) => kindOf(value) === kind))) };
  const kind = kinds[0];
  if (kind === "boolean") return { type: "boolean" };
  if (kind === "number") return { type: present.every((v) => Number.isInteger(v)) ? "integer" : "number" };
  if (kind === "string") return { type: "string", ...(present.some((v) => (v as string).includes("\n")) ? { "x-multiline": true } : {}) };
  if (kind === "null") return { type: "null" };
  if (kind === "array") {
    const items = present.flatMap((v) => v as unknown[]);
    return { type: "array", items: items.length ? inferOne(items) : { type: "string" } };
  }
  const objects = present as Record<string, unknown>[];
  const keys = [...new Set(objects.flatMap((o) => Object.keys(o)))];
  const children = keys.map((key) => objects.map((o) => o[key]).filter((v) => v !== undefined));
  const dataKeys = keys.filter(looksLikeData).length;
  const uniform = new Set(children.flat().map(kindOf)).size === 1;
  if (keys.length > 0 && (dataKeys * 2 >= keys.length || (keys.length >= 6 && uniform))) {
    return { type: "object", additionalProperties: inferOne(children.flat()) };
  }
  const properties: Record<string, JsonSchema> = {};
  keys.forEach((key, index) => (properties[key] = inferOne(children[index])));
  return { type: "object", properties };
}

/** A schema with the shape of the config documents found, for an extension that describes nothing. */
export function inferSchema(documents: unknown[]): JsonSchema {
  const objects = documents.filter(isObject);
  if (!objects.length) return { type: "object", properties: {} };
  const schema = inferOne(objects);
  return schema.type === "object" ? schema : { type: "object", properties: {} };
}

/** Adds help and defaults, such as rows of a README table, to the top-level properties of `schema`. */
export function withHelp(schema: JsonSchema, help: Record<string, { description?: string; default?: unknown }>): JsonSchema {
  if (!schema.properties) return schema;
  const properties: Record<string, JsonSchema> = { ...schema.properties };
  for (const [key, row] of Object.entries(help)) {
    const known = properties[key];
    if (!known) continue;
    properties[key] = {
      ...known,
      ...(row.description && !known.description ? { description: row.description } : {}),
      ...(row.default !== undefined && known.default === undefined && validate(known, row.default).length === 0 ? { default: row.default } : {}),
    };
  }
  return { ...schema, properties };
}

function argFrom(token: string): Arg | null {
  const match = /^(<|\[)([^>\]]+)(>|\])(\.\.\.|…)?$/.exec(token);
  if (!match) return null;
  const body = match[2];
  const text = Boolean(match[4]) || /prompt|text|message|query/i.test(body);
  const alternatives = body.split("|").filter(Boolean);
  const choices = alternatives.length > 1 && alternatives.every((alt) => /^[\w.-]+$/.test(alt)) ? alternatives.map((value) => ({ value })) : undefined;
  return {
    name: choices ? "value" : body.replace(/\s+/g, "-"),
    type: text ? "text" : "string",
    required: match[1] === "<",
    ...(choices ? { choices } : {}),
  };
}

/** Splits on spaces outside `<...>` and `[...]`. */
function tokens(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = "";
  for (const char of text.trim()) {
    if (char === "<" || char === "[") depth++;
    if (char === ">" || char === "]") depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && depth === 0) {
      if (word) out.push(word);
      word = "";
    } else word += char;
  }
  if (word) out.push(word);
  return out;
}

/** One subcommand from `set <kind> <pattern>`, or null when it does not start with a word. */
function subFrom(text: string, description?: string): Subcommand | null {
  const [name, ...rest] = tokens(text);
  if (!name || !/^[a-z][\w:-]*$/i.test(name)) return null;
  const args: Arg[] = [];
  const options: Opt[] = [];
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index];
    const option = /^\[?(--[\w-]+)(?:=<?([^>\]]+)>?)?\]?$/.exec(token);
    if (option) {
      const next = rest[index + 1] && /^<([^>]+)>$/.exec(rest[index + 1]);
      const valueName = option[2] ?? (next ? next[1] : undefined);
      if (next && !option[2]) index++;
      options.push({ name: option[1], ...(valueName ? { value: { name: valueName, type: "string", required: false } } : {}) });
      continue;
    }
    const arg = argFrom(token);
    if (arg) args.push(arg);
  }
  return { name, ...(description ? { description } : {}), ...(args.length ? { args } : {}), ...(options.length ? { options } : {}) };
}

/**
 * Subcommands and options from a command description or argument hint, such as
 * `[status|reload|set <kind> <pattern>] [--project|--repo <owner/name>]`. Only a group of
 * alternatives names subcommands: `[focus]` is a free argument, as prompt templates use it.
 * Null when it names none.
 */
export function usageFromHint(hint: string): Usage | null {
  const groups = [...hint.matchAll(/\[([^[\]]*(?:\[[^[\]]*\][^[\]]*)*)\]/g)].map((match) => match[1]);
  const subcommands: Subcommand[] = [];
  const options: Opt[] = [];
  for (const group of groups) {
    const parts = group.split("|").map((part) => part.trim()).filter(Boolean);
    if (parts.every((part) => part.startsWith("--"))) {
      const name = `group${options.length}`;
      for (const part of parts) {
        const sub = subFrom(`x ${part}`);
        for (const opt of sub?.options ?? []) options.push({ ...opt, ...(parts.length > 1 ? { group: name } : {}) });
      }
      continue;
    }
    if (parts.length < 2) continue;
    for (const part of parts) {
      const sub = subFrom(part);
      if (sub && !subcommands.some((known) => known.name === sub.name)) subcommands.push(sub);
    }
  }
  if (!subcommands.length) return null;
  if (options.length) for (const sub of subcommands) if (sub.args?.length) sub.options = [...(sub.options ?? []), ...options];
  return { subcommands };
}

/** Markdown table rows as arrays of trimmed cells, with the header row first. */
function tables(markdown: string): string[][][] {
  const out: string[][][] = [];
  let rows: string[][] = [];
  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim());
      if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
      rows.push(cells);
    } else if (rows.length) {
      out.push(rows);
      rows = [];
    }
  }
  if (rows.length) out.push(rows);
  return out;
}

function unquote(cell: string): string {
  return cell.replace(/^`|`$/g, "");
}

/** `/<command> <sub> <args>` rows of a README's command tables, as usage per command. */
export function usageFromReadme(markdown: string): Record<string, Usage> {
  const out: Record<string, Usage> = {};
  for (const rows of tables(markdown)) {
    for (const [first, second] of rows.slice(1)) {
      for (const code of first.matchAll(/`\/([\w:-]+)((?: [^`]*)?)`/g)) {
        const [, command, rest] = code;
        const usage = (out[command] ??= {});
        const description = second?.replace(/`/g, "").split(/(?<=\.)\s/)[0];
        const sub = subFrom(rest.trim(), description);
        if (!sub) continue;
        if (!usage.subcommands?.some((known) => known.name === sub.name)) usage.subcommands = [...(usage.subcommands ?? []), sub];
      }
    }
  }
  for (const [command, usage] of Object.entries(out)) if (!usage.subcommands?.length) delete out[command];
  return out;
}

/** `| key | default | use |` rows of a README's settings tables. */
export function settingsHelpFromReadme(markdown: string): Record<string, { description?: string; default?: unknown }> {
  const out: Record<string, { description?: string; default?: unknown }> = {};
  for (const [header, ...rows] of tables(markdown)) {
    const names = header.map((cell) => cell.toLowerCase());
    const keyColumn = names.findIndex((name) => /^(key|field|setting|option|name)$/.test(name));
    if (keyColumn < 0) continue;
    const defaultColumn = names.findIndex((name) => name === "default");
    const helpColumn = names.findIndex((name, index) => index !== keyColumn && index !== defaultColumn && /use|description|what|effect|meaning/.test(name));
    for (const row of rows) {
      const key = /^`([A-Za-z_][\w.]*)`$/.exec(row[keyColumn] ?? "")?.[1];
      if (!key) continue;
      const entry: { description?: string; default?: unknown } = {};
      if (helpColumn >= 0 && row[helpColumn]) entry.description = row[helpColumn].replace(/`/g, "").split(/(?<=\.)\s/)[0];
      const cell = defaultColumn >= 0 ? row[defaultColumn] : "";
      if (/^`[^`]*`$/.test(cell)) {
        const text = unquote(cell);
        try {
          entry.default = JSON.parse(text);
        } catch {
          entry.default = text;
        }
      }
      out[key] = entry;
    }
  }
  return out;
}
