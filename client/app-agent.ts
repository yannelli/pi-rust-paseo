// Paseo hides agents of workspaces without a project from the plugin's server, but not from the
// app. The app reads such an agent itself and sends it with the status requests.
import { useAgent, usePaseo, useWorkspace } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import type { AppAgent } from "../shared/status";

export interface AppAgentState {
  /** Set only for an agent that the plugin's server cannot see. */
  agent: AppAgent | undefined;
  /** The agent is hidden from the server and not read yet. */
  loading: boolean;
}

export function useAppAgent(agentId: string): AppAgentState {
  const paseo = usePaseo();
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);
  const projectless = useWorkspace(workspaceId ?? "", (workspace) => workspace.projectId === null) === true;
  const query = useQuery<AppAgent | null, Error>({
    queryKey: ["paseo.agent", agentId],
    queryFn: async () => {
      const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
      if (!agent?.workspaceId) return null;
      return { id: agent.id, workspaceId: agent.workspaceId, provider: agent.provider, cwd: agent.cwd, sessionId: agent.persistence?.sessionId ?? null };
    },
    enabled: projectless,
    // A new agent has no session id until pi started.
    refetchInterval: ({ state }) => (state.data?.sessionId ? 30_000 : 3000),
  });
  return { agent: projectless ? (query.data ?? undefined) : undefined, loading: projectless && query.isLoading };
}
