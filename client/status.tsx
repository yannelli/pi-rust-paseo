import { useAgent, useWorkspace, type PluginComposerPillItemProps, type PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { isActive, statusLabel, type RunSummary } from "../shared/runs";
import {
  agentStatusRpc,
  bgLabel,
  isBad,
  isPiProvider,
  pillLabel,
  pillVisible,
  statusSummaryRpc,
  taskLogRpc,
  taskStopRpc,
  type BgTask,
  type Goal,
  type Timer,
} from "../shared/status";
import { formatDuration } from "../shared/workflow";
import { workspaceTitle } from "../shared/workspaces";
import { useAppAgent } from "./app-agent";
import { piRustIcon } from "./brand";
import { QuickAction, SessionControls } from "./composer";
import { openManager, openPluginSettings, openRun } from "./host";
import { poll, useRpcMutation, useRpcQuery } from "./queries";
import { ApprovalButtons, useNow } from "./runs";
import { DeferredStatus } from "./status-deferred";
import { TodoTree } from "./todo-tree";
import { Subagents } from "./subagents";
import {
  Badge,
  BrandMark,
  Button,
  CodeBlock,
  ErrorBox,
  ProgressBar,
  Row,
  Spinner,
  StatusDot,
  Stack,
  Txt,
  UiProvider,
  errorMessage,
  runTone,
  tint,
  useUi,
  type Tone,
} from "./ui";

export function StatusPill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const provider = useAgent(agentId, (agent) => agent.provider);
  const appAgent = useAppAgent(agentId);
  const summaries = useRpcQuery(statusSummaryRpc, { agent: appAgent.agent }, { enabled: !appAgent.loading, refetchInterval: 3000 });
  const summary = summaries.data?.agents.find((entry) => entry.agentId === agentId);
  if (summary ? !pillVisible(summary) : !isPiProvider(provider)) return null;

  const label = summary ? pillLabel(summary) : "Pi Rust";
  let icon: string | { svg: string } = { svg: piRustIcon };
  if (summary) {
    if (summary.runs.approvals) icon = "Hand";
    else if (summary.tasks.failed) icon = "CircleAlert";
    else if (summary.tasks.running || summary.runs.active || summary.subagents.active || summary.goal?.status === "active") icon = "Activity";
  }
  return <ComposerPill icon={icon} label={label} title={label === "Pi Rust" ? label : `Pi Rust: ${label}`} onPress={() => openPopover(StatusPopover)} />;
}

export function StatusPopover(props: PluginComposerPillPopoverProps) {
  return (
    <UiProvider theme={props.theme} compact={props.layout.compact}>
      <AgentStatus {...props} />
    </UiProvider>
  );
}

function since(ms: number | null, now: number): string {
  return ms ? formatDuration((now - ms) / 1000) : "";
}

function SectionTitle({ icon, title, count }: { icon: string; title: string; count?: number }) {
  const { theme } = useUi();
  return (
    <Row gap={6}>
      <Icon name={icon} size={13} color={theme.colors.foregroundMuted} />
      <Txt size="sm" weight="600" style={{ flexShrink: 1 }}>
        {title}
      </Txt>
      {count ? (
        <Txt size="xs" tone="muted">
          {String(count)}
        </Txt>
      ) : null}
    </Row>
  );
}

function List({ children }: { children: ReactNode }) {
  const { theme } = useUi();
  return <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, overflow: "hidden", backgroundColor: theme.colors.surface1 }}>{children}</View>;
}

function AgentStatus({ agentId, workspaceId, close }: PluginComposerPillPopoverProps) {
  const { compact, theme } = useUi();
  const toast = useToast();
  const workspace = useWorkspace(workspaceId, ({ projectDisplayName, branch, name, title }) =>
    workspaceTitle({ projectName: projectDisplayName, label: (projectDisplayName ? branch : title) || name || projectDisplayName || "" }),
  );
  const appAgent = useAppAgent(agentId);
  const status = useRpcQuery(agentStatusRpc, { agentId, agent: appAgent.agent }, { enabled: !appAgent.loading, refetchInterval: 1500 });
  const data = status.data;
  const sessionId = data?.agent.sessionId;
  const approvals = (data?.runs ?? []).filter((run) => isActive(run.status) && !run.stale && run.approval);
  const empty = data && !data.todos && !data.tasks.length && !data.subagents.length && !data.runs.length && !data.goals.length && !data.timers.length;
  const now = useNow(Boolean(data && !empty));
  const open = (tab: "overview" | "runs") => {
    close();
    openManager({ tab, cwd: data?.agent.cwd });
  };
  return (
    <View style={{ width: compact ? "100%" : 400, maxWidth: "100%", minHeight: 0, flexShrink: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ padding: compact ? 16 : 14, gap: 16 }}>
        <Row gap={10}>
          <BrandMark size={20} />
          <Stack gap={1} style={{ flex: 1, minWidth: 0 }}>
            {!compact || !workspace ? <Txt weight="600">Pi Rust</Txt> : null}
            {workspace ? <Txt size={compact ? "md" : "sm"} tone={compact ? "default" : "muted"} numberOfLines={1}>{workspace}</Txt> : null}
          </Stack>
          {sessionId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy Pi session ID"
              onPress={() => void copyText(sessionId).then(() => toast.show("Session ID copied"), (error) => toast.error(errorMessage(error)))}
              style={({ pressed }) => ({ minHeight: compact ? 44 : 32, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
            >
              <Row gap={6}>
                <Txt size="sm" tone="muted">{sessionId.slice(0, 8)}</Txt>
                <Icon name="Copy" size={14} color={theme.colors.foregroundMuted} />
              </Row>
            </Pressable>
          ) : null}
        </Row>
        {status.isPending && !status.error ? <Spinner /> : null}
        {status.error ? <ErrorBox error={status.error} /> : null}
        {approvals.map((run) => <Approval key={run.id} run={run} />)}
        {data?.agent.isPi ? <SessionControls agentId={agentId} cwd={data.agent.cwd} close={close} /> : null}
        <Row gap={6} wrap>
          <QuickAction icon="LayoutDashboard" label="Overview" onPress={() => open("overview")} />
          <QuickAction icon="Activity" label="Runs" onPress={() => open("runs")} />
          <QuickAction icon="Settings" label="Settings" onPress={() => { close(); openPluginSettings(); }} />
        </Row>
        {data?.todos ? <TodoTree key={data.todos.epoch} agentId={agentId} appAgent={appAgent.agent} board={data.todos} /> : null}
        {data && data.subagents.length > 0 && sessionId ? <Subagents runs={data.subagents} sessionId={sessionId} now={now} /> : null}
        {data && data.tasks.length > 0 && sessionId ? <Tasks tasks={data.tasks} sessionId={sessionId} now={now} /> : null}
        {data && data.runs.length > 0 ? <Runs runs={data.runs} now={now} close={close} /> : null}
        {data && data.goals.length > 0 ? <Goals goals={data.goals} now={now} /> : null}
        {data && data.timers.length > 0 ? <Timers timers={data.timers} now={now} /> : null}
        {data?.deferred ? <DeferredStatus state={data.deferred} title={<SectionTitle icon="Layers" title="Deferred" />} /> : null}
        {empty ? <Txt size="sm" tone="muted">{data.agent.isPi ? "No background activity." : "No workflow runs."}</Txt> : null}
      </ScrollView>
    </View>
  );
}

function Approval({ run }: { run: RunSummary }) {
  const { theme } = useUi();
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: tint(theme.colors.statusWarning, 0.12), borderWidth: 1, borderColor: tint(theme.colors.statusWarning, 0.4) }}>
      <Row gap={8}>
        <Icon name="Hand" size={15} color={theme.colors.statusWarning} />
        <Txt size="sm" weight="600" style={{ flex: 1 }}>
          {`${run.workflow} waits for your approval`}
        </Txt>
      </Row>
      <Txt size="sm" tone="muted">{`“${run.approval?.task ?? ""}”`}</Txt>
      <ApprovalButtons id={run.id} small />
    </View>
  );
}

function taskTone(task: BgTask): Tone {
  if (task.status === "running") return "accent";
  if (isBad(task.status)) return "danger";
  return task.status === "completed" ? "success" : "muted";
}

function Tasks({ tasks, sessionId, now }: { tasks: BgTask[]; sessionId: string; now: number }) {
  const { theme } = useUi();
  const [open, setOpen] = useState<string | null>(tasks.find((t) => t.status === "running")?.id ?? null);
  const running = tasks.filter((t) => t.status === "running").length;
  const shown = tasks.slice(0, 8);
  return (
    <Stack gap={8}>
      <SectionTitle icon="SquareTerminal" title={running ? `Background tasks · ${running} running` : "Background tasks"} />
      <List>
        {shown.map((task, index) => {
          const expanded = open === task.id;
          const tone = taskTone(task);
          const time = task.status === "running" ? since(task.startedAt, now) : task.endedAt && task.startedAt ? formatDuration((task.endedAt - task.startedAt) / 1000) : "";
          return (
            <View key={task.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${task.name}, ${bgLabel(task.status)}`}
                onPress={() => setOpen(expanded ? null : task.id)}
                style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({ padding: 10, gap: 3, backgroundColor: hovered ? theme.colors.surface2 : "transparent" })}
              >
                <Row gap={8}>
                  <StatusDot tone={tone} pulse={task.status === "running"} size={7} />
                  <Txt size="sm" weight="600" numberOfLines={1} style={{ flex: 1 }}>
                    {task.name}
                  </Txt>
                  <Badge label={task.exitCode !== null && task.status === "failed" ? `exit ${task.exitCode}` : bgLabel(task.status)} tone={tone === "accent" ? "accent" : tone} />
                  <Txt size="xs" tone="muted">
                    {time}
                  </Txt>
                  <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
                </Row>
                {task.description ? (
                  <Txt size="xs" tone="muted" numberOfLines={expanded ? undefined : 1} style={{ paddingLeft: 22 }}>
                    {task.description}
                  </Txt>
                ) : null}
              </Pressable>
              {expanded ? <TaskDetail task={task} sessionId={sessionId} /> : null}
            </View>
          );
        })}
      </List>
      {tasks.length > shown.length ? (
        <Txt size="xs" tone="muted">
          {`${tasks.length - shown.length} older tasks not shown`}
        </Txt>
      ) : null}
    </Stack>
  );
}

function TaskDetail({ task, sessionId }: { task: BgTask; sessionId: string }) {
  const { compact } = useUi();
  const [showAll, setShowAll] = useState(false);
  const running = task.status === "running";
  const log = useRpcQuery(taskLogRpc, { sessionId, taskId: task.id, maxBytes: 6000 }, { refetchInterval: poll(running, 2000) });
  const [confirm, setConfirm] = useState(false);
  const output = log.data?.text ?? "";
  const preview = compact && output.length > 500;
  const clipped = preview && !showAll;
  const stop = useRpcMutation(taskStopRpc, { invalidates: ["status.agent", "status.summary"], success: (out) => out.message });
  return (
    <Stack gap={8} style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
      <CodeBlock text={`$ ${task.command}`} maxHeight={compact ? undefined : 66} />
      {task.error ? (
        <Txt size="xs" tone="danger">
          {task.error}
        </Txt>
      ) : null}
      {output ? (
        <>
          <CodeBlock
            text={`${clipped || log.data?.truncated ? "…\n" : ""}${clipped ? output.slice(-500) : output}`}
            maxHeight={compact ? undefined : 200}
            follow
          />
          {preview ? <Button label={showAll ? "Show less" : "Show more output"} onPress={() => setShowAll(!showAll)} /> : null}
        </>
      ) : log.error ? (
        <ErrorBox title="Cannot read the task output" error={log.error} />
      ) : log.isLoading ? null : (
        <Txt size="xs" tone="muted">
          No output yet.
        </Txt>
      )}
      <Row justify="space-between" wrap>
        <Txt size="xs" tone="muted" style={{ flexShrink: 1 }}>
          {`${task.id}${task.timeoutSeconds ? ` · times out after ${formatDuration(task.timeoutSeconds)}` : ""}`}
        </Txt>
        {running ? (
          <Button
            small
            variant="danger"
            icon="Square"
            label={confirm ? "Confirm stop" : "Stop"}
            busy={stop.isPending}
            onPress={() => {
              if (!confirm) return setConfirm(true);
              setConfirm(false);
              stop.mutate({ sessionId, taskId: task.id });
            }}
          />
        ) : null}
      </Row>
    </Stack>
  );
}

function Runs({ runs, now, close }: { runs: RunSummary[]; now: number; close: () => void }) {
  const { theme } = useUi();
  return (
    <Stack gap={8}>
      <SectionTitle icon="Workflow" title="Workflow runs" />
      <List>
        {runs.map((run, index) => {
          const live = isActive(run.status) && !run.stale;
          return (
            <Pressable
              key={run.id}
              accessibilityRole="button"
              accessibilityLabel={`Open run ${run.workflow}`}
              onPress={() => {
                close();
                openRun(run.id);
              }}
              style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                padding: 10,
                gap: 6,
                borderTopWidth: index ? 1 : 0,
                borderColor: theme.colors.border,
                backgroundColor: hovered ? theme.colors.surface2 : "transparent",
              })}
            >
              <Row gap={8}>
                <StatusDot tone={runTone(run.status, run.stale)} pulse={run.status === "running" && !run.stale} size={7} />
                <Txt size="sm" weight="600" numberOfLines={1} style={{ flex: 1 }}>
                  {run.workflow}
                </Txt>
                <Txt size="xs" tone={run.status === "running" && !run.stale ? "muted" : runTone(run.status, run.stale)}>
                  {statusLabel(run.status, run.stale)}
                </Txt>
                <Txt size="xs" tone="muted">
                  {since(run.startedMs, live ? now : (run.endedMs ?? now)) || ""}
                </Txt>
              </Row>
              <ProgressBar value={run.stepCount ? run.stepsDone / run.stepCount : 0} tone={runTone(run.status, run.stale)} height={3} />
              {live && (run.activity || run.currentStepName) ? (
                <Txt size="xs" tone="muted" numberOfLines={1}>
                  {[run.currentStepName, run.activity].filter(Boolean).join(" · ")}
                </Txt>
              ) : null}
            </Pressable>
          );
        })}
      </List>
    </Stack>
  );
}

function Goals({ goals, now }: { goals: Goal[]; now: number }) {
  const tone = (goal: Goal): Tone => (goal.status === "active" || goal.status === "auditing" ? "accent" : goal.status === "blocked" ? "danger" : "warning");
  return (
    <Stack gap={8}>
      <SectionTitle icon="Target" title="Goal" />
      {goals.slice(0, 2).map((goal) => (
        <List key={goal.id}>
          <Stack gap={6} style={{ padding: 10 }}>
            <Row gap={8} align="flex-start">
              <Txt size="sm" weight="600" style={{ flex: 1 }} numberOfLines={3}>
                {goal.title}
              </Txt>
              <Badge label={goal.status.replace(/_/g, " ")} tone={tone(goal)} />
            </Row>
            {goal.taskCount ? (
              <Row gap={8}>
                <View style={{ flex: 1 }}>
                  <ProgressBar value={goal.tasksDone / goal.taskCount} tone={tone(goal)} />
                </View>
                <Txt size="xs" tone="muted">{`${goal.tasksDone}/${goal.taskCount} tasks`}</Txt>
              </Row>
            ) : null}
            {goal.currentTask ? (
              <Txt size="xs" tone="muted" numberOfLines={2}>
                {`Now: ${goal.currentTask}`}
              </Txt>
            ) : null}
            {goal.waitReason ? (
              <Txt size="xs" tone="warning" numberOfLines={2}>
                {`Waits${goal.waitUntil && goal.waitUntil > now ? ` ${formatDuration((goal.waitUntil - now) / 1000)}` : ""}: ${goal.waitReason}`}
              </Txt>
            ) : null}
          </Stack>
        </List>
      ))}
    </Stack>
  );
}

function Timers({ timers, now }: { timers: Timer[]; now: number }) {
  const { theme } = useUi();
  return (
    <Stack gap={8}>
      <SectionTitle icon="AlarmClock" title="Timers" count={timers.length} />
      <List>
        {timers.map((timer, index) => (
          <Row key={timer.id} gap={8} style={{ padding: 10, borderTopWidth: index ? 1 : 0, borderColor: theme.colors.border }}>
            <Icon name={timer.kind === "heartbeat" ? "HeartPulse" : "CalendarClock"} size={14} color={theme.colors.foregroundMuted} />
            <Stack gap={0} style={{ flex: 1 }}>
              <Txt size="sm" weight="500" numberOfLines={1}>
                {timer.label}
              </Txt>
              <Txt size="xs" tone="muted" numberOfLines={1}>
                {`${timer.detail}${timer.max ? ` · ${timer.count}/${timer.max}` : timer.count ? ` · ${timer.count} so far` : ""}`}
              </Txt>
            </Stack>
            {timer.nextAt ? (
              <Txt size="xs" tone="muted">
                {timer.nextAt > now ? `in ${formatDuration((timer.nextAt - now) / 1000)}` : "due"}
              </Txt>
            ) : null}
          </Row>
        ))}
      </List>
    </Stack>
  );
}
