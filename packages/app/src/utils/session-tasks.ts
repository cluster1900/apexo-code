import type { ApexoClient } from "@apexo/sdk/v2/client"
import { createTaskActions } from "@apexo/sdk/v2/session-tasks"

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

export function taskActions(client: ApexoClient, sessionID: string, _protocol?: Promise<"v2">) {
  return createTaskActions(client, () => sessionID)
}
