import { Database } from "@apexo/core/database/database"
import { Global } from "@apexo/core/global"
import { AppProcess } from "@apexo/core/process"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { httpClient } from "@apexo/core/effect/app-node-platform"
import { AppNodeBuilder } from "@apexo/core/effect/app-node-builder"
import { EventV2 } from "@apexo/core/event"
import { Credential } from "@apexo/core/credential"
import { PermissionReviewState } from "@apexo/core/permission/review-state"
import { PermissionSaved } from "@apexo/core/permission/saved"
import { CustomProviders } from "@apexo/core/provider/custom"
import { PtyTicket } from "@apexo/core/pty/ticket"
import { ConfigStore } from "@apexo/core/config-store"
import { MoveSession } from "@apexo/core/control-plane/move-session"
import { ProjectV2 } from "@apexo/core/project"
import { ProjectCatalog } from "@apexo/core/project/catalog"
import { SessionScheduleStore } from "@apexo/core/session/schedule-store"
import { SessionProcessControl } from "@apexo/core/session/process-control"
import { SessionProcessCompletion } from "@apexo/core/session/process-completion"
import { SessionTaskControl } from "@apexo/core/session/task-control"
import { SessionGoalControl } from "@apexo/core/session/goal-control"
import { WorkflowControl } from "@apexo/core/workflow/control"
import { SessionSideQuestionNative } from "@apexo/core/session/side-question-native"
import { SessionCodeReview } from "@apexo/core/session/code-review"
import { SessionV2 } from "@apexo/core/session"
import { SessionLifecycle } from "@apexo/core/session/lifecycle"
import { SessionMcpAttachmentOperation } from "@apexo/core/session/mcp-attachment-operation"
import { SessionMemoryOperation } from "@apexo/core/session/memory-operation"
import { SessionMemoryModeNative } from "@apexo/core/session/memory-mode-native"
import { SessionExecution } from "@apexo/core/session/execution"
import { LocationServiceMap } from "@apexo/core/location-service-map"
import { SessionExecutionLocal } from "@apexo/core/session/execution/local"
import { ToolOutputStore } from "@apexo/core/tool-output-store"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Layer, Option } from "effect"
import { Api } from "./api"
import { ServerAuth } from "./auth"
import { CorsConfig, type CorsOptions } from "./cors"
import { handlers } from "./handlers"
import { authorizationLayer } from "./middleware/authorization"
import { compressionLayer } from "./middleware/compression"
import { schemaErrorLayer } from "./middleware/schema-error"
import { corsLayer } from "./middleware/cors"
import { PtyEnvironment } from "./pty-environment"
import { layer as locationLayer } from "./location"
import { sessionLocationLayer } from "./middleware/session-location"

const applicationServices = LayerNode.group([
  Global.node,
  AppProcess.node,
  Database.node,
  ConfigStore.node,
  ProjectV2.node,
  ProjectCatalog.node,
  MoveSession.node,
  EventV2.node,
  httpClient,
  ToolOutputStore.cleanupNode,
  SessionV2.node,
  SessionLifecycle.node,
  SessionExecution.node,
  SessionMemoryModeNative.node,
  SessionMemoryOperation.node,
  SessionMcpAttachmentOperation.node,
  SessionGoalControl.node,
  SessionTaskControl.node,
  SessionProcessControl.node,
  SessionScheduleStore.node,
  SessionProcessCompletion.node,
  WorkflowControl.node,
  SessionSideQuestionNative.node,
  SessionCodeReview.node,
  PermissionSaved.node,
  PermissionReviewState.node,
  CustomProviders.node,
  PtyTicket.node,
  Credential.node,
  PtyEnvironment.node,
  LocationServiceMap.node,
])

export type CreateRoutesOptions = CorsOptions & {
  readonly username?: string
  readonly password?: string
}

export function createRoutes(passwordOrOptions?: string | CreateRoutesOptions) {
  const options = typeof passwordOrOptions === "string" ? { password: passwordOrOptions } : passwordOrOptions
  const auth =
    options?.password !== undefined
      ? ServerAuth.Config.configLayer({
          username: options.username ?? "apexo",
          password: options.password ? Option.some(options.password) : Option.none(),
        })
      : ServerAuth.Config.layer
  const cors = options?.cors || options?.hostname ? { cors: options.cors, hostname: options.hostname } : undefined
  return makeRoutes(auth, cors)
}

export function createEmbeddedRoutes(options?: CorsOptions) {
  const cors = options?.cors || options?.hostname ? { cors: options.cors, hostname: options.hostname } : undefined
  return makeRoutes(
    ServerAuth.Config.configLayer({ username: "apexo", password: Option.none() }),
    cors,
  )
}

function makeRoutes<AuthError, AuthServices>(
  auth: Layer.Layer<ServerAuth.Config, AuthError, AuthServices>,
  cors?: CorsOptions,
) {
  const serviceLayer = AppNodeBuilder.build(applicationServices, [[SessionExecution.node, SessionExecutionLocal.node]])

  const base = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(compressionLayer),
    Layer.provide(corsLayer),
    Layer.provide(handlers),
    Layer.provide(sessionLocationLayer),
    Layer.provide(locationLayer),
    Layer.provide(authorizationLayer),
    Layer.provide(schemaErrorLayer),
    Layer.provide(auth),
    Layer.provide(serviceLayer),
  )
  return cors ? base.pipe(Layer.provide(Layer.succeed(CorsConfig)(cors))) : base
}

export const routes = createRoutes()

export const webHandler = () =>
  HttpRouter.toWebHandler(routes.pipe(Layer.provide(HttpServer.layerServices)), { disableLogger: true })
