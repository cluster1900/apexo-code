import type { ApexoClient } from "@apexo/sdk/v2/client"
import { createTaskActions, type TaskOutput } from "@apexo/sdk/v2/session-tasks"

export {
  taskKey,
  taskItem,
  taskOutput,
  processItem,
  scheduleItem,
  TaskCancelError,
  ProcessActionError,
  ScheduleActionError,
  type TaskItem,
  type TaskOutput,
  type TaskTarget,
  type TaskSource,
  type TaskSnapshot,
} from "@apexo/sdk/v2/session-tasks"

export function taskActions(
  client: ApexoClient,
  owner: () => string,
  _selected?: (signal: AbortSignal) => Promise<"native">,
) {
  return createTaskActions(client, owner)
}

export function taskIssueText(source: "tasks" | "processes" | "schedules") {
  if (source === "schedules") return "The schedule list could not be loaded. Available tasks and processes are shown."
  return source === "tasks"
    ? "The task list could not be loaded. Available process results are shown."
    : "The process list could not be loaded. Available task results are shown."
}

export function processLines(task: TaskOutput) {
  if (task.source !== "native-process") return []
  const monitor = task.monitor
  return [
    "Reading or waiting does not start model work. Closing this panel does not stop the process.",
    ...(task.blockedReason === "process_restart"
      ? ["Interrupted by a server restart. This command will not resume automatically."]
      : []),
    ...(monitor
      ? [
          monitor.persistent ? "Persistent Monitor; does not survive a server restart." : "Nonpersistent Monitor.",
          monitor.timeoutMs === 0 ? "No deadline." : `Effective timeout: ${monitor.timeoutMs} ms.`,
          `Batches accepted: ${monitor.accepted} · suppressed: ${monitor.suppressed}`,
          "Batch counts are not provider-call or line counts.",
          ...(monitor.overloaded ? ["Stopped after sustained output overload. Use a more selective command."] : []),
        ]
      : []),
    ...(task.status === "running" && task.background
      ? [
          monitor
            ? "Model Stop pauses Monitor delivery until new user input. Stop process ends the command."
            : "Model Stop suppresses completion messages. Stop process ends the command.",
        ]
      : []),
    ...(task.exitCode !== undefined ? [`Exit code: ${task.exitCode}`] : []),
    ...(task.truncated ? ["Only part of the output was retained."] : []),
  ]
}

export function scheduleLines(task: TaskOutput) {
  const schedule = task.schedule
  if (!schedule) return []
  const reason = {
    restart_required:
      "Saved intent is paused after restart. Resume schedules future occurrences; interrupted work is not replayed.",
    stopped: "Paused by model Stop. Resume explicitly to schedule future occurrences.",
    plan_pending: "Paused while Plan approval is pending.",
    goal_active: "Paused because this session has an active Goal.",
    busy: "An occurrence was skipped while prior work was busy.",
    unavailable: "The schedule could not run. Review the session before resuming.",
    denied: "The current permission policy denied this schedule.",
  }
  return [
    `Schedule: ${schedule.status}. Interval: ${schedule.intervalSeconds} seconds.`,
    schedule.durable ? "Durable option: enabled." : "Durable option: disabled.",
    `Expires: ${new Date(schedule.expiresAt).toLocaleString()}`,
    ...(schedule.status === "active" ? [`Next deadline: ${new Date(schedule.nextFireAt).toLocaleString()}`] : []),
    ...(schedule.blockedReason ? [reason[schedule.blockedReason]] : []),
    ...(schedule.latestTaskID
      ? [`Latest Task: ${schedule.latestTaskID} (${schedule.occurrenceStatus ?? "unknown"})`]
      : []),
    "Pause/Delete affect future occurrences. An admitted Task remains separately controllable.",
  ]
}
