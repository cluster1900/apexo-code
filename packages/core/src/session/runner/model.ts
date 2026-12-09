export * as SessionRunnerModel from "./model"

import { makeLocationNode } from "../../effect/app-node"
import { type Model } from "@apexo/llm"
import { Antigravity } from "@apexo/llm/protocols/antigravity"
import * as AnthropicMessages from "@apexo/llm/protocols/anthropic-messages"
import * as OpenAICompatibleChat from "@apexo/llm/protocols/openai-compatible-chat"
import * as OpenAIResponses from "@apexo/llm/protocols/openai-responses"
import { Auth, type AnyRoute } from "@apexo/llm/route"
import { Context, Effect, Layer, Schema } from "effect"
import { produce } from "immer"
import { Catalog } from "../../catalog"
import { Credential } from "../../credential"
import { InstallationVersion } from "../../installation/version"
import { Integration } from "../../integration"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import { usesXaiResponses } from "../../provider/openai-responses-models"
import { SessionSchema } from "../schema"

export class ModelNotSelectedError extends Schema.TaggedErrorClass<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  {
    sessionID: SessionSchema.ID,
  },
) {
  override get message() {
    return `No model is available for session ${this.sessionID}`
  }
}

export class ModelUnavailableError extends Schema.TaggedErrorClass<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
  },
) {
  override get message() {
    return `Model unavailable: ${this.providerID}/${this.modelID}`
  }
}

export class VariantUnavailableError extends Schema.TaggedErrorClass<VariantUnavailableError>()(
  "SessionRunnerModel.VariantUnavailableError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    variant: ModelV2.VariantID,
  },
) {
  override get message() {
    return `Variant unavailable for ${this.providerID}/${this.modelID}: ${this.variant}`
  }
}

export class UnsupportedApiError extends Schema.TaggedErrorClass<UnsupportedApiError>()(
  "SessionRunnerModel.UnsupportedApiError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    api: Schema.String,
  },
) {
  override get message() {
    return `Unsupported API for ${this.providerID}/${this.modelID}: ${this.api}`
  }
}

export type Error =
  | ModelNotSelectedError
  | ModelUnavailableError
  | VariantUnavailableError
  | UnsupportedApiError
  | Integration.AuthorizationError

export interface Interface {
  readonly resolve: (session: SessionSchema.Info) => Effect.Effect<Model, Error>
  readonly pricing?: (
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
  ) => Effect.Effect<ReadonlyArray<ModelV2.Info["cost"][number]>>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/SessionRunnerModel") {}

/** Test or embedding seam for supplying a model resolver directly. */
export const layerWith = (resolve: Interface["resolve"], pricing?: Interface["pricing"]) =>
  Layer.succeed(Service, Service.of({ resolve, ...(pricing ? { pricing } : {}) }))

const apiKey = (model: ModelV2.Info, credential?: Credential.Value) => {
  if (credential?.type === "key") return Auth.value(credential.key)
  if (credential?.type === "oauth") return Auth.value(credential.access)
  const value = model.request.body.apiKey ?? model.api.settings?.apiKey
  if (typeof value === "string") return Auth.value(value)
}

const defaultBaseURL = (model: ModelV2.Info) => {
  const api = model.api
  if (api.url) return api.url
  if ((api.type === "aisdk" && api.package === "@ai-sdk/xai") || model.providerID === "xai")
    return "https://api.x.ai/v1"
  return undefined
}

const withDefaults = (model: ModelV2.Info, route: AnyRoute) => {
  const body = model.request.body
  const httpBody = Object.hasOwn(body, "apiKey")
    ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== "apiKey"))
    : body
  const baseURL = defaultBaseURL(model)
  return route.with({
    provider: model.providerID,
    endpoint: baseURL === undefined ? undefined : { baseURL },
    headers: model.request.headers,
    http: { body: httpBody },
    limits: { context: model.limit.context, output: model.limit.output },
  })
}

const withVariant = (
  model: ModelV2.Info,
  variantID: ModelV2.VariantID | undefined,
): Effect.Effect<ModelV2.Info, VariantUnavailableError> => {
  const id = variantID === "default" || variantID === undefined ? model.request.variant : variantID
  const variant = model.variants.find((item) => item.id === id)
  if (!variant && variantID !== undefined && variantID !== "default")
    return Effect.fail(
      new VariantUnavailableError({
        providerID: model.providerID,
        modelID: model.id,
        variant: variantID,
      }),
    )
  return Effect.succeed(
    variant
      ? produce(model, (draft) => {
          Object.assign(draft.request.headers, variant.headers)
          Object.assign(draft.request.body, variant.body)
        })
      : model,
  )
}

const apiName = (model: ModelV2.Info) =>
  model.api.type === "aisdk" ? `${model.api.type}:${model.api.package}` : model.api.type

export const fromCatalogModel = (
  model: ModelV2.Info,
  credential?: Credential.Value,
  sessionID?: string,
): Effect.Effect<Model, UnsupportedApiError> => {
  if (model.providerID === "antigravity" && credential?.type === "key") {
    const configured = produce(model, (draft) => {
      delete draft.request.body.thinkingConfig
      // Native tier variants select the route's model ID, not a protocol-owned HTTP body overlay.
      delete draft.request.body.model
    })
    return Effect.succeed(
      withDefaults(configured, Antigravity.route)
        .with({
          auth: Auth.bearer(credential.key),
          providerOptions: {
            antigravity: { projectID: credential.metadata?.projectID, sessionID },
            gemini: { thinkingConfig: model.request.body.thinkingConfig },
          },
        })
        .model({ id: typeof model.request.body.model === "string" ? model.request.body.model : model.api.id }),
    )
  }
  const resolved =
    credential?.type !== "key" || credential.metadata === undefined
      ? model
      : produce(model, (draft) => {
          Object.assign(draft.request.body, credential.metadata)
        })
  const key = apiKey(resolved, credential)
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/openai") {
    return Effect.succeed(
      withDefaults(resolved, OpenAIResponses.route)
        .with({ auth: key === undefined ? Auth.none : Auth.bearer(key) })
        .model({ id: resolved.api.id }),
    )
  }
  if (
    resolved.api.type === "aisdk" &&
    usesXaiResponses(resolved.providerID, resolved.api.package, resolved.api.settings)
  ) {
    const baseURL = resolved.api.url ?? "https://api.x.ai/v1"
    return Effect.succeed(
      withDefaults(resolved, OpenAIResponses.route)
        .with({
          endpoint: { baseURL },
          auth: key === undefined ? Auth.none : Auth.bearer(key),
          headers: {
            "User-Agent": `apexo/${InstallationVersion}`,
            ...resolved.request.headers,
          },
          providerOptions: {
            xai: { store: false },
            openai: { store: false },
          },
        })
        .model({ id: resolved.api.id }),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/anthropic") {
    return Effect.succeed(
      withDefaults(resolved, AnthropicMessages.route)
        .with({ auth: key === undefined ? Auth.none : Auth.header("x-api-key", key) })
        .model({ id: resolved.api.id }),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/openai-compatible" && resolved.api.url) {
    const thinking = resolved.request.body.thinking
    const configured =
      thinking === undefined
        ? resolved
        : produce(resolved, (draft) => {
            // `thinking` is protocol-owned in HttpTransport's overlay denylist; route it via providerOptions instead.
            delete draft.request.body.thinking
          })
    return Effect.succeed(
      withDefaults(configured, OpenAICompatibleChat.route)
        .with({
          auth: key === undefined ? Auth.none : Auth.bearer(key),
          ...(thinking === undefined ? {} : { providerOptions: { openaiCompatible: { thinking } } }),
        })
        .model({ id: configured.api.id, compatibility: configured.compatibility }),
    )
  }
  return Effect.fail(
    new UnsupportedApiError({
      providerID: resolved.providerID,
      modelID: resolved.id,
      api: apiName(resolved),
    }),
  )
}

export const resolve = (session: SessionSchema.Info, model: ModelV2.Info, credential?: Credential.Value) =>
  withVariant(model, session.model?.variant).pipe(
    Effect.flatMap((model) => fromCatalogModel(model, credential, session.id)),
  )

export const supported = (model: ModelV2.Info) =>
  (model.capabilities.output.length === 0 || model.capabilities.output.some((cap) => cap.startsWith("text"))) &&
  (model.providerID === "antigravity" ||
    (model.api.type === "aisdk" &&
      (model.api.package === "@ai-sdk/openai" ||
        model.api.package === "@ai-sdk/xai" ||
        model.api.package === "@ai-sdk/anthropic" ||
        (model.api.package === "@ai-sdk/openai-compatible" && model.api.url !== undefined))))

/** Resolves models from the catalog belonging to the current Location runtime. */
export const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const integrations = yield* Integration.Service
    return Service.of({
      resolve: Effect.fn("SessionRunnerModel.resolve")(function* (session) {
        // Location plugins populate and filter the catalog asynchronously during layer startup.
        const defaultModel = session.model ? undefined : yield* catalog.model.default()
        const selected = session.model
          ? (yield* catalog.model.available()).find(
              (model) => model.providerID === session.model?.providerID && model.id === session.model.id,
            )
          : defaultModel && supported(defaultModel)
            ? defaultModel
            : (yield* catalog.model.available()).find(supported)
        if (!selected && session.model)
          return yield* new ModelUnavailableError({
            providerID: session.model.providerID,
            modelID: session.model.id,
          })
        if (!selected) return yield* new ModelNotSelectedError({ sessionID: session.id })
        const provider = yield* catalog.provider.get(selected.providerID)
        const connection = yield* integrations.connection.active(
          provider?.integrationID ?? Integration.ID.make(selected.providerID),
        )
        return yield* resolve(
          session,
          selected,
          connection ? yield* integrations.connection.resolve(connection) : undefined,
        )
      }),
      pricing: (providerID, modelID) =>
        catalog.model.get(providerID, modelID).pipe(Effect.map((info) => info?.cost ?? [])),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer: locationLayer, deps: [Catalog.node, Integration.node] })
