// The Pi Rust provider: pi in ACP mode, with each subagent run of the subagents extension shown as
// a child of the tool call that started it (Paseo 0.22 or later; older hosts run it without them).
import type { AcpToolCallSnapshot, AcpTransformer } from "@getpaseo/plugin/server/acp";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import type { ProviderLaunch, ProviderRegistration } from "@getpaseo/plugin/server/provider";
import path from "node:path";
import { expandHome } from "./pi";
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

/** The runs folder of the pi a session runs: its `--agent-dir`, its `PI_CODING_AGENT_DIR`, or the plugin's. */
export function sessionRunsRoot(launch: ProviderLaunch | undefined): string {
  const args = launch?.args ?? [];
  const at = args.indexOf("--agent-dir");
  const dir = (at >= 0 ? args[at + 1] : undefined) ?? launch?.env.PI_CODING_AGENT_DIR;
  return dir ? path.join(path.resolve(expandHome(dir)), "ext", "subagents", "runs") : runsRoot();
}

export const subagentTransformer: AcpTransformer = {
  toolCall: (toolCall) => subagentRow(toolCall),
  createSessionObserver: (context) => new RunObserver(context, { root: sessionRunsRoot(context.launch) }),
};

export interface PiLaunchSettings {
  /** The plugin's pi binary setting; empty keeps the daemon's resolved command. */
  pi: string | null;
  agentDir: string | null;
}

/** The daemon's launch with the plugin's pi binary and agent directory, read for each session. */
export function piLaunch(launch: ProviderLaunch, settings: PiLaunchSettings): ProviderLaunch {
  const args = [...launch.args];
  if (settings.agentDir && !args.includes("--agent-dir")) args.push("--agent-dir", settings.agentDir);
  return { ...launch, command: settings.pi ?? launch.command, args };
}

export function piRustProvider(settings: () => PiLaunchSettings): ProviderRegistration {
  const registration = runAcpProvider({
    id: PROVIDER_ID,
    label: "Pi Rust",
    description: "Pi Rust in ACP mode. Subagent and workflow runs show as children of their tool calls.",
    // The daemon finds `pi` on PATH and in the user's bin folders; the provider's command setting overrides it.
    command: ["pi", "--mode", "acp"],
    acpOptions: {
      // pi sends the whole history before it answers session/load.
      loadReplayEndsAtResponse: () => true,
    },
    transformers: [subagentTransformer],
  });
  return {
    ...registration,
    connect: (request) => registration.connect(request.launch ? { ...request, launch: piLaunch(request.launch, settings()) } : request),
  };
}
