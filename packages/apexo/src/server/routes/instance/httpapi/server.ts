import { MemoryManagement } from "@/session/memory-management"
import { SessionMemoryWork } from "@/session/memory-work"
import { Config as EffectConfig, Context, Effect, Layer, Option, Schema } from "effect"
import { HttpApiBuilder, OpenApi } from "effect/unstable/httpapi"
import { HttpMiddleware, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import * as Socket from "effect/unstable/socket/Socket"
import { FSUtil } from "@apexo/core/fs-util"
import { AppProcess } from "@apexo/core/process"
import { Global } from "@apexo/core/global"
import * as Observability from "@apexo/core/observability"
import { Agent } from "@/agent/agent"
import { Auth } from "@/auth"
import { BackgroundJob } from "@/background/job"
import { Command } from "@/command"
import { Config } from "@/config/config"
import { Workspace } from "@/control-plane/workspace"
import { Env } from "@/env"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Format } from "@/format"
import { Git } from "@/git"
import { Installation } from "@/installation"
import { LSP } from "@/lsp/lsp"
import { MCP } from "@/mcp"
import { McpAuth } from "@/mcp/auth"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { CompatHookSnapshotLocation } from "@/plugin/hook-snapshot-location"
import { PluginPtyEnvironment } from "@/plugin/pty-environment"
import { InstanceStore } from "@/project/instance-store"
import { Project } from "@/project/project"
import { Vcs } from "@/project/vcs"
import { ProviderAuth } from "@/provider/auth"
import { Provider } from "@/provider/provider"
import { Question } from "@/question"
import { SessionCompaction } from "@/session/compaction"
import { Instruction } from "@/session/instruction"
import { LLM } from "@/session/llm"
import { SessionProcessor } from "@/session/processor"
import { SessionPrompt } from "@/session/prompt"
import { SessionRevert } from "@/session/revert"
import { SessionRunState } from "@/session/run-state"
import { Session } from "@/session/session"
import { SessionStatus } from "@/session/status"
import { SessionSummary } from "@/session/summary"
import { Todo } from "@/session/todo"
import { Skill } from "@/skill"
import { Discovery } from "@/skill/discovery"
import { Snapshot } from "@/snapshot"
import { Storage } from "@/storage/storage"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { Worktree } from "@/worktree"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MoveSession } from "@apexo/core/control-plane/move-session"
import { Database } from "@apexo/core/database/database"
import { AppNodeBuilderV1 } from "@/effect/app-node-builder-v1"
import { LayerNode } from "@apexo/core/effect/layer-node"
import { httpClient } from "@apexo/core/effect/app-node-platform"
import { EventV2 } from "@apexo/core/event"
import { ModelsDev } from "@apexo/core/models-dev"
import { Npm } from "@apexo/core/npm"
import { PermissionReviewState } from "@apexo/core/permission/review-state"
import { PermissionSaved } from "@apexo/core/permission/saved"
import { ProjectV2 } from "@apexo/core/project"
import { ProjectCopy } from "@apexo/core/project/copy"
import { ProjectCatalog } from "@apexo/core/project/catalog"
import { CustomProviders } from "@apexo/core/provider/custom"
import { PtyTicket } from "@apexo/core/pty/ticket"
import { Ripgrep } from "@apexo/core/ripgrep"
import { SessionProjector } from "@apexo/core/session/projector"
import { SessionCommandSandbox } from "@apexo/core/session/command-sandbox"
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
import * as SessionExecutionLocal from "@apexo/core/session/execution/local"
import { lazy } from "@/util/lazy"
import { CorsConfig, isAllowedCorsOrigin, isAllowedRequestOrigin, type CorsOptions } from "@apexo/server/cors"
import { serveUIEffect } from "@/server/shared/ui"
import { ServerAuth } from "@/server/auth"
import { InstanceHttpApi, RootHttpApi } from "./api"
import { Api } from "@apexo/server/api"
import { PublicApi } from "./public"
import {
  authorizationLayer,
  authorizationRouterMiddleware,
  ptyConnectAuthorizationLayer,
  serverAuthorizationLayer,
} from "./middleware/authorization"
import { EventApi } from "./groups/event"
import { PtyConnectApi } from "./groups/pty"
import { eventHandlers } from "./handlers/event"
import { configHandlers } from "./handlers/config"
import { controlHandlers } from "./handlers/control"
import { controlPlaneHandlers } from "./handlers/control-plane"
import { pluginsHandlers } from "./handlers/plugins"
import { SessionGoalCleanup } from "@apexo/core/session/goal-cleanup"
import { goalHandlers } from "./handlers/goal"
import { feedbackHandlers } from "./handlers/feedback"
import { hooksHandlers } from "./handlers/hooks"
import { sideQuestionHandlers } from "./handlers/side-question"
import { SideQuestionManagement } from "@/session/side-question"
import { experimentalHandlers } from "./handlers/experimental"
import { fileHandlers } from "./handlers/file"
import { globalHandlers } from "./handlers/global"
import { instanceHandlers } from "./handlers/instance"
import { mcpHandlers } from "./handlers/mcp"
import { permissionHandlers } from "./handlers/permission"
import { projectHandlers } from "./handlers/project"
import { projectCopyHandlers } from "./handlers/project-copy"
import { providerHandlers } from "./handlers/provider"
import { ptyConnectHandlers, ptyHandlers } from "./handlers/pty"
import { questionHandlers } from "./handlers/question"
import { sessionHandlers } from "./handlers/session"
import { syncHandlers } from "./handlers/sync"
import { tuiHandlers } from "./handlers/tui"
import { handlers } from "@apexo/server/handlers"
import { LocationServiceMap } from "@apexo/core/location-services"
import { layer as locationLayer } from "@apexo/server/location"
import { sessionLocationLayer } from "@apexo/server/middleware/session-location"
import { PtyEnvironment } from "@apexo/server/pty-environment"
import { schemaErrorLayer as v2SchemaErrorLayer } from "@apexo/server/middleware/schema-error"
import { workspaceHandlers } from "./handlers/workspace"
import { instanceContextLayer } from "./middleware/instance-context"
import { workspaceRoutingLayer } from "./middleware/workspace-routing"
import { disposeMiddleware } from "./lifecycle"
import { memoMap } from "@apexo/core/effect/memo-map"
import { compressionLayer } from "./middleware/compression"
import { corsVaryFix } from "./middleware/cors-vary"
import { errorLayer } from "./middleware/error"
import { fenceLayer } from "./middleware/fence"
import { schemaErrorLayer } from "./middleware/schema-error"

export const context = Context.makeUnsafe<unknown>(new Map())

const cors = (corsOptions?: CorsOptions & { hostname?: string }) => {
  const applyCors = HttpMiddleware.cors({
    allowedOrigins: (origin) => isAllowedCorsOrigin(origin, corsOptions),
    maxAge: 86_400,
  })
  return HttpRouter.middleware(
    (effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const host = request.headers.host
        if (isLoopbackHostname(corsOptions?.hostname)) {
          if (typeof host === "string" && !isAllowedLoopbackHostHeader(host)) {
            return HttpServerResponse.text("Forbidden: Invalid Host header", { status: 403 })
          }
        }
        const origin = request.headers.origin
        if (
          typeof origin === "string" &&
          !isAllowedRequestOrigin(origin, typeof host === "string" ? host : undefined, corsOptions)
        ) {
          return HttpServerResponse.text("Forbidden: Invalid Origin header", { status: 403 })
        }
        const response = yield* applyCors(effect)
        const pathname = new URL(request.url, "http://localhost").pathname
        if (
          (pathname === "/config" ||
            pathname === "/config/providers" ||
            pathname === "/global/config" ||
            pathname === "/provider") &&
          !response.headers["cache-control"]
        ) {
          return HttpServerResponse.setHeader(response, "Cache-Control", "no-store")
        }
        return response
      }),
    { global: true },
  )
}

function isLoopbackHostname(hostname: string | undefined): boolean {
  if (!hostname) return true
  const normalized = hostname.trim().toLowerCase()
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized.startsWith("127.") ||
    normalized === "::1" ||
    normalized === "[::1]"
  )
}

function isAllowedLoopbackHostHeader(hostHeader: string): boolean {
  const trimmed = hostHeader.trim().toLowerCase()
  if (!trimmed) return true
  const host = trimmed.startsWith("[")
    ? trimmed.slice(0, trimmed.indexOf("]") + 1)
    : trimmed.split(":")[0] ?? ""
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "::" ||
    host === "[::]" ||
    host === "apexo.internal" ||
    host === "apexo.local"
  )
}

// Route tree:
// - rootApiRoutes: typed /global/* and control routes; auth is declared by RootHttpApi.
// - eventApiRoutes: typed SSE route with instance routing context and its existing API contract.
// - ptyConnectApiRoutes: typed WebSocket upgrade route with ticket-aware auth.
// - instanceApiRoutes: remaining typed instance routes.
// - uiRoute: raw catch-all fallback; auth is router middleware so public static assets can bypass it.
const authOnlyRouterLayer = authorizationRouterMiddleware.layer.pipe(Layer.provide(ServerAuth.Config.layer))
const httpApiAuthLayer = authorizationLayer.pipe(Layer.provide(ServerAuth.Config.layer))
const ptyConnectHttpApiAuthLayer = ptyConnectAuthorizationLayer.pipe(Layer.provide(ServerAuth.Config.layer))
const serverHttpApiAuthLayer = serverAuthorizationLayer.pipe(Layer.provide(ServerAuth.Config.layer))
const workspaceRoutingLive = workspaceRoutingLayer.pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal))
const rootApiRoutes = HttpApiBuilder.layer(RootHttpApi).pipe(
  Layer.provide([controlHandlers, controlPlaneHandlers, globalHandlers]),
  Layer.provide(schemaErrorLayer),
  Layer.provide(httpApiAuthLayer),
)
const eventApiRoutes = HttpApiBuilder.layer(EventApi).pipe(
  Layer.provide(eventHandlers),
  Layer.provide([httpApiAuthLayer, workspaceRoutingLive, instanceContextLayer]),
)
const ptyConnectApiRoutes = HttpApiBuilder.layer(PtyConnectApi).pipe(
  Layer.provide(ptyConnectHandlers),
  Layer.provide([ptyConnectHttpApiAuthLayer, workspaceRoutingLive, instanceContextLayer]),
)
const instanceApiRoutes = HttpApiBuilder.layer(InstanceHttpApi).pipe(
  Layer.provide([
    configHandlers,
    experimentalHandlers,
    pluginsHandlers,
    goalHandlers,
    feedbackHandlers,
    hooksHandlers,
    sideQuestionHandlers,
    fileHandlers,
    instanceHandlers,
    mcpHandlers,
    projectHandlers,
    projectCopyHandlers,
    ptyHandlers,
    questionHandlers,
    permissionHandlers,
    providerHandlers,
    sessionHandlers,
    syncHandlers,
    tuiHandlers,
    workspaceHandlers,
  ]),
)

const instanceRoutes = instanceApiRoutes.pipe(
  Layer.provide([httpApiAuthLayer, workspaceRoutingLive, instanceContextLayer, schemaErrorLayer]),
)
const serverRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(handlers),
  Layer.provide(PluginPtyEnvironment.layer),
  Layer.provide([serverHttpApiAuthLayer, v2SchemaErrorLayer]),
)

// `OpenApi.fromApi` is non-trivial; defer until /doc is actually hit so
// processes that never serve it (CLI, scripts) don't pay at module load.
// `HttpServerResponse.jsonUnsafe` runs JSON.stringify eagerly, so caching
// the response also caches the serialized body — every /doc request reuses
// the same Uint8Array instead of re-stringifying the spec.
const docResponse = lazy(() => HttpServerResponse.jsonUnsafe(OpenApi.fromApi(PublicApi)))

const docRoute = HttpRouter.use((router) => router.add("GET", "/doc", () => Effect.succeed(docResponse()))).pipe(
  Layer.provide(authOnlyRouterLayer),
)

const LocalQwenActionSchema = Schema.fromJsonString(
  Schema.Struct({
    action: Schema.optional(Schema.String),
  }),
)

const localQwenRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    yield* router.add("GET", "/local-qwen", () =>
      Effect.promise(async () => {
        const { inspectLocalQwenStatus } = await import("@apexo/core/local-qwen")
        const status = await inspectLocalQwenStatus({ ensureSidecar: false })
        return HttpServerResponse.jsonUnsafe({ report: "", status })
      }),
    )
    yield* router.add("POST", "/local-qwen", (request) =>
      Effect.gen(function* () {
        const raw = yield* request.text.pipe(Effect.catch(() => Effect.succeed("")))
        const { inspectLocalQwenStatus, runLocalQwenCommand } = yield* Effect.promise(
          () => import("@apexo/core/local-qwen"),
        )
        const decoded = raw.trim() ? Schema.decodeUnknownOption(LocalQwenActionSchema)(raw) : Option.none()
        const action = Option.isSome(decoded) && decoded.value.action ? decoded.value.action : "status"
        return yield* Effect.tryPromise({
          try: async () => {
            const report = await runLocalQwenCommand(action)
            const status = await inspectLocalQwenStatus({ ensureSidecar: false })
            return HttpServerResponse.jsonUnsafe({ ok: true, report, status })
          },
          catch: (error) => (error instanceof Error ? error.message : String(error)),
        }).pipe(
          Effect.catch((message) =>
            Effect.succeed(HttpServerResponse.jsonUnsafe({ ok: false, error: message }, { status: 500 })),
          ),
        )
      }),
    )
  }),
).pipe(Layer.provide(authOnlyRouterLayer))

const uiRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const flags = yield* RuntimeFlags.Service
    yield* router.add("*", "/*", (request) =>
      serveUIEffect(request, { fs, disableEmbeddedWebUi: flags.disableEmbeddedWebUi }),
    )
  }),
).pipe(Layer.provide(authOnlyRouterLayer))

type RouteRequirements =
  | HttpRouter.HttpRouter
  | HttpRouter.Request<"Error", unknown>
  | HttpRouter.Request<"GlobalError", unknown>
  | HttpRouter.Request<"Requires", unknown>
  | HttpRouter.Request<"GlobalRequires", never>

const app = LayerNode.group([
  Global.node,
  SessionGoalCleanup.node,
  SideQuestionManagement.node,
  AppProcess.node,
  Npm.node,
  FSUtil.node,
  Database.node,
  Auth.node,
  Config.node,
  Env.node,
  Git.node,
  Ripgrep.node,
  Storage.node,
  Snapshot.node,
  Plugin.node,
  CompatHookSnapshotLocation.node,
  ModelsDev.node,
  Provider.node,
  ProviderAuth.node,
  Agent.node,
  Skill.node,
  Discovery.node,
  Question.node,
  Permission.node,
  PermissionSaved.node,
  PermissionReviewState.node,
  Todo.node,
  Session.node,
  SessionProjector.node,
  SessionStatus.node,
  BackgroundJob.node,
  MemoryManagement.node,
  SessionMemoryWork.node,
  RuntimeFlags.node,
  EventV2Bridge.node,
  SessionRunState.node,
  SessionProcessor.node,
  SessionCompaction.node,
  SessionRevert.node,
  SessionSummary.node,
  SessionPrompt.node,
  Instruction.node,
  LLM.node,
  LSP.node,
  MCP.node,
  McpAuth.node,
  Command.node,
  Truncate.node,
  ToolRegistry.node,
  Format.node,
  Project.node,
  Vcs.node,
  Workspace.node,
  Worktree.node,
  Installation.node,
  InstanceStore.node,
  httpClient,
  EventV2.node,
  ProjectV2.node,
  ProjectCopy.node,
  CustomProviders.node,
  PtyTicket.node,
])

export function createRoutes(
  corsOptions?: CorsOptions & { hostname?: string },
): Layer.Layer<never, EffectConfig.ConfigError, RouteRequirements> {
  const locationServiceMapV2 = AppNodeBuilderV1.locationServiceMap

  return Layer.mergeAll(
    rootApiRoutes,
    eventApiRoutes,
    ptyConnectApiRoutes,
    instanceRoutes,
    serverRoutes,
    docRoute,
    localQwenRoute,
    uiRoute,
  ).pipe(
    Layer.provide([
      errorLayer,
      compressionLayer,
      corsVaryFix,
      fenceLayer,
      cors(corsOptions),
      AppNodeBuilderV1.build(MoveSession.node, [[LocationServiceMap.node, locationServiceMapV2]]),
      HttpServer.layerServices,
    ]),
    Layer.provide(Layer.succeed(CorsConfig)(corsOptions)),
    Layer.provide(sessionLocationLayer),
    Layer.provide(locationLayer),
    Layer.provide(PtyEnvironment.layer),
    Layer.provide(
      AppNodeBuilderV1.build(
        LayerNode.group([
          Global.node,
          ProjectCatalog.node,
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
          SessionCommandSandbox.node,
          WorkflowControl.node,
          SessionSideQuestionNative.node,
          SessionCodeReview.node,
        ]),
        [
          [LocationServiceMap.node, locationServiceMapV2],
          [SessionExecution.node, SessionExecutionLocal.node],
        ],
      ),
    ),
    Layer.provide(locationServiceMapV2),

    // Session execution is process-global and may be reached through either graph.
    // Every consumer must capture the same Location map as native reload handlers.
    Layer.provide(AppNodeBuilderV1.build(app, [[LocationServiceMap.node, locationServiceMapV2]])),
    // Must stay last: layers provided later in this pipe build beneath earlier ones,
    // so Observability must come after every service graph. Otherwise eagerly forked
    // fibers (e.g. the ModelsDev background refresh) capture Effect's default stdout
    // logger and corrupt the TUI (#34730).
    Layer.provideMerge(Observability.layer),
  )
}

export const routes = createRoutes()

export const webHandler = lazy(() =>
  HttpRouter.toWebHandler(routes, {
    disableLogger: true,
    memoMap,
    middleware: disposeMiddleware,
  }),
)

export * as HttpApiApp from "./server"
