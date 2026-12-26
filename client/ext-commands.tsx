// An extension's slash commands: each opens a menu built from its usage (or a text field), runs
// in a temporary pi session in the workspace, and asks its questions here.
import { useRpc, usePaseo } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import {
  extensionCommandAnswerRpc,
  extensionCommandStartRpc,
  extensionCommandStopRpc,
  extensionCommandsRpc,
  overviewRpc,
  type CommandStep,
  type ExtensionCommand,
  type ExtensionInfo,
} from "../shared/contracts";
import type { Usage } from "../shared/describe";
import { usageFromHint } from "../shared/infer";
import { CommandBuilder } from "./command-builder";
import { CommandDialogModal } from "./command-dialog";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, CodeBlock, Empty, ErrorBox, IconButton, Notice, Section, Spinner, Stack, Txt, shortPath, useUi } from "./ui";

export function Commands({ ext, cwd, usages }: { ext: ExtensionInfo; cwd: string; usages: Record<string, Usage | null> }) {
  const list = useRpcQuery(extensionCommandsRpc, { cwd: cwd || undefined, refresh: true }, { staleTime: 60_000, enabled: ext.enabled });
  const commands = (list.data?.commands ?? []).filter((command) => command.extension === ext.reference);
  const [open, setOpen] = useState<string | null>(null);
  if (!ext.enabled) return null;
  return (
    <Section
      title="Commands"
      description="Each runs in a temporary pi session in this workspace and asks its questions here. A command that starts an agent turn continues in a new pi agent."
      right={<IconButton icon="RefreshCw" label="Refresh the commands" onPress={() => void list.refetch()} />}
    >
      {list.isLoading ? <Spinner label="Asking pi for its commands" /> : null}
      {list.data?.error ? <ErrorBox error={list.data.error} /> : null}
      {list.data && commands.length === 0 && !list.data.error ? (
        <Card>
          <Empty icon="SquareSlash" title="No commands" body="This extension adds tools or behavior, not slash commands." />
        </Card>
      ) : null}
      {commands.length ? (
        <Card padded={false} style={{ gap: 0 }}>
          {commands.map((command, index) => (
            <CommandRow
              key={command.name}
              command={command}
              usage={usages[command.name] ?? usageFromHint(command.description)}
              cwd={cwd}
              first={index === 0}
              expanded={open === command.name}
              onToggle={() => setOpen(open === command.name ? null : command.name)}
            />
          ))}
        </Card>
      ) : null}
    </Section>
  );
}

function CommandRow({ command, usage, cwd, first, expanded, onToggle }: { command: ExtensionCommand; usage: Usage | null; cwd: string; first: boolean; expanded: boolean; onToggle: () => void }) {
  const { theme } = useUi();
  const [ranArgs, setRanArgs] = useState("");
  const [step, setStep] = useState<CommandStep | null>(null);
  const start = useRpcMutation(extensionCommandStartRpc, { toastErrors: false, onSuccess: setStep });
  const answer = useRpcMutation(extensionCommandAnswerRpc, { toastErrors: false, onSuccess: setStep });
  const stop = useRpc(extensionCommandStopRpc);
  const waiting = step?.status === "waiting" && !answer.error ? step : null;
  const result = step?.status === "done" ? step.result : null;
  const output = step?.status === "waiting" ? step.output : (result?.output ?? []);
  const busy = start.isPending || answer.isPending || Boolean(waiting);
  // A command still waiting on a dialog when the screen closes is stopped, with its pi.
  const session = useRef<string | null>(null);
  session.current = waiting?.session ?? null;
  useEffect(
    () => () => {
      if (session.current) void stop({ session: session.current }).catch(() => {});
    },
    [],
  );
  const run = (args: string) => {
    if (busy) return;
    setStep(null);
    answer.reset();
    setRanArgs(args);
    start.mutate({ cwd: cwd || undefined, command: command.name, args });
  };
  const subs = usage?.subcommands?.length ?? 0;
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderColor: theme.colors.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`/${command.name}`}
        onPress={onToggle}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, backgroundColor: hovered ? theme.colors.surface2 : "transparent" })}
      >
        <Txt size="sm" mono weight="600">
          {`/${command.name}`}
        </Txt>
        <Txt size="xs" tone="muted" numberOfLines={expanded ? undefined : 1} style={{ flex: 1 }}>
          {command.description}
        </Txt>
        {subs ? <Badge label={`${subs} subcommand${subs === 1 ? "" : "s"}`} /> : null}
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
      {expanded ? (
        <Stack gap={10} style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
          <CommandBuilder name={command.name} usage={usage} cwd={cwd || undefined} runLabel="Run" runIcon="Play" busy={busy} onRun={run} />
          {start.error ? <ErrorBox error={start.error} /> : null}
          {answer.error ? <ErrorBox error={answer.error} /> : null}
          {step ? (
            <Stack gap={8}>
              {output.map((notice, index) => (
                <Stack key={index} gap={4}>
                  {notice.level !== "info" ? <Badge label={notice.level} tone={notice.level === "error" ? "danger" : notice.level === "warning" ? "warning" : "muted"} /> : null}
                  <CodeBlock text={notice.text} maxHeight={360} />
                </Stack>
              ))}
              {result && !output.length ? (
                <Txt size="sm" tone="muted">
                  {`/${command.name} ran and printed nothing.`}
                </Txt>
              ) : null}
              {result?.agentInvoked ? <AgentTurn command={command.name} args={ranArgs} cwd={cwd} /> : null}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
      <CommandDialogModal
        command={command.name}
        dialog={waiting?.dialog ?? null}
        busy={answer.isPending}
        onAnswer={(dialog, value) => waiting && answer.mutate({ session: waiting.session, dialog, answer: value })}
      />
    </View>
  );
}

/** The `pi/<provider>/<model>` that Paseo needs to create a pi agent on pi's default model. */
function piAgentProvider(defaults: { provider: string | null; model: string | null } | undefined): string | null {
  if (!defaults?.model) return null;
  if (defaults.provider) return `pi/${defaults.provider}/${defaults.model}`;
  return defaults.model.includes("/") ? `pi/${defaults.model}` : null;
}

/** The plugin stopped the agent turn the command started; a new pi agent can run the command instead. */
function AgentTurn({ command, args, cwd }: { command: string; args: string; cwd: string }) {
  const paseo = usePaseo();
  const { navigation } = useUi();
  const overview = useRpcQuery(overviewRpc, { cwd: cwd || undefined }, { staleTime: 30_000 });
  const provider = piAgentProvider(overview.data?.defaults);
  const prompt = `/${command}${args.trim() ? ` ${args.trim()}` : ""}`;
  const create = useMutation({
    mutationFn: async () => (await paseo.agents.create({ cwd, config: { provider: provider! }, prompt })).id,
    onSuccess: (agentId) => navigation?.openAgent({ agentId }),
  });
  if (create.isSuccess && !navigation) {
    return <Notice tone="success" title="Created a pi agent">{`It runs ${prompt} in ${shortPath(cwd)}. Open it from that workspace's agents in Paseo.`}</Notice>;
  }
  const blocker = !cwd
    ? "Choose a workspace at the top of the screen to run it in a new pi agent."
    : overview.data && !provider
      ? "Set pi's default model on the Overview tab to run it in a new pi agent."
      : null;
  return (
    <Stack gap={8}>
      <Notice
        tone="warning"
        title="The command started an agent turn"
        action={blocker ? undefined : <Button small variant="primary" icon="Bot" label="Run in a new pi agent" busy={create.isPending} disabled={!provider} onPress={() => create.mutate()} />}
      >
        {`This temporary pi session has nobody to watch the turn, so it was stopped. ${blocker ?? `A new pi agent in ${shortPath(cwd)} runs ${prompt} as its first prompt.`}`}
      </Notice>
      {create.error ? <ErrorBox error={create.error} title="Could not create the agent" /> : null}
    </Stack>
  );
}
