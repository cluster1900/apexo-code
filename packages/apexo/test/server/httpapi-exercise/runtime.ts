import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { SessionV2 } from "@apexo/core/session"
import { SessionExecution } from "@apexo/core/session/execution"
import { SessionExecutionLocal } from "@apexo/core/session/execution/local"
import { createRoutes } from "@apexo/server/routes"
import { Layer } from "effect"

export type Runtime = {
  PublicApi: (typeof import("../../../src/server/openapi"))["PublicApi"]
  createRoutes: typeof createRoutes
  AppLayer: ReturnType<typeof buildAppLayer>
  memoMap: Layer.MemoMap
  tmpdir: (typeof import("../../fixture/fixture"))["tmpdir"]
}

function buildAppLayer() {
  return AppNodeBuilder.build(LayerNode.group([SessionV2.node, LocationServiceMap.node]), [
    [SessionExecution.node, SessionExecutionLocal.node],
  ])
}

let runtimePromise: Promise<Runtime> | undefined

export function runtime() {
  return (runtimePromise ??= (async () => {
    const openapi = await import("../../../src/server/openapi")
    const fixture = await import("../../fixture/fixture")
    return {
      PublicApi: openapi.PublicApi,
      createRoutes,
      AppLayer: buildAppLayer(),
      memoMap: Layer.makeMemoMapUnsafe(),
      tmpdir: fixture.tmpdir,
    }
  })())
}
