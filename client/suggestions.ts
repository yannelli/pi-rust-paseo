// Values a field can offer for `x-suggest` (shared/schema.ts SUGGESTIONS): tools, skills, MCP
// servers, and subagents from pi's catalog, models, commands, and extensions.
import { useCallback } from "react";
import { catalogRpc, extensionCommandsRpc, extensionsListRpc, modelsRpc } from "../shared/contracts";
import type { Usage } from "../shared/describe";
import { SUGGESTIONS, type JsonSchema, type Suggestion } from "../shared/schema";
import { THINKING_LEVELS } from "../shared/workflow";
import { useRpcQuery } from "./queries";

export function suggestKinds(schema: JsonSchema, out = new Set<Suggestion>()): Set<Suggestion> {
  if (schema["x-suggest"]) out.add(schema["x-suggest"]);
  for (const child of Object.values(schema.properties ?? {})) suggestKinds(child, out);
  if (typeof schema.additionalProperties === "object") suggestKinds(schema.additionalProperties, out);
  if (schema.items) suggestKinds(schema.items, out);
  for (const variant of schema.anyOf ?? []) suggestKinds(variant, out);
  return out;
}

/** Values for `x-suggest` kinds, queried only when a schema uses them. */
export function useSuggestions(kinds: Set<Suggestion>, cwd: string | undefined): (kind: Suggestion) => string[] {
  const catalogKinds: Suggestion[] = ["tool", "skill", "mcpServer", "subagent"];
  const catalog = useRpcQuery(catalogRpc, { cwd }, { staleTime: 120_000, enabled: catalogKinds.some((kind) => kinds.has(kind)) });
  const models = useRpcQuery(modelsRpc, {}, { staleTime: 300_000, enabled: kinds.has("model") });
  const commands = useRpcQuery(extensionCommandsRpc, { cwd }, { staleTime: 60_000, enabled: kinds.has("command") });
  const extensions = useRpcQuery(extensionsListRpc, { scope: "global" }, { staleTime: 60_000, enabled: kinds.has("extension") });
  return useCallback(
    (kind: Suggestion): string[] => {
      switch (kind) {
        case "tool":
          return catalog.data?.tools ?? [];
        case "skill":
          return catalog.data?.skills ?? [];
        case "mcpServer":
          return catalog.data?.mcpServers ?? [];
        case "subagent":
          return catalog.data?.subagents ?? [];
        case "model":
          return (models.data?.models ?? []).map((model) => `${model.provider}/${model.id}`);
        case "command":
          return (commands.data?.commands ?? []).map((command) => command.name);
        case "extension":
          return (extensions.data?.extensions ?? []).map((extension) => extension.name);
        case "thinking":
          return [...THINKING_LEVELS];
        case "path":
          return [];
      }
    },
    [catalog.data, models.data, commands.data, extensions.data],
  );
}

/** The `suggest` kinds of a command's arguments and option values, at every level. */
export function suggestKindsOfUsage(usage: Usage, out = new Set<Suggestion>()): Set<Suggestion> {
  for (const arg of [...(usage.args ?? []), ...(usage.options ?? []).flatMap((opt) => (opt.value ? [opt.value] : []))]) {
    if (arg.suggest && (SUGGESTIONS as readonly string[]).includes(arg.suggest)) out.add(arg.suggest as Suggestion);
  }
  for (const sub of usage.subcommands ?? []) suggestKindsOfUsage(sub, out);
  return out;
}
