export * as Provider from "./provider"

import { Schema } from "effect"
import { optional } from "./schema"
import { Integration } from "./integration"
import { ReasoningEffort } from "./llm"
import { statics } from "./schema"

export const ID = Schema.String.pipe(
  Schema.brand("ProviderV2.ID"),
  statics((schema) => ({
    anthropic: schema.make("anthropic"),
    openai: schema.make("openai"),
    google: schema.make("google"),
    googleVertex: schema.make("google-vertex"),
    githubCopilot: schema.make("github-copilot"),
    amazonBedrock: schema.make("amazon-bedrock"),
    azure: schema.make("azure"),
    deepseek: schema.make("deepseek"),
    openrouter: schema.make("openrouter"),
    mistral: schema.make("mistral"),
    gitlab: schema.make("gitlab"),
  })),
)
export type ID = typeof ID.Type

export const CustomDefinition = Schema.Struct({
  name: Schema.NonEmptyString,
  baseURL: Schema.NonEmptyString,
  api: Schema.Literals(["auto", "chat", "responses"]),
  models: Schema.NonEmptyArray(
    Schema.Struct({
      id: Schema.NonEmptyString,
      name: Schema.NonEmptyString,
      reasoningEfforts: Schema.Array(ReasoningEffort).check(Schema.isUnique()).pipe(optional),
      reasoningContentFallback: Schema.Boolean.pipe(optional),
    }),
  ),
  headers: Schema.Record(Schema.String, Schema.String).pipe(optional),
  env: Schema.String.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/)).pipe(optional),
}).annotate({ identifier: "Provider.CustomDefinition" })
export type CustomDefinition = typeof CustomDefinition.Type

export const SavedCustom = Schema.Struct({
  id: ID,
  definition: CustomDefinition,
  disconnected: Schema.Boolean,
  useStoredKey: Schema.Boolean,
  headerNames: Schema.Array(Schema.String).pipe(optional),
}).annotate({ identifier: "Provider.SavedCustom" })
export type SavedCustom = typeof SavedCustom.Type

export interface AISDK extends Schema.Schema.Type<typeof AISDK> {}
export const AISDK = Schema.Struct({
  type: Schema.Literal("aisdk"),
  package: Schema.String,
  url: Schema.String.pipe(optional),
  settings: Schema.Record(Schema.String, Schema.Unknown).pipe(optional),
}).annotate({ identifier: "Provider.AISDK" })

export interface Native extends Schema.Schema.Type<typeof Native> {}
export const Native = Schema.Struct({
  type: Schema.Literal("native"),
  url: Schema.String.pipe(optional),
  settings: Schema.Record(Schema.String, Schema.Unknown),
}).annotate({ identifier: "Provider.Native" })

export const Api = Schema.Union([AISDK, Native])
  .pipe(Schema.toTaggedUnion("type"))
  .annotate({ identifier: "Provider.Api" })
export type Api = typeof Api.Type

export interface Request extends Schema.Schema.Type<typeof Request> {}
export const Request = Schema.Struct({
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.Record(Schema.String, Schema.Json),
}).annotate({ identifier: "Provider.Request" })

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  integrationID: Integration.ID.pipe(optional),
  name: Schema.String,
  imported: Schema.Boolean.pipe(optional),
  disabled: Schema.Boolean.pipe(optional),
  api: Api,
  request: Request,
})
  .annotate({ identifier: "ProviderV2.Info" })
  .pipe(
    statics((schema) => ({
      empty: (id: ID) =>
        schema.make({
          id,
          name: id,
          api: { type: "native", settings: {} },
          request: { headers: {}, body: {} },
        }),
    })),
  )
