import { expect, test } from "bun:test"
import { ModelV2 } from "@apexo/core/model"
import { ProviderV2 } from "@apexo/core/provider"
import { deepSeekChatVariantBody } from "@apexo/core/provider/deepseek"
import { SessionRunnerModel } from "@apexo/core/session/runner/model"
import { SessionSchema } from "@apexo/core/session/schema"
import { Effect, Layer, Stream } from "effect"
import { HttpClientResponse } from "effect/unstable/http"
import { LLM, LLMClient, Model } from "@apexo/llm"
import { RequestExecutor } from "@apexo/llm/route"
import { configure } from "@apexo/llm/providers/openai-compatible"
import type { OpenAIChatBody } from "@apexo/llm/protocols/openai-chat"

const messages = [
  { role: "user" as const, content: "Read the file." },
  {
    role: "assistant" as const,
    content: [{ type: "tool-call" as const, id: "call_1", name: "read", input: { path: "a.txt" } }],
  },
  {
    role: "tool" as const,
    content: [
      { type: "tool-result" as const, id: "call_1", name: "read", result: { type: "text" as const, value: "hello" } },
    ],
  },
  { role: "assistant" as const, content: "Done." },
]

const prepare = (
  provider: string,
  modelID: string,
  history: Parameters<typeof LLM.request>[0]["messages"] = messages,
  compatibility?: { readonly reasoningContentFallback?: boolean },
) =>
  Effect.runPromise(
    LLMClient.prepare<OpenAIChatBody>(
      LLM.request({
        model: Model.update(
          configure({ baseURL: "https://example.test/v1", apiKey: "fixture", provider }).model(modelID),
          compatibility ? { compatibility } : {},
        ),
        messages: history,
      }),
    ),
  ).then((prepared) => prepared.body.messages.filter((message) => message.role === "assistant"))

test("DeepSeek replays assistant turns with an empty reasoning_content fallback", async () => {
  const assistants = await prepare("deepseek", "deepseek-v4-pro")
  expect(assistants.map((message) => message.reasoning_content)).toEqual(["", ""])
})

test("DeepSeek models behind another provider ID also get the fallback", async () => {
  const assistants = await prepare("my-gateway", "deepseek-v4-flash")
  expect(assistants.map((message) => message.reasoning_content)).toEqual(["", ""])
})

test("DeepSeek keeps reasoning parts and native reasoning_content over the fallback", async () => {
  const assistants = await prepare("deepseek", "deepseek-v4-pro", [
    { role: "user", content: "Think." },
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "thought" },
        { type: "tool-call", id: "call_1", name: "read", input: {} },
      ],
    },
    { role: "assistant", content: "Native.", native: { openaiCompatible: { reasoning_content: "native thought" } } },
  ])
  expect(assistants.map((message) => message.reasoning_content)).toEqual(["thought", "native thought"])
})

test("non-DeepSeek OpenAI-compatible models omit reasoning_content without reasoning", async () => {
  const assistants = await prepare("acme", "acme-chat")
  expect(assistants).toHaveLength(2)
  expect(assistants.every((message) => message.reasoning_content === undefined)).toBe(true)
})

test("gateway aliases opt in to the reasoning_content fallback explicitly", async () => {
  const assistants = await prepare("gateway", "reasoner", messages, { reasoningContentFallback: true })
  expect(assistants.map((message) => message.reasoning_content)).toEqual(["", ""])
})

test("names that merely contain deepseek are not detected as DeepSeek", async () => {
  const assistants = await prepare("nondeepseek", "ordinary")
  expect(assistants.every((message) => message.reasoning_content === undefined)).toBe(true)
  const embedded = await prepare("acme", "predeepseekish-1")
  expect(embedded.every((message) => message.reasoning_content === undefined)).toBe(true)
})

test("an explicit false overrides DeepSeek auto-detection", async () => {
  const assistants = await prepare("deepseek", "deepseek-v4-pro", messages, { reasoningContentFallback: false })
  expect(assistants.every((message) => message.reasoning_content === undefined)).toBe(true)
})

test("DeepSeek tokens split by separators are still detected", async () => {
  for (const [provider, id] of [
    ["openrouter", "deepseek/deepseek-v4-flash"],
    ["ollama", "DeepSeek-R1:8b"],
    ["acme", "acme_deepseek_v3"],
  ] as const) {
    const assistants = await prepare(provider, id)
    expect(assistants.map((message) => message.reasoning_content)).toEqual(["", ""])
  }
})

test("DeepSeek Chat Completions sends reasoning_effort for max, thinking disabled for none, and neither for default", async () => {
  const catalogModel: ModelV2.Info = {
    id: ModelV2.ID.make("deepseek-v4-pro"),
    providerID: ProviderV2.ID.make("deepseek"),
    name: "DeepSeek V4 Pro",
    status: "active",
    enabled: true,
    api: {
      id: ModelV2.ID.make("deepseek-v4-pro"),
      type: "aisdk",
      package: "@ai-sdk/openai-compatible",
      url: "https://api.deepseek.com",
    },
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: [],
    limit: { context: 1_000_000, output: 384_000 },
    time: { released: 0 },
    request: { headers: {}, body: {} },
    variants: [
      { id: ModelV2.VariantID.make("none"), headers: {}, body: deepSeekChatVariantBody("none") },
      { id: ModelV2.VariantID.make("max"), headers: {}, body: deepSeekChatVariantBody("max") },
    ],
  }

  const wireBody = async (variant?: string) => {
    let captured: Record<string, unknown> | undefined
    const session = {
      id: SessionSchema.ID.make("ses_deepseek_test"),
      model: {
        providerID: catalogModel.providerID,
        id: catalogModel.id,
        ...(variant ? { variant: ModelV2.VariantID.make(variant) } : {}),
      },
    } as SessionSchema.Info
    const resolved = await Effect.runPromise(
      SessionRunnerModel.resolve(session, catalogModel, { type: "key", key: "sk-fixture" }),
    )
    const executor = Layer.succeed(
      RequestExecutor.Service,
      RequestExecutor.Service.of({
        execute: (request) =>
          Effect.sync(() => {
            if (request.body._tag === "Uint8Array") {
              captured = JSON.parse(new TextDecoder().decode(request.body.body)) as Record<string, unknown>
            }
            return HttpClientResponse.fromWeb(
              request,
              new Response("data: [DONE]\n\n", {
                status: 200,
                headers: { "content-type": "text/event-stream" },
              }),
            )
          }),
      }),
    )
    await Effect.runPromise(
      LLMClient.stream(
        LLM.request({
          model: resolved,
          messages: [{ role: "user", content: "Hello" }],
        }),
      ).pipe(Stream.runDrain, Effect.provide(LLMClient.layer.pipe(Layer.provide(executor)))),
    )
    if (!captured) throw new Error("Expected captured HTTP JSON body")
    return captured
  }

  const maxBody = await wireBody("max")
  expect(maxBody.reasoning_effort).toBe("max")
  expect(maxBody.thinking).toBeUndefined()

  const noneBody = await wireBody("none")
  expect(noneBody.thinking).toEqual({ type: "disabled" })
  expect(noneBody.reasoning_effort).toBeUndefined()

  const defaultBody = await wireBody()
  expect(defaultBody.reasoning_effort).toBeUndefined()
  expect(defaultBody.thinking).toBeUndefined()
})
