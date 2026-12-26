// Using extensions from Paseo: their commands (run in a short-lived pi, which can ask the user
// through Paseo) and their config files.
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  CommandDialog,
  CommandStep,
  ExtensionCommand,
  ExtensionCommandResult,
  extensionCommandAnswerRpc,
  extensionCommandRunRpc,
  extensionCommandStartRpc,
  extensionCommandStopRpc,
  extensionCommandsRpc,
  extensionConfigReadRpc,
  extensionConfigWriteRpc,
} from "../shared/contracts";
import { prettyJson, readText, writeAtomic } from "./fsutil";
import { agentDir, projectDir } from "./pi";
import { type PiRpc, withPiRpc } from "./rpc";
import { projectTrusted } from "./trust";

// Commands --------------------------------------------------------------------------------------

/** One entry of pi's `get_commands`: an extension command, a prompt template, or a `skill:` command. */
export interface PiCommand {
  name?: string;
  description?: string;
  source?: string;
  sourceInfo?: { path?: string; source?: string; scope?: string };
}

const commandCache = new Map<string, { at: number; commands: PiCommand[] }>();
const COMMAND_TTL_MS = 60_000;

/** pi's commands in `cwd`, from a short-lived pi, cached for a minute. */
export async function piCommands(cwd: string, refresh = false): Promise<PiCommand[]> {
  const cached = commandCache.get(cwd);
  if (!refresh && cached && Date.now() - cached.at < COMMAND_TTL_MS) return cached.commands;
  const response = await withPiRpc(cwd, (rpc) => rpc.request({ type: "get_commands" }));
  const commands = ((response.data as { commands?: unknown[] } | undefined)?.commands ?? []) as PiCommand[];
  commandCache.set(cwd, { at: Date.now(), commands });
  return commands;
}

/** Drops the cached command lists, after a change that adds or removes commands, skills, or prompts. */
export function forgetCommands(): void {
  commandCache.clear();
}

async function listCommands(cwd: string, refresh = false): Promise<ExtensionCommand[]> {
  return (await piCommands(cwd, refresh))
    .filter((command) => command.source === "extension" && command.name && command.sourceInfo?.path && !command.sourceInfo.path.startsWith("builtin:"))
    .map((command) => ({ name: command.name!, description: command.description ?? "", extension: command.sourceInfo!.path! }));
}

export async function extensionCommands({ cwd, refresh }: RpcInput<typeof extensionCommandsRpc>): Promise<RpcOutput<typeof extensionCommandsRpc>> {
  try {
    return { commands: await listCommands(cwd ?? process.cwd(), refresh), error: null };
  } catch (error) {
    return { commands: [], error: (error as Error).message };
  }
}

/** Notices pi sends while it shuts a session down; they are not the command's output. */
const SHUTDOWN_NOISE = /exited with signal|session_shutdown/;

async function requireCommand(cwd: string, command: string): Promise<void> {
  const known = await listCommands(cwd);
  if (!known.some((entry) => entry.name === command)) throw new Error(`/${command} is not a command of an installed extension.`);
}

/**
 * Runs `/<command> <args>` of an installed extension in a temporary pi session and returns what
 * the extension reported. A command that starts an agent turn is stopped: nobody watches this session.
 */
export async function runExtensionCommand({ cwd, command, args }: RpcInput<typeof extensionCommandRunRpc>): Promise<RpcOutput<typeof extensionCommandRunRpc>> {
  const dir = cwd ?? process.cwd();
  await requireCommand(dir, command);
  return runSlash(dir, command, args);
}

/** Runs `/<command> <args>` in a temporary pi session in `cwd` and cancels its dialogs; see `runExtensionCommand`. */
export function runSlash(cwd: string, command: string, args: string, timeoutMs?: number): Promise<ExtensionCommandResult> {
  return withPiRpc(cwd, (rpc) => slash(rpc, command, args), timeoutMs);
}

function commandOutput(rpc: PiRpc, firstNotice: number) {
  return rpc.notices.slice(firstNotice).filter((notice) => !SHUTDOWN_NOISE.test(notice.text));
}

async function slash(rpc: PiRpc, command: string, args: string): Promise<ExtensionCommandResult> {
  // Extensions may notify or ask while pi starts; only what follows the command is its output.
  const firstNotice = rpc.notices.length;
  const dialogsBefore = rpc.dialogs;
  const response = await rpc.request({ type: "prompt", message: `/${command}${args.trim() ? ` ${args.trim()}` : ""}` });
  // A question of the command comes before pi answers it; later ones come from other
  // extensions reacting to the run, such as hooks asking to run.
  const neededUi = rpc.dialogs > dialogsBefore;
  const data = (response.data ?? {}) as { disposition?: string; agentInvoked?: boolean };
  if (data.agentInvoked) await rpc.request({ type: "abort" });
  // Extensions may notify just after pi answers; give them a moment.
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (response.success === false) {
    return { disposition: "error", agentInvoked: false, output: [{ level: "error", text: String(response.error ?? "pi refused the command") }], neededUi };
  }
  return { disposition: data.disposition ?? "handled", agentInvoked: Boolean(data.agentInvoked), output: commandOutput(rpc, firstNotice), neededUi };
}

// Interactive commands ----------------------------------------------------------------------------

/** How long a dialog waits for the user before the plugin stops the command. */
const DIALOG_IDLE_MS = 5 * 60_000;
/** How long pi may work between dialogs. */
const COMMAND_WORK_MS = 60_000;
/** pi drops a dialog when its own timeout ends; the plugin drops it a little earlier, so no late answer counts. */
const DIALOG_EXPIRY_MARGIN_MS = 250;

interface WaitingDialog {
  dialog: CommandDialog;
  expiresAt: number | null;
  timer?: NodeJS.Timeout;
}

interface CommandSession {
  id: string;
  command: string;
  idleMs: number;
  rpc: PiRpc | null;
  firstNotice: number;
  /** Dialogs in the order pi opened them; the client answers the first. */
  dialogs: WaitingDialog[];
  outcome: { result: ExtensionCommandResult } | { error: Error } | null;
  timer?: NodeJS.Timeout;
  stop(error: Error): void;
  /** Steps that wait for the next change. */
  waiters: Array<() => void>;
}

const commandSessions = new Map<string, CommandSession>();

function dialogFrom(record: Record<string, unknown>): CommandDialog {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    id: String(record.id),
    method: record.method as CommandDialog["method"],
    title: text(record.title) ?? "",
    message: text(record.message),
    options: Array.isArray(record.options) ? record.options.map((option) => (typeof option === "string" ? option : JSON.stringify(option))) : [],
    placeholder: text(record.placeholder),
    prefill: text(record.prefill),
    secret: record.secret === true,
    timeoutMs: typeof record.timeout === "number" && record.timeout > 0 ? record.timeout : null,
  };
}

/**
 * Wakes the steps that wait on the session and restarts the time limit of its state: an unanswered
 * dialog, pi at work, or a result nobody collected.
 */
function changed(session: CommandSession): void {
  clearTimeout(session.timer);
  // A finished command keeps its result for the default idle time, whatever its dialogs' idle time.
  session.timer = session.outcome
    ? setTimeout(() => commandSessions.delete(session.id), DIALOG_IDLE_MS)
    : session.dialogs.length
      ? setTimeout(() => endSession(session, new Error(`Nobody answered /${session.command} in time, so it was stopped. Run it again.`)), session.idleMs)
      : setTimeout(() => endSession(session, new Error("pi did not answer in time")), COMMAND_WORK_MS);
  session.timer.unref();
  for (const wake of session.waiters.splice(0)) wake();
}

function dropDialog(session: CommandSession, id: string): WaitingDialog | null {
  const index = session.dialogs.findIndex((waiting) => waiting.dialog.id === id);
  if (index < 0) return null;
  const [waiting] = session.dialogs.splice(index, 1);
  clearTimeout(waiting.timer);
  return waiting;
}

/** Stops the session's pi; its error answers the next step. */
function endSession(session: CommandSession, error: Error): void {
  for (const waiting of session.dialogs) clearTimeout(waiting.timer);
  session.dialogs = [];
  session.stop(error);
}

/** The next dialog of the session or its result; waits while pi works. */
async function nextStep(session: CommandSession): Promise<CommandStep> {
  for (;;) {
    const { outcome } = session;
    if (outcome) {
      commandSessions.delete(session.id);
      clearTimeout(session.timer);
      if ("error" in outcome) throw outcome.error;
      return { status: "done", result: outcome.result };
    }
    const waiting = session.dialogs[0];
    if (waiting && session.rpc) {
      const timeoutMs = waiting.expiresAt === null ? null : Math.max(0, waiting.expiresAt - Date.now());
      return { status: "waiting", session: session.id, dialog: { ...waiting.dialog, timeoutMs }, output: commandOutput(session.rpc, session.firstNotice) };
    }
    await new Promise<void>((resolve) => session.waiters.push(resolve));
  }
}

/** Starts `/<command> <args>` in a pi that stays up while the command waits on a dialog. */
export function startCommandSession(cwd: string, command: string, args: string, idleMs = DIALOG_IDLE_MS): Promise<CommandStep> {
  let stop: (error: Error) => void = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = reject;
  });
  const session: CommandSession = {
    id: randomUUID(),
    command,
    idleMs,
    rpc: null,
    firstNotice: 0,
    dialogs: [],
    outcome: null,
    stop,
    waiters: [],
  };
  commandSessions.set(session.id, session);
  withPiRpc(
    cwd,
    (rpc) => {
      session.rpc = rpc;
      session.firstNotice = rpc.notices.length;
      rpc.onDialog = (record) => {
        const waiting: WaitingDialog = { dialog: dialogFrom(record), expiresAt: null };
        if (waiting.dialog.timeoutMs !== null) {
          const lifetime = Math.max(0, waiting.dialog.timeoutMs - DIALOG_EXPIRY_MARGIN_MS);
          waiting.expiresAt = Date.now() + lifetime;
          waiting.timer = setTimeout(() => {
            if (dropDialog(session, waiting.dialog.id)) changed(session);
          }, lifetime);
          waiting.timer.unref();
        }
        session.dialogs.push(waiting);
        changed(session);
      };
      return Promise.race([slash(rpc, command, args), stopped]);
    },
    null,
  )
    .then(
      (result) => ({ result }),
      (error: Error) => ({ error }),
    )
    .then((outcome) => {
      session.outcome = outcome;
      changed(session);
    });
  changed(session);
  return nextStep(session);
}

function sessionOf(id: string): CommandSession {
  const session = commandSessions.get(id);
  if (!session) throw new Error("This command is no longer running. Run it again.");
  return session;
}

export async function startExtensionCommand({ cwd, command, args }: RpcInput<typeof extensionCommandStartRpc>): Promise<RpcOutput<typeof extensionCommandStartRpc>> {
  const dir = cwd ?? process.cwd();
  await requireCommand(dir, command);
  return startCommandSession(dir, command, args);
}

export async function answerExtensionCommand({ session: id, dialog, answer }: RpcInput<typeof extensionCommandAnswerRpc>): Promise<RpcOutput<typeof extensionCommandAnswerRpc>> {
  const session = sessionOf(id);
  if (dropDialog(session, dialog)) {
    session.rpc?.respond(dialog, answer);
    changed(session);
  }
  return nextStep(session);
}

export function stopExtensionCommand({ session: id }: RpcInput<typeof extensionCommandStopRpc>): RpcOutput<typeof extensionCommandStopRpc> {
  const session = commandSessions.get(id);
  if (session) {
    commandSessions.delete(id);
    endSession(session, new Error(`/${session.command} was stopped.`));
  }
  return { stopped: Boolean(session) };
}

/** Stops every interactive command, when the plugin unloads. */
export function stopCommandSessions(): void {
  for (const session of commandSessions.values()) endSession(session, new Error("The plugin stopped."));
  commandSessions.clear();
}

// Config files ----------------------------------------------------------------------------------

function configPath(name: string, scope: "global" | "project", cwd?: string): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error(`Invalid extension name ${name}.`);
  if (scope === "global") return path.join(agentDir(), "ext", `${name}.json`);
  if (!cwd) throw new Error("A workspace config needs a working directory.");
  return path.join(projectDir(cwd), "ext", `${name}.json`);
}

export async function readExtensionConfig({ name, cwd }: RpcInput<typeof extensionConfigReadRpc>): Promise<RpcOutput<typeof extensionConfigReadRpc>> {
  const files = [];
  for (const scope of cwd ? (["global", "project"] as const) : (["global"] as const)) {
    const file = configPath(name, scope, cwd);
    const text = await readText(file);
    files.push({ scope, path: file, exists: text !== null, text: text ?? "{}\n" });
  }
  return { files };
}

export async function writeExtensionConfig({ name, scope, cwd, text }: RpcInput<typeof extensionConfigWriteRpc>): Promise<RpcOutput<typeof extensionConfigWriteRpc>> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`The config is not valid JSON: ${(error as Error).message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The config must be a JSON object.");
  if (scope === "project" && cwd && !projectTrusted(cwd)) throw new Error("pi does not trust this workspace, so it would ignore this file.");
  const file = configPath(name, scope, cwd);
  await writeAtomic(file, prettyJson(value));
  return { path: file };
}
