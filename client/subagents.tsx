// The subagent runs of an agent in its Pi Rust popover: what each run does now, its Todo Tree
// progress and tokens; opened, its answer, a message box to steer it, and stop or background.
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { formatDuration } from "../shared/workflow";
import { compactTokens, subagentControlRpc, subagentLabel, subagentLive, subagentOutputRpc, subagentSteerRpc, type SubagentRun } from "../shared/subagents";
import { poll, useRpcMutation, useRpcQuery } from "./queries";
import { Badge, Button, CodeBlock, ErrorBox, Field, ProgressBar, Row, Stack, StatusDot, Txt, useUi, type Tone } from "./ui";

function tone(run: SubagentRun): Tone {
  if (run.stale || run.status === "failed") return "danger";
  if (run.status === "running") return "accent";
  if (run.status === "queued") return "muted";
  return run.status === "completed" ? "success" : "warning";
}

function activity(run: SubagentRun): string {
  if (run.status === "queued") return "waiting for a slot";
  if (!subagentLive(run)) return run.task;
  if (run.currentTool) return `running ${run.currentTool}`;
  return run.turns ? "thinking" : "starting";
}

const invalidates = ["status.agent", "status.summary"] as const;

export function Subagents({ runs, sessionId, now }: { runs: SubagentRun[]; sessionId: string; now: number }) {
  const { theme } = useUi();
  const [open, setOpen] = useState<string | null>(null);
  const live = runs.filter(subagentLive).length;
  return (
    <Stack gap={8}>
      <Row gap={6}>
        <Icon name="Bot" size={13} color={theme.colors.foregroundMuted} />
        <Txt size="sm" weight="600" style={{ flexShrink: 1 }}>
          {live ? `Subagents · ${live} running` : "Subagents"}
        </Txt>
      </Row>
      <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, overflow: "hidden", backgroundColor: theme.colors.surface1 }}>
        {runs.map((run, index) => {
          const expanded = open === run.id;
          const t = tone(run);
          const end = subagentLive(run) ? now : (run.finishedMs ?? now);
          const time = run.createdMs ? formatDuration((end - run.createdMs) / 1000) : "";
          const meta = [run.todo ? `☑ ${run.todo.done}/${run.todo.total}` : null, run.tokens ? `${compactTokens(run.tokens)} tok` : null, run.children ? `${run.children} children` : null, run.background ? null : "foreground", time]
            .filter(Boolean)
            .join(" · ");
          return (
            <View key={run.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${run.agent} ${run.handle}, ${subagentLabel(run)}`}
                onPress={() => setOpen(expanded ? null : run.id)}
                style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ padding: 10, gap: 4, backgroundColor: hovered ? theme.colors.surface2 : "transparent" })}
              >
                <Row gap={8}>
                  <StatusDot tone={t} pulse={run.status === "running" && !run.stale} size={7} />
                  <Txt size="sm" weight="600" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {run.agent}
                  </Txt>
                  <Txt size="xs" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                    {`@${run.handle}`}
                  </Txt>
                  <Badge label={subagentLabel(run)} tone={t === "accent" ? "accent" : t} />
                  <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
                </Row>
                <Txt size="xs" tone="muted" numberOfLines={expanded ? undefined : 1} style={{ paddingLeft: 15 }}>
                  {activity(run)}
                </Txt>
                {meta ? (
                  <Txt size="xs" tone="muted" numberOfLines={1} style={{ paddingLeft: 15 }}>
                    {meta}
                  </Txt>
                ) : null}
                {run.todo && run.todo.total ? (
                  <View style={{ paddingLeft: 15 }}>
                    <ProgressBar value={run.todo.done / run.todo.total} tone={t} height={3} />
                  </View>
                ) : null}
              </Pressable>
              {expanded ? <Detail run={run} sessionId={sessionId} /> : null}
            </View>
          );
        })}
      </View>
    </Stack>
  );
}

function Detail({ run, sessionId }: { run: SubagentRun; sessionId: string }) {
  const { compact } = useUi();
  const live = subagentLive(run);
  const output = useRpcQuery(subagentOutputRpc, { sessionId, runId: run.id }, { refetchInterval: poll(live, 2000) });
  const steer = useRpcMutation(subagentSteerRpc, { invalidates, success: (out) => out.message });
  const control = useRpcMutation(subagentControlRpc, { invalidates, success: (out) => out.message });
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const send = () => {
    if (!message.trim()) return;
    steer.mutate({ sessionId, runId: run.id, message }, { onSuccess: () => setMessage("") });
  };
  const facts = [run.model && (run.thinking ? `${run.model} · ${run.thinking}` : run.model), run.todoId ? `Todo Tree #${run.todoId}` : null, run.branch ? `branch ${run.branch}` : null, run.workflow ? `workflow ${run.workflow}` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <Stack gap={8} style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
      <Txt size="xs">{run.task}</Txt>
      {facts ? (
        <Txt size="xs" tone="muted">
          {facts}
        </Txt>
      ) : null}
      {run.todo?.current ? (
        <Txt size="xs" tone="muted" numberOfLines={2}>
          {`Now: ${run.todo.current}`}
        </Txt>
      ) : null}
      {run.notes.map((note) => (
        <Txt key={note} size="xs" tone="warning">
          {note}
        </Txt>
      ))}
      {output.data?.text ? (
        <CodeBlock text={output.data.text} maxHeight={compact ? undefined : 200} follow={live} />
      ) : output.error ? (
        <ErrorBox title="Cannot read the run" error={output.error} />
      ) : output.isLoading ? null : (
        <Txt size="xs" tone="muted">
          No output yet.
        </Txt>
      )}
      {live ? (
        <>
          <Field value={message} onChangeText={setMessage} placeholder="Steer the run: it reads this after its current tool call" onSubmit={send} />
          <Row gap={6} wrap justify="flex-end">
            {!run.background ? <Button small icon="ArrowDownToLine" label="Background" busy={control.isPending} onPress={() => control.mutate({ sessionId, runId: run.id, action: "background" })} /> : null}
            <Button
              small
              variant="danger"
              icon="Square"
              label={confirm ? "Confirm stop" : "Stop"}
              busy={control.isPending}
              onPress={() => {
                if (!confirm) return setConfirm(true);
                setConfirm(false);
                control.mutate({ sessionId, runId: run.id, action: "stop" });
              }}
            />
            <Button small variant="primary" icon="Send" label="Send" disabled={!message.trim()} busy={steer.isPending} onPress={send} />
          </Row>
        </>
      ) : null}
      <Txt size="xs" tone="muted">
        {run.id}
      </Txt>
    </Stack>
  );
}
