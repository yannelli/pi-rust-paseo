// Screens that need an optional extension: a setup card when it is not installed, and a quiet
// notice with one tap to turn it on when it is off.
import { Icon } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { extensionsListRpc, extensionsRunRpc, type ExtensionInfo } from "../shared/contracts";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Button, Card, ErrorBox, Notice, Stack, Txt, tint, useUi } from "./ui";

const INVALIDATES = ["ext.list", "ext.search", "pi.overview", "wf.list", "router.state", "claude.state", "res.skills", "res.prompts", "res.context"] as const;

export type ExtensionState = "loading" | "on" | "off" | "missing";

/** The global state of an extension, from `pi extensions list`. */
export function useExtension(name: string): { loading: boolean; ext: ExtensionInfo | undefined; state: ExtensionState } {
  const list = useRpcQuery(extensionsListRpc, { scope: "global" }, { staleTime: 30_000 });
  const ext = list.data?.extensions.find((entry) => entry.name === name);
  const state: ExtensionState = list.isLoading ? "loading" : !ext ? "missing" : ext.enabled ? "on" : "off";
  return { loading: list.isLoading, ext, state };
}

/** Installs an extension from the marketplace, or turns an installed one on. */
function useSetUp(name: string, ext: ExtensionInfo | undefined) {
  const run = useRpcMutation(extensionsRunRpc, {
    invalidates: INVALIDATES,
    success: (result) => (result.ok ? `${name} is ${ext ? "on" : "installed"}. Running pi sessions need /reload.` : null),
  });
  const start = () => run.mutate(ext ? { action: "enable", target: ext.reference, scope: "global" } : { action: "install", target: `marketplace:${name}`, scope: "global" });
  const failed = run.data && !run.data.ok ? <ErrorBox title={`pi could not ${ext ? "turn on" : "install"} ${name}`} error={run.data.output} /> : null;
  return { start, busy: run.isPending, failed };
}

/** The whole tab for a feature whose extension is not installed: what it does and how to get it. */
export function ExtensionSetup({ name, icon, title, body }: { name: string; icon: string; title: string; body: string }) {
  const { theme, compact } = useUi();
  return (
    <Stack gap={12}>
      <Card style={{ alignItems: "center", paddingVertical: compact ? 28 : 40, paddingHorizontal: compact ? 16 : 24, gap: 12 }}>
        <View style={{ width: 48, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: tint(theme.colors.accent, 0.18) }}>
          <Icon name={icon} size={22} color={theme.colors.foreground} />
        </View>
        <Txt size="lg" weight="600" style={{ textAlign: "center" }}>
          {title}
        </Txt>
        <Txt size="sm" tone="muted" style={{ textAlign: "center", maxWidth: 520 }}>
          {body}
        </Txt>
        <View style={{ marginTop: 4 }}>
          <InstallButton name={name} primary />
        </View>
      </Card>
    </Stack>
  );
}

/** Installs the extension, or turns it on when it is installed and off, with pi's error below on failure. */
export function InstallButton({ name, primary }: { name: string; primary?: boolean }) {
  const { ext } = useExtension(name);
  const setUp = useSetUp(name, ext);
  return (
    <Stack gap={8} style={{ alignItems: "center" }}>
      <Button variant={primary ? "primary" : "secondary"} small={!primary} icon={ext ? "Power" : "Download"} label={ext ? `Turn on ${name}` : `Install ${name}`} busy={setUp.busy} onPress={setUp.start} />
      {setUp.failed}
    </Stack>
  );
}

/** A quiet notice for an extension that is off, or that a section can use but does not need. */
export function ExtensionOff({ name, children }: { name: string; children: string }) {
  const { ext, state } = useExtension(name);
  const setUp = useSetUp(name, ext);
  if (state === "loading" || state === "on") return null;
  return (
    <Stack gap={8}>
      <Notice
        tone="muted"
        title={state === "off" ? `${name} is off` : `${name} is not installed`}
        action={<Button small variant="secondary" icon={ext ? "Power" : "Download"} label={ext ? "Turn on" : "Install"} busy={setUp.busy} onPress={setUp.start} />}
      >
        {children}
      </Notice>
      {setUp.failed}
    </Stack>
  );
}
