// An extension's settings documents as forms: what `--describe` declares, or a form inferred from
// its config files. Each has a global and a workspace copy where the extension reads both.
import type { RpcOutput } from "@getpaseo/plugin";
import { useEffect, useMemo, useState } from "react";
import { extensionSettingsReadRpc, extensionSettingsWriteRpc, type DescribedSettings, type SettingsFile, type extensionDescribeRpc } from "../shared/describe";
import { validate } from "../shared/schema";
import { FormContext } from "./schema-fields";
import { suggestKinds, useSuggestions } from "./suggestions";
import { ObjectFields, problemsByPath } from "./schema-form";
import { useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, Card, ErrorBox, Field, IconButton, Notice, Row, Section, Spinner, Stack, TabBar, Txt, shortPath } from "./ui";

type Describe = RpcOutput<typeof extensionDescribeRpc>;
export interface ExtensionRef {
  reference: string;
  source: string;
  name: string;
  cwd?: string;
}

export function ExtensionSettings({ ext, described, collapsed }: { ext: ExtensionRef; described: Describe; collapsed: boolean }) {
  if (!described.settings.length) return null;
  return (
    <Section title="Settings" description={described.source === "inferred" ? "A form built from the keys in the existing files." : "From the extension's own description of its settings."}>
      {described.settings.map((doc) => (
        <SettingsCard key={doc.id} ext={ext} doc={doc} startOpen={!collapsed && described.settings.length === 1} />
      ))}
      {described.problems.length ? (
        <Notice tone="warning" title="Settings the plugin cannot show">
          {described.problems.join("\n")}
        </Notice>
      ) : null}
    </Section>
  );
}

function locationLabel(doc: DescribedSettings): string {
  return doc.location.kind === "file" ? doc.location.path : `settings.json → ${doc.location.key}`;
}

function SettingsCard({ ext, doc, startOpen }: { ext: ExtensionRef; doc: DescribedSettings; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const read = useRpcQuery(extensionSettingsReadRpc, { ...ext, id: doc.id }, { staleTime: 5_000, enabled: open });
  const files = read.data?.files ?? [];
  const [scope, setScope] = useState<"global" | "project">("global");
  const file = files.find((entry) => entry.scope === scope) ?? files[0];
  return (
    <Card style={{ gap: 12 }}>
      <Row gap={8} align="flex-start">
        <Stack gap={2} style={{ flex: 1 }}>
          <Row gap={6} wrap>
            <Txt weight="600">{doc.title}</Txt>
            <Txt size="xs" tone="muted" mono>
              {locationLabel(doc)}
            </Txt>
            {doc.inferred ? <Badge label="inferred" tone="warning" /> : null}
          </Row>
          {doc.description ? (
            <Txt size="xs" tone="muted">
              {doc.description}
            </Txt>
          ) : null}
        </Stack>
        <IconButton icon={open ? "ChevronUp" : "ChevronDown"} label={open ? `Close ${doc.title}` : `Open ${doc.title}`} onPress={() => setOpen(!open)} />
      </Row>
      {open ? (
        <>
          {files.length > 1 ? (
            <TabBar
              tabs={files.map((entry) => ({ id: entry.scope, label: entry.scope === "global" ? "Global" : "This workspace" }))}
              value={file?.scope ?? "global"}
              onChange={setScope}
            />
          ) : null}
          {read.isLoading ? <Spinner label="Reading the settings" /> : null}
          {read.error ? <ErrorBox error={read.error} /> : null}
          {file ? <SettingsEditor key={`${file.scope}:${file.version}`} ext={ext} doc={doc} file={file} /> : null}
        </>
      ) : null}
    </Card>
  );
}

function initial(file: SettingsFile): Record<string, unknown> {
  return file.value && typeof file.value === "object" && !Array.isArray(file.value) ? (file.value as Record<string, unknown>) : {};
}

function SettingsEditor({ ext, doc, file }: { ext: ExtensionRef; doc: DescribedSettings; file: SettingsFile }) {
  const original = useMemo(() => initial(file), [file]);
  const [value, setValue] = useState<unknown>(original);
  const [json, setJson] = useState(Boolean(file.error));
  const [rawError, setRawError] = useState<string | null>(null);
  useEffect(() => setValue(original), [original]);
  const kinds = useMemo(() => suggestKinds(doc.schema), [doc.schema]);
  const suggestions = useSuggestions(kinds, ext.cwd);
  const disabled = Boolean(file.readOnly);
  const env = useMemo(() => ({ suggestions, disabled }), [suggestions, disabled]);
  const problems = useMemo(() => validate(doc.schema, value), [doc.schema, value]);
  const dirty = JSON.stringify(value) !== JSON.stringify(original) || Boolean(file.error);
  const write = useRpcMutation(extensionSettingsWriteRpc, {
    invalidates: ["ext.settings.read", "deferred.config"],
    success: (result) => `Saved ${shortPath(result.path)}`,
  });
  const reloadHint = doc.reload ? `Running pi sessions apply it after ${doc.reload}.` : "New pi sessions use it; running ones after /reload.";
  return (
    <FormContext.Provider value={env}>
      <Stack gap={12}>
        <Row gap={6} wrap>
          <Txt size="xs" tone="muted" mono style={{ flexShrink: 1 }} numberOfLines={1}>
            {shortPath(file.path)}
          </Txt>
          <Badge label={file.exists ? "set" : "not set"} tone={file.exists ? "success" : "muted"} />
        </Row>
        {file.readOnly ? <Notice tone="muted">{file.readOnly}</Notice> : null}
        {file.error ? <ErrorBox error={file.error} title="The file does not parse" /> : null}
        <Row justify="flex-end" gap={4}>
          <Button small variant={json ? "ghost" : "secondary"} label="Form" disabled={Boolean(rawError)} onPress={() => setJson(false)} />
          <Button small variant={json ? "secondary" : "ghost"} label="JSON" onPress={() => setJson(true)} />
        </Row>
        {json ? (
          <RawJson text={file.error ? (file.text ?? "") : JSON.stringify(value, null, 2)} disabled={disabled} onChange={(next, error) => { setRawError(error); if (!error) setValue(next); }} />
        ) : (
          <ObjectFields schema={doc.schema} value={value} onChange={setValue} path="" problems={problemsByPath(problems)} />
        )}
        {problems.length && !rawError ? (
          <Notice tone="danger" title="Fix these before you save">
            {problems.slice(0, 8).join("\n")}
          </Notice>
        ) : null}
        {write.error ? <ErrorBox error={write.error} /> : null}
        {!disabled ? (
          <Row justify="space-between" wrap gap={8}>
            <Txt size="xs" tone="muted" style={{ flexShrink: 1 }}>
              {reloadHint}
            </Txt>
            <Row gap={6}>
              <Button label="Revert" variant="ghost" disabled={!dirty} onPress={() => { setValue(original); setRawError(null); }} />
              <Button
                label="Save"
                variant="primary"
                disabled={!dirty || problems.length > 0 || Boolean(rawError)}
                busy={write.isPending}
                onPress={() => write.mutate({ ...ext, id: doc.id, scope: file.scope, value, version: file.version })}
              />
            </Row>
          </Row>
        ) : null}
      </Stack>
    </FormContext.Provider>
  );
}

/** The whole document as JSON text; `error` is set while it does not parse to an object. */
function RawJson({ text, disabled, onChange }: { text: string; disabled: boolean; onChange: (value: unknown, error: string | null) => void }) {
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  const change = (next: string) => {
    setDraft(next);
    if (disabled) return;
    let problem: string | null = null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(next);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) problem = "The settings must be a JSON object.";
    } catch (cause) {
      problem = (cause as Error).message;
    }
    setError(problem);
    onChange(parsed, problem);
  };
  return <Field value={draft} onChangeText={change} multiline mono minHeight={200} error={error} />;
}
