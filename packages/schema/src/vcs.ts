export * as Vcs from "./vcs"

import { Schema } from "effect"
import { optional } from "./schema"

export const Mode = Schema.Literals(["git", "working", "branch"]).annotate({ identifier: "Vcs.Mode" })
export type Mode = typeof Mode.Type

export const Info = Schema.Struct({
  branch: optional(Schema.String),
  default_branch: optional(Schema.String),
}).annotate({ identifier: "Vcs.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

export const FileDiff = Schema.Struct({
  file: Schema.String,
  patch: optional(Schema.String),
  additions: Schema.Finite,
  deletions: Schema.Finite,
  status: optional(Schema.Literals(["added", "deleted", "modified"])),
}).annotate({ identifier: "Vcs.FileDiff" })
export interface FileDiff extends Schema.Schema.Type<typeof FileDiff> {}

export const FileStatus = Schema.Struct({
  file: Schema.String,
  additions: Schema.Finite,
  deletions: Schema.Finite,
  status: Schema.Literals(["added", "deleted", "modified"]),
}).annotate({ identifier: "Vcs.FileStatus" })
export interface FileStatus extends Schema.Schema.Type<typeof FileStatus> {}

export const ApplyInput = Schema.Struct({
  patch: Schema.String,
}).annotate({ identifier: "Vcs.ApplyInput" })
export interface ApplyInput extends Schema.Schema.Type<typeof ApplyInput> {}

export const ApplyResult = Schema.Struct({
  applied: Schema.Boolean,
}).annotate({ identifier: "Vcs.ApplyResult" })
export interface ApplyResult extends Schema.Schema.Type<typeof ApplyResult> {}
