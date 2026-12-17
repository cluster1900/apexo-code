import { createApexoClient } from "@apexo/sdk/v2/client"
import type { GlobalEvent } from "@apexo/sdk/v2"
import { sessionTransport } from "../transport/session"
import { restorationNotice } from "../transport/native-session"
import { createSimpleContext } from "./helper"
import { batch, onCleanup, onMount } from "solid-js"

export type EventSource = {
  subscribe: (handler: (event: GlobalEvent) => void) => Promise<() => void>
}

export const { use: useSDK, provider: SDKProvider } = createSimpleContext({
  name: "SDK",
  init: (props: {
    url: string
    local?: boolean
    sessionProtocol?: "auto" | "native"
    sessionID?: string
    directory?: string
    fetch?: typeof fetch
    headers?: RequestInit["headers"]
    events?: EventSource
  }) => {
    const abort = new AbortController()
    let sse: AbortController | undefined

    const sdk = createApexoClient({
      baseUrl: props.url,
      signal: abort.signal,
      directory: props.directory,
      fetch: props.fetch,
      headers: props.headers,
    })

    const selectTransport = sessionTransport(sdk, props.directory, props.sessionProtocol, abort.signal, props.sessionID)
    const transport = () => selectTransport(abort.signal)
    const nativeHandlers = new Set<(event: unknown) => void>()
    const nativeEvent = {
      on(handler: (event: unknown) => void) {
        nativeHandlers.add(handler)
        return () => {
          nativeHandlers.delete(handler)
        }
      },
    }

    const handlers = new Set<(event: GlobalEvent) => void>()
    const emitter = {
      emit(_type: "event", event: GlobalEvent) {
        for (const handler of handlers) handler(event)
      },
      on(_type: "event", handler: (event: GlobalEvent) => void) {
        handlers.add(handler)
        return () => {
          handlers.delete(handler)
        }
      },
    }

    let queue: GlobalEvent[] = []
    let timer: Timer | undefined
    let last = 0
    const retryDelay = 1000

    const flush = () => {
      if (queue.length === 0) return
      const events = queue
      queue = []
      timer = undefined
      last = Date.now()
      batch(() => {
        for (const event of events) {
          emitter.emit("event", event)
        }
      })
    }

    const handleEvent = (event: GlobalEvent) => {
      queue.push(event)
      const elapsed = Date.now() - last
      if (timer) return
      if (elapsed < 16) {
        timer = setTimeout(flush, 16)
        return
      }
      flush()
    }

    function startSSE() {
      sse?.abort()
      const ctrl = new AbortController()
      sse = ctrl
      ;(async () => {
        while (true) {
          if (abort.signal.aborted || ctrl.signal.aborted) break
          const selected = await transport()
          const events = await selected.subscribe(ctrl.signal)
          for await (const event of events.stream) {
            if (ctrl.signal.aborted) break
            batch(() => {
              for (const handler of nativeHandlers) handler(event)
            })
          }
          if (abort.signal.aborted || ctrl.signal.aborted) break
          await new Promise((resolve) => setTimeout(resolve, retryDelay))
        }
      })().catch(() => {})
    }

    onMount(async () => {
      if (props.events) {
        const unsub = await props.events.subscribe(handleEvent)
        onCleanup(unsub)
        return
      }
      startSSE()
    })

    onCleanup(() => {
      abort.abort()
      sse?.abort()
      if (timer) clearTimeout(timer)
      handlers.clear()
      nativeHandlers.clear()
    })

    return {
      get client() {
        return sdk
      },
      directory: props.directory,
      transport,
      nativeEvent,
      async sessionInfo(sessionID: string) {
        const selected = await transport()
        const { terminalSession } = await import("../transport/native-catalog")
        return terminalSession(await selected.get(sessionID))
      },
      async restoreSession(sessionID: string) {
        const selected = await transport()
        return restorationNotice(await selected.restore(sessionID))
      },
      async forkSession(sessionID: string, messageID?: string) {
        const selected = await transport()
        const { terminalSession } = await import("../transport/native-catalog")
        return { data: terminalSession(await selected.fork({ sessionID, messageID })) }
      },
      async interrupt(sessionID: string) {
        const selected = await transport()
        return selected.interrupt(sessionID)
      },
      async replyQuestion(input: { sessionID: string; requestID: string; answers: string[][]; directory?: string }) {
        const selected = await transport()
        return selected.replyQuestion({
          sessionID: input.sessionID,
          requestID: input.requestID,
          questionV2Reply: { answers: input.answers },
        })
      },
      async rejectQuestion(input: { sessionID: string; requestID: string; directory?: string }) {
        const selected = await transport()
        return selected.rejectQuestion(input)
      },
      async replyPermission(input: {
        sessionID: string
        requestID: string
        reply: "once" | "always" | "reject"
        message?: string
        always?: string[]
        directory?: string
        workspace?: string
      }) {
        const selected = await transport()
        const { always, ...rest } = input
        return selected.replyPermission({ ...rest, ...(always ? { save: always } : {}) })
      },
      event: emitter,
      fetch: props.fetch ?? fetch,
      url: props.url,
      local: props.local ?? false,
    }
  },
})
