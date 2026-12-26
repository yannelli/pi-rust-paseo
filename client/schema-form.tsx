// A form for a settings document from its JSON schema (shared/schema.ts). Keys the schema does
// not name stay in the value and show as JSON; shapes the form cannot draw get a JSON field.
import { useState } from "react";
import { View } from "react-native";
import { emptyValue, isObject, schemaLabel, variantOf, type JsonSchema } from "../shared/schema";
import { ChoiceField, JsonField, ListField, NumberField, TextField, VariantChips, useForm } from "./schema-fields";
import { Badge, Button, Field, IconButton, Row, Stack, Switch, Txt, useUi } from "./ui";

/** Problems by JSON pointer, from `validate`. */
export type Problems = Map<string, string[]>;

export function problemsByPath(problems: string[]): Problems {
  const out: Problems = new Map();
  for (const problem of problems) {
    const split = problem.indexOf(": ");
    const at = split > 0 ? problem.slice(0, split) : "/";
    const list = out.get(at) ?? [];
    list.push(split > 0 ? problem.slice(split + 2) : problem);
    out.set(at, list);
  }
  return out;
}

/** `fooBar` and `foo_bar` read as "Foo bar". */
export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

function isScalar(schema: JsonSchema): boolean {
  return schema.type === "boolean" || schema.type === "integer" || schema.type === "number" || Boolean(schema.enum);
}

/** The control for `value` against `schema`, without a label. */
export function ValueControl({ schema, value, onChange, path, problems, required }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; path: string; problems: Problems; required?: boolean }) {
  const { disabled } = useForm();
  if (schema.anyOf?.length) {
    const current = value === undefined ? (schema.default !== undefined ? variantOf(schema, schema.default) : 0) : variantOf(schema, value);
    const labels = schema.anyOf.map((variant, index) => ({ label: schemaLabel(variant), index })).filter(({ index }) => !schema.anyOf![index].deprecated || index === current);
    const variant = schema.anyOf[current];
    const shown = value === undefined ? undefined : value;
    return (
      <Stack gap={6}>
        <VariantChips labels={labels} value={current} onChange={(index) => onChange(emptyValue(schema.anyOf![index]))} />
        {"const" in variant ? null : <ValueControl schema={{ ...variant, default: variant.default ?? (current === variantOf(schema, schema.default) ? schema.default : undefined) }} value={shown} onChange={onChange} path={path} problems={problems} required={required} />}
      </Stack>
    );
  }
  if (schema.enum) return <ChoiceField schema={schema} value={value ?? schema.default} onChange={onChange} />;
  switch (schema.type) {
    case "boolean": {
      const on = typeof value === "boolean" ? value : schema.default === true;
      return <Switch value={on} disabled={disabled} label={schema.title ?? path} onChange={onChange} />;
    }
    case "integer":
    case "number":
      return <NumberField schema={schema} value={value} onChange={onChange} required={required} />;
    case "string":
      return <TextField schema={schema} value={value} onChange={onChange} required={required} />;
    case "array": {
      const items = schema.items ?? {};
      if (items.type === "string" || items.enum) return <ListField schema={schema} value={value} onChange={onChange} />;
      if (items.type === "object" || items.anyOf || items.type === "array") return <ArrayOfObjects schema={schema} value={value} onChange={onChange} path={path} problems={problems} />;
      return <JsonField value={value} onChange={onChange} />;
    }
    case "object":
      if (schema.properties) return <ObjectFields schema={schema} value={value} onChange={onChange} path={path} problems={problems} />;
      if (isObject(schema.additionalProperties)) return <MapField schema={schema} value={value} onChange={onChange} path={path} problems={problems} />;
      return <JsonField value={value} onChange={onChange} />;
    default:
      return <JsonField value={value} onChange={onChange} />;
  }
}

function ProblemText({ messages }: { messages: string[] | undefined }) {
  if (!messages?.length) return null;
  return (
    <Stack gap={2}>
      {messages.map((message) => (
        <Txt key={message} size="xs" tone="danger">
          {message}
        </Txt>
      ))}
    </Stack>
  );
}

/** One property: label, key, help, default, reset, and its control. */
function PropertyRow({ name, schema, value, required, onChange, path, problems }: { name: string; schema: JsonSchema; value: unknown; required: boolean; onChange: (value: unknown) => void; path: string; problems: Problems }) {
  const { compact } = useUi();
  const { disabled } = useForm();
  const set = value !== undefined;
  const inline = !compact && isScalar(schema) && !(schema.enum && schema.enum.length > 4);
  const label = schema.title ?? humanize(name);
  const control = <ValueControl schema={schema} value={value} onChange={onChange} path={path} problems={problems} required={required} />;
  const nested = schema.type === "object" || (schema.type === "array" && schema.items?.type !== "string" && !schema.items?.enum);
  const [open, setOpen] = useState(set || !nested);
  return (
    <Stack gap={6} style={{ opacity: schema.deprecated && !set ? 0.6 : 1 }}>
      <Row gap={8} align="flex-start">
        <Stack gap={1} style={{ flex: 1 }}>
          <Row gap={6} wrap>
            <Txt size="sm" weight="600">
              {label}
            </Txt>
            {label !== name ? (
              <Txt size="xs" tone="muted" mono>
                {name}
              </Txt>
            ) : null}
            {schema.deprecated ? <Badge label="old" /> : null}
            {schema.readOnly ? <Badge label="set by the extension" /> : null}
            {!set && schema.default !== undefined ? <Badge label={`default ${typeof schema.default === "object" ? "set" : String(schema.default)}`} /> : null}
          </Row>
          {schema.description ? (
            <Txt size="xs" tone="muted">
              {schema.description}
            </Txt>
          ) : null}
        </Stack>
        {inline ? control : null}
        {nested ? <IconButton icon={open ? "ChevronUp" : "ChevronDown"} label={open ? `Collapse ${label}` : `Expand ${label}`} onPress={() => setOpen(!open)} /> : null}
        {set && !required && !disabled && !schema.readOnly ? <IconButton icon="RotateCcw" label={`Reset ${label} to the default`} onPress={() => onChange(undefined)} /> : null}
      </Row>
      {!inline && open ? <View style={nested ? { paddingLeft: compact ? 8 : 14 } : undefined}>{control}</View> : null}
      <ProblemText messages={problems.get(path)} />
    </Stack>
  );
}

function setKey(value: unknown, key: string, next: unknown): Record<string, unknown> {
  const object = isObject(value) ? { ...value } : {};
  if (next === undefined) delete object[key];
  else object[key] = next;
  return object;
}

/** The named properties of an object, then the keys the schema does not name. */
export function ObjectFields({ schema, value, onChange, path, problems }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; path: string; problems: Problems }) {
  const { theme } = useUi();
  const object = isObject(value) ? value : {};
  const properties = Object.entries(schema.properties ?? {});
  const required = new Set(schema.required ?? []);
  const extra = Object.keys(object).filter((key) => !(key in (schema.properties ?? {})));
  return (
    <Stack gap={14}>
      {properties.map(([name, child], index) => (
        <View key={name} style={{ borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border, paddingTop: index ? 12 : 0 }}>
          <PropertyRow name={name} schema={child} value={object[name]} required={required.has(name)} path={`${path}/${name}`} problems={problems} onChange={(next) => onChange(setKey(value, name, next))} />
        </View>
      ))}
      {extra.length ? (
        <Stack gap={6} style={{ borderTopWidth: properties.length ? 1 : 0, borderColor: theme.colors.border, paddingTop: 12 }}>
          <Txt size="sm" weight="600">
            Other keys
          </Txt>
          <Txt size="xs" tone="muted">
            The extension's description does not name these keys. They are kept as they are.
          </Txt>
          {extra.map((key) => (
            <Stack key={key} gap={4}>
              <Txt size="xs" mono>
                {key}
              </Txt>
              {isObject(schema.additionalProperties) ? (
                <ValueControl schema={schema.additionalProperties} value={object[key]} onChange={(next) => onChange(setKey(value, key, next))} path={`${path}/${key}`} problems={problems} />
              ) : (
                <JsonField value={object[key]} onChange={(next) => onChange(setKey(value, key, next))} minHeight={40} />
              )}
              <ProblemText messages={problems.get(`${path}/${key}`)} />
            </Stack>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

/** Free keys with values of one schema, such as pattern → mode. */
function MapField({ schema, value, onChange, path, problems }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; path: string; problems: Problems }) {
  const { theme, compact } = useUi();
  const { disabled } = useForm();
  const [key, setKeyText] = useState("");
  const object = isObject(value) ? value : {};
  const entries = Object.entries(object);
  const values = schema.additionalProperties as JsonSchema;
  const scalar = isScalar(values) || values.type === "string";
  const add = () => {
    const name = key.trim();
    if (!name || name in object) return;
    onChange({ ...object, [name]: emptyValue(values) });
    setKeyText("");
  };
  return (
    <Stack gap={8}>
      {entries.length === 0 ? (
        <Txt size="xs" tone="muted">
          {value === undefined ? "Not set" : "No entries"}
        </Txt>
      ) : null}
      {entries.map(([name, child], index) => (
        <Stack key={name} gap={6} style={{ borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border, paddingTop: index ? 8 : 0 }}>
          <Row gap={8} wrap={compact} align={scalar ? "center" : "flex-start"}>
            <Txt size="sm" mono style={{ flex: 1, minWidth: 120 }} numberOfLines={2}>
              {name}
            </Txt>
            {scalar ? <ValueControl schema={values} value={child} onChange={(next) => onChange(setKey(value, name, next ?? emptyValue(values)))} path={`${path}/${name}`} problems={problems} required /> : null}
            {!disabled ? <IconButton icon="Trash2" tone="danger" label={`Remove ${name}`} onPress={() => onChange(setKey(value, name, undefined))} /> : null}
          </Row>
          {!scalar ? (
            <View style={{ paddingLeft: compact ? 8 : 14 }}>
              <ValueControl schema={values} value={child} onChange={(next) => onChange(setKey(value, name, next ?? emptyValue(values)))} path={`${path}/${name}`} problems={problems} required />
            </View>
          ) : null}
          <ProblemText messages={problems.get(`${path}/${name}`)} />
        </Stack>
      ))}
      {!disabled ? (
        <Row gap={6}>
          <View style={{ flex: 1 }}>
            <Field value={key} onChangeText={setKeyText} placeholder={isObject(schema.examples?.[0]) ? `e.g. ${Object.keys(schema.examples![0] as object)[0] ?? "name"}` : "New key"} mono onSubmit={add} />
          </View>
          <Button small variant="outline" icon="Plus" label="Add" disabled={!key.trim() || key.trim() in object} onPress={add} />
        </Row>
      ) : null}
    </Stack>
  );
}

/** A list of objects (or lists), each in its own block, with order buttons. */
function ArrayOfObjects({ schema, value, onChange, path, problems }: { schema: JsonSchema; value: unknown; onChange: (value: unknown) => void; path: string; problems: Problems }) {
  const { theme } = useUi();
  const { disabled } = useForm();
  const items = Array.isArray(value) ? value : [];
  const itemSchema = schema.items ?? {};
  const replace = (index: number, next: unknown) => onChange(items.map((item, i) => (i === index ? next : item)));
  const move = (index: number, by: number) => {
    const copy = [...items];
    const [item] = copy.splice(index, 1);
    copy.splice(index + by, 0, item);
    onChange(copy);
  };
  return (
    <Stack gap={8}>
      {items.map((item, index) => (
        <Stack key={index} gap={8} style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10 }}>
          <Row gap={4}>
            <Txt size="xs" tone="muted" style={{ flex: 1 }}>
              {`${itemSchema.title ?? "Item"} ${index + 1}`}
            </Txt>
            {!disabled ? (
              <>
                <IconButton icon="ArrowUp" label={`Move item ${index + 1} up`} disabled={index === 0} onPress={() => move(index, -1)} />
                <IconButton icon="ArrowDown" label={`Move item ${index + 1} down`} disabled={index === items.length - 1} onPress={() => move(index, 1)} />
                <IconButton icon="Trash2" tone="danger" label={`Remove item ${index + 1}`} onPress={() => onChange(items.filter((_, i) => i !== index))} />
              </>
            ) : null}
          </Row>
          <ValueControl schema={itemSchema} value={item} onChange={(next) => replace(index, next ?? emptyValue(itemSchema))} path={`${path}/${index}`} problems={problems} required />
          <ProblemText messages={problems.get(`${path}/${index}`)} />
        </Stack>
      ))}
      {!disabled ? (
        <Row>
          <Button small variant="outline" icon="Plus" label={`Add ${(itemSchema.title ?? "item").toLowerCase()}`} onPress={() => onChange([...items, emptyValue(itemSchema)])} />
        </Row>
      ) : null}
    </Stack>
  );
}
