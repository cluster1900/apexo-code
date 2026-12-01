export * as StatusLine from "./status-line"

import { Schema } from "effect"
import { NonNegativeInt, optional } from "./schema"

export const SCHEMA_VERSION = 1 as const

export const Item = Schema.Literals([
  "cwd",
  "model",
  "context",
  "cost",
  "turn_timer",
  "session_name",
  "branch",
  "mcp",
  "lsp",
  "permissions",
]).annotate({ identifier: "StatusLine.Item" })
export type Item = typeof Item.Type

export const Type = Schema.Literals(["builtin", "command"]).annotate({ identifier: "StatusLine.Type" })
export type Type = typeof Type.Type

export const Trigger = Schema.Literals(["state", "refresh_interval"]).annotate({ identifier: "StatusLine.Trigger" })
export type Trigger = typeof Trigger.Type

export const Config = Schema.Struct({
  type: optional(Type),
  items: optional(Schema.Array(Item)),
  command: optional(Schema.String),
  padding: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))),
  refreshInterval: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3600 }))),
}).annotate({ identifier: "StatusLine.Config" })
export type Config = typeof Config.Type

export const ModelContext = Schema.Struct({
  id: optional(Schema.String),
  display_name: optional(Schema.String),
}).annotate({ identifier: "StatusLine.ModelContext" })
export type ModelContext = typeof ModelContext.Type

export const WorkspaceContext = Schema.Struct({
  current_dir: Schema.String,
  repo_root: optional(Schema.String),
  branch: optional(Schema.String),
  git_worktree: optional(Schema.String),
}).annotate({ identifier: "StatusLine.WorkspaceContext" })
export type WorkspaceContext = typeof WorkspaceContext.Type

export const CostContext = Schema.Struct({
  total_cost_usd: optional(Schema.Finite),
  total_duration_ms: optional(NonNegativeInt),
  total_api_duration_ms: optional(NonNegativeInt),
}).annotate({ identifier: "StatusLine.CostContext" })
export type CostContext = typeof CostContext.Type

export const ContextWindow = Schema.Struct({
  context_window_size: optional(NonNegativeInt),
  context_tokens: optional(NonNegativeInt),
  session_input_tokens: optional(NonNegativeInt),
  session_output_tokens: optional(NonNegativeInt),
  used_percentage: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  remaining_percentage: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  auto_compact_threshold_percent: optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
}).annotate({ identifier: "StatusLine.ContextWindow" })
export type ContextWindow = typeof ContextWindow.Type

export const EffortContext = Schema.Struct({
  level: optional(Schema.String),
}).annotate({ identifier: "StatusLine.EffortContext" })

export const TurnContext = Schema.Struct({
  started_at_ms: optional(NonNegativeInt),
}).annotate({ identifier: "StatusLine.TurnContext" })

export const ApexoMetrics = Schema.Struct({
  mcp_connected: optional(NonNegativeInt),
  mcp_error: optional(Schema.Boolean),
  lsp_count: optional(NonNegativeInt),
  pending_permissions: optional(NonNegativeInt),
}).annotate({ identifier: "StatusLine.ApexoMetrics" })

/** Wire payload sent on stdin to user status line scripts; snake_case is stable for schema_version 1. */
export const Context = Schema.Struct({
  schema_version: optional(Schema.Literal(1)),
  cwd: Schema.String,
  session_id: optional(Schema.String),
  session_name: optional(Schema.String),
  prompt_id: optional(Schema.String),
  model: ModelContext,
  workspace: WorkspaceContext,
  version: Schema.String,
  cost: CostContext,
  context_window: ContextWindow,
  effort: optional(EffortContext),
  turn: optional(TurnContext),
  trigger: optional(Trigger),
  apexo: optional(ApexoMetrics),
}).annotate({ identifier: "StatusLine.Context" })
export type Context = typeof Context.Type

export const SegmentTone = Schema.Literals(["dim", "warn", "error", "ok"]).annotate({
  identifier: "StatusLine.SegmentTone",
})
export type SegmentTone = typeof SegmentTone.Type

export const Segment = Schema.Struct({
  text: Schema.String,
  tone: SegmentTone,
}).annotate({ identifier: "StatusLine.Segment" })
export type Segment = typeof Segment.Type

export const Rendered = Schema.Struct({
  mode: Schema.Literals(["default", "builtin", "command"]),
  segments: Schema.Array(Segment),
  text: optional(Schema.String),
  padding: NonNegativeInt,
  refreshInterval: optional(NonNegativeInt),
  warning: optional(Schema.String),
}).annotate({ identifier: "StatusLine.Rendered" })
export type Rendered = typeof Rendered.Type

export const ConfigResponse = Schema.Struct({
  config: Config,
  source: Schema.Literals(["user", "default"]),
  warning: optional(Schema.String),
}).annotate({ identifier: "StatusLine.ConfigResponse" })
export type ConfigResponse = typeof ConfigResponse.Type

export const RenderRequest = Schema.Struct({
  context: Context,
  items: optional(Schema.Array(Item)),
}).annotate({ identifier: "StatusLine.RenderRequest" })
export type RenderRequest = typeof RenderRequest.Type
