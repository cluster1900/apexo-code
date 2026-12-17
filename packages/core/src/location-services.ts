import { CommandSandbox } from "./command-sandbox"
import { Context, Effect, Layer, LayerMap } from "effect"
import { AgentV2 } from "./agent"
import { AISDK } from "./aisdk"
import { Catalog } from "./catalog"
import { CommandV2 } from "./command"
import { Config } from "./config"
import { LayerNode } from "./effect/layer-node"
import { Node } from "./effect/app-node"
import { FileMutation } from "./file-mutation"
import { FileSystem } from "./filesystem"
import { FileSystemSearch } from "./filesystem/search"
import { Watcher } from "./filesystem/watcher"
import { Image } from "./image"
import { HookSnapshotLocation } from "./hook-snapshot-location"
import { MemoryEmbedding } from "./memory-embedding"
import { MemoryLifecycleNative } from "./memory-lifecycle-native"
import { MemoryNative } from "./memory-native"
import { MemoryContextNative } from "./memory-context-native"
import { Integration } from "./integration"
import { Location } from "./location"
import { LocationMutation } from "./location-mutation"
import { LocationServiceMap } from "./location-service-map"
import { PermissionV2 } from "./permission"
import { PluginV2 } from "./plugin"
import { ShellEnvironment } from "./shell-environment"
import { PluginInternal } from "./plugin/internal"
import { PluginBundleRuntime } from "./plugin-bundle-runtime"
import { MCP } from "./mcp"
import { McpElicitation } from "./mcp-elicitation"
import { LSP } from "./lsp"
import { Policy } from "./policy"
import { ProjectCopy } from "./project/copy"
import { ProjectCopyName } from "./project/copy-name"
import { Pty } from "./pty"
import { QuestionV2 } from "./question"
import { Reference } from "./reference"
import { ReferenceGuidance } from "./reference/guidance"
import * as SessionRunnerLLM from "./session/runner/llm"
import { SessionRunnerModel } from "./session/runner/model"
import { SessionScheduleRuntime } from "./session/schedule"
import { SessionTask } from "./session/task"
import { SessionProcessExecution } from "./session/process-execution"
import { SessionTodo } from "./session/todo"
import { SkillV2 } from "./skill"
import { SkillGuidance } from "./skill/guidance"
import { Snapshot } from "./snapshot"
import { Vcs } from "./vcs"
import { WorktreeV2 } from "./worktree"
import { SystemContextBuiltIns } from "./system-context/builtins"
import { SystemContextRegistry } from "./system-context/registry"
import { BuiltInTools } from "./tool/builtins"
import { ReadToolFileSystem } from "./tool/read-filesystem"
import { ToolRegistry } from "./tool/registry"
import { ToolOutputStore } from "./tool-output-store"
import { WorkflowSources } from "./workflow/sources"

export { LocationServiceMap } from "./location-service-map"

export const locationServices = LayerNode.group([
  Location.node,
  CommandSandbox.node,
  Policy.node,
  Config.node,
  AgentV2.node,
  CommandV2.node,
  Reference.node,
  Integration.node,
  Catalog.node,
  AISDK.node,
  PluginV2.node,
  ShellEnvironment.node,
  PluginInternal.node,
  PluginBundleRuntime.node,
  MCP.node,
  McpElicitation.node,
  LSP.node,
  ProjectCopy.node,
  ProjectCopy.refreshNode,
  ProjectCopyName.node,
  FileSystemSearch.node,
  FileSystem.node,
  Watcher.node,
  Pty.node,
  SkillV2.node,
  SystemContextRegistry.node,
  SystemContextBuiltIns.node,
  LocationMutation.node,
  FileMutation.node,
  PermissionV2.node,
  ToolOutputStore.node,
  ToolRegistry.node,
  ToolRegistry.toolsNode,
  Image.node,
  HookSnapshotLocation.node,
  SkillGuidance.node,
  ReferenceGuidance.node,
  MemoryEmbedding.node,
  MemoryContextNative.node,
  MemoryNative.node,
  MemoryLifecycleNative.node,
  SessionTodo.node,
  SessionProcessExecution.node,
  SessionScheduleRuntime.node,
  SessionTask.node,
  QuestionV2.node,
  ReadToolFileSystem.node,
  BuiltInTools.node,
  SessionRunnerModel.node,
  WorkflowSources.node,
  Snapshot.node,
  Vcs.node,
  WorktreeV2.node,
  SessionRunnerLLM.node,
])

export type LocationServices = LayerNode.Output<typeof locationServices>
export type LocationError = LayerNode.Error<typeof locationServices>

function normalizeLocationRef(ref: Location.Ref): Location.Ref {
  if (ref.workspaceID === undefined) return { directory: ref.directory }
  return { directory: ref.directory, workspaceID: ref.workspaceID }
}

export function buildLocationServiceMap(
  replacements: LayerNode.Replacements = [],
): Layer.Layer<LocationServiceMap.Service> {
  return Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const map = yield* LayerMap.make(
        (ref: Location.Ref) => {
          const normalized = normalizeLocationRef(ref)
          const allReplacements = replacements.concat([[Location.node, Location.boundNode(normalized)]])
          // Apply replacements during hoist, not afterward: replacements can
          // introduce new tagged dependencies (Location.boundNode depends on
          // Project), and the hoist walk is the only pass that can still slice
          // those back out.
          const location = LayerNode.hoist(locationServices, Node.tags.values.global, allReplacements)

          return LayerNode.compile(location.node).pipe(
            Layer.fresh,
            // Boot materializes configured agents, permissions and models asynchronously.
            // A cold Session must never observe the empty pre-boot catalog or agent defaults.
            Layer.tap((context) => Context.get(context, PluginInternal.Service).ready),
            Layer.tap((context) => Context.get(context, PluginBundleRuntime.Service).ready),
            Layer.tap(() =>
              Effect.logInfo("booting location services", {
                directory: normalized.directory,
                workspaceID: normalized.workspaceID,
              }),
            ),
            Layer.provide(LayerNode.compile(location.hoisted)),
          )
        },
        { idleTimeToLive: "60 minutes" },
      )
      // Effect's Equal/Hash treats `{ directory }` and `{ directory, workspaceID: undefined }`
      // as distinct struct keys. Canonicalize every lookup so implicit-local callers share one entry.
      return {
        ...map,
        get: (ref) => map.get(normalizeLocationRef(ref)),
        contextEffect: (ref) => map.contextEffect(normalizeLocationRef(ref)),
        invalidate: (ref) => map.invalidate(normalizeLocationRef(ref)),
      }
    }),
  )
}

// This is temporary for backwards compatibility
export const locationServiceMapLayer = buildLocationServiceMap()
