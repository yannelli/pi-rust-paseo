import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { TODO_LEVELS, todoEditRpc, type TodoBoard } from "../shared/status";
import { useRpcMutation } from "./queries";
import { Button, Card, Chips, Field, ProgressBar, Row, Stack, Txt, UiModal, useUi } from "./ui";

type Props = { agentId: string; board: TodoBoard & { editable: boolean } };
type Task = TodoBoard["tasks"][number];
const statuses = [
  { value: "pending", label: "Pending", icon: "Circle" },
  { value: "in_progress", label: "In progress", icon: "CircleDot" },
  { value: "completed", label: "Done", icon: "CircleCheck" },
] as const;

export function TodoTree({ agentId, board }: Props) {
  const { theme, compact } = useUi();
  const [open, setOpen] = useState(false);
  const { done, total } = board.progress;
  const current = board.tasks.find((task) => !task.progress && task.status === "in_progress");
  return (
    <>
      <Card accessibilityLabel="Open Todo Tree" onPress={() => setOpen(true)} style={{ padding: 10, gap: 6 }}>
        <Row>
          <Icon name="ListTree" size={15} color={theme.colors.foregroundMuted} />
          <Txt size="sm" weight="600" style={{ flex: 1 }}>Todo Tree</Txt>
          <Txt size="xs" tone="muted">{total ? `${done}/${total} done` : board.editable ? "Add task" : "No tasks"}</Txt>
          <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
        </Row>
        {total ? <ProgressBar value={done / total} height={3} /> : null}
        {current ? <Txt size="xs" tone="muted" numberOfLines={1}>{current.owner ? `${current.subject} · @${current.owner}` : current.subject}</Txt> : null}
      </Card>
      <UiModal title="Todo Tree" open={open} onClose={() => setOpen(false)} contentContainerStyle={{ padding: compact ? 12 : 20, gap: 12 }}>
        <Tree agentId={agentId} board={board} />
      </UiModal>
    </>
  );
}

function Tree({ agentId, board }: Props) {
  const { theme, compact } = useUi();
  const c = theme.colors;
  const { done, total } = board.progress;
  const [selected, select] = useState<number | "new" | null>(total ? null : "new");
  return (
    <>
      <Row>
        <Txt size="sm" weight="600">{`${done} of ${total} done`}</Txt>
        <View style={{ flex: 1 }}><ProgressBar value={total ? done / total : 0} /></View>
        {board.editable && selected !== "new" ? <Button small icon="Plus" label="Add task" onPress={() => select("new")} /> : null}
      </Row>
      {board.editable && selected === "new" ? <Details agentId={agentId} board={board} close={() => select(null)} /> : null}
      {board.tasks.length ? (
        <Card padded={false} style={{ gap: 0 }}>
          {board.tasks.map((task, index) => {
            const status = statuses.find((s) => s.value === task.status)!;
            const notes = task.comments?.length ?? 0;
            const expandable = board.editable || notes > 0;
            const expanded = expandable && selected === task.id;
            const meta = [`#${task.id}`, status.label, task.owner && `@${task.owner}`, notes ? `${notes} note${notes === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
            const color = task.status === "completed" ? c.statusSuccess : task.status === "in_progress" ? c.foreground : c.foregroundMuted;
            return (
              <View key={task.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: c.border }}>
                <Pressable
                  disabled={!expandable}
                  accessibilityRole={expandable ? "button" : "text"}
                  accessibilityLabel={`${task.subject}, ${meta}`}
                  accessibilityState={{ expanded }}
                  onPress={() => select(expanded ? null : task.id)}
                  style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                    padding: 12,
                    paddingLeft: 12 + task.depth * (compact ? 14 : 20),
                    backgroundColor: hovered || expanded ? c.surface2 : "transparent",
                  })}
                >
                  <Row>
                    <Icon name={status.icon} size={16} color={color} />
                    <Stack gap={1} style={{ flex: 1 }}>
                      <Txt size="sm" weight="600" numberOfLines={expandable && !expanded ? 2 : undefined}>{task.subject}</Txt>
                      <Txt size="xs" tone="muted" numberOfLines={expandable && !expanded ? 1 : undefined}>{meta}</Txt>
                    </Stack>
                    {task.progress ? <Txt size="sm" tone="muted">{`${task.progress.done}/${task.progress.total}`}</Txt> : null}
                    {expandable ? <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={c.foregroundMuted} /> : null}
                  </Row>
                </Pressable>
                {expanded ? <Details agentId={agentId} board={board} task={task} close={() => select(null)} /> : null}
              </View>
            );
          })}
        </Card>
      ) : null}
    </>
  );
}

function Details({ agentId, board, task, close }: Props & { task?: Task; close: () => void }) {
  const [mode, setMode] = useState<"comment" | "create" | null>(task ? null : "create");
  const [text, setText] = useState("");
  const target = { agentId, epoch: board.epoch };
  const reset = () => {
    setText("");
    if (task) setMode(null);
    else close();
  };
  const edit = useRpcMutation(todoEditRpc, {
    invalidates: ["status.agent"],
    success: (result) => result.message,
    onSuccess: (_, input) => {
      if (input.change.action !== "update") reset();
    },
  });
  const save = () => {
    if (!text.trim() || edit.isPending) return;
    const change = mode === "comment" && task
      ? { action: "comment" as const, id: task.id, text }
      : { action: "create" as const, parentId: task?.id, subject: text };
    edit.mutate({ ...target, change });
  };
  return (
    <Stack gap={12} style={{ padding: task ? 12 : 0 }}>
      {board.editable && task && !task.progress ? (
        <Chips options={statuses} value={task.status} onChange={(status) => {
          if (!edit.isPending && status !== task.status) edit.mutate({ ...target, change: { action: "update", id: task.id, status } });
        }} />
      ) : null}
      {task?.comments?.map((note) => (
        <Stack key={note.id} gap={2}>
          <Txt size="xs" tone="muted" weight="600">{`${note.author} · ${new Date(note.at).toLocaleString()}`}</Txt>
          <Txt size="sm" selectable>{note.text}</Txt>
        </Stack>
      ))}
      {board.editable && mode ? (
        <Stack>
          <Field
            autoFocus
            value={text}
            onChangeText={setText}
            placeholder={mode === "comment" ? "Write a note" : task ? "Subtask title" : "Task title"}
            multiline={mode === "comment"}
            onSubmit={mode === "create" ? save : undefined}
          />
          <Row justify="flex-end">
            <Button small variant="ghost" label="Cancel" disabled={edit.isPending} onPress={reset} />
            <Button small variant="primary" label={mode === "comment" ? "Post note" : task ? "Add subtask" : "Add task"} busy={edit.isPending} disabled={!text.trim()} onPress={save} />
          </Row>
        </Stack>
      ) : board.editable && task ? (
        <Row wrap>
          <Button small icon="MessageSquarePlus" label="Add note" onPress={() => setMode("comment")} />
          {task.depth + 1 < TODO_LEVELS ? <Button small icon="Plus" label="Add subtask" onPress={() => setMode("create")} /> : null}
        </Row>
      ) : null}
    </Stack>
  );
}
