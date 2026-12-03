export * as WorkflowJsRunner from "./js-runner"

import { Worker } from "node:worker_threads"
import { Cause, Effect, Queue, Schema, Stream } from "effect"
import { WorkflowLimits } from "./limits"
import { WorkflowStore } from "./store"

export type Request = {
  script: string | undefined
  args?: Schema.Json
  validate?: boolean
}

declare const APEXO_WORKFLOW_JS_WORKER_PATH: string
declare const APEXO_WORKFLOW_JS_WORKER_FILENAME: string

export const open = Effect.fnUntraced(function* (request: Request) {
  const messages = yield* Queue.make<string, Cause.Done | WorkflowStore.Failure>()
  const worker = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        new Worker(
          typeof APEXO_WORKFLOW_JS_WORKER_PATH === "undefined"
            ? new URL(
                typeof APEXO_WORKFLOW_JS_WORKER_FILENAME === "undefined"
                  ? "./js-worker.ts"
                  : APEXO_WORKFLOW_JS_WORKER_FILENAME,
                import.meta.url,
              )
            : APEXO_WORKFLOW_JS_WORKER_PATH,
          { workerData: request, env: {}, execArgv: [] },
        ),
      catch: (error) => new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
    }),
    (worker) => Effect.promise(() => worker.terminate()),
  )
  worker.on("message", (line: string) => {
    if (Buffer.byteLength(line) > WorkflowLimits.valueBytes + 1024) {
      Queue.failCauseUnsafe(
        messages,
        Cause.fail(
          new WorkflowStore.Failure({ code: "invalid", message: "Workflow interpreter message capacity exceeded" }),
        ),
      )
      return
    }
    Queue.offerUnsafe(messages, line)
  })
  worker.once("error", (error) => {
    Queue.failCauseUnsafe(messages, Cause.fail(new WorkflowStore.Failure({ code: "invalid", message: error.message })))
  })
  worker.once("exit", () => Queue.endUnsafe(messages))

  return {
    messages: Stream.fromQueue(messages).pipe(
      Stream.timeoutOrElse({
        duration: "12 seconds",
        orElse: () =>
          Stream.fail(new WorkflowStore.Failure({ code: "invalid", message: "JavaScript workflow did not respond" })),
      }),
    ),
    send: (value: unknown) => Effect.sync(() => worker.postMessage(JSON.stringify(value))),
    stop: Queue.end(messages).pipe(Effect.asVoid),
  }
})

export const validate = Effect.fnUntraced(
  function* (script: string) {
    const worker = yield* open({ script, validate: true })
    const message = yield* Stream.runHead(worker.messages)
    if (message._tag === "None")
      return yield* new WorkflowStore.Failure({
        code: "invalid",
        message: "Workflow validation exited without a reply",
      })
    const reply = yield* Schema.decodeUnknownEffect(Schema.UnknownFromJsonString)(message.value).pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(Schema.Struct({ type: Schema.String, message: Schema.optional(Schema.String) })),
      ),
    )
    if (reply.type === "validated") return { valid: true, diagnostics: [] as string[] }
    if (reply.type === "error") return { valid: false, diagnostics: [reply.message ?? "Invalid JavaScript workflow"] }
    return yield* new WorkflowStore.Failure({ code: "invalid", message: "Unexpected workflow validation protocol" })
  },
  Effect.scoped,
  Effect.mapError((error) =>
    error instanceof WorkflowStore.Failure
      ? error
      : new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
  ),
)
