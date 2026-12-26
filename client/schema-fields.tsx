// Controls for one value of a settings schema: a choice, text with suggestions, a number, a list
// of words, or raw JSON for shapes the form cannot draw.
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import type { JsonSchema, Suggestion } from "../shared/schema";
import { Button, Chips, Field, IconButton, Row, Stack, Txt, tint, useUi } from "./ui";

/** Values a field can offer for `x-suggest`, and the workspace. */
export interface FormEnv {
  suggestions: (kind: Suggestion) => string[];
  disabled: boolean;
}

export const FormContext = createContext<FormEnv>({ suggestions: () => [], disabled: false });

export function useForm(): FormEnv {
  return useContext(FormContext);
}

const MAX_CHIPS = 8;
const MAX_SUGGESTIONS = 8;

function display(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** One of `schema.enum`: chips for a few, a filtered list for many. */
export function ChoiceField({ schema, value, onChange }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void }) {
  const { disabled } = useForm();
  const choices = schema.enum ?? [];
  const help = schema["x-enumDescriptions"];
  const [filter, setFilter] = useState("");
  const index = choices.findIndex((choice) => JSON.stringify(choice) === JSON.stringify(value));
  const options = choices.map((choice, i) => ({ label: display(choice), value: String(i) }));
  const words = filter.trim().toLowerCase();
  const shown = choices.length > MAX_CHIPS ? options.filter((option) => !words || option.label.toLowerCase().includes(words)).slice(0, 24) : options;
  return (
    <Stack gap={6}>
      {choices.length > MAX_CHIPS ? <Field value={filter} onChangeText={setFilter} placeholder={index >= 0 ? `${display(choices[index])} · find another` : "Find a value"} /> : null}
      <View pointerEvents={disabled ? "none" : "auto"} style={{ opacity: disabled ? 0.6 : 1 }}>
        <Chips options={shown} value={index >= 0 ? String(index) : undefined} onChange={(next) => onChange(choices[Number(next)])} />
      </View>
      {index >= 0 && help?.[index] ? (
        <Txt size="xs" tone="muted">
          {help[index]}
        </Txt>
      ) : null}
    </Stack>
  );
}

function Suggestions({ items, onPick }: { items: string[]; onPick: (item: string) => void }) {
  if (!items.length) return null;
  return (
    <Row gap={4} wrap>
      {items.map((item) => (
        <Button key={item} small variant="ghost" label={item} onPress={() => onPick(item)} />
      ))}
    </Row>
  );
}

function matching(all: string[], text: string, exclude: string[] = []): string[] {
  const words = text.trim().toLowerCase();
  return all.filter((item) => !exclude.includes(item) && item !== text && (!words || item.toLowerCase().includes(words))).slice(0, MAX_SUGGESTIONS);
}

/** Suggestions while the user types, or all of them after the list button. */
function useOffered(pool: string[], text: string, exclude: string[]): [string[], boolean, () => void] {
  const [open, setOpen] = useState(false);
  const offered = open || text.trim() ? matching(pool, text, exclude) : [];
  return [offered, open, () => setOpen(!open)];
}

/** A string; empty text removes the key unless `required`. */
export function TextField({ schema, value, onChange, required }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; required?: boolean }) {
  const { suggestions, disabled } = useForm();
  const [shown, setShown] = useState(false);
  const text = typeof value === "string" ? value : "";
  const kind = schema["x-suggest"];
  const pool = useMemo(() => (kind ? suggestions(kind) : []), [kind, suggestions]);
  const [offered, open, toggle] = useOffered(pool, text, []);
  const placeholder = schema.default !== undefined ? display(schema.default) : schema.examples?.length ? `e.g. ${display(schema.examples[0])}` : undefined;
  return (
    <Stack gap={6}>
      <Row gap={6} align="flex-start">
        <View style={{ flex: 1 }}>
          <Field
            value={text}
            onChangeText={(next) => {
              if (!disabled) onChange(next === "" && !required ? undefined : next);
            }}
            placeholder={placeholder}
            multiline={schema["x-multiline"]}
            mono={!schema["x-multiline"]}
            secret={Boolean(schema["x-secret"]) && !shown}
          />
        </View>
        {schema["x-secret"] ? <IconButton icon={shown ? "EyeOff" : "Eye"} label={shown ? "Hide" : "Show"} onPress={() => setShown(!shown)} /> : null}
        {pool.length && !disabled ? <IconButton icon={open ? "ChevronUp" : "List"} label={open ? "Hide suggestions" : "Show suggestions"} onPress={toggle} /> : null}
      </Row>
      {!disabled ? <Suggestions items={offered} onPick={(item) => onChange(item)} /> : null}
    </Stack>
  );
}

/** An integer or number, kept as text while it does not parse. */
export function NumberField({ schema, value, onChange, required }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; required?: boolean }) {
  const { disabled } = useForm();
  const [text, setText] = useState(typeof value === "number" ? String(value) : "");
  useEffect(() => {
    if (typeof value === "number" && Number(text) !== value) setText(String(value));
    if (value === undefined && text !== "" && Number.isFinite(Number(text))) setText("");
    // Only outside changes reset the text; typing keeps what the user wrote.
  }, [value]);
  const parsed = text.trim() === "" ? undefined : Number(text);
  const bad = parsed !== undefined && (!Number.isFinite(parsed) || (schema.type === "integer" && !Number.isInteger(parsed)));
  const range = [schema.minimum !== undefined ? `from ${schema.minimum}` : null, schema.maximum !== undefined ? `to ${schema.maximum}` : null].filter(Boolean).join(" ");
  return (
    <View style={{ maxWidth: 220 }}>
      <Field
        value={text}
        onChangeText={(next) => {
          setText(next);
          if (disabled) return;
          const number = next.trim() === "" ? undefined : Number(next);
          if (number === undefined) onChange(required ? 0 : undefined);
          else if (Number.isFinite(number) && (schema.type !== "integer" || Number.isInteger(number))) onChange(number);
        }}
        placeholder={schema.default !== undefined ? String(schema.default) : range || undefined}
        mono
        error={bad ? (schema.type === "integer" ? "A whole number" : "A number") : null}
        hint={range && schema.default !== undefined ? range : undefined}
      />
    </View>
  );
}

/** A list of strings, or of choices when the items have an enum. */
export function ListField({ schema, value, onChange }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void }) {
  const { theme } = useUi();
  const { suggestions, disabled } = useForm();
  const [draft, setDraft] = useState("");
  const items = Array.isArray(value) ? value.map(display) : [];
  const itemSchema = schema.items ?? {};
  const choices = itemSchema.enum?.map(display);
  const kind = itemSchema["x-suggest"];
  const pool = useMemo(() => choices ?? (kind ? suggestions(kind) : []), [choices?.join("\0"), kind, suggestions]);
  const unique = Boolean(schema.uniqueItems || choices);
  const [offered, open, toggle] = useOffered(pool, draft, unique ? items : []);
  // A short enum shows every remaining choice; a long one needs typing or the list button.
  const fewChoices = choices && choices.length <= MAX_CHIPS * 2;
  const add = (item: string) => {
    const word = item.trim();
    if (!word || disabled) return;
    onChange([...items, word]);
    setDraft("");
  };
  const remove = (index: number) => onChange(items.filter((_, i) => i !== index));
  return (
    <Stack gap={6}>
      {items.length ? (
        <Row gap={4} wrap>
          {items.map((item, index) => (
            <View key={`${item}-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingLeft: 8, height: 26, borderRadius: 6, backgroundColor: tint(theme.colors.accent, 0.16) }}>
              <Txt size="xs" mono>
                {item}
              </Txt>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item}`} disabled={disabled} onPress={() => remove(index)} style={{ paddingHorizontal: 6, height: 26, justifyContent: "center" }}>
                <Txt size="xs" tone="muted">
                  ✕
                </Txt>
              </Pressable>
            </View>
          ))}
        </Row>
      ) : (
        <Txt size="xs" tone="muted">
          {Array.isArray(value) ? "Empty list" : "Not set"}
        </Txt>
      )}
      {disabled ? null : fewChoices ? (
        <Suggestions items={choices.filter((choice) => !items.includes(choice))} onPick={add} />
      ) : (
        <>
          <Row gap={6}>
            <View style={{ flex: 1 }}>
              <Field value={draft} onChangeText={setDraft} placeholder={choices ? "Find a value" : itemSchema.examples?.length ? `e.g. ${display(itemSchema.examples[0])}` : "Add a value"} mono onSubmit={() => !choices && add(draft)} />
            </View>
            {pool.length ? <IconButton icon={open ? "ChevronUp" : "List"} label={open ? "Hide suggestions" : "Show suggestions"} onPress={toggle} /> : null}
            {!choices ? <Button small variant="outline" icon="Plus" label="Add" disabled={!draft.trim()} onPress={() => add(draft)} /> : null}
          </Row>
          <Suggestions items={offered} onPick={add} />
        </>
      )}
    </Stack>
  );
}

/** Any JSON value, for shapes the form cannot draw. */
export function JsonField({ value, onChange, minHeight = 80 }: { value: unknown; onChange: (value: unknown) => void; minHeight?: number }) {
  const { disabled } = useForm();
  const pretty = value === undefined ? "" : JSON.stringify(value, null, 2);
  const [text, setText] = useState(pretty);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!error) setText(pretty);
  }, [pretty]);
  return (
    <Field
      value={text}
      onChangeText={(next) => {
        setText(next);
        if (disabled) return;
        if (!next.trim()) {
          setError(null);
          onChange(undefined);
          return;
        }
        try {
          onChange(JSON.parse(next));
          setError(null);
        } catch (cause) {
          setError((cause as Error).message);
        }
      }}
      multiline
      mono
      minHeight={minHeight}
      error={error}
    />
  );
}

/** Variant chips of an `anyOf`, skipping deprecated variants unless the value uses one. */
export function VariantChips({ labels, value, onChange }: { labels: { label: string; index: number }[]; value: number; onChange: (index: number) => void }) {
  const { disabled } = useForm();
  if (labels.length < 2) return null;
  return (
    <View pointerEvents={disabled ? "none" : "auto"}>
      <Chips options={labels.map(({ label, index }) => ({ label, value: String(index) }))} value={String(value)} onChange={(next) => onChange(Number(next))} />
    </View>
  );
}
