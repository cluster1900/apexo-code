import { expect, test } from "bun:test"
import { createTaskPoller, taskPollDelay } from "@apexo/sdk/v2/task-polling"

test("poll at an active cadence only while task work or an open manager needs it", () => {
  const idle = { items: [], working: false, opened: false }
  expect(taskPollDelay(idle)).toBe(15_000)
  for (const status of ["failed", "blocked", "interrupted", "paused", "completed"]) {
    expect(taskPollDelay({ ...idle, items: [{ status }] })).toBe(15_000)
  }
  for (const status of ["running", "active"]) {
    expect(taskPollDelay({ ...idle, items: [{ status }] })).toBe(2_000)
  }
  for (const occurrenceStatus of ["claimed", "running"]) {
    expect(taskPollDelay({ ...idle, items: [{ status: "paused", schedule: { occurrenceStatus } }] })).toBe(2_000)
  }
  expect(taskPollDelay({ ...idle, working: true })).toBe(2_000)
  expect(taskPollDelay({ ...idle, opened: true })).toBe(2_000)
  expect(taskPollDelay({ ...idle, opened: true, failures: 1 })).toBe(4_000)
  expect(taskPollDelay({ ...idle, failures: 20 })).toBe(15_000)
})

test("overlapping refreshes share one request and mutations queue one fresh result", async () => {
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let requests = 0
  const poller = createTaskPoller({
    poll: async () => {
      requests += 1
      if (requests === 1) return first.promise
      started.resolve()
      return second.promise
    },
    delay: () => undefined,
  })
  try {
    const refresh = poller.refresh()
    await Promise.resolve()
    expect(requests).toBe(1)
    expect(poller.refresh()).toBe(refresh)
    expect(poller.refresh(true)).toBe(refresh)
    expect(poller.refresh(true)).toBe(refresh)
    first.resolve()
    await started.promise
    expect(requests).toBe(2)
    second.resolve()
    await refresh
    expect(requests).toBe(2)
  } finally {
    poller.close()
  }
})

test("suspension cancels the timer, foreground refreshes immediately, and disposal drops trailing work", async () => {
  const pending = Promise.withResolvers<void>()
  let requests = 0
  let focused = true
  const poller = createTaskPoller({
    poll: async () => {
      requests += 1
      if (requests === 2) await pending.promise
    },
    delay: () => (focused ? 10 : undefined),
  })
  try {
    await poller.refresh()
    focused = false
    poller.reschedule()
    await Bun.sleep(40)
    expect(requests).toBe(1)
    focused = true
    const foreground = poller.refresh()
    await Promise.resolve()
    expect(requests).toBe(2)
    void poller.refresh(true)
    poller.close()
    pending.resolve()
    await foreground
    await poller.refresh()
    await Bun.sleep(40)
    expect(requests).toBe(2)
  } finally {
    poller.close()
  }
})
