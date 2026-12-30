import type { RpcInput } from "@getpaseo/plugin";
import { FlatList, Icon } from "@getpaseo/plugin/client/ui";
import { memo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { TODO_LEVELS, todoEditRpc, type AppAgent, type TodoBoard } from "../shared/status";
import { useRpcMutation } from "./queries";
import { Button, Card, Chips, Field, ProgressBar, Row, Stack, Txt, UiModal, useUi } from "./ui";

type Props = { agentId: string; appAgent?: AppAgent; board: TodoBoard & { editable: boolean } };
type Task = TodoBoard["tasks"][number];
type Change = RpcInput<typeof todoEditRpc>["change"];
type Editor = { id: number | "new"; mode: "comment" | "create" | null; text: string };
const newTask: Editor = { id: "new", mode: "create", text: "" };
const statuses = [
  { value: "pending", label: "Pending", icon: "Circle" },
  { value: "in_progress", label: "In progress", icon: "CircleDot" },
  { value: "completed", label: "Done", icon: "CircleCheck" },
] as const;

function taskEditor(id?: number): Editor | null {
  return id === undefined ? null : { id, mode: null, text: "" };
}

// The status popover ticks every second, even when the board hasn't changed.
export const TodoTree = memo(function TodoTree({ agentId, appAgent, board }: Props) {
  const { theme } = useUi();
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
      <UiModal title="Todo Tree" open={open} onClose={() => setOpen(false)} scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
        <Tree agentId={agentId} appAgent={appAgent} board={board} />
      </UiModal>
    </>
  );
});

function Tree({ agentId, appAgent, board }: Props) {
  const { compact } = useUi();
  const { done, total } = board.progress;
  // A row can leave the render window while its draft or save is still active.
  const [editor, select] = useState<Editor | null>(total ? null : newTask);
  const edit = useRpcMutation(todoEditRpc, {
    invalidates: ["status.agent"],
    success: (result) => result.message,
    onSuccess: (_, { change }) => {
      if (change.action === "update") return;
      const id = change.action === "comment" ? change.id : change.parentId;
      select((current) => current?.id === (id ?? "new") ? taskEditor(id) : current);
    },
  });
  const submit = (change: Change) => {
    if (!edit.isPending) edit.mutate({ agentId, agent: appAgent, epoch: board.epoch, change });
  };
  const details = (task?: Task) => editor && (
    <Details task={task} editable={board.editable} editor={editor} select={select} submit={submit} pending={edit.isPending} />
  );
  return (
    <FlatList
      accessibilityLabel="Todo Tree tasks"
      style={{ flex: 1, minHeight: 0 }}
      contentContainerStyle={{ padding: compact ? 12 : 20 }}
      keyboardShouldPersistTaps="handled"
      data={board.tasks}
      keyExtractor={(task) => String(task.id)}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={5}
      ListHeaderComponent={
        <Stack gap={12} style={{ marginBottom: board.tasks.length ? 12 : 0 }}>
          <Row>
            <Txt size="sm" weight="600">{`${done} of ${total} done`}</Txt>
            <View style={{ flex: 1 }}><ProgressBar value={total ? done / total : 0} /></View>
            {board.editable && editor?.id !== "new" ? <Button small icon="Plus" label="Add task" onPress={() => select(newTask)} /> : null}
          </Row>
          {board.editable && editor?.id === "new" ? details() : null}
        </Stack>
      }
      renderItem={({ item, index }) => (
        <TaskRow task={item} first={index === 0} last={index === board.tasks.length - 1} editable={board.editable} select={select}>
          {editor?.id === item.id ? details(item) : null}
        </TaskRow>
      )}
    />
  );
}

type RowProps = {
  task: Task;
  first: boolean;
  last: boolean;
  editable: boolean;
  select: (editor: Editor | null) => void;
  children: ReactNode;
};

const TaskRow = memo(function TaskRow({ task, first, last, editable, select, children }: RowProps) {
  const { theme, compact } = useUi();
  const c = theme.colors;
  const status = statuses.find((s) => s.value === task.status)!;
  const notes = task.comments?.length ?? 0;
  const expandable = editable || notes > 0;
  const expanded = expandable && Boolean(children);
  const meta = [`#${task.id}`, status.label, task.owner && `@${task.owner}`, notes ? `${notes} note${notes === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  const color = task.status === "completed" ? c.statusSuccess : task.status === "in_progress" ? c.foreground : c.foregroundMuted;
  return (
    <Card padded={false} style={{
      gap: 0,
      ...(!first && { borderTopLeftRadius: 0, borderTopRightRadius: 0 }),
      ...(!last && { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }),
    }}>
      <Pressable
        disabled={!expandable}
        accessibilityRole={expandable ? "button" : "text"}
        accessibilityLabel={`${task.subject}, ${meta}`}
        accessibilityState={{ expanded }}
        onPress={() => select(expanded ? null : taskEditor(task.id))}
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
      {expanded ? children : null}
    </Card>
  );
});

type DetailsProps = {
  task?: Task;
  editable: boolean;
  editor: Editor;
  select: (editor: Editor | null) => void;
  submit: (change: Change) => void;
  pending: boolean;
};

function Details({ task, editable, editor, select, submit, pending }: DetailsProps) {
  const { mode, text } = editor;
  const save = () => {
    if (!text.trim()) return;
    if (mode === "comment" && task) submit({ action: "comment", id: task.id, text });
    else submit({ action: "create", parentId: task?.id, subject: text });
  };
  return (
    <Stack gap={12} style={{ padding: task ? 12 : 0 }}>
      {editable && task && !task.progress ? (
        <Chips options={statuses} value={task.status} onChange={(status) => {
          if (status !== task.status) submit({ action: "update", id: task.id, status });
        }} />
      ) : null}
      {task?.comments?.map((note) => (
        <Stack key={note.id} gap={2}>
          <Txt size="xs" tone="muted" weight="600">{`${note.author} · ${new Date(note.at).toLocaleString()}`}</Txt>
          <Txt size="sm" selectable>{note.text}</Txt>
        </Stack>
      ))}
      {editable && mode ? (
        <Stack>
          <Field
            autoFocus={!text}
            value={text}
            onChangeText={(text) => select({ ...editor, text })}
            placeholder={mode === "comment" ? "Write a note" : task ? "Subtask title" : "Task title"}
            multiline={mode === "comment"}
            onSubmit={mode === "create" ? save : undefined}
          />
          <Row justify="flex-end">
            <Button small variant="ghost" label="Cancel" disabled={pending} onPress={() => select(taskEditor(task?.id))} />
            <Button small variant="primary" label={mode === "comment" ? "Post note" : task ? "Add subtask" : "Add task"} busy={pending} disabled={!text.trim()} onPress={save} />
          </Row>
        </Stack>
      ) : editable && task ? (
        <Row wrap>
          <Button small icon="MessageSquarePlus" label="Add note" onPress={() => select({ ...editor, mode: "comment" })} />
          {task.depth + 1 < TODO_LEVELS ? <Button small icon="Plus" label="Add subtask" onPress={() => select({ ...editor, mode: "create" })} /> : null}
        </Row>
      ) : null}
    </Stack>
  );
}
