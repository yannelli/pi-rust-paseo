import path from "node:path";
import type { PaseoApi } from "./server/paseo";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pluginSettings } from "./shared/contracts";
import { stopCommandSessions } from "./server/extensions";
import { registerHandlers } from "./server/handlers";
import { stopLogins } from "./server/mcp";
import { applySettings, currentSettings, expandHome, piBinary } from "./server/pi";
import { piRustProvider } from "./server/provider";
import { releaseRuns, startWatcher } from "./server/runs";
import { toolsForAgent } from "./server/tools";

export default async function contribute(server: PluginServerContext) {
  let paseo: PaseoApi | null = null;
  const remember = (api: PaseoApi) => {
    paseo = api;
  };

  const settings = server.registerSettings(pluginSettings);
  const unsubscribe = settings.subscribe((state) => {
    if (state.status === "ready") applySettings(state.values);
  });
  const initial = await settings.read();
  if (initial.status === "ready") applySettings(initial.values);

  // The provider's command is fixed when the plugin starts; a new pi path applies after a reload.
  const configuredAgentDir = currentSettings().agentDir.trim();
  server.registerProvider(piRustProvider(piBinary() ?? "pi", configuredAgentDir ? path.resolve(expandHome(configuredAgentDir)) : null));

  registerHandlers(server, remember);

  server.addHook("agent.open.before", async ({ request }, context) => {
    remember(context.paseo);
    const tools = await toolsForAgent(request.provider);
    if (tools.length === 0) return;
    return { ...request, tools: [...request.tools, ...tools] };
  });

  const stopWatcher = startWatcher(() => paseo);

  return async () => {
    stopWatcher();
    stopCommandSessions();
    unsubscribe();
    stopLogins();
    await releaseRuns();
  };
}
