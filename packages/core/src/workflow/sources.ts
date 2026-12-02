export * as WorkflowSources from "./sources"

import path from "node:path"
import { Context, Effect, FileSystem, Layer } from "effect"
import { Workflow } from "@apexo/schema/workflow"
import { SessionID } from "@apexo/schema/session-id"
import { filesystem } from "../effect/app-node-platform"
import { makeLocationNode } from "../effect/app-node"
import { Global } from "../global"
import { Location } from "../location"
import { PermissionV2 } from "../permission"
import { SessionStore } from "../session/store"
import { AgentV2 } from "../agent"
import { WorkflowStore } from "./store"
import { WorkflowDefinition } from "./definition"
import { WorkflowInterpreter } from "./interpreter"
import { WorkflowJsRunner } from "./js-runner"
import { AppProcess } from "../process"

const SCRIPT_FILE_PATTERN = /^([a-z][a-z0-9-]{0,63})\.(rhai|js)$/

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const processes = yield* AppProcess.Service
  const global = yield* Global.Service
  const location = yield* Location.Service
  const permission = yield* PermissionV2.Service
  const sessions = yield* SessionStore.Service
  const agents = yield* AgentV2.Service
  const roots = [
    { dir: path.join(location.directory, ".apexo", "workflows"), scope: "project" as const },
    { dir: path.join(location.directory, ".grok", "workflows"), scope: "project" as const },
    { dir: path.join(global.config, "workflows"), scope: "user" as const },
  ]
  const resolve = (sessionID: SessionID, source: Workflow.Source) =>
    Effect.gen(function* () {
      if (source.type !== "saved") return source
      const parent = yield* sessions.get(sessionID)
      if (!parent)
        return yield* new WorkflowStore.Failure({ code: "missing", message: "Workflow Session does not exist" })
      const agent = yield* agents.select(parent.agent)
      for (const root of roots) {
        const jsFile = path.join(root.dir, `${source.name}.js`)
        const rhaiFile = path.join(root.dir, `${source.name}.rhai`)
        const [hasJs, hasRhai] = yield* Effect.all([fs.exists(jsFile), fs.exists(rhaiFile)])
        if (!hasJs && !hasRhai) continue
        if (hasJs && hasRhai)
          return yield* new WorkflowStore.Failure({
            code: "invalid",
            message: `Ambiguous saved workflow "${source.name}": both ${source.name}.js and ${source.name}.rhai exist in ${root.dir}`,
          })
        const file = hasJs ? jsFile : rhaiFile
        const language: Workflow.ScriptLanguage = hasJs ? "javascript" : "rhai"
        yield* permission.assert({ action: "read", resources: [file], save: [file], sessionID, agent: agent.id })
        const resolved = yield* fs.realPath(file)
        yield* permission.assert({
          action: "read",
          resources: [resolved],
          save: [resolved],
          sessionID,
          agent: agent.id,
        })
        const stat = yield* fs.stat(resolved)
        if (Number(stat.size) > 512_000)
          return yield* new WorkflowStore.Failure({ code: "invalid", message: "Saved workflow exceeds its size limit" })
        return {
          type: "script" as const,
          name: source.name,
          script: yield* fs.readFileString(resolved),
          language,
        }
      }
      return yield* new WorkflowStore.Failure({
        code: "missing",
        message: "Saved workflow was not found in project or user workflows",
      })
    }).pipe(
      Effect.mapError((error) =>
        error instanceof WorkflowStore.Failure
          ? error
          : new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
      ),
    )
  const list = (sessionID: SessionID) =>
    Effect.gen(function* () {
      const parent = yield* sessions.get(sessionID)
      if (!parent)
        return yield* new WorkflowStore.Failure({ code: "missing", message: "Workflow Session does not exist" })
      const agent = yield* agents.select(parent.agent)
      const entries: Workflow.SourceEntry[] = [
        {
          name: "deep-research",
          scope: "builtin",
          language: "builtin",
          description: "Plan, research, independently verify, and report cited evidence",
        },
      ]
      const seen = new Set<string>()
      for (const root of roots) {
        if (!(yield* fs.exists(root.dir))) continue
        yield* permission.assert({ action: "read", resources: [root.dir], save: [root.dir], sessionID, agent: agent.id })
        const resolved = yield* fs.realPath(root.dir)
        yield* permission.assert({
          action: "read",
          resources: [resolved],
          save: [resolved],
          sessionID,
          agent: agent.id,
        })
        const names = yield* fs.readDirectory(resolved)
        if (names.length > 1000)
          return yield* new WorkflowStore.Failure({
            code: "invalid",
            message: "Workflow source directory exceeds 1000 entries",
          })
        const grouped = new Map<string, Array<{ name: string; ext: "rhai" | "js" }>>()
        for (const name of names.toSorted()) {
          const match = SCRIPT_FILE_PATTERN.exec(name)
          if (!match) continue
          const key = match[1]!
          const ext = match[2] as "rhai" | "js"
          const items = grouped.get(key)
          if (items) items.push({ name, ext })
          else grouped.set(key, [{ name, ext }])
        }
        for (const [key, items] of grouped) {
          if (seen.has(key)) continue
          const files: Array<"rhai" | "js"> = []
          for (const item of items) {
            const file = path.join(root.dir, item.name)
            yield* permission.assert({ action: "read", resources: [file], save: [file], sessionID, agent: agent.id })
            const target = yield* fs.realPath(file)
            yield* permission.assert({ action: "read", resources: [target], save: [target], sessionID, agent: agent.id })
            if ((yield* fs.stat(target)).type !== "File") continue
            files.push(item.ext)
          }
          if (files.length === 0) continue
          seen.add(key)
          if (files.length > 1) {
            entries.push({
              name: key,
              scope: root.scope,
              description: `Conflict: both ${key}.js and ${key}.rhai exist in ${root.dir}`,
            })
            continue
          }
          entries.push({
            name: key,
            scope: root.scope,
            language: files[0] === "js" ? "javascript" : "rhai",
          })
        }
      }
      return entries
    }).pipe(
      Effect.mapError((error) =>
        error instanceof WorkflowStore.Failure
          ? error
          : new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
      ),
    )
  const validate = (sessionID: SessionID, source: Workflow.Source) =>
    Effect.gen(function* () {
      const resolved = yield* resolve(sessionID, source).pipe(Effect.result)
      if (resolved._tag === "Failure") {
        if (source.type === "saved" && resolved.failure.code === "invalid" && resolved.failure.message.startsWith("Ambiguous saved workflow"))
          return { name: source.name, valid: false, diagnostics: [resolved.failure.message] }
        return yield* Effect.fail(resolved.failure)
      }
      const selected = resolved.success
      const definition = yield* Effect.try({
        try: () => WorkflowDefinition.resolve(selected),
        catch: (error) => new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
      })
      if (selected.type !== "script") return { name: definition.name, valid: true, diagnostics: [] }
      if (selected.language === "javascript")
        return { name: definition.name, ...(yield* WorkflowJsRunner.validate(processes, selected.script)) }
      return { name: definition.name, ...(yield* WorkflowInterpreter.validate(processes, fs, selected.script)) }
    })
  return { resolve, list, validate }
})
export class Service extends Context.Service<Service, Effect.Success<typeof make>>()("@apexo/WorkflowSources") {}
export const node = makeLocationNode({
  service: Service,
  layer: Layer.effect(Service, make),
  deps: [filesystem, AppProcess.node, Global.node, Location.node, PermissionV2.node, SessionStore.node, AgentV2.node],
})
