import { describe, expect, test } from "bun:test"
import type { ModelsDev } from "@apexo/core/models-dev"
import { reasoningVariants } from "@apexo/core/plugin/models-dev"

const model = (input: Partial<ModelsDev.Model> = {}): ModelsDev.Model => ({
  id: "deepseek-v4-pro",
  name: "DeepSeek V4 Pro",
  release_date: "2026-04-24",
  attachment: false,
  reasoning: true,
  temperature: true,
  tool_call: true,
  limit: { context: 1_000_000, output: 384_000 },
  ...input,
})

describe("V2 models.dev reasoning variants", () => {
  test("DeepSeek effort options become reasoning_effort variants and ignore the toggle for generic providers", () => {
    expect(
      reasoningVariants(
        model({ reasoning_options: [{ type: "toggle" }, { type: "effort", values: ["high", "max"] }] }),
        "@ai-sdk/openai-compatible",
      ),
    ).toEqual([
      { id: "high", headers: {}, body: { reasoning_effort: "high" } },
      { id: "max", headers: {}, body: { reasoning_effort: "max" } },
    ])
  })

  test("official DeepSeek provider maps toggle and null effort to thinking disabled", () => {
    expect(
      reasoningVariants(
        model({ reasoning_options: [{ type: "toggle" }, { type: "effort", values: ["low", "high", "max"] }] }),
        "@ai-sdk/openai-compatible",
        "deepseek",
      ),
    ).toEqual([
      { id: "none", headers: {}, body: { thinking: { type: "disabled" } } },
      { id: "low", headers: {}, body: { reasoning_effort: "low" } },
      { id: "high", headers: {}, body: { reasoning_effort: "high" } },
      { id: "max", headers: {}, body: { reasoning_effort: "max" } },
    ])

    expect(
      reasoningVariants(
        model({ reasoning_options: [{ type: "effort", values: [null, "max"] }] }),
        "@ai-sdk/openai-compatible",
        "deepseek",
      ),
    ).toEqual([
      { id: "none", headers: {}, body: { thinking: { type: "disabled" } } },
      { id: "max", headers: {}, body: { reasoning_effort: "max" } },
    ])
  })

  test("null effort values become none and duplicates collapse", () => {
    expect(
      reasoningVariants(
        model({ reasoning_options: [{ type: "effort", values: [null, "low", "low"] }] }),
        "@ai-sdk/openai-compatible",
      ).map((variant) => variant.id),
    ).toEqual(["none", "low"])
  })

  test("model-level package overrides the provider package", () => {
    const options = [{ type: "effort" as const, values: ["high"] }]
    expect(
      reasoningVariants(
        model({ reasoning_options: options, provider: { npm: "@ai-sdk/openai-compatible" } }),
        "@ai-sdk/anthropic",
      ),
    ).toHaveLength(1)
    expect(
      reasoningVariants(
        model({ reasoning_options: options, provider: { npm: "@ai-sdk/anthropic" } }),
        "@ai-sdk/openai-compatible",
      ),
    ).toEqual([])
  })

  test("models without effort options or with unsupported packages have no variants", () => {
    expect(reasoningVariants(model(), "@ai-sdk/openai-compatible")).toEqual([])
    expect(reasoningVariants(model({ reasoning_options: [{ type: "toggle" }] }), "@ai-sdk/openai-compatible")).toEqual(
      [],
    )
    expect(
      reasoningVariants(model({ reasoning_options: [{ type: "effort", values: ["high"] }] }), "@ai-sdk/anthropic"),
    ).toEqual([])
    expect(reasoningVariants(model({ reasoning_options: [{ type: "effort", values: ["high"] }] }))).toEqual([])
  })

  test("xAI does not get flat reasoning_effort variants because V2 uses Responses reasoning.effort", () => {
    expect(
      reasoningVariants(model({ reasoning_options: [{ type: "effort", values: ["high"] }] }), "@ai-sdk/xai"),
    ).toEqual([])
  })
})
