import { afterEach, describe, expect, mock, test } from "bun:test"
import { ApexoClient } from "@apexo/sdk/v2"
import { runInteractiveMode } from "@/cli/cmd/run/runtime"
import type { FooterApi, RunInput, RunProvider } from "@/cli/cmd/run/types"

const transportProviders: RunProvider[][] = []

function defer<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function footer(): FooterApi {
  let closed = false
  const closes = new Set<() => void>()

  const notify = () => {
    for (const fn of closes) fn()
  }

  return {
    get isClosed() {
      return closed
    },
    onPrompt: () => () => {},
    onQueuedRemove: () => () => {},
    onClose(fn) {
      if (closed) {
        fn()
        return () => {}
      }

      closes.add(fn)
      return () => {
        closes.delete(fn)
      }
    },
    event() {},
    append() {},
    idle() {
      return Promise.resolve()
    },
    close() {
      if (closed) {
        return
      }

      closed = true
      notify()
    },
    destroy() {
      if (closed) {
        return
      }

      closed = true
      notify()
    },
  }
}

afterEach(() => {
  mock.restore()
  transportProviders.length = 0
})

describe("run interactive runtime", () => {
  test("waits for native catalog metadata before eager replay transport bootstrap", async () => {
    const catalogStarted = defer<void>()
    const catalogGate = defer<void>()

    const sdk = new ApexoClient()
    const native = {
      catalog: async () => {
        catalogStarted.resolve()
        await catalogGate.promise
        return {
          providers: [{ id: "openai", name: "OpenAI", disabled: false }],
          models: [
            {
              id: "gpt-5",
              providerID: "openai",
              name: "Little Frank",
              enabled: true,
              status: "active",
              limit: { context: 128000, output: 8192 },
              variants: [],
            },
          ],
          agents: [],
          commands: [],
        }
      },
      get: async (sessionID: string) => ({ id: sessionID, title: "Session" }),
      history: async () => ({
        snapshot: () => [
          {
            info: {
              id: "msg-user-1",
              sessionID: "ses-1",
              role: "user",
              time: { created: 1 },
              agent: "build",
              model: { providerID: "openai", modelID: "gpt-5", variant: undefined },
            },
            parts: [
              {
                id: "part-user-1",
                sessionID: "ses-1",
                messageID: "msg-user-1",
                type: "text",
                text: "hello",
              },
            ],
          },
        ],
      }),
      resources: async () => ({}),
    } as unknown as NonNullable<RunInput["native"]>

    const task = runInteractiveMode(
      {
        sdk,
        native,
        directory: "/tmp",
        sessionID: "ses-1",
        sessionTitle: "Session",
        resume: true,
        replay: true,
        replayLimit: 100,
        agent: "build",
        model: {
          providerID: "openai",
          modelID: "gpt-5",
        },
        variant: undefined,
        files: [],
        thinking: true,
        backgroundSubagents: false,
      },
      {
        createRuntimeLifecycle: async () => ({
          footer: footer(),
          onResize: () => () => {},
          refreshTheme: () => {},
          resetForReplay: () => Promise.resolve(),
          close: () => Promise.resolve(),
        }),
        streamTransport: Promise.resolve({
          createSessionTransport: async (input: { providers?: () => RunProvider[]; footer: FooterApi }) => {
            transportProviders.push(input.providers?.() ?? [])
            setTimeout(() => {
              input.footer.close()
            }, 0)
            return {
              runPromptTurn: async () => {},
              selectSubagent: () => {},
              replayOnResize: async () => false,
              close: async () => {},
            }
          },
          formatUnknownError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
        }),
      },
    )

    await catalogStarted.promise

    expect(transportProviders).toEqual([])

    catalogGate.resolve()

    await task

    expect(transportProviders).toEqual([
      [
        {
          id: "openai",
          name: "OpenAI",
          models: {
            "gpt-5": {
              id: "gpt-5",
              name: "Little Frank",
              status: "active",
              limit: { context: 128000, output: 8192 },
              variants: {},
            },
          },
        },
      ],
    ])
  })
})
