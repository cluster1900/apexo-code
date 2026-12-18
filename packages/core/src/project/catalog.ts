export * as ProjectCatalog from "./catalog"

import { and, asc, eq } from "drizzle-orm"
import { Context, Effect, Layer, Schema } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { Project } from "@apexo/schema/project"
import { AbsolutePath } from "../schema"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { EventV2 } from "../event"
import { ProjectV2 } from "../project"
import { AppProcess } from "../process"
import { SessionTable } from "../session/sql"
import { which } from "../util/which"
import { ProjectDirectories } from "./directories"
import { ProjectTable } from "./sql"

export class Failure extends Schema.TaggedErrorClass<Failure>()("ProjectCatalog.Failure", {
  message: Schema.String,
}) {}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("ProjectCatalog.NotFoundError", {
  projectID: Project.ID,
}) {}

export class InitGitError extends Schema.TaggedErrorClass<InitGitError>()("ProjectCatalog.InitGitError", {
  message: Schema.String,
}) {}

export interface UpdateInput {
  readonly projectID: Project.ID
  readonly name?: string
  readonly icon?: Project.Icon
  readonly commands?: Project.Commands
}

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Project.Info>, Failure>
  readonly update: (input: UpdateInput) => Effect.Effect<Project.Info, NotFoundError | Failure>
  readonly initGit: (input: { readonly directory: AbsolutePath }) => Effect.Effect<Project.Info, InitGitError | Failure>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/ProjectCatalog") {}

function encodeRow(row: typeof ProjectTable.$inferSelect) {
  return {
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
  }
}

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.effect(
    Service,
    Effect.gen(function* () {
      const database = yield* Database.Service
      const events = yield* EventV2.Service
      const projects = yield* ProjectV2.Service
      const directories = yield* ProjectDirectories.Service
      const proc = yield* AppProcess.Service
      const decodeInfo = Schema.decodeUnknownEffect(Project.Info)
      const decodeList = Schema.decodeUnknownEffect(Schema.Array(Project.Info))

      return Service.of({
        list: Effect.gen(function* () {
          const rows = yield* database.db.select().from(ProjectTable).orderBy(asc(ProjectTable.id)).all()
          return yield* decodeList(rows.map(encodeRow))
        }).pipe(Effect.mapError(() => new Failure({ message: "Could not read the project catalog" }))),

        update: Effect.fn("ProjectCatalog.update")(function* (input) {
          const patch: Partial<typeof ProjectTable.$inferInsert> = {
            time_updated: Date.now(),
          }
          if (input.name !== undefined) patch.name = input.name
          if (input.icon !== undefined) {
            if (input.icon.url !== undefined) patch.icon_url = input.icon.url
            if (input.icon.override !== undefined) patch.icon_url_override = input.icon.override
            if (input.icon.color !== undefined) patch.icon_color = input.icon.color
          }
          if (input.commands !== undefined) patch.commands = input.commands

          const row = yield* database.db
            .update(ProjectTable)
            .set(patch)
            .where(eq(ProjectTable.id, input.projectID))
            .returning()
            .get()
            .pipe(Effect.mapError(() => new Failure({ message: "Could not update the project" })))
          if (!row) return yield* new NotFoundError({ projectID: input.projectID })
          const info = yield* decodeInfo(encodeRow(row)).pipe(
            Effect.mapError(() => new Failure({ message: "Could not decode the updated project" })),
          )
          yield* events.publish(Project.Event.Updated, info)
          return info
        }),

        initGit: Effect.fn("ProjectCatalog.initGit")(function* (input) {
          const before = yield* projects.resolve(input.directory)
          if (before.vcs?.type !== "git") {
            if (!(yield* Effect.sync(() => which("git"))))
              return yield* new InitGitError({ message: "Git is not installed" })
            const result = yield* proc
              .run(ChildProcess.make("git", ["init", "--quiet"], { cwd: input.directory }))
              .pipe(Effect.mapError((error) => new InitGitError({ message: error.message })))
            if (result.exitCode !== 0) {
              return yield* new InitGitError({
                message:
                  result.stderr.toString("utf8").trim() ||
                  result.stdout.toString("utf8").trim() ||
                  "Failed to initialize git repository",
              })
            }
          }

          const resolved = yield* projects.resolve(input.directory)
          const worktree = resolved.id === ProjectV2.ID.global && !resolved.vcs ? AbsolutePath.make("/") : resolved.directory
          const now = Date.now()
          const existing = yield* database.db
            .select()
            .from(ProjectTable)
            .where(eq(ProjectTable.id, resolved.id))
            .get()
            .pipe(Effect.mapError(() => new Failure({ message: "Could not read the project catalog" })))

          const row = yield* database.db
            .insert(ProjectTable)
            .values({
              id: resolved.id,
              worktree,
              vcs: resolved.vcs?.type ?? null,
              time_created: existing?.time_created ?? now,
              time_updated: now,
              sandboxes: existing?.sandboxes ?? [],
            })
            .onConflictDoUpdate({
              target: ProjectTable.id,
              set: {
                worktree: resolved.id === ProjectV2.ID.global ? worktree : (existing?.worktree ?? worktree),
                vcs: resolved.vcs?.type ?? null,
                time_updated: now,
              },
            })
            .returning()
            .get()
            .pipe(Effect.mapError(() => new Failure({ message: "Could not persist the initialized project" })))

          if (!row) return yield* new Failure({ message: "Could not persist the initialized project" })

          if (resolved.id !== ProjectV2.ID.global) {
            yield* database.db
              .update(SessionTable)
              .set({ project_id: resolved.id })
              .where(and(eq(SessionTable.project_id, ProjectV2.ID.global), eq(SessionTable.directory, resolved.directory)))
              .run()
              .pipe(Effect.ignore)
            yield* directories
              .create({ projectID: resolved.id, directory: resolved.directory })
              .pipe(Effect.ignore)
          }
          if (resolved.id !== ProjectV2.ID.global && resolved.vcs?.type === "git") {
            yield* projects.commit({ store: resolved.vcs.store, id: resolved.id })
          }

          const info = yield* decodeInfo(encodeRow(row)).pipe(
            Effect.mapError(() => new Failure({ message: "Could not decode the initialized project" })),
          )
          yield* events.publish(Project.Event.Updated, info)
          return info
        }),
      })
    }),
  ),
  deps: [Database.node, EventV2.node, ProjectV2.node, ProjectDirectories.node, AppProcess.node],
})
