export * as Vcs from "./vcs"

import { Vcs as VcsSchema } from "@apexo/schema/vcs"
import { VcsEvent } from "@apexo/schema/vcs-event"
import { formatPatch, structuredPatch } from "diff"
import { Context, Effect, Layer, Schema, Scope, Stream } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { makeLocationNode } from "./effect/app-node"
import { EventV2 } from "./event"
import { Watcher } from "./filesystem/watcher"
import { Git } from "./git"
import { Location } from "./location"
import { AppProcess } from "./process"

export const Mode = VcsSchema.Mode
export type Mode = VcsSchema.Mode
export const Info = VcsSchema.Info
export type Info = VcsSchema.Info
export const FileDiff = VcsSchema.FileDiff
export type FileDiff = VcsSchema.FileDiff
export const FileStatus = VcsSchema.FileStatus
export type FileStatus = VcsSchema.FileStatus
export const ApplyInput = VcsSchema.ApplyInput
export type ApplyInput = VcsSchema.ApplyInput
export const ApplyResult = VcsSchema.ApplyResult
export type ApplyResult = VcsSchema.ApplyResult
export const Event = VcsEvent

export class PatchApplyError extends Schema.TaggedErrorClass<PatchApplyError>()("Vcs.PatchApplyError", {
  message: Schema.String,
  reason: Schema.Literals(["non-git", "not-clean"]),
}) {}

export interface DiffOptions {
  readonly context?: number
}

export interface Interface {
  readonly info: () => Effect.Effect<Info>
  readonly status: () => Effect.Effect<FileStatus[]>
  readonly diff: (mode: Mode, options?: DiffOptions) => Effect.Effect<FileDiff[]>
  readonly diffRaw: () => Effect.Effect<string>
  readonly apply: (input: ApplyInput) => Effect.Effect<ApplyResult, PatchApplyError>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/Vcs") {}

const GIT_CFG = [
  "--no-optional-locks",
  "-c",
  "core.autocrlf=false",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.longpaths=true",
  "-c",
  "core.symlinks=true",
  "-c",
  "core.quotepath=false",
] as const

const PATCH_CONTEXT_LINES = 2_147_483_647
const MAX_PATCH_BYTES = 10_000_000
const MAX_TOTAL_PATCH_BYTES = 10_000_000

type Kind = "added" | "deleted" | "modified"
type Base = { readonly name: string; readonly ref: string }
type Item = { readonly file: string; readonly code: string; readonly status: Kind }
type Stat = { readonly file: string; readonly additions: number; readonly deletions: number }
type Patch = { readonly text: string; readonly truncated: boolean }
type GitResult = {
  readonly exitCode: number
  readonly text: () => string
  readonly stdout: Buffer
  readonly stderr: Buffer
  readonly truncated: boolean
}

const kind = (code: string): Kind => {
  if (code === "??") return "added"
  if (code.includes("U")) return "modified"
  if (code.includes("A") && !code.includes("D")) return "added"
  if (code.includes("D") && !code.includes("A")) return "deleted"
  return "modified"
}

const emptyPatch = (file: string) => formatPatch(structuredPatch(file, file, "", "", "", "", { context: 0 }))
const nuls = (text: string) => text.split("\0").filter(Boolean)
const nums = (list: Stat[]) =>
  new Map(list.map((item) => [item.file, { additions: item.additions, deletions: item.deletions }] as const))
const mergeItems = (...lists: Item[][]) => {
  const out = new Map<string, Item>()
  lists.flat().forEach((item) => {
    if (!out.has(item.file)) out.set(item.file, item)
  })
  return [...out.values()]
}

function parseQuotedPath(value: string) {
  let out = ""
  for (let idx = 1; idx < value.length; idx++) {
    const char = value[idx]
    if (char === '"') return { value: out, end: idx + 1 }
    if (char !== "\\") {
      out += char
      continue
    }
    const next = value[++idx]
    if (next === "t") out += "\t"
    else if (next === "n") out += "\n"
    else if (next === "r") out += "\r"
    else if (next === '"' || next === "\\") out += next
    else out += next ?? ""
  }
}

function parsePathToken(value: string) {
  if (!value.startsWith('"')) return value.split("\t")[0]
  return parseQuotedPath(value)?.value ?? value
}

function fileFromDiffPath(value: string | undefined) {
  if (!value || value === "/dev/null") return
  const file = parsePathToken(value)
  if (file.startsWith("a/") || file.startsWith("b/")) return file.slice(2)
  return file
}

function fileFromGitHeader(header: string) {
  if (header.startsWith('"')) {
    const first = parseQuotedPath(header)
    const second = first ? header.slice(first.end).trimStart() : undefined
    if (!second) return
    if (!second.startsWith('"')) return fileFromDiffPath(second)
    return fileFromDiffPath(parseQuotedPath(second)?.value)
  }
  const separator = header.indexOf(" b/")
  if (separator === -1) return
  return fileFromDiffPath(header.slice(separator + 1))
}

function fileFromPatchChunk(chunk: string) {
  const next = /^\+\+\+ (.+)$/m.exec(chunk)?.[1]
  const before = /^--- (.+)$/m.exec(chunk)?.[1]
  const file = fileFromDiffPath(next) ?? fileFromDiffPath(before)
  if (file) return file
  const header = /^diff --git (.+)$/m.exec(chunk)?.[1]
  return fileFromGitHeader(header ?? "")
}

function splitGitPatch(patch: Patch) {
  const starts = [...patch.text.matchAll(/(?:^|\n)diff --git /g)].map((match) =>
    match[0].startsWith("\n") ? match.index + 1 : match.index,
  )
  const chunks = starts.map((start, index) => patch.text.slice(start, starts[index + 1] ?? patch.text.length))
  return patch.truncated ? chunks.slice(0, -1) : chunks
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const gitCore = yield* Git.Service
    const proc = yield* AppProcess.Service
    const events = yield* EventV2.Service
    const cwd = location.directory
    const encoder = new TextEncoder()

    const fail = (err: unknown): GitResult => ({
      exitCode: 1,
      text: () => "",
      stdout: Buffer.alloc(0),
      stderr: Buffer.from(err instanceof Error ? err.message : String(err)),
      truncated: false,
    })

    const run = Effect.fnUntraced(function* (
      args: string[],
      options?: { readonly maxOutputBytes?: number; readonly stdin?: ChildProcess.CommandInput },
    ) {
      return yield* proc
        .run(
          ChildProcess.make("git", [...GIT_CFG, ...args], {
            cwd,
            extendEnv: true,
            stdin: options?.stdin ?? "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
          { maxOutputBytes: options?.maxOutputBytes },
        )
        .pipe(
          Effect.map(
            (result): GitResult => ({
              exitCode: result.exitCode,
              text: () => result.stdout.toString("utf8"),
              stdout: result.stdout,
              stderr: result.stderr,
              truncated: result.stdoutTruncated || result.stderrTruncated,
            }),
          ),
          Effect.catch((err) => Effect.succeed(fail(err))),
        )
    })

    const isGit = Effect.fnUntraced(function* () {
      const repo = yield* gitCore.repo.discover(cwd)
      return repo !== undefined
    })

    const currentBranch = Effect.fnUntraced(function* () {
      const result = yield* run(["symbolic-ref", "--quiet", "--short", "HEAD"])
      if (result.exitCode !== 0) return undefined
      const name = result.text().trim()
      return name || undefined
    })

    const lines = Effect.fnUntraced(function* (args: string[]) {
      return (yield* run(args))
        .text()
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean)
    })

    const defaultBranch = Effect.fnUntraced(function* (): Effect.fn.Return<Base | undefined> {
      const remotes = yield* lines(["remote"])
      const remote = remotes.includes("origin")
        ? "origin"
        : remotes.length === 1
          ? remotes[0]
          : remotes.includes("upstream")
            ? "upstream"
            : remotes[0]
      if (remote) {
        const head = yield* run(["symbolic-ref", `refs/remotes/${remote}/HEAD`])
        if (head.exitCode === 0) {
          const ref = head.text().trim().replace(/^refs\/remotes\//, "")
          const name = ref.startsWith(`${remote}/`) ? ref.slice(`${remote}/`.length) : ""
          if (name) return { name, ref }
        }
      }
      const heads = yield* lines(["for-each-ref", "--format=%(refname:short)", "refs/heads"])
      const configured = (yield* run(["config", "init.defaultBranch"])).text().trim()
      if (configured && heads.includes(configured)) return { name: configured, ref: configured }
      if (heads.includes("main")) return { name: "main", ref: "main" }
      if (heads.includes("master")) return { name: "master", ref: "master" }
      return undefined
    })

    const hasHead = Effect.fnUntraced(function* () {
      return (yield* run(["rev-parse", "--verify", "HEAD"])).exitCode === 0
    })

    const mergeBase = Effect.fnUntraced(function* (base: string) {
      const result = yield* run(["merge-base", base, "HEAD"])
      if (result.exitCode !== 0) return undefined
      const value = result.text().trim()
      return value || undefined
    })

    const gitStatus = Effect.fnUntraced(function* () {
      const output = (yield* run(["status", "--porcelain=v1", "--untracked-files=all", "--no-renames", "-z", "--", "."])).text()
      return nuls(output).flatMap((item): Item[] => {
        const file = item.slice(3)
        if (!file) return []
        const code = item.slice(0, 2)
        return [{ file, code, status: kind(code) }]
      })
    })

    const gitDiffItems = Effect.fnUntraced(function* (ref: string) {
      const list = nuls(
        (yield* run(["diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", ref, "--", "."])).text(),
      )
      return list.flatMap((code, idx): Item[] => {
        if (idx % 2 !== 0) return []
        const file = list[idx + 1]
        if (!code || !file) return []
        return [{ file, code, status: kind(code) }]
      })
    })

    const gitStats = Effect.fnUntraced(function* (ref: string) {
      const output = (yield* run(["diff", "--no-ext-diff", "--no-renames", "--numstat", "-z", ref, "--", "."])).text()
      return nuls(output).flatMap((item): Stat[] => {
        const a = item.indexOf("\t")
        const b = item.indexOf("\t", a + 1)
        if (a === -1 || b === -1) return []
        const file = item.slice(b + 1)
        if (!file) return []
        const adds = item.slice(0, a)
        const dels = item.slice(a + 1, b)
        const additions = adds === "-" ? 0 : Number.parseInt(adds || "0", 10)
        const deletions = dels === "-" ? 0 : Number.parseInt(dels || "0", 10)
        return [
          {
            file,
            additions: Number.isFinite(additions) ? additions : 0,
            deletions: Number.isFinite(deletions) ? deletions : 0,
          },
        ]
      })
    })

    const statUntracked = Effect.fnUntraced(function* (file: string) {
      const result = yield* run(["diff", "--no-index", "--numstat", "--", "/dev/null", file], { maxOutputBytes: 4096 })
      if (result.truncated) return undefined
      const parts = result.text().split("\t")
      if (parts.length < 2) return undefined
      const additions = parts[0] === "-" ? 0 : Number.parseInt(parts[0] || "0", 10)
      const deletions = parts[1] === "-" ? 0 : Number.parseInt(parts[1] || "0", 10)
      return {
        file,
        additions: Number.isFinite(additions) ? additions : 0,
        deletions: Number.isFinite(deletions) ? deletions : 0,
      } satisfies Stat
    })

    const patchFile = Effect.fnUntraced(function* (
      ref: string,
      file: string,
      options?: { readonly context?: number; readonly maxOutputBytes?: number },
    ) {
      const result = yield* run(
        ["diff", "--patch", "--no-ext-diff", "--no-renames", `--unified=${options?.context ?? 3}`, ref, "--", file],
        { maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.truncated ? "" : result.text(), truncated: result.truncated } satisfies Patch
    })

    const patchAll = Effect.fnUntraced(function* (
      ref: string,
      options?: { readonly context?: number; readonly maxOutputBytes?: number },
    ) {
      const result = yield* run(
        ["diff", "--patch", "--no-ext-diff", "--no-renames", `--unified=${options?.context ?? 3}`, ref, "--", "."],
        { maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.text(), truncated: result.truncated } satisfies Patch
    })

    const patchUntracked = Effect.fnUntraced(function* (
      file: string,
      options?: { readonly context?: number; readonly maxOutputBytes?: number },
    ) {
      const result = yield* run(
        [
          "diff",
          "--no-index",
          "--patch",
          "--no-ext-diff",
          "--no-renames",
          `--unified=${options?.context ?? 3}`,
          "--",
          "/dev/null",
          file,
        ],
        { maxOutputBytes: options?.maxOutputBytes },
      )
      return { text: result.truncated ? "" : result.text(), truncated: result.truncated } satisfies Patch
    })

    const buildDiffs = Effect.fnUntraced(function* (
      ref: string | undefined,
      list: Item[],
      statMap: Map<string, { additions: number; deletions: number }>,
      batch: { patches: Map<string, string>; capped: boolean },
      options?: DiffOptions,
    ) {
      const out: FileDiff[] = []
      let total = 0
      let capped = false
      for (const item of list.toSorted((a, b) => a.file.localeCompare(b.file))) {
        const stat = statMap.get(item.file) ?? (item.status === "added" ? yield* statUntracked(item.file) : undefined)
        const rawPatch = capped
          ? emptyPatch(item.file)
          : (batch.patches.get(item.file) ??
            (item.code !== "??" && batch.capped
              ? emptyPatch(item.file)
              : yield* (item.code === "??" || !ref
                  ? patchUntracked(item.file, {
                      context: options?.context ?? PATCH_CONTEXT_LINES,
                      maxOutputBytes: MAX_PATCH_BYTES,
                    })
                  : patchFile(ref, item.file, {
                      context: options?.context ?? PATCH_CONTEXT_LINES,
                      maxOutputBytes: MAX_PATCH_BYTES,
                    })
                ).pipe(Effect.map((res) => (!res.truncated && res.text ? res.text : emptyPatch(item.file))))))
        const fits = !capped && total + Buffer.byteLength(rawPatch) <= MAX_TOTAL_PATCH_BYTES
        const finalPatch = fits ? rawPatch : emptyPatch(item.file)
        if (!fits) capped = true
        if (!capped) {
          total += Buffer.byteLength(finalPatch)
          if (total >= MAX_TOTAL_PATCH_BYTES) capped = true
        }
        out.push({
          file: item.file,
          patch: finalPatch,
          additions: stat?.additions ?? 0,
          deletions: stat?.deletions ?? 0,
          status: item.status,
        })
      }
      return out
    })

    const diffAgainstRef = Effect.fnUntraced(function* (ref: string, options?: DiffOptions) {
      const [list, stats, extra] = yield* Effect.all([gitDiffItems(ref), gitStats(ref), gitStatus()], {
        concurrency: 3,
      })
      const batchResult =
        list.length === 0
          ? { patches: new Map<string, string>(), capped: false }
          : yield* patchAll(ref, {
              context: options?.context ?? PATCH_CONTEXT_LINES,
              maxOutputBytes: MAX_TOTAL_PATCH_BYTES,
            }).pipe(
              Effect.map((result) => ({
                patches: splitGitPatch(result).reduce((acc, chunk, index) => {
                  const file = fileFromPatchChunk(chunk) ?? list[index]?.file
                  if (!file) return acc
                  acc.set(file, (acc.get(file) ?? "") + chunk)
                  return acc
                }, new Map<string, string>()),
                capped: result.truncated,
              })),
            )
      return yield* buildDiffs(
        ref,
        mergeItems(
          list,
          extra.filter((item) => item.code === "??"),
        ),
        nums(stats),
        batchResult,
        options,
      )
    })

    const state = { branch: undefined as string | undefined }
    const scope = yield* Scope.Scope
    const unsubscribe = yield* events.listen((event) => {
      if (event.type !== Watcher.Event.Updated.type || event.location?.directory !== cwd) return Effect.void
      const data = event.data as EventV2.Data<typeof Watcher.Event.Updated>
      if (!data.file.endsWith("HEAD")) return Effect.void
      return Effect.gen(function* () {
        if (!(yield* isGit())) return
        const next = yield* currentBranch()
        if (next !== state.branch) {
          state.branch = next
          yield* events.publish(
            VcsEvent.BranchUpdated,
            next === undefined ? {} : { branch: next },
            { location: { directory: cwd, workspaceID: location.workspaceID } },
          )
        }
      })
    })
    yield* Scope.addFinalizer(scope, unsubscribe)

    return Service.of({
      info: Effect.fn("Vcs.info")(function* () {
        if (!(yield* isGit())) return {}
        const [branch, root] = yield* Effect.all([currentBranch(), defaultBranch()], { concurrency: 2 })
        state.branch = branch
        return {
          ...(branch === undefined ? {} : { branch }),
          ...(root?.name === undefined ? {} : { default_branch: root.name }),
        }
      }),
      status: Effect.fn("Vcs.status")(function* () {
        if (!(yield* isGit())) return []
        const ref = (yield* hasHead()) ? "HEAD" : undefined
        const [list, stats] = yield* Effect.all(
          [gitStatus(), ref ? gitStats(ref) : Effect.succeed([] as Stat[])],
          { concurrency: 2 },
        )
        const statMap = nums(stats)
        return yield* Effect.forEach(
          list.toSorted((a, b) => a.file.localeCompare(b.file)),
          (item) =>
            Effect.gen(function* () {
              const stat = statMap.get(item.file) ?? (item.status === "added" ? yield* statUntracked(item.file) : undefined)
              return {
                file: item.file,
                additions: stat?.additions ?? 0,
                deletions: stat?.deletions ?? 0,
                status: item.status,
              } satisfies FileStatus
            }),
        )
      }),
      diff: Effect.fn("Vcs.diff")(function* (mode, options) {
        if (!(yield* isGit())) return []
        if (mode === "git" || mode === "working") {
          const ref = (yield* hasHead()) ? "HEAD" : undefined
          if (!ref) return yield* buildDiffs(undefined, yield* gitStatus(), new Map(), { patches: new Map(), capped: false }, options)
          return yield* diffAgainstRef(ref, options)
        }
        const [branch, root] = yield* Effect.all([currentBranch(), defaultBranch()], { concurrency: 2 })
        if (!root) return []
        if (branch && branch === root.name) return []
        const ref = yield* mergeBase(root.ref)
        if (!ref) return []
        return yield* diffAgainstRef(ref, options)
      }),
      diffRaw: Effect.fn("Vcs.diffRaw")(function* () {
        if (!(yield* isGit())) return ""
        const [head, items] = yield* Effect.all([hasHead(), gitStatus()], { concurrency: 2 })
        const tracked = head ? (yield* patchAll("HEAD")).text : ""
        const untracked = yield* Effect.forEach(
          items.filter((item) => item.code === "??"),
          (item) => patchUntracked(item.file).pipe(Effect.map((res) => res.text)),
        )
        return [tracked, ...untracked].filter(Boolean).join("\n")
      }),
      apply: Effect.fn("Vcs.apply")(function* (input) {
        if (!(yield* isGit())) {
          return yield* new PatchApplyError({
            message: "Patch can't be applied because the project is not git-based",
            reason: "non-git",
          })
        }
        const applied = yield* run(["apply", "-"], { stdin: Stream.make(encoder.encode(input.patch)) })
        if (applied.exitCode !== 0) {
          return yield* new PatchApplyError({
            message: "Patch can't be applied",
            reason: "not-clean",
          })
        }
        return { applied: true }
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Location.node, Git.node, AppProcess.node, EventV2.node],
})
