// The `deferred` extension: what sessions keep out of the prompt now, its options and
// `/deferred status`, a check of which rule decides a name, its rules, and new rules.
import type { RpcOutput } from "@getpaseo/plugin";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { catalogRpc, extensionCommandRunRpc } from "../shared/contracts";
import { DEFERRED_KINDS, MODE_HELP, decide, deferredConfigRpc, deferredOptionsRpc, deferredSetRpc, type DeferredKind, type DeferredMode, type Rule } from "../shared/deferred";
import { LiveView } from "./deferred-live";
import { KIND_HINTS, KIND_LABELS, KIND_SINGULAR, MODE_TONES, ModeSwitch, scopeLabel } from "./deferred-parts";
import { INVALIDATES, Rules } from "./deferred-rules";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, Chips, CodeBlock, ErrorBox, Field, IconButton, Notice, Row, Section, Spinner, Stack, TabBar, Txt, useUi } from "./ui";

type Scope = Rule["scope"];
type Part = "rules" | "live" | "check";

export function DeferredManager({ cwd }: { cwd: string }) {
  const { compact } = useUi();
  const config = useRpcQuery(deferredConfigRpc, { cwd: cwd || undefined }, { staleTime: 10_000 });
  const [view, setView] = useState<Part>("rules");
  const data = config.data;
  // On a phone one part shows at a time; on a wide screen all of them, in order.
  const show = (part: Part) => !compact || view === part;
  return (
    <Stack gap={20}>
      {config.isLoading ? <Spinner label="Reading the deferred rules" /> : null}
      {config.error ? <ErrorBox error={config.error} /> : null}
      {data ? (
        <>
          <Overview data={data} cwd={cwd} />
          {compact ? (
            <TabBar
              tabs={[
                { id: "rules", label: "Rules", badge: data.rules.length || undefined },
                { id: "live", label: "Live" },
                { id: "check", label: "Check" },
              ]}
              value={view}
              onChange={setView}
            />
          ) : null}
          {show("check") ? <CheckName rules={data.rules} /> : null}
          {show("rules") ? (
            <>
              <Rules data={data} cwd={cwd} />
              <AddRule data={data} cwd={cwd} />
            </>
          ) : null}
          {show("live") ? <LiveView cwd={cwd} /> : null}
        </>
      ) : null}
    </Stack>
  );
}

type Config = RpcOutput<typeof deferredConfigRpc>;

function Overview({ data, cwd }: { data: Config; cwd: string }) {
  const [auto, setAuto] = useState(data.auto === false ? "" : String(data.auto));
  const [maxResults, setMaxResults] = useState(String(data.maxResults));
  const [status, setStatus] = useState<string | null>(null);
  const save = useRpcMutation(deferredOptionsRpc, { invalidates: INVALIDATES, success: "Saved. Running pi sessions apply it on /deferred reload." });
  const run = useRpcMutation(extensionCommandRunRpc, {
    onSuccess: (result) => setStatus(result.output.map((notice) => notice.text).join("\n\n") || "No output."),
  });
  const counts = DEFERRED_KINDS.map((kind) => ({ kind, count: data.rules.filter((rule) => rule.kind === kind).length }));
  const autoNumber = auto.trim() === "" ? false : Number(auto);
  const autoInvalid = autoNumber !== false && (!Number.isFinite(autoNumber) || autoNumber < 0 || autoNumber > 100);
  const maxNumber = Number(maxResults);
  const maxInvalid = !Number.isInteger(maxNumber) || maxNumber < 1 || maxNumber > 50;
  const dirty = (autoNumber === false ? data.auto !== false : autoNumber !== data.auto) || maxNumber !== data.maxResults;
  return (
    <Card style={{ gap: 12 }}>
      <Row justify="space-between" wrap gap={8}>
        <Stack gap={2} style={{ flexShrink: 1 }}>
          <Txt weight="600">Deferred loading</Txt>
          <Txt size="sm" tone="muted">
            Keeps tools, skills, context files, and prompt sections out of the system prompt until the model loads them with deferred_search.
          </Txt>
        </Stack>
        <Button small variant="outline" icon="Activity" label="/deferred status" busy={run.isPending} onPress={() => run.mutate({ cwd: cwd || undefined, command: "deferred", args: "status" })} />
      </Row>
      <Row gap={6} wrap>
        {counts.map(({ kind, count }) => (
          <Badge key={kind} label={`${count} ${KIND_SINGULAR[kind]} rule${count === 1 ? "" : "s"}`} />
        ))}
        {data.repo ? <Badge label={`repo ${data.repo}`} icon="GitBranch" /> : null}
        {cwd ? <Badge label={data.trusted ? "workspace trusted" : "workspace not trusted"} tone={data.trusted ? "success" : "warning"} /> : null}
      </Row>
      {data.warnings.map((warning) => (
        <Txt key={warning} size="xs" tone="warning">
          {`• ${warning}`}
        </Txt>
      ))}
      <Row gap={10} wrap align="flex-end">
        <View style={{ width: 150 }}>
          <Field label="auto (% of context)" value={auto} onChangeText={setAuto} placeholder="off" error={autoInvalid ? "0 to 100, or empty for off" : null} />
        </View>
        <View style={{ width: 150 }}>
          <Field label="maxResults" value={maxResults} onChangeText={setMaxResults} error={maxInvalid ? "1 to 50" : null} />
        </View>
        <Button
          label="Save options"
          variant="primary"
          disabled={!dirty || autoInvalid || maxInvalid}
          busy={save.isPending}
          onPress={() => save.mutate({ auto: autoNumber === false || autoNumber === 0 ? false : autoNumber, maxResults: maxNumber })}
        />
      </Row>
      <Txt size="xs" tone="muted">
        Tools no rule matches become names when their schemas take more than auto percent of the context of the model. Options save to the global settings.
      </Txt>
      {status !== null ? (
        <Stack gap={6}>
          <Row justify="space-between">
            <Txt size="sm" weight="600">
              /deferred status
            </Txt>
            <IconButton icon="X" label="Hide the status" onPress={() => setStatus(null)} />
          </Row>
          <CodeBlock text={status} maxHeight={320} />
        </Stack>
      ) : null}
    </Card>
  );
}

function CheckName({ rules }: { rules: Rule[] }) {
  const [kind, setKind] = useState<DeferredKind>("tools");
  const [name, setName] = useState("");
  const rule = name.trim() ? decide(rules, kind, name.trim()) : null;
  const mode: DeferredMode = rule?.mode ?? "on";
  return (
    <Section title="Check a name" description="Which rule decides a tool, skill, context file, or section; the last matching rule wins.">
      <Card style={{ gap: 10 }}>
        <Chips options={DEFERRED_KINDS.map((k) => ({ label: KIND_LABELS[k], value: k }))} value={kind} onChange={setKind} />
        <Field value={name} onChangeText={setName} placeholder={kind === "context" ? "/path/to/AGENTS.md" : kind === "tools" ? "mcp__github__create_issue" : "a name"} mono />
        {name.trim() ? (
          <Row gap={8} wrap>
            <Badge label={mode} tone={MODE_TONES[mode]} />
            <Txt size="sm">{rule ? `rule ${rule.pattern} (${scopeLabel(rule)}${rule.origin === "file" ? ", deferred.json" : ""})` : "No rule matches: pi loads it as usual."}</Txt>
            {!rule && kind === "tools" ? (
              <Txt size="xs" tone="muted">
                An extension or MCP tool can still become names through auto.
              </Txt>
            ) : null}
          </Row>
        ) : null}
      </Card>
    </Section>
  );
}

function AddRule({ data, cwd }: { data: Config; cwd: string }) {
  const catalog = useRpcQuery(catalogRpc, { cwd: cwd || undefined }, { staleTime: 120_000 });
  const [kind, setKind] = useState<DeferredKind>("tools");
  const [pattern, setPattern] = useState("");
  const [mode, setMode] = useState<DeferredMode>("names");
  const [scope, setScope] = useState<Scope>("global");
  const add = useRpcMutation(deferredSetRpc, {
    invalidates: INVALIDATES,
    success: (result) => `Saved to ${result.path}`,
    onSuccess: () => setPattern(""),
  });
  const suggestions = useMemo(() => {
    const words = pattern.trim().toLowerCase();
    const all =
      kind === "skills"
        ? (catalog.data?.skills ?? [])
        : kind === "tools"
          ? ["mcp__*", ...(catalog.data?.mcpServers ?? []).map((server) => `mcp__${server.replace(/[^A-Za-z0-9_]/g, "_")}__*`), ...(catalog.data?.tools ?? [])]
          : kind === "context"
            ? ["AGENTS.md", "CLAUDE.md"]
            : ["mcp_servers"];
    return all.filter((item) => !words || item.toLowerCase().includes(words)).slice(0, 10);
  }, [catalog.data, kind, pattern]);
  const scopes: { label: string; value: Scope }[] = [{ label: "Global", value: "global" }];
  if (cwd) scopes.push({ label: "This workspace", value: "project" });
  if (data.repo) scopes.push({ label: `Repo ${data.repo}`, value: "repo" });
  const valid = pattern.trim().length > 0 && !/\s/.test(pattern.trim()) && (mode !== "user" || kind === "skills");
  return (
    <Section title="Add a rule">
      <Card style={{ gap: 12 }}>
        <Chips
          label="Kind"
          options={DEFERRED_KINDS.map((k) => ({ label: KIND_LABELS[k], value: k }))}
          value={kind}
          onChange={(next) => {
            setKind(next);
            if (next !== "skills" && mode === "user") setMode("names");
          }}
        />
        <Field label="Pattern" value={pattern} onChangeText={setPattern} placeholder={KIND_HINTS[kind]} mono hint="* matches any run of characters and ? one character." />
        {suggestions.length ? (
          <Row gap={6} wrap>
            {suggestions.map((item) => (
              <Button key={item} small variant="ghost" label={item} onPress={() => setPattern(item)} />
            ))}
          </Row>
        ) : null}
        <Stack gap={6}>
          <Txt size="sm" weight="500">
            Mode
          </Txt>
          <Row gap={10} wrap>
            <ModeSwitch kind={kind} value={mode} onChange={setMode} />
            <Txt size="xs" tone="muted" style={{ flexShrink: 1 }}>
              {MODE_HELP[mode]}
            </Txt>
          </Row>
        </Stack>
        <Chips label="Save to" options={scopes} value={scope} onChange={setScope} />
        {scope === "project" ? (
          <Notice tone={data.trusted ? "muted" : "warning"}>
            {data.trusted
              ? "Saves to this workspace's .pi/settings.json. pi reads it only while it trusts the workspace."
              : "pi does not trust this workspace, so it ignores rules in its .pi/settings.json. Trust it in pi first."}
          </Notice>
        ) : scope === "repo" ? (
          <Notice tone="muted">{`Saves to the global settings under repos.${data.repo}; it applies in every checkout of that repository, worktrees included.`}</Notice>
        ) : null}
        {add.error ? <ErrorBox error={add.error} /> : null}
        <Row justify="flex-end">
          <Button
            label="Add rule"
            variant="primary"
            icon="Plus"
            disabled={!valid || (scope === "project" && !data.trusted)}
            busy={add.isPending}
            onPress={() => add.mutate({ cwd: cwd || undefined, scope, repo: scope === "repo" ? (data.repo ?? undefined) : undefined, kind, pattern: pattern.trim(), mode })}
          />
        </Row>
      </Card>
    </Section>
  );
}
