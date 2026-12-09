import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { OpenAIChat } from "@apexo/llm/protocols/openai-chat"
import { OpenAIResponses } from "@apexo/llm/protocols/openai-responses"
import { Config } from "@apexo/core/config"
import { ConfigMigrateV1 } from "@apexo/core/v1/config/migrate"
import { ModelV2 } from "@apexo/core/model"
import { ProviderV2 } from "@apexo/core/provider"
import { ImportedProviderPlugin } from "@apexo/core/plugin/custom-providers"
import { CustomProviders } from "@apexo/core/provider/custom"
import { reasoningContentFallback, usesXaiResponses } from "@apexo/core/provider/openai-responses-models"
import { SessionRunnerModel } from "@apexo/core/session/runner/model"
import { WorkflowEffort } from "@apexo/core/workflow/effort"

const providerID = ProviderV2.ID.make("xai")
const modelID = ModelV2.ID.make("grok-4")
const ref = { providerID, id: modelID }

const info = (api: ModelV2.Info["api"]): ModelV2.Info => ({
  ...ModelV2.Info.empty(providerID, modelID),
  api,
  limit: { context: 128_000, output: 8_192 },
})

const explicitChat = info({
  type: "aisdk",
  package: "@ai-sdk/openai-compatible",
  id: modelID,
  url: "https://api.x.ai/v1",
  settings: { autoResponses: false },
})

const autoChat = info({
  type: "aisdk",
  package: "@ai-sdk/openai-compatible",
  id: modelID,
  url: "https://api.x.ai/v1",
  settings: { autoResponses: true },
})

const builtIn = info({ type: "aisdk", package: "@ai-sdk/xai", id: modelID })

/** Runs the real imported-provider plugin against an in-memory catalog and returns the models it registers. */
const importedModels = (api: "auto" | "chat" | "responses", id = "xai") =>
  Effect.runPromise(
    Effect.gen(function* () {
      const drafts = new Map<string, ModelV2.MutableInfo>()
      const transforms: Array<(catalog: unknown) => Effect.Effect<void>> = []
      const store = CustomProviders.Service.of({
        list: () =>
          Effect.succeed([
            {
              id: ProviderV2.ID.make(id),
              definition: {
                name: "Imported",
                baseURL: "https://api.x.ai/v1",
                api,
                useStoredKey: false,
                models: [
                  { id: "grok-4", name: "Grok 4", reasoningEfforts: ["high"] },
                  { id: "reasoner", name: "Gateway Reasoner", reasoningContentFallback: true },
                ],
              },
            },
          ]),
        save: () => Effect.succeed("saved" as const),
        saveDisconnected: () => Effect.succeed(true),
        disconnect: () => Effect.succeed(true),
        remove: () => Effect.succeed(true),
      })
      yield* ImportedProviderPlugin.effect({
        integration: { transform: () => Effect.void },
        catalog: { transform: (fn: (typeof transforms)[number]) => Effect.sync(() => transforms.push(fn)) },
      } as never).pipe(
        Effect.provideService(CustomProviders.Service, store),
        Effect.provideService(Config.Service, Config.Service.of({ entries: () => Effect.succeed([]) })),
      )
      const catalog = {
        provider: {
          get: () => undefined,
          update: (providerID: ProviderV2.ID, fn: (draft: ProviderV2.MutableInfo) => void) =>
            fn(structuredClone(ProviderV2.Info.empty(providerID)) as unknown as ProviderV2.MutableInfo),
        },
        model: {
          update: (providerID: ProviderV2.ID, modelID: string, fn: (draft: ModelV2.MutableInfo) => void) => {
            const draft = structuredClone(
              ModelV2.Info.empty(providerID, ModelV2.ID.make(modelID)),
            ) as unknown as ModelV2.MutableInfo
            fn(draft)
            drafts.set(modelID, draft)
          },
        },
      }
      for (const transform of transforms) yield* transform(catalog)
      return drafts
    }).pipe(Effect.scoped),
  )

describe("explicit xAI Chat imports", () => {
  test("usesXaiResponses keeps built-in and auto xAI on Responses but honors api: chat", () => {
    expect(usesXaiResponses("xai", "@ai-sdk/xai")).toBe(true)
    expect(usesXaiResponses("custom", "@ai-sdk/xai")).toBe(true)
    expect(usesXaiResponses("xai", "@ai-sdk/openai-compatible", { autoResponses: true })).toBe(true)
    expect(usesXaiResponses("xai", "@ai-sdk/openai-compatible")).toBe(true)
    expect(usesXaiResponses("xai", "@ai-sdk/openai-compatible", { autoResponses: false })).toBe(false)
    expect(usesXaiResponses("custom", "@ai-sdk/openai-compatible")).toBe(false)
  })

  test("the runner routes explicit chat to Chat Completions and everything else to Responses", async () => {
    const chat = await Effect.runPromise(SessionRunnerModel.fromCatalogModel(explicitChat))
    expect(chat.route.protocol).toBe(OpenAIChat.protocol.id)
    expect(chat.route.endpoint.baseURL).toBe("https://api.x.ai/v1")
    for (const responses of [autoChat, builtIn]) {
      const model = await Effect.runPromise(SessionRunnerModel.fromCatalogModel(responses))
      expect(model.route.protocol).toBe(OpenAIResponses.protocol.id)
      expect(model.route.defaults.providerOptions?.xai?.store).toBe(false)
    }
  })

  test("WorkflowEffort reads reasoning_effort for explicit chat and reasoning.effort otherwise", () => {
    const chatVariant = { id: ModelV2.VariantID.make("fast"), headers: {}, body: { reasoning_effort: "high" } }
    const responsesVariant = {
      id: ModelV2.VariantID.make("fast"),
      headers: {},
      body: { reasoning: { effort: "high" } },
    }
    expect(WorkflowEffort.select({ ...explicitChat, variants: [chatVariant] }, ref, "high").variant).toBe(
      chatVariant.id,
    )
    expect(() => WorkflowEffort.select({ ...explicitChat, variants: [responsesVariant] }, ref, "high")).toThrow(
      "unavailable",
    )
    for (const responses of [autoChat, builtIn]) {
      expect(WorkflowEffort.select({ ...responses, variants: [responsesVariant] }, ref, "high").variant).toBe(
        responsesVariant.id,
      )
      expect(() => WorkflowEffort.select({ ...responses, variants: [chatVariant] }, ref, "high")).toThrow("unavailable")
    }
  })

  test("imported providers generate variants matching the route and WorkflowEffort field", async () => {
    const chat = (await importedModels("chat")).get("grok-4")
    expect(chat?.variants).toEqual([
      { id: ModelV2.VariantID.make("high"), headers: {}, body: { reasoning_effort: "high" } },
    ])
    const auto = (await importedModels("auto")).get("grok-4")
    expect(auto?.variants).toEqual([
      { id: ModelV2.VariantID.make("high"), headers: {}, body: { reasoning: { effort: "high" } } },
    ])
    const responses = (await importedModels("responses")).get("grok-4")
    expect(responses?.variants).toEqual([
      { id: ModelV2.VariantID.make("high"), headers: {}, body: { reasoning: { effort: "high" } } },
    ])
    // The same imported definition under another provider ID keeps the flat Chat format.
    const other = (await importedModels("chat", "gateway")).get("grok-4")
    expect(other?.variants).toEqual(chat?.variants)

    expect(WorkflowEffort.select({ ...explicitChat, variants: chat?.variants ?? [] }, ref, "high").variant).toBe(
      ModelV2.VariantID.make("high"),
    )
  })
})

describe("reasoning_content compatibility", () => {
  test("interleaved declarations map to an explicit fallback setting", () => {
    expect(reasoningContentFallback({ field: "reasoning_content" })).toBe(true)
    expect(reasoningContentFallback("reasoning_content")).toBe(true)
    expect(reasoningContentFallback(false)).toBe(false)
    expect(reasoningContentFallback(true)).toBeUndefined()
    expect(reasoningContentFallback({ field: "reasoning_details" })).toBeUndefined()
    expect(reasoningContentFallback(undefined)).toBeUndefined()
  })

  test("imported provider models can opt a gateway alias in and reach the runner model", async () => {
    const alias = (await importedModels("chat", "gateway")).get("reasoner")
    expect(alias?.compatibility).toEqual({ reasoningContentFallback: true })
    const model = await Effect.runPromise(
      SessionRunnerModel.fromCatalogModel({
        ...info({
          type: "aisdk",
          package: "@ai-sdk/openai-compatible",
          id: ModelV2.ID.make("reasoner"),
          url: "https://gateway.example/v1",
        }),
        providerID: ProviderV2.ID.make("gateway"),
        compatibility: alias?.compatibility,
      }),
    )
    expect(model.compatibility?.reasoningContentFallback).toBe(true)
  })

  test("V1 config interleaved settings migrate to explicit compatibility", () => {
    const migrated = ConfigMigrateV1.migrate({
      provider: {
        gateway: {
          npm: "@ai-sdk/openai-compatible",
          api: "https://gateway.example/v1",
          models: {
            on: { interleaved: { field: "reasoning_content" } },
            off: { interleaved: false },
            other: { interleaved: { field: "reasoning_details" } },
            plain: {},
          },
        },
      },
    }).providers?.gateway.models
    expect(migrated?.on.compatibility).toEqual({ reasoningContentFallback: true })
    expect(migrated?.off.compatibility).toEqual({ reasoningContentFallback: false })
    expect(migrated?.other.compatibility).toBeUndefined()
    expect(migrated?.plain.compatibility).toBeUndefined()
  })
})
