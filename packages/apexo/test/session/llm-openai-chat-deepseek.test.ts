import { expect, test } from "bun:test"
import { Effect } from "effect"
import { LLM, LLMClient, Model } from "@apexo/llm"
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
