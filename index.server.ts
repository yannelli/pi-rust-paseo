import type { PaseoApi } from "./server/paseo";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { pluginSettings } from "./shared/contracts";
import { stopCommandSessions } from "./server/extensions";
import { registerHandlers } from "./server/handlers";
import { stopLogins } from "./server/mcp";
import { applySettings } from "./server/pi";
import { releaseRuns, startWatcher } from "./server/runs";
import { toolsForAgent } from "./server/tools";

export default function contribute(server: PluginServerContext) {
  let paseo: PaseoApi | null = null;
  const remember = (api: PaseoApi) => {
    paseo = api;
  };

  const settings = server.registerSettings(pluginSettings);
  const unsubscribe = settings.subscribe((state) => {
    if (state.status === "ready") applySettings(state.values);
  });
  void settings.read().then((state) => {
    if (state.status === "ready") applySettings(state.values);
  });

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
