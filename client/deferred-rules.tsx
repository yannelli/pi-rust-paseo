// The rules of `deferred`, winners first: mode changes, rename, move to another scope, removal,
// and the same for many rules at once. Rules in deferred.json files are edited in the file.
import type { RpcOutput } from "@getpaseo/plugin";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { DEFERRED_KINDS, DEFERRED_MODES, deferredEditRpc, type DeferredEdit, type DeferredKind, type DeferredMode, type Rule, type deferredConfigRpc } from "../shared/deferred";
import { KIND_LABELS, MODE_TONES, ModeSwitch, scopeLabel } from "./deferred-parts";
import { useRpcMutation } from "./queries";
import { Badge, Button, Card, Chips, Empty, ErrorBox, Field, IconButton, Row, Section, Stack, TabBar, Txt, tint, useUi, type Tone } from "./ui";

type Config = RpcOutput<typeof deferredConfigRpc>;
type Scope = Rule["scope"];

const PAGE = 60;
export const INVALIDATES = ["deferred.config", "ext.settings.read"] as const;

export function ruleKey(rule: Rule): string {
  return [rule.kind, rule.scope, rule.repo ?? "", rule.origin, rule.pattern].join("\u0000");
}

function editOf(rule: Rule, change: Partial<Pick<DeferredEdit, "pattern" | "mode" | "scope" | "repo">>): DeferredEdit {
  return { scope: rule.scope, repo: rule.repo ?? undefined, origin: rule.origin, kind: rule.kind, pattern: rule.pattern, mode: rule.mode, ...change };
}

/** Rules a later applying rule with the same pattern overrides. */
function shadowed(rules: Rule[]): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const rule of [...rules].reverse()) {
    if (!rule.applies) continue;
    const id = `${rule.kind}\u0000${rule.pattern}`;
    if (seen.has(id)) out.add(ruleKey(rule));
    seen.add(id);
  }
  return out;
}

export function Rules({ data, cwd }: { data: Config; cwd: string }) {
  const { theme } = useUi();
  const [kind, setKind] = useState<DeferredKind | "all">("tools");
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<"all" | Scope>("all");
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const edit = useRpcMutation(deferredEditRpc, { invalidates: INVALIDATES, onSuccess: () => setSelected(new Set()) });
  const words = filter.trim().toLowerCase();
  const over = useMemo(() => shadowed(data.rules), [data.rules]);
  const rules = data.rules.filter((rule) => (kind === "all" || rule.kind === kind) && (scope === "all" || rule.scope === scope) && (!words || rule.pattern.toLowerCase().includes(words)));
  // The rule that wins for a pattern is the last one in precedence order.
  const shown = useMemo(() => [...rules].reverse(), [rules]);
  const editable = (rule: Rule) => rule.scope !== "project" || data.trusted;
  const picked = data.rules.filter((rule) => selected.has(ruleKey(rule)));
  const apply = (edits: DeferredEdit[]) => edits.length && edit.mutate({ cwd: cwd || undefined, edits });
  const tabs = [
    { id: "all" as const, label: "All", badge: data.rules.length || undefined, badgeTone: "muted" as Tone },
    ...DEFERRED_KINDS.map((k) => ({ id: k, label: KIND_LABELS[k], badge: data.rules.filter((rule) => rule.kind === k).length || undefined, badgeTone: "muted" as Tone })),
  ];
  const toggle = (rule: Rule) => {
    const next = new Set(selected);
    const key = ruleKey(rule);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  };
  const bulkModes = DEFERRED_MODES.filter((mode) => mode !== "user" || picked.every((rule) => rule.kind === "skills"));
  return (
    <Section title="Rules" description="Rules that win come first. New pi sessions use a change, and running ones after /deferred reload.">
      <TabBar tabs={tabs} value={kind} onChange={(next) => { setKind(next); setLimit(PAGE); }} />
      <Row gap={10} wrap>
        <View style={{ flex: 1, minWidth: 200 }}>
          <Field value={filter} onChangeText={setFilter} placeholder="Filter patterns" />
        </View>
        <Chips
          options={[
            { label: "All", value: "all" as const },
            { label: "Global", value: "global" as const },
            { label: "Workspace", value: "project" as const },
            { label: "Repo", value: "repo" as const },
          ]}
          value={scope}
          onChange={setScope}
        />
      </Row>
      {picked.length ? (
        <Card style={{ gap: 8, backgroundColor: tint(theme.colors.accent, 0.08) }}>
          <Row justify="space-between" wrap gap={8}>
            <Txt size="sm" weight="600">{`${picked.length} selected`}</Txt>
            <Row gap={6}>
              <Button small variant="ghost" label="Clear" onPress={() => setSelected(new Set())} />
              <Button small variant="danger" icon="Trash2" label="Remove" busy={edit.isPending} disabled={picked.some((rule) => !editable(rule))} onPress={() => apply(picked.map((rule) => editOf(rule, { mode: null })))} />
            </Row>
          </Row>
          <Row gap={6} wrap>
            <Txt size="xs" tone="muted">
              Set all to
            </Txt>
            {bulkModes.map((mode) => (
              <Button key={mode} small variant="outline" label={mode} disabled={edit.isPending} onPress={() => apply(picked.filter((rule) => rule.mode !== mode && editable(rule)).map((rule) => editOf(rule, { mode })))} />
            ))}
          </Row>
        </Card>
      ) : null}
      {edit.error ? <ErrorBox error={edit.error} /> : null}
      {shown.length === 0 ? (
        <Card>
          <Empty icon="Layers" title={`No rules${words || scope !== "all" ? " match" : ""}`} body="Everything without a rule loads as usual." />
        </Card>
      ) : (
        <Card padded={false} style={{ gap: 0 }}>
          {shown.slice(0, limit).map((rule, index) => (
            <RuleRow
              key={ruleKey(rule)}
              rule={rule}
              data={data}
              first={index === 0}
              showKind={kind === "all"}
              overridden={over.has(ruleKey(rule))}
              editable={editable(rule)}
              selected={selected.has(ruleKey(rule))}
              expanded={open === ruleKey(rule)}
              busy={edit.isPending}
              onSelect={() => toggle(rule)}
              onExpand={() => setOpen(open === ruleKey(rule) ? null : ruleKey(rule))}
              onEdit={(edits) => apply(edits)}
            />
          ))}
          {shown.length > limit ? (
            <View style={{ padding: 10, borderTopWidth: 1, borderColor: theme.colors.border, alignItems: "center" }}>
              <Button small variant="ghost" label={`Show ${Math.min(PAGE, shown.length - limit)} more of ${shown.length - limit}`} onPress={() => setLimit(limit + PAGE)} />
            </View>
          ) : null}
        </Card>
      )}
    </Section>
  );
}

function Check({ checked, onPress, label }: { checked: boolean; onPress: () => void; label: string }) {
  const { theme } = useUi();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={label} onPress={onPress} hitSlop={8} style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: checked ? theme.colors.accent : theme.colors.border, backgroundColor: checked ? theme.colors.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
      {checked ? <Txt size="xs" style={{ color: theme.colors.accentForeground, lineHeight: 14 }}>✓</Txt> : null}
    </Pressable>
  );
}

function RuleRow({
  rule,
  data,
  first,
  showKind,
  overridden,
  editable,
  selected,
  expanded,
  busy,
  onSelect,
  onExpand,
  onEdit,
}: {
  rule: Rule;
  data: Config;
  first: boolean;
  showKind: boolean;
  overridden: boolean;
  editable: boolean;
  selected: boolean;
  expanded: boolean;
  busy: boolean;
  onSelect: () => void;
  onExpand: () => void;
  onEdit: (edits: DeferredEdit[]) => void;
}) {
  const { theme, compact } = useUi();
  const [pattern, setPattern] = useState(rule.pattern);
  const moves: { label: string; scope: Scope; repo?: string }[] = [
    ...(rule.scope !== "global" ? [{ label: "Global", scope: "global" as const }] : []),
    ...(rule.scope !== "project" && data.trusted ? [{ label: "Workspace", scope: "project" as const }] : []),
    ...(rule.scope !== "repo" && data.repo ? [{ label: `Repo ${data.repo}`, scope: "repo" as const, repo: data.repo }] : []),
  ];
  const renamed = pattern.trim();
  const canRename = renamed && renamed !== rule.pattern && !/\s/.test(renamed);
  const meta = (
    <Row gap={4} wrap>
      {showKind ? <Badge label={KIND_LABELS[rule.kind].toLowerCase()} /> : null}
      <Txt size="xs" tone="muted">
        {scopeLabel(rule)}
      </Txt>
      {rule.origin === "file" ? <Badge label="deferred.json" /> : null}
      {!rule.applies ? <Badge label="not active here" tone="warning" /> : null}
      {overridden ? <Badge label="overridden" tone="warning" /> : null}
    </Row>
  );
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderColor: theme.colors.border, opacity: rule.applies ? 1 : 0.6, backgroundColor: selected ? tint(theme.colors.accent, 0.08) : "transparent" }}>
      <Row gap={10} style={{ paddingHorizontal: 12, paddingVertical: compact ? 10 : 8 }}>
        {editable ? <Check checked={selected} onPress={onSelect} label={`Select ${rule.pattern}`} /> : <View style={{ width: 18 }} />}
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`${rule.pattern}, ${rule.mode}`} onPress={onExpand} style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt size="sm" mono numberOfLines={compact ? 2 : 1} style={overridden ? { textDecorationLine: "line-through" } : undefined}>
            {rule.pattern}
          </Txt>
          {meta}
        </Pressable>
        {compact ? (
          <Badge label={rule.mode} tone={MODE_TONES[rule.mode]} />
        ) : (
          <ModeSwitch kind={rule.kind} value={rule.mode} disabled={!editable || busy} onChange={(mode: DeferredMode) => onEdit([editOf(rule, { mode })])} />
        )}
        <IconButton icon={expanded ? "ChevronUp" : "Pencil"} label={expanded ? `Close ${rule.pattern}` : `Edit ${rule.pattern}`} onPress={onExpand} />
      </Row>
      {expanded ? (
        <Stack gap={10} style={{ paddingHorizontal: 12, paddingBottom: 12, paddingLeft: 40 }}>
          {!editable ? (
            <Txt size="xs" tone="warning">
              pi does not trust this workspace, so its rules cannot change here.
            </Txt>
          ) : (
            <>
              {compact ? <ModeSwitch kind={rule.kind} value={rule.mode} disabled={busy} onChange={(mode: DeferredMode) => onEdit([editOf(rule, { mode })])} /> : null}
              <Row gap={6} align="flex-end">
                <View style={{ flex: 1 }}>
                  <Field label="Pattern" value={pattern} onChangeText={setPattern} mono onSubmit={() => canRename && onEdit([editOf(rule, { mode: null }), editOf(rule, { pattern: renamed })])} />
                </View>
                <Button small variant="outline" label="Rename" disabled={!canRename || busy} onPress={() => onEdit([editOf(rule, { mode: null }), editOf(rule, { pattern: renamed })])} />
              </Row>
              {moves.length ? (
                <Row gap={6} wrap>
                  <Txt size="xs" tone="muted">
                    Move to
                  </Txt>
                  {moves.map((move) => (
                    <Button key={move.label} small variant="outline" label={move.label} disabled={busy} onPress={() => onEdit([editOf(rule, { mode: null }), editOf(rule, { scope: move.scope, repo: move.repo })])} />
                  ))}
                </Row>
              ) : null}
              <Row>
                <Button small variant="danger" icon="Trash2" label="Remove rule" disabled={busy} onPress={() => onEdit([editOf(rule, { mode: null })])} />
              </Row>
            </>
          )}
        </Stack>
      ) : null}
    </View>
  );
}
