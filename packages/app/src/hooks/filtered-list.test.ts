import { expect, test } from "bun:test"
import { createEffect, createRoot } from "solid-js"
import { useFilteredList } from "@apexo/ui/hooks"

test("filtered list keeps group order, wraps arrows, and lets Tab leave the list", async () => {
  const selected: string[] = []
  const ready = Promise.withResolvers<void>()
  const scope = createRoot((dispose) => {
    const list = useFilteredList({
      items: ["beta", "alpha", "bravo"],
      key: (item) => item,
      groupBy: (item) => item[0],
      onSelect: (item) => item && selected.push(item),
    })
    createEffect(() => {
      if (list.grouped.state === "ready") ready.resolve()
      if (list.grouped.state === "errored") ready.reject(list.grouped.error)
    })
    return { dispose, list }
  })
  const key = (key: string, options?: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key, cancelable: true, ...options })
    scope.list.onKeyDown(event)
    return event.defaultPrevented
  }
  try {
    await ready.promise
    expect(scope.list.flat()).toEqual(["beta", "bravo", "alpha"])
    expect(scope.list.active()).toBe("beta")
    expect(key("Tab", { shiftKey: true })).toBe(false)
    expect(key("ArrowUp")).toBe(true)
    expect(scope.list.active()).toBe("alpha")
    expect(key("Tab")).toBe(false)
    key("n", { ctrlKey: true })
    key("Tab")
    key("Enter")
    expect(selected).toEqual(["bravo"])
    expect(key("ArrowDown", { altKey: true })).toBe(false)
    key("End")
    key("Home")
    expect(scope.list.active()).toBe("beta")
  } finally {
    scope.dispose()
  }
})
