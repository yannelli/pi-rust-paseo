// The Pi Rust provider: pi in ACP mode, with each subagent run of the subagents extension shown as
// a child of the tool call that started it (Paseo 0.22 or later; older hosts run it without them).
import type { AcpToolCallSnapshot, AcpTransformer } from "@getpaseo/plugin/server/acp";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import type { ProviderRegistration } from "@getpaseo/plugin/server/provider";
import { RunObserver, toolName } from "./run-observer";
import { runsRoot } from "./subagents";

export const PROVIDER_ID = "pi-rust";

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** The `sub_agent` row of a `subagent` or `subagent_workflow` call. */
export function subagentRow(toolCall: AcpToolCallSnapshot): AcpToolCallSnapshot {
  const name = toolName(toolCall);
  if (name !== "subagent" && name !== "subagent_workflow") return toolCall;
  const input = toolCall.input && typeof toolCall.input === "object" && !Array.isArray(toolCall.input) ? (toolCall.input as Record<string, unknown>) : {};
  // Actions such as status, output, and steer start nothing.
  const action = text(input.action);
  if (action && action !== "run" && action !== "resume") return toolCall;
  const workflow = name === "subagent_workflow";
  const tasks = Array.isArray(input.tasks) ? input.tasks.length : 0;
  const subAgentType = workflow ? "workflow" : (text(input.agent) ?? (tasks > 0 ? `${tasks} agents` : undefined));
  const description = workflow ? (text(input.name) ?? "Inline workflow") : (text(input.task) ?? text(input.message));
  return { ...toolCall, detail: { type: "sub_agent", ...(subAgentType ? { subAgentType } : {}), ...(description ? { description } : {}), log: "" } };
}

export const subagentTransformer: AcpTransformer = {
  toolCall: (toolCall) => subagentRow(toolCall),
  createSessionObserver: (context) => new RunObserver(context, { root: runsRoot() }),
};

export function piRustProvider(pi: string, agentDir: string | null): ProviderRegistration {
  return runAcpProvider({
    id: PROVIDER_ID,
    label: "Pi Rust",
    description: "Pi Rust in ACP mode. Subagent and workflow runs show as children of their tool calls.",
    command: [pi, "--mode", "acp", ...(agentDir ? ["--agent-dir", agentDir] : [])],
    acpOptions: {
      // pi sends the whole history before it answers session/load.
      loadReplayEndsAtResponse: () => true,
    },
    transformers: [subagentTransformer],
  });
}
