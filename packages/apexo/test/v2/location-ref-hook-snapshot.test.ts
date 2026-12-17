import { expect } from "bun:test"
import { Effect, RcMap } from "effect"
import { CrossSpawnSpawner } from "@apexo/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { HookSnapshotLocation } from "@apexo/core/hook-snapshot-location"
import { Location } from "@apexo/core/location"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { SessionV2 } from "@apexo/core/session"
import { SessionExecution } from "@apexo/core/session/execution"
import { SessionExecutionLocal } from "@apexo/core/session/execution/local"
import { SessionStore } from "@apexo/core/session/store"
import { AbsolutePath } from "@apexo/schema/schema"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([SessionV2.node, SessionStore.node, LocationServiceMap.node, CrossSpawnSpawner.node]),
    [[SessionExecution.node, SessionExecutionLocal.node]],
  ),
)

it.instance(
  "LocationServiceMap shares one HookSnapshot owner across omitted and explicit-undefined workspaceID refs",
  () =>
    Effect.gen(function* () {
      const instance = yield* TestInstance
      const sessions = yield* SessionV2.Service
      const store = yield* SessionStore.Service
      const locations = yield* LocationServiceMap.Service

      const directory = AbsolutePath.make(instance.directory)
      const created = yield* sessions.create({ location: { directory } })
      const stored = yield* store.get(created.id)
      expect(stored).toBeDefined()
      expect(stored!.location.workspaceID).toBeUndefined()

      // Capture via omitted workspaceID ref
      const omittedSnapshot = yield* HookSnapshotLocation.Service.use((hooks) => hooks.capture(created.id)).pipe(
        Effect.provide(locations.get(Location.Ref.make({ directory }))),
      )

      // Capture via explicit-undefined workspaceID ref
      const explicitSnapshot = yield* HookSnapshotLocation.Service.use((hooks) => hooks.capture(created.id)).pipe(
        Effect.provide(locations.get(stored!.location)),
      )

      expect(explicitSnapshot).toBe(omittedSnapshot)
      expect(explicitSnapshot.generation).toBe(1)

      const activeRefs = Array.from(yield* RcMap.keys(locations.rcMap)).filter((ref) => ref.directory === directory)
      expect(activeRefs).toHaveLength(1)

      // Invalidation with either spelling removes the shared cached entry.
      yield* locations.invalidate(Location.Ref.make({ directory, workspaceID: undefined }))
      const remainingRefs = Array.from(yield* RcMap.keys(locations.rcMap)).filter((ref) => ref.directory === directory)
      expect(remainingRefs).toHaveLength(0)
    }),
)
