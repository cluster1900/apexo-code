import { define } from "./internal"
import type { ModelV2Info } from "@apexo/sdk/v2/types"
import { Effect, Stream } from "effect"
import { EventV2 } from "../event"
import { ModelsDev } from "../models-dev"
import { ProviderV2 } from "../provider"
import { DEEPSEEK_PROVIDER_ID, deepSeekChatVariantBody } from "../provider/deepseek"
import { reasoningContentFallback } from "../provider/openai-responses-models"

function released(date: string) {
  const time = Date.parse(date)
  return Number.isFinite(time) ? time : 0
}

function cost(input: ModelsDev.Model["cost"]): ModelV2Info["cost"] {
  if (!input) return []
  const base = {
    input: input.input,
    output: input.output,
    cache: {
      read: input.cache_read ?? 0,
      write: input.cache_write ?? 0,
    },
  }
  return [
    base,
    ...(input.tiers?.map((item) => ({
      tier: item.tier,
      input: item.input,
      output: item.output,
      cache: {
        read: item.cache_read ?? 0,
        write: item.cache_write ?? 0,
      },
    })) ?? []),
    ...(input.context_over_200k
      ? [
          {
            tier: {
              type: "context" as const,
              size: 200_000,
            },
            input: input.context_over_200k.input,
            output: input.context_over_200k.output,
            cache: {
              read: input.context_over_200k.cache_read ?? 0,
              write: input.context_over_200k.cache_write ?? 0,
            },
          },
        ]
      : []),
  ]
}

function mergeCost(base: ModelV2Info["cost"], override: ModelsDev.Model["cost"] | undefined) {
  if (!override) return base
  const next = cost(override)
  if (next.length === 0) return base
  if (base.length === 0) return next
  const [baseDefault, ...baseTiers] = base
  const [nextDefault, ...nextTiers] = next
  const tierKey = (item: ModelV2Info["cost"][number]) => `${item.tier?.type ?? "base"}:${item.tier?.size ?? 0}`
  const merge = (left: ModelV2Info["cost"][number], right: ModelV2Info["cost"][number]) => ({
    ...left,
    ...right,
    tier: right.tier ?? left.tier,
    cache: { ...left.cache, ...right.cache },
  })
  const tiers = new Map(baseTiers.map((item) => [tierKey(item), item]))
  for (const item of nextTiers) {
    const current = tiers.get(tierKey(item))
    tiers.set(tierKey(item), current ? merge(current, item) : item)
  }
  return [merge(baseDefault!, nextDefault!), ...tiers.values()]
}

// Packages whose request lowering maps V1 `reasoningEffort` to the flat `reasoning_effort` body field.
// `@ai-sdk/xai` is excluded: V2 routes it through OpenAI Responses, which uses `reasoning.effort` instead.
const REASONING_EFFORT_PACKAGES = new Set([
  "@ai-sdk/openai-compatible",
  "@ai-sdk/cerebras",
  "@ai-sdk/deepinfra",
  "@ai-sdk/groq",
  "@ai-sdk/mistral",
  "@ai-sdk/togetherai",
  "ai-gateway-provider",
  "venice-ai-sdk-provider",
])

/** Builds effort variants from models.dev `reasoning_options`, matching V1 `ProviderTransform.reasoningVariants`. */
export function reasoningVariants(model: ModelsDev.Model, npm?: string, providerID?: string): ModelV2Info["variants"] {
  const packageID = model.provider?.npm ?? npm
  if (!packageID || !REASONING_EFFORT_PACKAGES.has(packageID)) return []
  const effort = model.reasoning_options?.find((option) => option.type === "effort")
  const hasToggle = model.reasoning_options?.some((option) => option.type === "toggle") ?? false
  const isDeepSeek = providerID === DEEPSEEK_PROVIDER_ID && packageID === "@ai-sdk/openai-compatible"
  const effortValues =
    effort?.type === "effort"
      ? effort.values.flatMap((value) => {
          // `null` is how models.dev declares that reasoning can be turned off.
          if (value === null) return ["none"]
          return typeof value === "string" ? [value] : []
        })
      : []
  const levels = [
    ...new Set([...(isDeepSeek && hasToggle ? ["none"] : []), ...effortValues]),
  ]
  if (levels.length === 0) return []
  return levels.map((id) => ({
    id,
    headers: {},
    body: isDeepSeek ? deepSeekChatVariantBody(id) : { reasoning_effort: id },
  }))
}

function modeName(model: ModelsDev.Model, mode: string) {
  return `${model.name} ${mode.charAt(0).toUpperCase()}${mode.slice(1)}`
}

function applyModel(
  draft: ModelV2Info,
  model: ModelsDev.Model,
  input: {
    readonly name?: string
    readonly npm?: string
    readonly providerID?: string
    readonly cost?: ModelV2Info["cost"]
    readonly request?: NonNullable<NonNullable<ModelsDev.Model["experimental"]>["modes"]>[string]["provider"]
  } = {},
) {
  draft.name = input.name ?? model.name
  draft.family = model.family
  draft.api = model.provider?.npm
    ? {
        id: model.id,
        type: "aisdk",
        package: model.provider.npm,
        url: model.provider.api,
      }
    : {
        id: model.id,
        type: "native",
        url: model.provider?.api,
        settings: {},
      }
  draft.capabilities = {
    tools: model.tool_call,
    input: [...(model.modalities?.input ?? [])],
    output: [...(model.modalities?.output ?? [])],
  }
  draft.variants = reasoningVariants(model, input.npm, input.providerID)
  if (reasoningContentFallback(model.interleaved) === true) draft.compatibility = { reasoningContentFallback: true }
  draft.time.released = released(model.release_date)
  draft.cost = input.cost ?? cost(model.cost)
  draft.status = model.status ?? "active"
  draft.enabled = draft.status !== "deprecated"
  draft.limit = {
    context: model.limit.context,
    input: model.limit.input,
    output: model.limit.output,
  }
  Object.assign(draft.request.headers, input.request?.headers ?? {})
  Object.assign(draft.request.body, input.request?.body ?? {})
}

export const ModelsDevPlugin = define({
  id: "models-dev",
  effect: Effect.fn(function* (ctx) {
    const modelsDev = yield* ModelsDev.Service
    const events = yield* EventV2.Service
    yield* ctx.integration.transform(
      Effect.fn(function* (integrations) {
        const data = yield* modelsDev.get()
        for (const item of Object.values(data)) {
          if (item.env.length === 0) continue
          const integrationID = item.id
          integrations.update(integrationID, (integration) => (integration.name = item.name))
          integrations.method.update({
            integrationID,
            method: { type: "key" },
          })
          integrations.method.update({
            integrationID,
            method: { type: "env", names: [...item.env] },
          })
        }
      }),
    )
    yield* ctx.catalog.transform(
      Effect.fn(function* (catalog) {
        const data = yield* modelsDev.get()
        for (const item of Object.values(data)) {
          const providerID = ProviderV2.ID.make(item.id)
          catalog.provider.update(providerID, (provider) => {
            provider.name = item.name
            provider.api = item.npm
              ? {
                  type: "aisdk",
                  package: item.npm,
                  url: item.api,
                }
              : {
                  type: "native",
                  url: item.api,
                  settings: {},
                }
          })

          for (const model of Object.values(item.models)) {
            const baseCost = cost(model.cost)
            catalog.model.update(providerID, model.id, (draft) =>
              applyModel(draft, model, { cost: baseCost, npm: item.npm, providerID }),
            )
            for (const [mode, options] of Object.entries(model.experimental?.modes ?? {})) {
              catalog.model.update(providerID, `${model.id}-${mode}`, (draft) =>
                applyModel(draft, model, {
                  name: modeName(model, mode),
                  npm: item.npm,
                  providerID,
                  cost: mergeCost(baseCost, options.cost),
                  request: options.provider,
                }),
              )
            }
          }
        }
      }),
    )
    yield* events.subscribe(ModelsDev.Event.Refreshed).pipe(
      Stream.runForEach(() => ctx.integration.reload().pipe(Effect.andThen(ctx.catalog.reload()))),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
