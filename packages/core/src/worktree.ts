export * as WorktreeV2 from "./worktree"

import path from "path"
import { eq } from "drizzle-orm"
import { Context, Effect, Layer, Schema } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { Project } from "@apexo/schema/project"
import { Worktree } from "@apexo/schema/worktree"
import { WorktreeEvent } from "@apexo/schema/worktree-event"
import { migratedWorktreePaths } from "./app-directory"
import { Database } from "./database/database"
import { makeLocationNode } from "./effect/app-node"
import { EventV2 } from "./event"
import { FSUtil } from "./fs-util"
import { Git } from "./git"
import { Global } from "./global"
import { Location } from "./location"
import { AppProcess } from "./process"
import { ProjectDirectories } from "./project/directories"
import { ProjectTable } from "./project/sql"
import { AbsolutePath } from "./schema"
import { Slug } from "./util/slug"

export class Failure extends Schema.TaggedErrorClass<Failure>()("WorktreeV2.Failure", {
  code: Schema.Literals(["not_git", "failed"]),
  message: Schema.String,
}) {}

export interface Interface {
  readonly create: (input?: Worktree.CreateInput) => Effect.Effect<Worktree.Info, Failure>
  readonly remove: (input: Worktree.RemoveInput) => Effect.Effect<boolean, Failure>
  readonly reset: (input: Worktree.ResetInput) => Effect.Effect<boolean, Failure>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/Worktree") {}

function slugify(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const global = yield* Global.Service
    const fs = yield* FSUtil.Service
    const git = yield* Git.Service
    const proc = yield* AppProcess.Service
    const database = yield* Database.Service
    const directories = yield* ProjectDirectories.Service
    const events = yield* EventV2.Service
    const decodeProject = Schema.decodeUnknownEffect(Project.Info)

    const emitProjectRow = Effect.fnUntraced(function* (row: typeof ProjectTable.$inferSelect) {
      const info = yield* decodeProject({
        id: row.id,
        worktree: row.worktree,
        ...(row.vcs === null ? {} : { vcs: row.vcs }),
        ...(row.name === null ? {} : { name: row.name }),
        ...(row.icon_url === null && row.icon_url_override === null && row.icon_color === null
          ? {}
          : {
              icon: {
                ...(row.icon_url === null ? {} : { url: row.icon_url }),
                ...(row.icon_url_override === null ? {} : { override: row.icon_url_override }),
                ...(row.icon_color === null ? {} : { color: row.icon_color }),
              },
            }),
        ...(row.commands === null ? {} : { commands: row.commands }),
        time: {
          created: row.time_created,
          updated: row.time_updated,
          ...(row.time_initialized === null ? {} : { initialized: row.time_initialized }),
        },
        sandboxes: row.sandboxes,
      }).pipe(Effect.catch(() => Effect.succeed(undefined)))
      if (info) yield* events.publish(Project.Event.Updated, info)
    })

    const runStartCommand = Effect.fnUntraced(function* (cwd: string, command: string | undefined) {
      const text = command?.trim()
      if (!text) return
      const cmd =
        process.platform === "win32"
          ? ChildProcess.make("cmd", ["/c", text], { cwd })
          : ChildProcess.make("sh", ["-lc", text], { cwd })
      yield* proc.run(cmd, { timeout: "5 minutes" }).pipe(Effect.ignore)
    })

    const failure = (error: { message: string }) => new Failure({ code: "failed", message: error.message })
    const linkedWorktree = Effect.fnUntraced(function* (repo: Git.Repository, input: string) {
      const invalid = new Failure({ code: "failed", message: "Expected a linked worktree of this project" })
      if (!path.isAbsolute(input)) return yield* invalid
      const directory = AbsolutePath.make(yield* fs.realPath(input).pipe(Effect.mapError(() => invalid)))
      const entries = yield* git.worktree.list(repo).pipe(Effect.mapError(failure))
      const linked = entries.some(
        (entry) => entry.kind === "linked" && path.relative(entry.directory, directory) === "",
      )
      if (!linked) return yield* invalid

      // A stale registration may now point into another checkout or its parent.
      const target = yield* git.repo.discover(directory)
      if (!target || path.relative(target.worktree, directory) !== "") return yield* invalid
      const common = yield* fs.realPath(repo.commonDirectory).pipe(Effect.mapError(() => invalid))
      if (
        (yield* fs.realPath(target.commonDirectory).pipe(Effect.mapError(() => invalid))) !== common ||
        (yield* fs.realPath(target.gitDirectory).pipe(Effect.mapError(() => invalid))) === common
      )
        return yield* invalid
      return directory
    })

    return Service.of({
      create: Effect.fn("WorktreeV2.create")(function* (input) {
        const repo = yield* git.repo.discover(location.project.directory)
        if (!repo) {
          return yield* new Failure({ code: "not_git", message: "Worktrees are only supported for git projects" })
        }
        const root = path.join(global.data, "worktree", location.project.id)
        yield* fs.makeDirectory(root, { recursive: true }).pipe(Effect.orDie)

        let name = input?.name ? slugify(input.name) : Slug.create()
        if (!name) name = Slug.create()
        let directory = AbsolutePath.make(path.join(root, name))
        for (let attempt = 0; attempt < 20; attempt += 1) {
          if (!(yield* fs.existsSafe(directory))) break
          name = Slug.create()
          directory = AbsolutePath.make(path.join(root, name))
        }
        const branch = `apexo/${name}`
        const result = yield* proc
          .run(ChildProcess.make("git", ["worktree", "add", "-b", branch, directory], { cwd: repo.worktree }))
          .pipe(Effect.mapError((error) => new Failure({ code: "failed", message: error.message })))
        if (result.exitCode !== 0) {
          const msg =
            result.stderr.toString("utf8").trim() ||
            result.stdout.toString("utf8").trim() ||
            "Failed to create git worktree"
          yield* events.publish(WorktreeEvent.Failed, { message: msg }, { location: { directory } })
          return yield* new Failure({ code: "failed", message: msg })
        }

        yield* database.db
          .insert(ProjectTable)
          .values({
            id: location.project.id,
            worktree: location.project.directory,
            vcs: location.vcs?.type ?? null,
            sandboxes: [],
          })
          .onConflictDoNothing()
          .run()
          .pipe(Effect.orDie)
        const existing = yield* database.db
          .select()
          .from(ProjectTable)
          .where(eq(ProjectTable.id, location.project.id))
          .get()
          .pipe(Effect.orDie)
        if (existing) {
          const aliases = migratedWorktreePaths(global.data, directory)
          const sandboxes = existing.sandboxes.some((item) => aliases.includes(item))
            ? existing.sandboxes
            : [...existing.sandboxes, directory]
          const updated = yield* database.db
            .update(ProjectTable)
            .set({ sandboxes, time_updated: Date.now() })
            .where(eq(ProjectTable.id, location.project.id))
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (updated) yield* emitProjectRow(updated)
          yield* runStartCommand(directory, existing.commands?.start)
        }
        yield* runStartCommand(directory, input?.startCommand)
        yield* directories
          .create({ projectID: location.project.id, directory, strategy: "git_worktree" })
          .pipe(Effect.ignore)
        yield* events.publish(WorktreeEvent.Ready, { name, branch }, { location: { directory } })
        return { name, branch, directory }
      }),

      remove: Effect.fn("WorktreeV2.remove")(function* (input) {
        const repo = yield* git.repo.discover(location.project.directory)
        if (!repo) {
          return yield* new Failure({ code: "not_git", message: "Worktrees are only supported for git projects" })
        }
        const directory = yield* linkedWorktree(repo, input.directory)
        const branchRes = yield* proc
          .run(ChildProcess.make("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: directory }))
          .pipe(Effect.catch(() => Effect.succeed(undefined)))
        const branch = branchRes && branchRes.exitCode === 0 ? branchRes.stdout.toString("utf8").trim() : undefined

        // Git owns removal, including the protections for locked worktrees.
        yield* git.worktree.remove({ repository: repo, directory, force: true }).pipe(Effect.mapError(failure))
        if (branch && branch.startsWith("apexo/")) {
          yield* proc
            .run(ChildProcess.make("git", ["branch", "-D", branch], { cwd: repo.worktree }))
            .pipe(Effect.ignore)
        }

        yield* database.db
          .insert(ProjectTable)
          .values({
            id: location.project.id,
            worktree: location.project.directory,
            vcs: location.vcs?.type ?? null,
            sandboxes: [],
          })
          .onConflictDoNothing()
          .run()
          .pipe(Effect.orDie)
        const existing = yield* database.db
          .select()
          .from(ProjectTable)
          .where(eq(ProjectTable.id, location.project.id))
          .get()
          .pipe(Effect.orDie)
        if (existing) {
          const aliases = migratedWorktreePaths(global.data, directory)
          const sandboxes = existing.sandboxes.filter((item) => !aliases.includes(item))
          const updated = yield* database.db
            .update(ProjectTable)
            .set({ sandboxes, time_updated: Date.now() })
            .where(eq(ProjectTable.id, location.project.id))
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (updated) yield* emitProjectRow(updated)
        }
        yield* directories.remove({ projectID: location.project.id, directory }).pipe(Effect.ignore)
        return true
      }),

      reset: Effect.fn("WorktreeV2.reset")(function* (input) {
        const repo = yield* git.repo.discover(location.project.directory)
        if (!repo) {
          return yield* new Failure({ code: "not_git", message: "Worktrees are only supported for git projects" })
        }
        const directory = yield* linkedWorktree(repo, input.directory)
        const defaultBranch = (yield* git.history.defaultRemoteBranch(repo)) ?? "HEAD"
        const resetRes = yield* proc
          .run(ChildProcess.make("git", ["reset", "--hard", defaultBranch], { cwd: directory }))
          .pipe(Effect.mapError((error) => new Failure({ code: "failed", message: error.message })))
        if (resetRes.exitCode !== 0) {
          return yield* new Failure({
            code: "failed",
            message: resetRes.stderr.toString("utf8").trim() || "Failed to reset worktree",
          })
        }
        const clean = yield* proc
          .run(ChildProcess.make("git", ["clean", "-fdx"], { cwd: directory }))
          .pipe(Effect.mapError(failure))
        if (clean.exitCode !== 0)
          return yield* failure({ message: clean.stderr.toString("utf8").trim() || "Failed to clean worktree" })
        yield* database.db
          .insert(ProjectTable)
          .values({
            id: location.project.id,
            worktree: location.project.directory,
            vcs: location.vcs?.type ?? null,
            sandboxes: [],
          })
          .onConflictDoNothing()
          .run()
          .pipe(Effect.orDie)
        const existing = yield* database.db
          .select()
          .from(ProjectTable)
          .where(eq(ProjectTable.id, location.project.id))
          .get()
          .pipe(Effect.orDie)
        if (existing?.commands?.start) yield* runStartCommand(directory, existing.commands.start)
        return true
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Location.node,
    Global.node,
    FSUtil.node,
    Git.node,
    AppProcess.node,
    Database.node,
    ProjectDirectories.node,
    EventV2.node,
  ],
})
