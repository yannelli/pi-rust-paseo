// A pi session file as Paseo timeline items, read as it grows.
import { open } from "node:fs/promises";
import type { ProviderTimelineItem, ProviderToolCallDetail } from "@getpaseo/plugin/server/provider";

/** Paseo reads the same amount of a child transcript in its own pi provider. */
export const MAX_CHILD_BYTES = 2 * 1024 * 1024;
export const MAX_CHILD_ITEMS = 200;
const MAX_TEXT = 20_000;

export type ChildItem = ProviderTimelineItem;
type ToolDetail = ProviderToolCallDetail;

interface ContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

interface SessionLine {
  type?: string;
  id?: string;
  message?: {
    role?: string;
    content?: string | ContentBlock[];
    toolCallId?: string;
    toolName?: string;
    isError?: boolean;
  };
}

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

function textOf(content: string | ContentBlock[] | undefined): string {
  if (typeof content === "string") return content;
  return (content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toolDetail(name: string, args: Record<string, unknown>, result: string | undefined): ToolDetail {
  const filePath = str(args.path) ?? str(args.file_path) ?? str(args.filePath);
  switch (name) {
    case "bash":
      return { type: "shell", command: str(args.command) ?? "", ...(result === undefined ? {} : { output: clip(result) }) };
    case "read":
      if (filePath) return { type: "read", filePath, ...(result === undefined ? {} : { content: clip(result) }) };
      break;
    case "edit":
      if (filePath) {
        const edits = Array.isArray(args.edits) ? (args.edits as Record<string, unknown>[]) : [];
        const first = edits[0] ?? args;
        return { type: "edit", filePath, oldString: str(first.oldText) ?? str(first.old_string), newString: str(first.newText) ?? str(first.new_string) };
      }
      break;
    case "write":
      if (filePath) return { type: "write", filePath, content: clip(str(args.content) ?? "") };
      break;
    case "grep":
    case "find":
    case "ls":
      return { type: "search", query: str(args.pattern) ?? str(args.path) ?? "", ...(result === undefined ? {} : { content: clip(result) }) };
    case "subagent":
    case "subagent_workflow":
      return { type: "sub_agent", subAgentType: str(args.agent) ?? (name === "subagent_workflow" ? "workflow" : undefined), description: str(args.task) ?? str(args.name), log: "" };
  }
  const input = JSON.stringify(args);
  return { type: "plain_text", label: name, text: clip(result ?? (input === "{}" ? "" : input)), icon: "wrench" };
}

/** Maps pi session lines to Paseo timeline items, keeping the tool calls that wait for a result. */
export class TranscriptMapper {
  private readonly calls = new Map<string, { name: string; args: Record<string, unknown> }>();

  map(line: string): ChildItem[] {
    let entry: SessionLine;
    try {
      entry = JSON.parse(line) as SessionLine;
    } catch {
      return [];
    }
    const message = entry.type === "message" ? entry.message : undefined;
    if (!message?.role) return [];
    const base = entry.id ?? "";
    if (message.role === "user") {
      const text = textOf(message.content).trim();
      return text ? [{ type: "user_message", id: `${base}:user`, text: clip(text) }] : [];
    }
    if (message.role === "assistant") {
      const items: ChildItem[] = [];
      const blocks = Array.isArray(message.content) ? message.content : [];
      blocks.forEach((block, index) => {
        if (block.type === "text" && block.text?.trim()) {
          items.push({ type: "assistant_message", id: `${base}:${index}`, text: clip(block.text) });
        } else if (block.type === "thinking" && block.thinking?.trim()) {
          items.push({ type: "reasoning", id: `${base}:${index}`, text: clip(block.thinking) });
        } else if (block.type === "toolCall" && block.id && block.name) {
          const args = block.arguments ?? {};
          this.calls.set(block.id, { name: block.name, args });
          items.push({ type: "tool_call", id: `tool:${block.id}`, callId: block.id, name: block.name, detail: toolDetail(block.name, args, undefined), status: "running", error: null });
        }
      });
      return items;
    }
    if (message.role === "toolResult" && message.toolCallId) {
      const call = this.calls.get(message.toolCallId);
      this.calls.delete(message.toolCallId);
      const name = call?.name ?? message.toolName ?? "tool";
      const text = textOf(message.content);
      const row = { type: "tool_call" as const, id: `tool:${message.toolCallId}`, callId: message.toolCallId, name, detail: toolDetail(name, call?.args ?? {}, text) };
      return [message.isError === true ? { ...row, status: "failed", error: clip(text) } : { ...row, status: "completed", error: null }];
    }
    return [];
  }
}

/** Reads an append-only pi session file from where the last read stopped. */
export class TranscriptFollower {
  private offset = 0;
  private pending = Buffer.alloc(0);
  private items = 0;
  private readonly mapper = new TranscriptMapper();

  constructor(readonly file: string) {}

  async readNew(): Promise<ChildItem[]> {
    if (this.offset >= MAX_CHILD_BYTES || this.items >= MAX_CHILD_ITEMS) return [];
    let handle;
    try {
      handle = await open(this.file, "r");
    } catch {
      return [];
    }
    try {
      const size = Math.min((await handle.stat()).size, MAX_CHILD_BYTES) - this.offset;
      if (size <= 0) return [];
      const buffer = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buffer, 0, size, this.offset);
      this.offset += bytesRead;
      const data = Buffer.concat([this.pending, buffer.subarray(0, bytesRead)]);
      const end = data.lastIndexOf(10);
      if (end < 0) {
        this.pending = data;
        return [];
      }
      this.pending = data.subarray(end + 1);
      const out: ChildItem[] = [];
      for (const line of data.subarray(0, end).toString("utf8").split("\n")) {
        if (this.items >= MAX_CHILD_ITEMS) break;
        for (const item of this.mapper.map(line)) {
          // A tool result replaces its running row under the same id; only new rows count.
          if (!(item.type === "tool_call" && item.status !== "running")) this.items += 1;
          out.push(item);
          if (this.items >= MAX_CHILD_ITEMS) break;
        }
      }
      return out;
    } finally {
      await handle.close();
    }
  }
}
