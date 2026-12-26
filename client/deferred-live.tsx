// What pi sessions in this workspace keep out of the prompt right now, from the state files the
// deferred extension writes after each prompt (deferred 0.5.40 and newer).
import { useState } from "react";
import { View } from "react-native";
import { DEFERRED_KINDS, deferredLiveRpc, type LiveItem, type LiveSession } from "../shared/deferred";
import { KIND_LABELS } from "./deferred-parts";
import { poll, useRpcQuery } from "./queries";
import { Badge, Button, Card, Chips, Empty, ErrorBox, Row, Section, Stack, Txt, relativeTime, useUi, type Tone } from "./ui";

const FRESH_MS = 10 * 60_000;

function tokens(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1)}k` : String(count);
}

export function LiveView({ cwd }: { cwd: string }) {
  const live = useRpcQuery(deferredLiveRpc, { cwd: cwd || undefined }, { refetchInterval: poll(true, 3000) });
  const sessions = live.data?.sessions ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const session = sessions.find((entry) => entry.sessionId === chosen) ?? sessions[0];
  return (
    <Section title="Live" description="What pi sessions in this workspace keep out of the prompt, as of their last prompt. It refreshes every few seconds.">
      {live.error ? <ErrorBox error={live.error} /> : null}
      {live.data && !sessions.length ? (
        <Card>
          <Empty icon="Radio" title="No session state yet" body="deferred writes it after each prompt, from version 0.5.40. Start a pi session in this workspace, or update deferred." />
        </Card>
      ) : null}
      {sessions.length > 1 ? (
        <Chips
          options={sessions.slice(0, 8).map((entry) => ({ label: `${entry.sessionId.slice(0, 8)} · ${relativeTime(entry.updatedAt)}`, value: entry.sessionId }))}
          value={session?.sessionId}
          onChange={setChosen}
        />
      ) : null}
      {session ? <SessionState session={session} /> : null}
    </Section>
  );
}

function SessionState({ session }: { session: LiveSession }) {
  const { theme } = useUi();
  const fresh = Date.now() - session.updatedAt < FRESH_MS;
  const tagged: LiveItem[] = [...session.items, ...session.off.map((item) => ({ ...item, mode: "off" })), ...session.user.map((item) => ({ ...item, mode: "user" }))];
  const byKind = DEFERRED_KINDS.map((kind) => ({ kind, items: tagged.filter((item) => item.kind === kind) })).filter(({ items }) => items.length);
  return (
    <Card style={{ gap: 12 }}>
      <Row gap={6} wrap>
        <Txt size="sm" weight="600" mono>
          {session.sessionId.slice(0, 8)}
        </Txt>
        <Badge label={fresh ? `updated ${relativeTime(session.updatedAt)}` : `idle since ${relativeTime(session.updatedAt)}`} tone={fresh ? "success" : "muted"} />
        {session.auto ? <Badge label="auto deferred tools" tone="accent" /> : null}
        {session.repo ? <Badge label={session.repo} icon="GitBranch" /> : null}
      </Row>
      {!session.prompted ? (
        <Txt size="sm" tone="muted">
          The session has not sent a prompt yet, so nothing is deferred.
        </Txt>
      ) : (
        <>
          <Row gap={8} wrap>
            <Stat label="Tokens kept out" value={`~${tokens(session.tokensKeptOut)}`} />
            <Stat label="Searchable" value={String(session.items.length)} />
            <Stat label="Off" value={String(session.off.length)} />
            <Stat label="Loaded" value={String(session.loaded.length)} />
          </Row>
          {byKind.map(({ kind, items }) => (
            <Stack key={kind} gap={6} style={{ borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 10 }}>
              <Txt size="sm" weight="600">
                {KIND_LABELS[kind]}
              </Txt>
              <ItemList items={items} />
            </Stack>
          ))}
          {session.loaded.length ? (
            <Stack gap={6} style={{ borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 10 }}>
              <Txt size="sm" weight="600">
                Loaded by the model
              </Txt>
              <Row gap={4} wrap>
                {session.loaded.map((name) => (
                  <Badge key={name} label={name} tone="success" />
                ))}
              </Row>
            </Stack>
          ) : null}
        </>
      )}
      {session.warnings.map((warning) => (
        <Txt key={warning} size="xs" tone="warning">
          {`• ${warning}`}
        </Txt>
      ))}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { theme } = useUi();
  return (
    <Stack gap={0} style={{ flexGrow: 1, flexBasis: 120, minWidth: 110, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border }}>
      <Txt size="lg" weight="600">
        {value}
      </Txt>
      <Txt size="xs" tone="muted" numberOfLines={1}>
        {label}
      </Txt>
    </Stack>
  );
}

const SHOWN = 24;

const MODE_TONE: Record<string, Tone> = { off: "danger", deferred: "warning", names: "accent", user: "accent" };

function ItemList({ items }: { items: LiveItem[] }) {
  const [all, setAll] = useState(false);
  const sorted = [...items].sort((a, b) => b.tokens - a.tokens);
  return (
    <View style={{ gap: 4 }}>
      {(all ? sorted : sorted.slice(0, SHOWN)).map((item) => (
        <Row key={`${item.kind}:${item.name}`} gap={8}>
          <Txt size="xs" mono numberOfLines={1} style={{ flex: 1 }}>
            {item.name}
          </Txt>
          <Badge label={item.mode ?? "names"} tone={MODE_TONE[item.mode ?? "names"] ?? "muted"} />
          <Txt size="xs" tone="muted" style={{ width: 48, textAlign: "right" }}>
            {`~${tokens(item.tokens)}`}
          </Txt>
        </Row>
      ))}
      {sorted.length > SHOWN ? (
        <Row>
          <Button small variant="ghost" label={all ? "Show fewer" : `Show all ${sorted.length}`} onPress={() => setAll(!all)} />
        </Row>
      ) : null}
    </View>
  );
}
