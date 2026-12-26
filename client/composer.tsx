import { useAgent, useComposer, usePaseo, type PluginComposerItemProps } from "@getpaseo/plugin/client";
import { Action, Icon, Toggle, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import { defaultsWriteRpc, extensionCommandsRpc, fastModeReadRpc, fastModeSupportRpc, settingsReadRpc } from "../shared/contracts";
import { extensionDescribeRpc } from "../shared/describe";
import { usageFromHint } from "../shared/infer";
import { extensionName, matchCommands, sessionCommands, type SessionCommand } from "../shared/slash";
import { CommandBuilder } from "./command-builder";
import { isPiProvider } from "../shared/status";
import { piRustIcon } from "./brand";
import { openManager, openPluginSettings } from "./host";
import { useRpcMutation, useRpcQuery } from "./queries";
import { errorMessage, Field, IconButton, Row, Stack, Txt, useUi } from "./ui";

function usePiDraft() {
  const composer = useComposer();
  return composer.context !== "agent" && isPiProvider(composer.agent.provider) ? composer : null;
}

export function DraftSettings({ theme, layout }: PluginComposerItemProps) {
  const draft = usePiDraft();
  if (!draft) return null;
  // Focusing the draft dismisses Paseo's Agent settings sheet before navigation.
  const open = async () => {
    await draft.focus();
    openPluginSettings();
  };
  if (layout.compact) return <Action title="Pi Rust settings" icon={{ svg: piRustIcon }} onPress={open} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Pi Rust settings"
      onPress={openPluginSettings}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 6,
        minHeight: 30,
        borderRadius: 6,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon icon={{ svg: piRustIcon }} size={16} />
      <Text style={{ fontSize: theme.fontSize?.base ?? 14, color: theme.colors.foregroundMuted }}>Pi Rust</Text>
    </Pressable>
  );
}

// An empty target asks about Pi's global default. A missing selection must not use it.
function useFastMode(target: { model?: string } | null) {
  const support = useRpcQuery(fastModeSupportRpc, target ?? {}, { enabled: !!target, retry: false, gcTime: 0 });
  const available = !!target && support.isSuccess && support.data.available;
  const current = useRpcQuery(fastModeReadRpc, {}, { enabled: available, retry: false });
  return { available, current };
}

export function useFastDefault(target: { model?: string } | null) {
  const { available, current } = useFastMode(target);
  const save = useRpcMutation(defaultsWriteRpc, {
    invalidates: [fastModeReadRpc.name, settingsReadRpc.name],
    success: "Saved fast mode for new Pi sessions",
  });
  return { available, current, save };
}

export function DraftFastMode() {
  const model = usePiDraft()?.agent.model;
  const { available, current, save } = useFastDefault(model ? { model } : null);
  if (!available) return null;
  if (current.error) return <Action title="Retry loading fast mode" icon="RefreshCw" onPress={() => void current.refetch()} />;
  return (
    <Toggle
      title="Fast by default"
      icon="Zap"
      value={current.data?.fastMode ?? false}
      disabled={!current.data || save.isPending}
      onValueChange={({ value }) => save.mutate({ fastMode: value })}
    />
  );
}

const shortcuts = [
  { command: "context", icon: "ChartPie", label: "Context" },
  { command: "usage", icon: "Gauge", label: "Usage" },
  { command: "reload", icon: "RefreshCw", label: "Reload" },
] as const;

export function QuickAction({ icon, label, onPress, busy, disabled, accessibilityLabel }: {
  icon?: string;
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const { compact, theme } = useUi();
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        flexGrow: 1,
        flexBasis: icon ? 88 : 72,
        minHeight: compact ? 44 : 34,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: pressed || hovered ? c.border : c.surface2,
        opacity: disabled && !busy ? 0.5 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={c.foreground} /> : icon ? <Icon name={icon} size={15} color={c.foregroundMuted} /> : null}
      <Text style={{ fontSize: theme.fontSize?.sm ?? 12, color: c.foreground, fontWeight: "600", flexShrink: 1 }}>{label}</Text>
    </Pressable>
  );
}

export function SessionControls({ agentId, cwd, close }: { agentId: string; cwd: string; close: () => void }) {
  const agent = usePaseo().agents.ref(agentId);
  const cache = useQueryClient();
  const toast = useToast();
  const { theme } = useUi();
  const [extensions, setExtensions] = useState(false);
  const commands = useQuery({
    queryKey: ["pi.commands", agentId],
    queryFn: async () => {
      const result = await agent.commands();
      if (result.error) throw new Error(result.error);
      return sessionCommands(result.commands);
    },
    retry: false,
    gcTime: 0,
  });
  const model = useAgent(agentId, (agent) => agent.model);
  const names = new Set(commands.data?.map(({ name }) => name));
  const { available: fast, current: defaults } = useFastMode(model && names.has("fast") ? { model } : null);
  const send = useMutation({
    mutationFn: (command: string) => agent.send(`/${command}`, { activeTurnBehavior: "queue" }),
    onSuccess: (_, command) => {
      if (command === "reload" || /^extensions (enable|disable)\b/.test(command)) {
        void cache.invalidateQueries({ queryKey: [extensionCommandsRpc.name] });
      }
      if (command.startsWith("fast ")) {
        void cache.invalidateQueries({ queryKey: [fastModeReadRpc.name] });
        void cache.invalidateQueries({ queryKey: [settingsReadRpc.name] });
      }
      close();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const available = shortcuts.filter(({ command }) => names.has(command));
  const action = (command: string) => ({
    disabled: send.isPending,
    busy: send.isPending && send.variables === command,
    onPress: () => send.mutate(command),
  });
  const manage = () => {
    close();
    openManager({ tab: "extensions", cwd });
  };
  if (extensions && commands.isSuccess) {
    return (
      <ExtensionControls
        cwd={cwd}
        commands={commands.data}
        action={action}
        manage={manage}
        back={() => setExtensions(false)}
        refresh={() => void commands.refetch()}
      />
    );
  }
  return (
    <Stack gap={10}>
      {fast ? (
        <Stack gap={4}>
          <Row gap={8} wrap>
            <Row style={{ flexGrow: 1 }}>
              <Icon name="Zap" size={16} color={theme.colors.foregroundMuted} />
              <Txt weight="600">Fast mode</Txt>
            </Row>
            <Row gap={6}>
              <QuickAction label="Turn off" accessibilityLabel="Turn fast mode off" {...action("fast off")} />
              <QuickAction label="Turn on" accessibilityLabel="Turn fast mode on" {...action("fast on")} />
            </Row>
          </Row>
          <Txt tone="muted" size="sm">
            Applies here and to new sessions.{defaults.data ? ` Default: ${defaults.data.fastMode ? "On" : "Off"}.` : ""}
          </Txt>
        </Stack>
      ) : null}
      {commands.error ? (
        <Row>
          <QuickAction icon="RefreshCw" label="Retry loading Pi commands" onPress={() => void commands.refetch()} />
        </Row>
      ) : null}
      {commands.isLoading ? <Txt tone="muted" size="sm">Loading Pi commands…</Txt> : null}
      {available.length ? (
        <Row gap={6} wrap>
          {available.map(({ command, icon, label }) => <QuickAction key={command} label={label} icon={icon} {...action(command)} />)}
        </Row>
      ) : null}
      <Row>
        <QuickAction icon="Puzzle" label="Extensions" disabled={commands.isLoading} onPress={commands.isSuccess ? () => setExtensions(true) : manage} />
      </Row>
    </Stack>
  );
}

function ExtensionControls({ cwd, commands, action, manage, back, refresh }: {
  cwd: string;
  commands: SessionCommand[];
  action: (command: string) => { disabled: boolean; busy: boolean; onPress: () => void };
  manage: () => void;
  back: () => void;
  refresh: () => void;
}) {
  const { theme, compact } = useUi();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const sources = useRpcQuery(extensionCommandsRpc, { cwd, refresh: true }, { staleTime: 60_000, retry: false });
  const references = new Map((sources.data?.commands ?? []).map((command) => [command.name, command.extension]));
  const hasExtensions = commands.some(({ name }) => name === "extensions");
  const other = commands.filter(({ name }) => !shortcuts.some(({ command }) => command === name));
  const matches = matchCommands(other, sources.data?.commands ?? [], filter);
  const c = theme.colors;
  return (
    <Stack gap={10}>
      <Row>
        <IconButton label="Back to Pi Rust" icon="ArrowLeft" onPress={back} />
        <Txt weight="600" style={{ flex: 1 }}>Extensions</Txt>
        <IconButton label="Refresh session commands" icon="RefreshCw" onPress={() => { refresh(); void sources.refetch(); }} />
      </Row>
      <Row gap={6} wrap>
        {hasExtensions ? <QuickAction label="Status" icon="Activity" {...action("extensions status")} /> : null}
        {hasExtensions ? <QuickAction label="List" icon="List" {...action("extensions list")} /> : null}
        <QuickAction label="Manage" icon="Settings2" onPress={manage} />
      </Row>
      <Field label="Session commands" placeholder="Find a command" value={filter} onChangeText={setFilter} />
      {!matches.length ? <Txt size="sm" tone="muted">{filter ? "No matching commands." : "No other commands available."}</Txt> : null}
      {matches.map(({ name, description, argumentHint, extension }) => {
        const expanded = name === selected;
        return (
          <Stack key={name} gap={8} style={{ borderBottomWidth: 1, borderColor: c.border, paddingBottom: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`/${name}`}
              accessibilityState={{ expanded }}
              onPress={() => setSelected(expanded ? "" : name)}
              style={{ flexDirection: "row", gap: 8, alignItems: "center", minHeight: compact ? 44 : 34 }}
            >
              <Stack style={{ flex: 1 }} gap={2}>
                <Row>
                  <Txt size="sm" weight="600" style={{ flexShrink: 1 }}>{`/${name}`}</Txt>
                  {extension ? <Txt size="xs" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{extension}</Txt> : null}
                </Row>
                {description ? <Txt size="sm" tone="muted" numberOfLines={expanded ? undefined : 2}>{description}</Txt> : null}
              </Stack>
              <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={15} color={c.foregroundMuted} />
            </Pressable>
            {expanded ? (
              <ChatCommand
                name={name}
                argumentHint={argumentHint}
                hint={argumentHint || description}
                reference={references.get(name) ?? null}
                cwd={cwd}
                busy={action(name).disabled}
                onRun={(args) => action(args ? `${name} ${args}` : name).onPress()}
              />
            ) : null}
          </Stack>
        );
      })}
    </Stack>
  );
}

/** The menu of one session command, from its extension's description or its argument hint. */
function ChatCommand({ name, argumentHint, hint, reference, cwd, busy, onRun }: { name: string; argumentHint: string; hint: string; reference: string | null; cwd: string; busy: boolean; onRun: (args: string) => void }) {
  const native = Boolean(reference?.startsWith("native:"));
  const described = useRpcQuery(
    extensionDescribeRpc,
    { reference: reference ?? "none", source: "", name: extensionName(reference ?? "none").replace(/[^a-z0-9._-]/gi, "-") || "none", cwd },
    { staleTime: 60_000, enabled: native, retry: false },
  );
  if (native && described.isLoading) return <Txt size="sm" tone="muted">Loading the command menu…</Txt>;
  const usage = described.data?.commands.find((command) => command.name === name)?.usage ?? usageFromHint(hint);
  return <CommandBuilder name={name} usage={usage} placeholder={argumentHint || "Command arguments"} cwd={cwd} runLabel="Run in chat" runIcon="Send" busy={busy} onRun={onRun} />;
}
