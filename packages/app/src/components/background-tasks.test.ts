import { expect, test } from "bun:test"
import { taskListNeedsAttention } from "./background-tasks"
import type { TaskItem } from "@/utils/session-tasks"

test("idle sessions and completed history stay in More; unfinished and failed work stays visible", () => {
  const attention = (...statuses: TaskItem["status"][]) =>
    taskListNeedsAttention({ error: "", issues: [], items: statuses.map((status) => ({ status })) })
  expect(attention()).toBe(false)
  expect(attention("completed", "cancelled", "expired", "deleted")).toBe(false)
  for (const status of ["running", "failed", "error", "interrupted", "active", "paused"] as const) {
    expect(attention("completed", status)).toBe(true)
  }
})

test("blocked tasks and failures of any list source keep the task action discoverable", () => {
  expect(
    taskListNeedsAttention({
      error: "",
      issues: [],
      items: [{ status: "completed", blockedReason: "process_restart" }],
    }),
  ).toBe(true)
  expect(taskListNeedsAttention({ error: "offline", issues: [], items: [] })).toBe(true)
  for (const issue of ["tasks", "processes", "schedules"]) {
    expect(taskListNeedsAttention({ error: "", issues: [issue], items: [] })).toBe(true)
  }
})
