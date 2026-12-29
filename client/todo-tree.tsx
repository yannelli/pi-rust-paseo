import { FlatList, Icon } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useState, type ReactNode } from "react";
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

// The status popover ticks every second, even when the board hasn't changed.
export const TodoTree = memo(function TodoTree({ agentId, board }: Props) {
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
        {open ? <Tree agentId={agentId} board={board} /> : null}
      </UiModal>
    </>
  );
});

function Tree({ agentId, board }: Props) {
  const { compact } = useUi();
  const { done, total } = board.progress;
  const editor = useEditor({ agentId, board });
  const adding = board.editable && editor.selected === null && editor.draft !== null;
  return (
    <FlatList
      style={{ flex: 1, minHeight: 0 }}
      contentContainerStyle={{ padding: compact ? 12 : 20 }}
      keyboardShouldPersistTaps="handled"
      data={board.tasks}
      keyExtractor={(task) => String(task.id)}
      initialNumToRender={12}
      windowSize={5}
      ListHeaderComponent={
        <Stack gap={12} style={{ marginBottom: board.tasks.length ? 12 : 0 }}>
          <Row>
            <Txt size="sm" weight="600">{`${done} of ${total} done`}</Txt>
            <View style={{ flex: 1 }}><ProgressBar value={total ? done / total : 0} /></View>
            {board.editable && !adding ? <Button small icon="Plus" label="Add task" onPress={editor.addTask} /> : null}
          </Row>
          {adding ? <Details editor={editor} /> : null}
        </Stack>
      }
      renderItem={({ item, index }) => (
        <TaskRow task={item} first={index === 0} last={index === board.tasks.length - 1} editable={board.editable} select={editor.select}>
          {editor.selected === item.id ? <Details editor={editor} task={item} /> : null}
        </TaskRow>
      )}
    />
  );
}

const TaskRow = memo(function TaskRow({ task, first, last, editable, select, children }: {
  task: Task;
  first: boolean;
  last: boolean;
  editable: boolean;
  select: (id: number | null) => void;
  children: ReactNode;
}) {
  const { theme, compact } = useUi();
  const c = theme.colors;
  const status = statuses.find((s) => s.value === task.status)!;
  const notes = task.comments?.length ?? 0;
  const expandable = editable || notes > 0;
  const expanded = expandable && !!children;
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
      {expanded ? children : null}
    </Card>
  );
});

// Keep the draft and pending edit in the modal because off-screen rows can unmount.
function useEditor({ agentId, board }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ mode: "comment" | "create"; text: string } | null>(
    board.progress.total ? null : { mode: "create", text: "" },
  );
  const select = useCallback((id: number | null) => {
    setSelected(id);
    setDraft(null);
  }, []);
  const addTask = () => {
    setSelected(null);
    setDraft({ mode: "create", text: "" });
  };
  const edit = useRpcMutation(todoEditRpc, {
    invalidates: ["status.agent"],
    success: (result) => result.message,
  });
  return { selected, select, addTask, draft, setDraft, edit, editable: board.editable, target: { agentId, epoch: board.epoch } };
}

function Details({ editor, task }: { editor: ReturnType<typeof useEditor>; task?: Task }) {
  const { editable, draft, setDraft, edit, target } = editor;
  const save = () => {
    if (!draft?.text.trim() || edit.isPending) return;
    const change = draft.mode === "comment" && task
      ? { action: "comment" as const, id: task.id, text: draft.text }
      : { action: "create" as const, parentId: task?.id, subject: draft.text };
    edit.mutate({ ...target, change }, {
      onSuccess: () => setDraft((current) => current === draft ? null : current),
    });
  };
  return (
    <Stack gap={12} style={{ padding: task ? 12 : 0 }}>
      {editable && task && !task.progress ? (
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
      {editable && draft ? (
        <Stack>
          <Field
            autoFocus={!draft.text}
            value={draft.text}
            onChangeText={(text) => setDraft({ ...draft, text })}
            placeholder={draft.mode === "comment" ? "Write a note" : task ? "Subtask title" : "Task title"}
            multiline={draft.mode === "comment"}
            onSubmit={draft.mode === "create" ? save : undefined}
          />
          <Row justify="flex-end">
            <Button small variant="ghost" label="Cancel" disabled={edit.isPending} onPress={() => setDraft(null)} />
            <Button small variant="primary" label={draft.mode === "comment" ? "Post note" : task ? "Add subtask" : "Add task"} busy={edit.isPending} disabled={!draft.text.trim()} onPress={save} />
          </Row>
        </Stack>
      ) : editable && task ? (
        <Row wrap>
          <Button small icon="MessageSquarePlus" label="Add note" onPress={() => setDraft({ mode: "comment", text: "" })} />
          {task.depth + 1 < TODO_LEVELS ? <Button small icon="Plus" label="Add subtask" onPress={() => setDraft({ mode: "create", text: "" })} /> : null}
        </Row>
      ) : null}
    </Stack>
  );
}
