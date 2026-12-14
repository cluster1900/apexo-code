export * as PluginBundleState from "./plugin-bundle-state"

import path from "node:path"
import { Context, Effect, Layer, Schema } from "effect"
import { RuntimeFailure, type Runtime } from "@apexo/schema/plugin-store"
import { makeLocationNode } from "./effect/app-node"
import { Flag } from "./flag/flag"
import { Global } from "./global"
import { PluginStore } from "./plugin-store"
import { PluginBundle } from "./plugin-bundle"
import { ConfigV1 } from "./v1/config/config"
import { HostHooks } from "./hooks"

export class Failure extends Schema.TaggedErrorClass<Failure>()("PluginBundleRuntime.Failure", RuntimeFailure.fields) {}
export type Snapshot = {
  generation: number
  active: string[]
  config: typeof ConfigV1.Info.Type
  skills: Awaited<ReturnType<typeof PluginBundle.read>>["skills"]
  sources: HostHooks.Source[]
}
export const Candidate = Context.Reference<Snapshot | undefined>("@apexo/PluginBundleCandidate", {
  defaultValue: () => undefined,
})

const make = Effect.gen(function* () {
  const global = yield* Global.Service
  const captures = new Map<Snapshot, () => Promise<void>>()
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      for (const release of captures.values()) await release()
      captures.clear()
    }),
  )
  const current: { value: Snapshot; failure?: Failure } = {
    value: { generation: 0, active: [], config: {}, skills: [], sources: [] },
  }
  const stage = () =>
    Effect.tryPromise({
      try: async (): Promise<Snapshot> => {
        const generation = current.value.generation + 1
        if (Flag.APEXO_PURE) return { generation, active: [], config: {}, skills: [], sources: [] }
        const captured = await PluginBundle.capture(path.join(global.data, "plugins"), { native: true })
        const snapshot = {
          ...captured.value,
          generation,
          active: captured.value.sources.map((source) => source.pluginID),
        }
        captures.set(snapshot, captured.release)
        return snapshot
      },
      catch: (error) =>
        error instanceof PluginBundle.Unsupported
          ? new Failure({ code: "unsupported", message: error.message, components: error.components })
          : new Failure({
              code:
                (error instanceof PluginStore.Error && error.code === "invalid") || Schema.isSchemaError(error)
                  ? "invalid"
                  : "load",
              message:
                error instanceof PluginStore.Error ? error.message : "Could not validate installed plugin bundles",
            }),
    }).pipe(Effect.uninterruptible)
  yield* stage().pipe(
    Effect.tap((value) =>
      Effect.sync(() => {
        current.value = value
      }),
    ),
    Effect.catch((failure) =>
      Effect.sync(() => {
        current.failure = failure
      }),
    ),
  )
  return {
    get: Effect.map(Candidate, (candidate) => candidate ?? current.value),
    stage,
    publish: (value: Snapshot) => {
      current.value = value
      current.failure = undefined
    },
    retire: Effect.promise(async () => {
      for (const [snapshot, release] of [...captures]) {
        if (snapshot === current.value) continue
        captures.delete(snapshot)
        await release()
      }
    }),
    failed: (failure: Failure) => {
      current.failure = failure
    },
    status: Effect.sync(
      (): Runtime => ({ generation: current.value.generation, active: current.value.active, failure: current.failure }),
    ),
  }
})
export class Service extends Context.Service<Service, Effect.Success<typeof make>>()("@apexo/PluginBundleState") {}
export const layer = Layer.effect(Service, make)
export const node = makeLocationNode({ service: Service, layer, deps: [Global.node] })
