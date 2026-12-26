// One extension: its switch, description, docs, settings forms and command menus from its
// description (or inferred), what it adds, raw config files, and, for `deferred`, its manager.
import type { RpcOutput } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  extensionConfigReadRpc,
  extensionConfigWriteRpc,
  extensionDocsUrl,
  extensionsInfoRpc,
  extensionsRunRpc,
  type ExtensionInfo,
} from "../shared/contracts";
import { extensionDescribeRpc, type Usage } from "../shared/describe";
import { DeferredManager } from "./deferred";
import { Commands } from "./ext-commands";
import { ExtensionSettings } from "./ext-settings";
import type { ManagerTab } from "./host";

/** Extensions with a tab of their own. */
const MANAGED_BY_TAB: Record<string, { tab: ManagerTab; label: string; icon: string; title: string; body: string }> = {
  "claude-marketplace": {
    tab: "plugins",
    label: "Claude plugins",
    icon: "Store",
    title: "Manage marketplaces and plugins",
    body: "The Claude plugins tab adds marketplaces, installs plugins, and turns them on and off.",
  },
  "subscription-router": {
    tab: "subscriptions",
    label: "Subscriptions",
    icon: "Gauge",
    title: "Manage accounts and policies",
    body: "The Subscriptions tab adds and removes accounts, shows their usage, and sets how requests pick an account, fall back, and use resets.",
  },
  "context-include": {
    tab: "context",
    label: "Context",
    icon: "ScrollText",
    title: "See what it includes",
    body: "The Context tab lists the @path lines of each context file and whether their files exist.",
  },
};
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, IconButton, Notice, Row, Section, Spinner, Stack, Switch, Txt, shortPath, tint, useUi } from "./ui";

export function ExtensionDetail({
  ext,
  cwd,
  busy,
  onToggle,
  onBack,
  onNavigate,
}: {
  ext: ExtensionInfo;
  cwd: string;
  busy: boolean;
  onToggle: () => void;
  onBack: () => void;
  onNavigate?: (tab: ManagerTab) => void;
}) {
  const manager = MANAGED_BY_TAB[ext.name];
  const { theme, compact } = useUi();
  const marketplace = ext.source.startsWith("marketplace:") ? ext.source.slice("marketplace:".length) : null;
  const info = useRpcQuery(extensionsInfoRpc, { name: marketplace ?? ext.name }, { enabled: Boolean(marketplace), staleTime: 300_000 });
  const ref = { reference: ext.reference, source: ext.source, name: marketplace ?? ext.name, cwd: cwd || undefined };
  const described = useRpcQuery(extensionDescribeRpc, ref, { staleTime: 60_000 });
  const usages: Record<string, Usage | null> = Object.fromEntries((described.data?.commands ?? []).map((command) => [command.name, command.usage]));
  const hasManager = ext.name === "deferred" || Boolean(manager);
  return (
    <Stack gap={24}>
      <Stack gap={12}>
        <Row gap={10} wrap>
          <IconButton icon="ArrowLeft" label="Back to extensions" onPress={onBack} />
          <View style={{ width: 36, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: tint(theme.colors.accent, 0.22) }}>
            <Icon name={ext.name === "deferred" ? "Layers" : ext.builtin ? "Box" : "Puzzle"} size={18} color={theme.colors.foreground} />
          </View>
          <Stack gap={0} style={{ flex: 1, minWidth: 160 }}>
            <Row gap={8} wrap>
              <Txt size="xl" weight="700">
                {ext.name}
              </Txt>
              {ext.builtin ? <Badge label="built-in" /> : null}
              {info.data?.fields.Installed ? <Badge label={info.data.fields.Installed} /> : null}
            </Row>
            <Txt size="xs" tone="muted" mono numberOfLines={1}>
              {ext.reference}
            </Txt>
          </Stack>
          <Row gap={10}>
            {marketplace ? <Button small variant="outline" icon="BookOpen" label="Docs" onPress={() => void openExternalUrl(extensionDocsUrl(marketplace))} /> : null}
            <Txt size="sm" tone="muted">
              {ext.enabled ? "On" : "Off"}
            </Txt>
            <Switch value={ext.enabled} busy={busy} label={`${ext.enabled ? "Disable" : "Enable"} ${ext.name}`} onChange={onToggle} />
          </Row>
        </Row>
        {info.data?.description ? (
          <Txt size="sm" tone="muted" style={{ maxWidth: compact ? undefined : 760 }}>
            {info.data.description}
          </Txt>
        ) : null}
        {!ext.enabled ? <Notice tone="muted">This extension is off, so pi does not load it and its commands do not run.</Notice> : null}
      </Stack>
      {ext.name === "deferred" ? <DeferredManager cwd={cwd} /> : null}
      {manager && onNavigate ? (
        <Notice tone="muted" title={manager.title} action={<Button small variant="primary" icon={manager.icon} label={`Open ${manager.label}`} onPress={() => onNavigate(manager.tab)} />}>
          {manager.body}
        </Notice>
      ) : null}
      {described.data?.note && !ext.builtin ? <InferredNotice note={described.data.note} source={marketplace ? ext.source : null} cwd={cwd} onUpdated={() => void described.refetch()} /> : null}
      {described.error ? <ErrorBox error={described.error} title="Could not read what the extension offers" /> : null}
      {described.data ? <ExtensionSettings ext={ref} described={described.data} collapsed={hasManager} /> : null}
      <Commands ext={ext} cwd={cwd} usages={usages} />
      {described.data ? <Adds described={described.data} /> : null}
      {described.error || (described.data && !described.data.settings.length) ? <ConfigFiles name={marketplace ?? ext.name} cwd={cwd} /> : null}
    </Stack>
  );
}

type Described = RpcOutput<typeof extensionDescribeRpc>;

/** Why the forms are inferred, with an update for marketplace extensions. */
function InferredNotice({ note, source, cwd, onUpdated }: { note: string; source: string | null; cwd: string; onUpdated: () => void }) {
  const update = useRpcMutation(extensionsRunRpc, {
    invalidates: ["ext.describe", "ext.list", "ext.info"],
    success: (result) => (result.ok ? "Updated. Running pi sessions use it after /reload." : null),
    onSuccess: onUpdated,
  });
  const old = /does not describe/.test(note);
  return (
    <Stack gap={6}>
      <Notice
        tone="muted"
        title={old ? "Settings and menus are inferred" : undefined}
        action={old && source ? <Button small variant="outline" icon="Download" label="Update" busy={update.isPending} onPress={() => update.mutate({ action: "update", target: source, scope: "global", cwd: cwd || undefined })} /> : undefined}
      >
        {note}
      </Notice>
      {update.data && !update.data.ok ? <ErrorBox error={update.data.output || "The update failed."} /> : null}
    </Stack>
  );
}

/** The tools, flags, and shortcuts the extension adds. */
function Adds({ described }: { described: Described }) {
  const { theme } = useUi();
  const rows = [
    ...described.tools.map((tool) => ({ key: `t:${tool.name}`, kind: "tool", name: tool.name, help: tool.description })),
    ...described.flags.map((flag) => ({ key: `f:${flag.name}`, kind: "flag", name: `--${flag.name}`, help: flag.description ?? "" })),
    ...described.shortcuts.map((shortcut) => ({ key: `s:${shortcut.shortcut}`, kind: "shortcut", name: shortcut.shortcut, help: shortcut.description ?? "" })),
  ];
  if (!rows.length) return null;
  return (
    <Section title="Adds" description="Tools the model can call, pi flags, and keyboard shortcuts in pi's TUI.">
      <Card padded={false} style={{ gap: 0 }}>
        {rows.map((row, index) => (
          <Row key={row.key} gap={10} align="flex-start" style={{ padding: 12, borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border }}>
            <Badge label={row.kind} />
            <Stack gap={2} style={{ flex: 1 }}>
              <Txt size="sm" mono weight="600">
                {row.name}
              </Txt>
              {row.help ? (
                <Txt size="xs" tone="muted" numberOfLines={3}>
                  {row.help}
                </Txt>
              ) : null}
            </Stack>
          </Row>
        ))}
      </Card>
    </Section>
  );
}

export function ConfigFiles({ name, cwd }: { name: string; cwd: string }) {
  const read = useRpcQuery(extensionConfigReadRpc, { name, cwd: cwd || undefined }, { staleTime: 10_000 });
  const files = read.data?.files ?? [];
  return (
    <Section title="Config files" description={`ext/${name}.json in pi's agent directory, and in this workspace's .pi folder. Not every extension reads one; see its docs.`}>
      {read.isLoading ? <Spinner /> : null}
      {read.error ? <ErrorBox error={read.error} /> : null}
      {files.map((file) => (
        <ConfigFile key={file.path} name={name} cwd={cwd} file={file} />
      ))}
    </Section>
  );
}

function ConfigFile({ name, cwd, file }: { name: string; cwd: string; file: { scope: "global" | "project"; path: string; exists: boolean; text: string } }) {
  const [open, setOpen] = useState(file.exists);
  const [text, setText] = useState(file.text);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(file.text), [file.text]);
  const write = useRpcMutation(extensionConfigWriteRpc, { invalidates: ["ext.config.read"], success: (result) => `Saved ${shortPath(result.path)}` });
  const validate = (value: string) => {
    try {
      const parsed = JSON.parse(value) as unknown;
      setError(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? null : "The config must be a JSON object.");
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <Card style={{ gap: 10 }}>
      <Row justify="space-between" gap={8}>
        <Stack gap={0} style={{ flex: 1 }}>
          <Row gap={6}>
            <Txt size="sm" weight="600">
              {file.scope === "global" ? "Global" : "This workspace"}
            </Txt>
            <Badge label={file.exists ? "exists" : "no file"} tone={file.exists ? "success" : "muted"} />
          </Row>
          <Txt size="xs" tone="muted" mono numberOfLines={1}>
            {file.path}
          </Txt>
        </Stack>
        <Button small variant="outline" label={open ? "Close" : file.exists ? "Edit" : "Create"} onPress={() => setOpen(!open)} />
      </Row>
      {open ? (
        <Stack gap={8}>
          <Field
            value={text}
            onChangeText={(value) => {
              setText(value);
              validate(value);
            }}
            multiline
            mono
            minHeight={160}
            error={error}
          />
          {write.error ? <ErrorBox error={write.error} /> : null}
          <Row justify="flex-end">
            <Button label="Revert" variant="ghost" disabled={text === file.text} onPress={() => setText(file.text)} />
            <Button label="Save" variant="primary" disabled={Boolean(error) || (file.exists && text === file.text)} busy={write.isPending} onPress={() => write.mutate({ name, scope: file.scope, cwd: cwd || undefined, text })} />
          </Row>
        </Stack>
      ) : null}
    </Card>
  );
}
