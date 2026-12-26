// The JSON Schema subset of `pi-rust-ext <name> --describe` settings (docs/describe.md in
// pi-rust-extensions, crates/pi-ext-sdk/src/schema): the check, the validator with the same
// messages, defaults, and a schema inferred from config files for extensions that describe nothing.

export type SchemaType = "object" | "array" | "string" | "boolean" | "integer" | "number" | "null";

export const SUGGESTIONS = ["model", "tool", "skill", "mcpServer", "subagent", "extension", "path", "command", "thinking"] as const;
export type Suggestion = (typeof SUGGESTIONS)[number];

export interface JsonSchema {
  type?: SchemaType;
  title?: string;
  description?: string;
  default?: unknown;
  examples?: unknown[];
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  anyOf?: JsonSchema[];
  deprecated?: boolean;
  readOnly?: boolean;
  "x-enumDescriptions"?: string[];
  "x-suggest"?: Suggestion;
  "x-multiline"?: boolean;
  "x-secret"?: boolean;
}

const KEYWORDS = new Set([
  "type", "title", "description", "default", "examples", "enum", "const", "minimum", "maximum", "minLength", "maxLength",
  "pattern", "items", "minItems", "maxItems", "uniqueItems", "properties", "required", "additionalProperties", "anyOf",
  "deprecated", "readOnly", "x-enumDescriptions", "x-suggest", "x-multiline", "x-secret",
]);
const TYPES = new Set<string>(["object", "array", "string", "boolean", "integer", "number", "null"]);

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

/** The first problem that takes `schema` outside the subset, or null. Same rules as `schema::check`. */
export function checkSchema(schema: unknown, at = ""): string | null {
  const where = at || "/";
  if (!isObject(schema)) return `${where}: a schema must be an object`;
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) return `${where}: unsupported keyword ${key}`;
  const s = schema as JsonSchema;
  if (s.type === undefined) {
    if (!("anyOf" in s) && !("const" in s) && !("enum" in s)) return `${where}: needs type, anyOf, const, or enum`;
  } else if (typeof s.type !== "string" || !TYPES.has(s.type)) return `${where}: unsupported type ${json(s.type)}`;
  if (s["x-enumDescriptions"] !== undefined) {
    const help = s["x-enumDescriptions"];
    if (!Array.isArray(help) || !Array.isArray(s.enum) || help.length !== s.enum.length) return `${where}: x-enumDescriptions needs one entry per enum value`;
  }
  if (s["x-suggest"] !== undefined && !(SUGGESTIONS as readonly string[]).includes(s["x-suggest"])) return `${where}: unknown x-suggest ${json(s["x-suggest"])}`;
  if (s.properties !== undefined) {
    if (!isObject(s.properties)) return `${where}: properties must be an object`;
    for (const [name, child] of Object.entries(s.properties)) {
      const problem = checkSchema(child, `${at}/${name}`);
      if (problem) return problem;
    }
    for (const name of s.required ?? []) if (!(name in s.properties)) return `${where}: required ${json(name)} is not a property`;
  }
  if (isObject(s.additionalProperties)) {
    const problem = checkSchema(s.additionalProperties, `${at}/*`);
    if (problem) return problem;
  }
  if (s.items !== undefined) {
    const problem = checkSchema(s.items, `${at}/[]`);
    if (problem) return problem;
  }
  if (s.anyOf !== undefined) {
    if (!Array.isArray(s.anyOf) || s.anyOf.length === 0) return `${where}: anyOf must be a non-empty array`;
    for (const [index, variant] of s.anyOf.entries()) {
      const problem = checkSchema(variant, `${at}/anyOf${index}`);
      if (problem) return problem;
    }
  }
  return null;
}

function typeMatches(type: SchemaType, value: unknown): boolean {
  switch (type) {
    case "object":
      return isObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "null":
      return value === null;
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return json(a) === json(b);
}

/** A number as Rust prints it in the validator's messages: whole numbers without a fraction. */
function num(value: number): string {
  return String(value);
}

/** Each problem of `value` against `schema` with a JSON pointer; empty when valid. Same messages as `schema::validate`. */
export function validate(schema: JsonSchema, value: unknown, at = ""): string[] {
  const problems: string[] = [];
  const where = at || "/";
  if (schema.anyOf && !schema.anyOf.some((variant) => validate(variant, value).length === 0)) {
    return [`${where}: matches none of the allowed shapes`];
  }
  if (schema.type && !typeMatches(schema.type, value)) return [`${where}: expected ${schema.type}`];
  if ("const" in schema && !sameValue(schema.const, value)) problems.push(`${where}: must be ${json(schema.const)}`);
  if (schema.enum && !schema.enum.some((choice) => sameValue(choice, value))) {
    problems.push(`${where}: must be one of ${schema.enum.map(json).join(", ")}`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${where}: must be at least ${num(schema.minimum)}`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${where}: must be at most ${num(schema.maximum)}`);
  }
  if (typeof value === "string") {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) problems.push(`${where}: needs at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && length > schema.maxLength) problems.push(`${where}: allows at most ${schema.maxLength} characters`);
    if (schema.pattern !== undefined && !patternMatches(schema.pattern, value)) problems.push(`${where}: does not match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${where}: needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${where}: allows at most ${schema.maxItems} items`);
    if (schema.uniqueItems) {
      value.forEach((item, index) => {
        if (value.slice(0, index).some((before) => sameValue(before, item))) problems.push(`${where}: ${json(item)} appears twice`);
      });
    }
    if (schema.items) value.forEach((item, index) => problems.push(...validate(schema.items!, item, `${at}/${index}`)));
  }
  if (isObject(value)) {
    for (const name of schema.required ?? []) if (!(name in value)) problems.push(`${where}: ${name} is required`);
    for (const [key, child] of Object.entries(value)) {
      const path = `${at}/${key}`;
      const known = schema.properties?.[key];
      if (known) problems.push(...validate(known, child, path));
      else if (schema.additionalProperties === false) problems.push(`${path}: unknown key`);
      else if (isObject(schema.additionalProperties)) problems.push(...validate(schema.additionalProperties, child, path));
    }
  }
  return problems;
}

function patternMatches(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern, "u").test(value);
  } catch {
    // A pattern this host cannot compile does not block a save; the extension validates on read.
    return true;
  }
}

/** The variant of an `anyOf` that `value` matches, else the first. */
export function variantOf(schema: JsonSchema, value: unknown): number {
  const variants = schema.anyOf ?? [];
  const index = variants.findIndex((variant) => validate(variant, value).length === 0);
  return index < 0 ? 0 : index;
}

/** A fresh value for a schema: its default, else an empty value of its type. */
export function emptyValue(schema: JsonSchema): unknown {
  if (schema.default !== undefined) return structuredClone(schema.default);
  if ("const" in schema) return schema.const;
  if (schema.enum?.length) return schema.enum[0];
  if (schema.anyOf?.length) return emptyValue(schema.anyOf[0]);
  switch (schema.type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const name of schema.required ?? []) {
        const child = schema.properties?.[name];
        if (child) out[name] = emptyValue(child);
      }
      return out;
    }
    case "array":
      return [];
    case "boolean":
      return false;
    case "integer":
    case "number":
      return schema.minimum ?? 0;
    case "null":
      return null;
    default:
      return "";
  }
}

/** A short label for a schema, such as one arm of an `anyOf`. */
export function schemaLabel(schema: JsonSchema): string {
  if (schema.title) return schema.title;
  if ("const" in schema) return schema.const === false ? "off" : json(schema.const);
  if (schema.enum) return "choice";
  if (schema.type === "integer" || schema.type === "number") return "number";
  if (schema.type === "object" && schema.additionalProperties && !schema.properties) return "map";
  return schema.type ?? "value";
}

/** What the app sees instead of a saved `x-secret` value; a save with it keeps the saved value. */
export const SECRET_MASK = "\u2022\u2022\u2022\u2022 saved";

/** Whether any part of `schema` is `x-secret`. */
export function hasSecret(schema: JsonSchema): boolean {
  if (schema["x-secret"]) return true;
  const children = [...Object.values(schema.properties ?? {}), ...(isObject(schema.additionalProperties) ? [schema.additionalProperties] : []), ...(schema.anyOf ?? []), ...(schema.items ? [schema.items] : [])];
  return children.some(hasSecret);
}

function childSchema(schema: JsonSchema, key: string): JsonSchema | null {
  return schema.properties?.[key] ?? (isObject(schema.additionalProperties) ? schema.additionalProperties : null);
}

/** `value` with each non-empty string at an `x-secret` property replaced by SECRET_MASK. */
export function maskSecrets(schema: JsonSchema, value: unknown): unknown {
  if (schema["x-secret"]) return typeof value === "string" && value ? SECRET_MASK : value;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    const sub = childSchema(schema, key);
    out[key] = sub ? maskSecrets(sub, child) : child;
  }
  return out;
}

/** `next` with each SECRET_MASK put back to the value in `current`; a mask without a saved value is dropped. */
export function restoreSecrets(schema: JsonSchema, next: unknown, current: unknown): unknown {
  if (schema["x-secret"]) return next === SECRET_MASK ? (typeof current === "string" ? current : undefined) : next;
  if (!isObject(next)) return next;
  const saved = isObject(current) ? current : {};
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(next)) {
    const sub = childSchema(schema, key);
    const value = sub ? restoreSecrets(sub, child, saved[key]) : child;
    if (value !== undefined) out[key] = value;
  }
  return out;
}
