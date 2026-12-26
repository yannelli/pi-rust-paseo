// The schema subset, command lines from usage, and inference for extensions that describe nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { commandArgs, usageAt, type Usage } from "../shared/describe";
import { inferSchema, settingsHelpFromReadme, usageFromHint, usageFromReadme, withHelp } from "../shared/infer";
import { checkSchema, emptyValue, schemaLabel, validate, variantOf, type JsonSchema } from "../shared/schema";

// The schema of the SDK test `validate_reports_each_problem_with_its_path`
// (crates/pi-ext-sdk/src/schema/check_tests.rs), with `.closed()`.
const config: JsonSchema = {
  type: "object",
  properties: {
    thinking: { type: "string", enum: ["inherit", "high"], "x-enumDescriptions": ["the session's level", "high"], default: "inherit" },
    auto: { anyOf: [{ type: "integer", minimum: 0, maximum: 100 }, { const: false }], default: 10 },
    tools: { type: "array", items: { type: "string", "x-suggest": "tool", examples: ["read"] }, uniqueItems: true },
    rules: { type: "object", additionalProperties: { type: "string", enum: ["on", "off"] }, examples: [{ "mcp__*": "off" }] },
    model: { type: "string", "x-suggest": "model", examples: ["anthropic/claude"] },
  },
  additionalProperties: false,
};

test("the validator reports the same problems as the SDK", () => {
  assert.equal(checkSchema(config), null);
  const value = { thinking: "low", auto: 200, tools: ["read", "read", 3], rules: { web: "maybe" }, extra: true };
  assert.deepEqual(validate(config, value), [
    '/thinking: must be one of "inherit", "high"',
    "/auto: matches none of the allowed shapes",
    '/tools: "read" appears twice',
    "/tools/2: expected string",
    '/rules/web: must be one of "on", "off"',
    "/extra: unknown key",
  ]);
  assert.deepEqual(validate(config, { auto: false, tools: [] }), []);
  assert.deepEqual(validate({ type: "integer" }, 3.5), ["/: expected integer"]);
  assert.deepEqual(validate({ type: "string", pattern: "^[a-z]+$" }, "A1"), ["/: does not match ^[a-z]+$"]);
});

test("the check rejects what hosts cannot draw", () => {
  assert.equal(checkSchema({ type: "object", properties: { a: { type: "string", format: "uri" } } }), "/a: unsupported keyword format");
  assert.equal(checkSchema({ type: "string", "x-suggest": "colour" }), '/: unknown x-suggest "colour"');
  assert.equal(checkSchema({ type: "object", properties: {}, required: ["x"] }), '/: required "x" is not a property');
  assert.equal(checkSchema({ description: "no type" }), "/: needs type, anyOf, const, or enum");
});

test("empty values, labels, and anyOf variants", () => {
  assert.equal(emptyValue(config.properties!.auto), 10);
  assert.deepEqual(emptyValue({ type: "object", properties: { a: { type: "boolean" }, b: { type: "string" } }, required: ["b"] }), { b: "" });
  assert.equal(variantOf(config.properties!.auto, false), 1);
  assert.equal(variantOf(config.properties!.auto, 40), 0);
  assert.deepEqual(config.properties!.auto.anyOf!.map(schemaLabel), ["number", "off"]);
});

const deferred: Usage = {
  subcommands: [
    { name: "status" },
    {
      name: "set",
      changes: true,
      args: [
        { name: "kind", type: "string", required: true, choices: [{ value: "tools" }, { value: "skills" }] },
        { name: "pattern", type: "string", required: true },
        { name: "mode", type: "string", required: true, choices: [{ value: "on" }, { value: "off" }] },
      ],
      options: [
        { name: "--project", group: "scope" },
        { name: "--repo", group: "scope", value: { name: "owner/name", type: "string", required: false } },
      ],
    },
  ],
};

test("command lines follow the usage and say what is missing", () => {
  assert.equal(usageAt(deferred, ["set"])?.changes, true);
  assert.equal(usageAt(deferred, ["nope"]), null);
  assert.deepEqual(commandArgs(deferred, { path: ["status"], args: {}, options: {} }), { text: "status", problems: [] });
  const set = commandArgs(deferred, { path: ["set"], args: { kind: "tools", pattern: "mcp__*", mode: "off" }, options: { "--repo": "yannelli/pi-rust" } });
  assert.deepEqual(set, { text: "set tools mcp__* off --repo yannelli/pi-rust", problems: [] });
  const bad = commandArgs(deferred, { path: ["set"], args: { kind: "files", pattern: "a b" }, options: { "--project": true, "--repo": true } });
  assert.deepEqual(bad.problems, ["kind is one of tools, skills", "pattern is one word", "mode is required", "--repo and --project exclude each other"]);
  const text: Usage = { args: [{ name: "prompt", type: "text", required: false }] };
  assert.deepEqual(commandArgs(text, { path: [], args: { prompt: "plan a migration" }, options: {} }), { text: "plan a migration", problems: [] });
});

test("usage from the deferred command description", () => {
  const hint = "Browse and change what is deferred, or: [status|reload|reset|set <kind> <pattern> <mode>|unset <kind> <pattern>] [--project|--repo <owner/name>]";
  const usage = usageFromHint(hint)!;
  assert.deepEqual(usage.subcommands!.map((sub) => sub.name), ["status", "reload", "reset", "set", "unset"]);
  const set = usage.subcommands![3];
  assert.deepEqual(set.args!.map((arg) => [arg.name, arg.required]), [["kind", true], ["pattern", true], ["mode", true]]);
  assert.deepEqual(set.options, [{ name: "--project", group: "group0" }, { name: "--repo", value: { name: "owner/name", type: "string", required: false }, group: "group0" }]);
  assert.equal(usage.subcommands![0].options, undefined);
  assert.equal(usageFromHint("Shows the board"), null);
  // A prompt template's `[focus]` is free text, not a subcommand named focus.
  for (const hint of ["[focus]", "[args]", "Review the staged changes [focus]", "<path>"]) assert.equal(usageFromHint(hint), null, hint);
  assert.deepEqual(usageFromHint("[status|reload]")?.subcommands?.map((sub) => sub.name), ["status", "reload"]);
});

const README = `# demo

| Command | Action |
| --- | --- |
| \`/plan\` | Opens the menu. |
| \`/plan start\` | Starts Plan mode. Then more. |
| \`/plan export [path]\` | Writes the plan. |
| \`/plan exit\`, \`/plan off\` | Leaves Plan mode. |

| Key | Default | Use |
| --- | --- | --- |
| \`thinkingLevel\` | \`inherit\` | Thinking level while Plan mode is active. More words. |
| \`maxResults\` | \`5\` | Results per search. |
| \`safeSubcommands\` | none | JSON only. |
`;

test("usage and settings help from a README", () => {
  const usage = usageFromReadme(README).plan;
  assert.deepEqual(usage.subcommands!.map((sub) => sub.name), ["start", "export", "exit", "off"]);
  assert.equal(usage.subcommands![0].description, "Starts Plan mode.");
  assert.deepEqual(usage.subcommands![1].args, [{ name: "path", type: "string", required: false }]);
  const help = settingsHelpFromReadme(README);
  assert.deepEqual(help, {
    thinkingLevel: { description: "Thinking level while Plan mode is active.", default: "inherit" },
    maxResults: { description: "Results per search.", default: 5 },
    safeSubcommands: { description: "JSON only." },
  });
});

test("a schema inferred from config files", () => {
  const schema = inferSchema([
    { enabled: true, theme: "quiet", colors: { blocked: "#ff5c00" }, rules: { "mcp__*": "off", "web.fetch": "on" }, limit: 3, tags: ["a"] },
    { enabled: false, ratio: 0.5, steps: [{ name: "x", n: 1 }] },
  ]);
  assert.deepEqual(schema, {
    type: "object",
    properties: {
      enabled: { type: "boolean" },
      theme: { type: "string" },
      colors: { type: "object", properties: { blocked: { type: "string" } } },
      rules: { type: "object", additionalProperties: { type: "string" } },
      limit: { type: "integer" },
      tags: { type: "array", items: { type: "string" } },
      ratio: { type: "number" },
      steps: { type: "array", items: { type: "object", properties: { name: { type: "string" }, n: { type: "integer" } } } },
    },
  });
  const helped = withHelp(schema, { theme: { description: "Color theme.", default: "quiet" }, limit: { default: "many" } });
  assert.deepEqual(helped.properties!.theme, { type: "string", description: "Color theme.", default: "quiet" });
  assert.deepEqual(helped.properties!.limit, { type: "integer" }, "a default of the wrong type is dropped");
  assert.deepEqual(inferSchema([null, "x"]), { type: "object", properties: {} });
});
