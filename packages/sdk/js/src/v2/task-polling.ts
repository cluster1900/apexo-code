export function taskPollDelay(input: {
  items: readonly { status: string; schedule?: { occurrenceStatus?: string } }[]
  working: boolean
  opened: boolean
  failures?: number
}) {
  if (input.failures) return Math.min(15_000, 2_000 * 2 ** Math.min(input.failures, 3))
  const active = input.items.some(
    (item) =>
      item.status === "running" ||
      item.status === "active" ||
      item.schedule?.occurrenceStatus === "claimed" ||
      item.schedule?.occurrenceStatus === "running",
  )
  return input.working || input.opened || active ? 2_000 : 15_000
}

/** One refresh at a time, with an optional trailing refresh after a mutation or selection change. */
export function createTaskPoller(input: { poll: () => Promise<void>; delay: () => number | undefined }) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let queued = false
  let closed = false

  const reschedule = () => {
    clearTimeout(timer)
    if (closed || running) return
    const delay = input.delay()
    if (delay !== undefined) timer = setTimeout(() => void refresh(), delay)
  }

  function refresh(afterCurrent = false): Promise<void> {
    clearTimeout(timer)
    if (closed) return Promise.resolve()
    if (running) {
      queued ||= afterCurrent
      return running
    }
    running = Promise.resolve()
      .then(async () => {
        do {
          queued = false
          if (closed) return
          await input.poll()
        } while (queued)
      })
      .finally(() => {
        running = undefined
        reschedule()
      })
    return running
  }

  return {
    refresh,
    reschedule,
    close() {
      closed = true
      clearTimeout(timer)
    },
  }
}
