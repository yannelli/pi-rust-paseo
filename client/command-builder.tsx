// A menu for one slash command from its usage (shared/describe.ts): subcommand chips, a field
// for each argument, option switches, and the command line it builds. Without a usage, or on
// request, the arguments are one text field.
import { useMemo, useState } from "react";
import { View } from "react-native";
import { commandArgs, usageAt, type Arg, type Usage } from "../shared/describe";
import type { Suggestion } from "../shared/schema";
import { suggestKindsOfUsage, useSuggestions } from "./suggestions";
import { Badge, Button, Chips, ConfirmModal, Field, Notice, Row, Stack, Toggle, Txt, useUi } from "./ui";

const NONE = "\u0000none";
const MAX_CHIPS = 10;

function ArgField({ arg, value, onChange, suggestions }: { arg: Arg; value: string; onChange: (value: string) => void; suggestions: (kind: Suggestion) => string[] }) {
  const [filter, setFilter] = useState("");
  const label = `${arg.name}${arg.required ? "" : " (optional)"}`;
  if (arg.choices?.length) {
    const words = filter.trim().toLowerCase();
    const many = arg.choices.length > MAX_CHIPS;
    const shown = arg.choices.filter((choice) => !many || !words || choice.value.toLowerCase().includes(words)).slice(0, 30);
    const picked = arg.choices.find((choice) => choice.value === value);
    return (
      <Stack gap={6}>
        <Txt size="sm" weight="500">
          {label}
        </Txt>
        {arg.description ? (
          <Txt size="xs" tone="muted">
            {arg.description}
          </Txt>
        ) : null}
        {many ? <Field value={filter} onChangeText={setFilter} placeholder="Find a value" /> : null}
        <Chips options={shown.map((choice) => ({ label: choice.value, value: choice.value }))} value={value || undefined} onChange={(next) => onChange(next === value && !arg.required ? "" : next)} />
        {picked?.description ? (
          <Txt size="xs" tone="muted">
            {picked.description}
          </Txt>
        ) : null}
      </Stack>
    );
  }
  const pool = arg.suggest ? suggestions(arg.suggest as Suggestion) : [];
  const words = value.trim().toLowerCase();
  const offered = words ? pool.filter((item) => item !== value && item.toLowerCase().includes(words)).slice(0, 8) : [];
  return (
    <Stack gap={6}>
      <Field
        label={label}
        hint={arg.description ?? undefined}
        value={value}
        onChangeText={onChange}
        placeholder={arg.default ?? (arg.type === "text" ? "text" : arg.type === "string" ? "one word" : arg.type)}
        mono={arg.type !== "text"}
        multiline={arg.type === "text"}
        minHeight={arg.type === "text" ? 60 : undefined}
      />
      {offered.length ? (
        <Row gap={4} wrap>
          {offered.map((item) => (
            <Button key={item} small variant="ghost" label={item} onPress={() => onChange(item)} />
          ))}
        </Row>
      ) : null}
    </Stack>
  );
}

export function CommandBuilder({
  name,
  usage,
  placeholder,
  cwd,
  runLabel,
  runIcon,
  busy,
  onRun,
}: {
  name: string;
  usage: Usage | null;
  /** The command's argument hint, for the text field. */
  placeholder?: string;
  cwd?: string;
  runLabel: string;
  runIcon: string;
  busy: boolean;
  onRun: (args: string) => void;
}) {
  const { theme } = useUi();
  // The command alone comes first: most commands run without a subcommand, and the usage cannot say which do not.
  const [path, setPath] = useState<string[]>([]);
  const [args, setArgs] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<Record<string, string | boolean>>({});
  const [typed, setTyped] = useState<string | null>(usage ? null : "");
  const [confirm, setConfirm] = useState(false);
  const kinds = useMemo(() => (usage ? suggestKindsOfUsage(usage) : new Set<Suggestion>()), [usage]);
  const suggestions = useSuggestions(kinds, cwd);
  const built = usage && typed === null ? commandArgs(usage, { path, args, options }) : { text: (typed ?? "").trim(), problems: [] };
  const here = usage ? usageAt(usage, path) : null;
  const changes = Boolean(here?.changes);
  const run = () => (changes ? setConfirm(true) : onRun(built.text));
  const line = `/${name}${built.text ? ` ${built.text}` : ""}`;

  // One chip row per level of subcommands below the chosen path.
  const levels: { at: Usage; depth: number }[] = [];
  if (usage) {
    let at: Usage | null = usage;
    for (let depth = 0; at?.subcommands?.length; depth++) {
      levels.push({ at, depth });
      at = path[depth] ? (at.subcommands.find((sub) => sub.name === path[depth]) ?? null) : null;
    }
  }
  const choose = (depth: number, value: string) => {
    setPath(value === NONE ? path.slice(0, depth) : [...path.slice(0, depth), value]);
    setArgs({});
    setOptions({});
  };
  const sub = path.length && usage ? usageAt(usage, path) : null;
  const subDescription = path.length && usage ? (usageAt(usage, path.slice(0, -1))?.subcommands?.find((s) => s.name === path[path.length - 1])?.description ?? null) : null;

  return (
    <Stack gap={10}>
      {typed === null && usage ? (
        <>
          {levels.map(({ at, depth }) => (
            <Chips
              key={depth}
              label={depth === 0 ? "Subcommand" : undefined}
              options={[{ label: "None", value: NONE }, ...at.subcommands!.map((s) => ({ label: s.name, value: s.name }))]}
              value={path[depth] ?? NONE}
              onChange={(value) => choose(depth, value)}
            />
          ))}
          {subDescription ? (
            <Txt size="xs" tone="muted">
              {subDescription}
            </Txt>
          ) : null}
          {(here?.args ?? []).map((arg) => (
            <ArgField key={`${path.join(" ")}:${arg.name}`} arg={arg} value={args[arg.name] ?? ""} suggestions={suggestions} onChange={(value) => setArgs({ ...args, [arg.name]: value })} />
          ))}
          {(here?.options ?? []).map((opt) => {
            const value = options[opt.name];
            const on = value !== undefined && value !== false;
            const toggle = (next: boolean) => {
              const out = { ...options };
              if (next && opt.group) for (const other of here?.options ?? []) if (other.group === opt.group) delete out[other.name];
              if (next) out[opt.name] = opt.value ? "" : true;
              else delete out[opt.name];
              setOptions(out);
            };
            return (
              <Stack key={opt.name} gap={6}>
                <Toggle label={opt.name} hint={opt.description ?? undefined} value={on} onChange={toggle} />
                {on && opt.value ? (
                  <View style={{ paddingLeft: 48 }}>
                    <ArgField arg={opt.value} value={typeof value === "string" ? value : ""} suggestions={suggestions} onChange={(next) => setOptions({ ...options, [opt.name]: next || "" })} />
                  </View>
                ) : null}
              </Stack>
            );
          })}
          <Row gap={6} wrap>
            {here?.panel ? <Badge label="opens a panel in pi" /> : null}
            {here?.agent ? <Badge label="starts an agent turn" tone="warning" /> : null}
            {changes ? <Badge label="changes settings" tone="warning" /> : null}
            {sub === null && path.length ? <Badge label="unknown subcommand" tone="danger" /> : null}
          </Row>
        </>
      ) : (
        <Field value={typed ?? ""} onChangeText={setTyped} placeholder={placeholder || "arguments"} mono onSubmit={() => !busy && onRun((typed ?? "").trim())} />
      )}
      <View style={{ borderRadius: 7, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border }}>
        <Txt size="sm" mono selectable>
          {line}
        </Txt>
      </View>
      {built.problems.length ? <Notice tone="muted">{built.problems.join("\n")}</Notice> : null}
      <Row justify="space-between" gap={8} wrap>
        {usage ? (
          <Button small variant="ghost" label={typed === null ? "Type arguments" : "Use the menu"} onPress={() => setTyped(typed === null ? built.text : null)} />
        ) : (
          <View />
        )}
        <Button label={runLabel} variant="primary" icon={runIcon} busy={busy} disabled={built.problems.length > 0} onPress={run} />
      </Row>
      <ConfirmModal
        open={confirm}
        title={`Run ${line}?`}
        body="This command changes settings or files."
        confirmLabel={runLabel}
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          onRun(built.text);
        }}
      />
    </Stack>
  );
}
