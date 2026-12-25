import fuzzysort from "fuzzysort"
import { createEffect, createMemo, createResource, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import { groupOptions } from "./group-options"

export interface FilteredListProps<T> {
  items: T[] | ((filter: string) => T[] | Promise<T[]>)
  key: (item: T) => string
  filterKeys?: string[]
  current?: T
  groupBy?: (x: T) => string
  sortBy?: (a: T, b: T) => number
  sortGroupsBy?: (a: { category: string; items: T[] }, b: { category: string; items: T[] }) => number
  skipFilter?: (item: T) => boolean
  /** Moves items that exactly match the lowercase query (such as a command's exact name or alias) ahead of fuzzy ones. */
  exact?: (item: T, query: string) => boolean
  onSelect?: (value: T | undefined, index: number) => void
  noInitialSelection?: boolean
}

export function useFilteredList<T>(props: FilteredListProps<T>) {
  const [store, setStore] = createStore<{ filter: string }>({ filter: "" })

  type Group = { category: string; items: [T, ...T[]] }
  const empty: Group[] = []

  const [grouped, { refetch }] = createResource(
    () => ({
      filter: store.filter,
      items: typeof props.items === "function" ? props.items(store.filter) : props.items,
    }),
    async ({ filter, items }) => {
      const query = filter ?? ""
      const needle = query.toLowerCase()
      const all = (await Promise.resolve(items)) || []
      const matches = (() => {
        if (!needle) return all
        const skip = props.skipFilter
        const filterable = skip ? all.filter((item) => !skip(item)) : all
        const filtered =
          !props.filterKeys && filterable.every((item) => typeof item === "string")
            ? (fuzzysort.go(needle, filterable).map((x) => x.target) as T[])
            : fuzzysort.go(needle, filterable, { keys: props.filterKeys! }).map((x) => x.obj)
        return skip ? filtered.concat(all.filter(skip)) : filtered
      })()
      const exact = props.exact
      const ordered =
        needle && exact
          ? [...matches.filter((item) => exact(item, needle)), ...matches.filter((item) => !exact(item, needle))]
          : matches
      const groups = groupOptions(ordered, props.groupBy).map(([category, items]) => ({
        category,
        items: props.sortBy ? items.sort(props.sortBy) : items,
      }))
      return props.sortGroupsBy ? groups.sort(props.sortGroupsBy) : groups
    },
    { initialValue: empty },
  )

  const flat = createMemo(() => grouped.latest.flatMap((group) => group.items))
  const [active, setActive] = createSignal<string | null>(
    !props.noInitialSelection && props.current ? props.key(props.current) : "",
  )

  const reset = () => {
    if (props.noInitialSelection) {
      setActive("")
      return
    }
    const all = flat()
    if (all.length === 0) return
    setActive(props.key(all[0]))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const items = flat()
    const index = items.findIndex((item) => props.key(item) === active())
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault()
      if (index >= 0) props.onSelect?.(items[index], index)
      return
    }
    if (!items.length || event.altKey || event.metaKey) return
    const ctrl = event.ctrlKey && !event.shiftKey
    const key = ctrl ? (event.key === "n" ? "ArrowDown" : event.key === "p" ? "ArrowUp" : "") : event.key
    const last = items.length - 1
    const next = (() => {
      if (key === "Home") return 0
      if (key === "End") return last
      if (key === "ArrowDown") return index === last ? 0 : index + 1
      if (key === "ArrowUp") return index <= 0 ? last : index - 1
      // Tab leaves the list at the ends, whereas arrow keys wrap.
      if (key === "Tab" && active() !== null) return index + (event.shiftKey ? -1 : 1)
    })()
    if (next === undefined || next < 0 || next > last) return
    event.preventDefault()
    setActive(props.key(items[next]))
  }

  createEffect(
    on(grouped, () => {
      reset()
    }),
  )

  const onInput = (value: string) => {
    setStore("filter", value)
  }

  return {
    grouped,
    filter: () => store.filter,
    flat,
    reset,
    refetch,
    clear: () => setStore("filter", ""),
    onKeyDown,
    onInput,
    active,
    setActive,
  }
}
