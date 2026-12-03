import { expect, test } from "bun:test"
import { Effect } from "effect"
import { LLM, LLMClient } from "@apexo/llm"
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
) =>
  Effect.runPromise(
    LLMClient.prepare<OpenAIChatBody>(
      LLM.request({
        model: configure({ baseURL: "https://example.test/v1", apiKey: "fixture", provider }).model(modelID),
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
