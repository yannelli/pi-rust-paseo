import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import { TODO_LEVELS, TodoTaskSchema, todoEditRpc, type TodoBoard } from "../shared/status";
import { exists, readJson } from "./fsutil";
import { agentDir, runProgram } from "./pi";

const Snapshot = z.object({
  epoch: z.string().min(1),
  revision: z.number().int().nonnegative(),
  nextId: z.number().int().positive(),
  tasks: z.array(TodoTaskSchema.extend({ status: z.enum([...TodoTaskSchema.shape.status.options, "deleted"]) })),
});

/** The board stores tasks in creation order. Show siblings in that order and count only leaves. */
export async function readTodos(sessionId: string | null): Promise<TodoBoard | null> {
  if (!sessionId || !/^[A-Za-z0-9_-]+$/.test(sessionId)) return null;
  const file = path.join(agentDir(), "ext", "todo-tree", "sessions", sessionId, "board.json");
  const raw = await readJson(file).catch(() => null);
  if (!raw) return null;
  const parsed = Snapshot.safeParse(raw);
  if (!parsed.success) return null;
  const { epoch, tasks } = parsed.data;
  if (new Set(tasks.map((t) => t.id)).size !== tasks.length) return null;

  const visible = tasks.filter((task): task is z.infer<typeof TodoTaskSchema> => task.status !== "deleted");
  const children = new Map<number | undefined, typeof visible>();
  for (const task of visible) {
    const siblings = children.get(task.parentId) ?? [];
    siblings.push(task);
    children.set(task.parentId, siblings);
  }
  const rows: TodoBoard["tasks"] = [];
  function visit(parentId: number | undefined, depth: number): TodoBoard["progress"] {
    const progress = { done: 0, total: 0 };
    if (depth === TODO_LEVELS) return progress;
    for (const task of children.get(parentId) ?? []) {
      const row: TodoBoard["tasks"][number] = { ...task, depth };
      rows.push(row);
      if (children.has(task.id)) {
        row.progress = visit(task.id, depth + 1);
        progress.done += row.progress.done;
        progress.total += row.progress.total;
      } else {
        if (task.status === "completed") progress.done++;
        progress.total++;
      }
    }
    return progress;
  }
  const progress = visit(undefined, 0);
  // Orphans, cycles and tasks deeper than the limit leave unreachable rows.
  return rows.length === visible.length ? { epoch, progress, tasks: rows } : null;
}

interface TodoPackage {
  name?: string;
  piMarketplace?: { name?: string };
  pi?: { native?: { command?: string; args?: string[] }[] };
}

/** Only the installed marketplace binary can apply user edits. */
export async function todoBinary(): Promise<string | null> {
  const file = path.join(agentDir(), "marketplace", "packages", "todo-tree", "package.json");
  const manifest = await readJson<TodoPackage>(file).catch(() => null);
  if (manifest?.piMarketplace?.name !== "todo-tree" && manifest?.name !== "@pi-rust-extensions/todo-tree") return null;
  const entries = manifest.pi?.native;
  if (!Array.isArray(entries)) return null;
  const command = entries.find((entry) => entry?.args?.[0] === "todo-tree")?.command;
  return typeof command === "string" && path.isAbsolute(command) && (await exists(command)) ? command : null;
}

export async function applyTodoEdit(sessionId: string | null, { epoch, change }: RpcInput<typeof todoEditRpc>): Promise<RpcOutput<typeof todoEditRpc>> {
  if (!sessionId || (await readTodos(sessionId))?.epoch !== epoch) throw new Error("The Todo Tree board changed. Reopen it and try again.");
  const binary = await todoBinary();
  if (!binary) throw new Error("Install marketplace:todo-tree to edit this board.");
  const result = await runProgram(binary, ["todo-tree", "--user", sessionId], { input: JSON.stringify({ epoch, ...change }), timeoutMs: 10_000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not update Todo Tree.");
  return todoEditRpc.output.parse(JSON.parse(result.stdout));
}
