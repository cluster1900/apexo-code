export * as Worktree from "./worktree"

import { Schema } from "effect"
import { optional } from "./schema"

export const Info = Schema.Struct({
  name: Schema.String,
  branch: optional(Schema.String),
  directory: Schema.String,
}).annotate({ identifier: "Worktree.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

export const CreateInput = Schema.Struct({
  name: optional(Schema.String),
  startCommand: optional(Schema.String),
})
export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}

export const RemoveInput = Schema.Struct({
  directory: Schema.String,
})
export interface RemoveInput extends Schema.Schema.Type<typeof RemoveInput> {}

export const ResetInput = Schema.Struct({
  directory: Schema.String,
})
export interface ResetInput extends Schema.Schema.Type<typeof ResetInput> {}
