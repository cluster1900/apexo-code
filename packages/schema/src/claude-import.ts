export * as ClaudeImport from "./claude-import"

import { Schema } from "effect"
import { optional } from "./schema"

export const SectionID = Schema.Literals(["permissions", "env", "mcp", "hooks", "paths"]).annotate({
  identifier: "ClaudeImport.SectionID",
})
export type SectionID = typeof SectionID.Type

export const Section = Schema.Struct({
  id: SectionID,
  count: Schema.Finite,
  items: Schema.Array(Schema.String),
}).annotate({ identifier: "ClaudeImport.Section" })
export interface Section extends Schema.Schema.Type<typeof Section> {}

export const Preview = Schema.Struct({
  found: Schema.Boolean,
  sources: Schema.Array(Schema.String),
  sections: Schema.Array(Section),
  skipped: Schema.Array(Schema.String),
}).annotate({ identifier: "ClaudeImport.Preview" })
export interface Preview extends Schema.Schema.Type<typeof Preview> {}

export const ApplyInput = Schema.Struct({
  sections: Schema.Array(SectionID),
})
export interface ApplyInput extends Schema.Schema.Type<typeof ApplyInput> {}

export const ApplyResult = Schema.Struct({
  applied: Schema.Array(Section),
  skipped: Schema.Array(Schema.String),
  hooksFile: optional(Schema.String),
}).annotate({ identifier: "ClaudeImport.ApplyResult" })
export interface ApplyResult extends Schema.Schema.Type<typeof ApplyResult> {}
