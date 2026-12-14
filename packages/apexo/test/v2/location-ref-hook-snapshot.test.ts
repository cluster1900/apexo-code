import { expect } from "bun:test"
import { Effect, Layer, RcMap } from "effect"
import { CrossSpawnSpawner } from "@apexo/core/cross-spawn-spawner"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { HookSnapshotLocation } from "@apexo/core/hook-snapshot-location"
import { Location } from "@apexo/core/location"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { SessionV2 } from "@apexo/core/session"
import { SessionExecution } from "@apexo/core/session/execution"
import { SessionExecutionLocal } from "@apexo/core/session/execution/local"
import { SessionStore } from "@apexo/core/session/store"
import { AbsolutePath } from "@apexo/schema/schema"
import { AppNodeBuilderV1 } from "@/effect/app-node-builder-v1"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { CompatHookSnapshotLocation } from "@/plugin/hook-snapshot-location"
import { InstanceBootstrap } from "@/project/bootstrap"
import { Session } from "@/session/session"
import { TestInstance, testInstanceStoreLayer } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.merge(
    testInstanceStoreLayer,
    AppNodeBuilderV1.build(
      LayerNode.group([
        Session.node,
        SessionV2.node,
        SessionStore.node,
        LocationServiceMap.node,
        CompatHookSnapshotLocation.node,
        CrossSpawnSpawner.node,
      ]),
      [
        [SessionExecution.node, SessionExecutionLocal.node],
        [RuntimeFlags.node, RuntimeFlags.layer({ pure: true, disableDefaultPlugins: true })],
        [InstanceBootstrap.node, Layer.succeed(InstanceBootstrap.Service, { run: Effect.void })],
      ],
    ),
  ),
)

it.instance(
  "LocationServiceMap shares one HookSnapshot owner across omitted and explicit-undefined workspaceID refs",
  () =>
    Effect.gen(function* () {
      const instance = yield* TestInstance
      const sessions = yield* Session.Service
      const store = yield* SessionStore.Service
      const locations = yield* LocationServiceMap.Service
      const compatHooks = yield* CompatHookSnapshotLocation.Service

      const created = yield* sessions.create({})
      const stored = yield* store.get(created.id)
      expect(stored).toBeDefined()
      expect(Object.hasOwn(stored!.location, "workspaceID")).toBe(true)
      expect(stored!.location.workspaceID).toBeUndefined()

      // V1 compatibility path captures via `{ directory }` (without an own `workspaceID` key).
      const compatSnapshot = yield* compatHooks.capture(created.id)

      // V2 execution path resolves via `stored.location` (`{ directory, workspaceID: undefined }`).
      const nativeSnapshot = yield* HookSnapshotLocation.Service.use((hooks) => hooks.capture(created.id)).pipe(
        Effect.provide(locations.get(stored!.location)),
      )

      expect(nativeSnapshot).toBe(compatSnapshot)
      expect(nativeSnapshot.generation).toBe(1)

      const activeRefs = Array.from(yield* RcMap.keys(locations.rcMap)).filter(
        (ref) => ref.directory === AbsolutePath.make(instance.directory),
      )
      expect(activeRefs).toHaveLength(1)

      // Invalidation with either spelling removes the shared cached entry.
      yield* locations.invalidate(
        Location.Ref.make({ directory: AbsolutePath.make(instance.directory), workspaceID: undefined }),
      )
      const remainingRefs = Array.from(yield* RcMap.keys(locations.rcMap)).filter(
        (ref) => ref.directory === AbsolutePath.make(instance.directory),
      )
      expect(remainingRefs).toHaveLength(0)
    }),
)
