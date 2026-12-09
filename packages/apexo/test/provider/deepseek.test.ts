import { describe, expect, test } from "bun:test"
import {
  deepSeekChatVariantBody,
  deepSeekEffortLevels,
  deepSeekV1VariantOptions,
  fetchDeepSeekModels,
  isDeepSeekEndpoint,
  parseDeepSeekModelsResponse,
} from "@apexo/core/provider/deepseek"

describe("DeepSeek metadata and effort helpers", () => {
  test("recognizes official DeepSeek hosts only", () => {
    expect(isDeepSeekEndpoint("https://api.deepseek.com")).toBe(true)
    expect(isDeepSeekEndpoint("https://api.deepseek.com/v1")).toBe(true)
    expect(isDeepSeekEndpoint("https://beta.deepseek.com/v1")).toBe(true)
    expect(isDeepSeekEndpoint("https://evil-deepseek.com/v1")).toBe(false)
    expect(isDeepSeekEndpoint("https://gateway.example.invalid/deepseek")).toBe(false)
    expect(isDeepSeekEndpoint("not-a-url")).toBe(false)
    expect(isDeepSeekEndpoint(undefined)).toBe(false)
  })

  test("maps none to thinking disabled and effort levels to reasoning effort", () => {
    expect(deepSeekEffortLevels(["low", "high", "max"])).toEqual(["none", "low", "high", "max"])
    expect(deepSeekEffortLevels(["none", "low", "max"])).toEqual(["none", "low", "max"])

    expect(deepSeekChatVariantBody("none")).toEqual({ thinking: { type: "disabled" } })
    expect(deepSeekChatVariantBody("low")).toEqual({ reasoning_effort: "low" })
    expect(deepSeekChatVariantBody("max")).toEqual({ reasoning_effort: "max" })

    expect(deepSeekV1VariantOptions("none")).toEqual({ thinking: { type: "disabled" } })
    expect(deepSeekV1VariantOptions("high")).toEqual({ reasoningEffort: "high" })
  })

  test("parses official /models effort metadata without guessing when absent", () => {
    const parsed = parseDeepSeekModelsResponse({
      data: [
        {
          id: "deepseek-v4-pro",
          name: "DeepSeek V4 Pro",
          context_window: 1_000_000,
          max_output_tokens: 384_000,
          input_modalities: ["text"],
          output_modalities: ["text"],
          effort: {
            supported_levels: ["low", "high", "max", "high"],
            default_level: "high",
          },
        },
        {
          id: "deepseek-chat",
        },
        {
          id: "deepseek-v4-pro",
          name: "Duplicate ignored",
        },
      ],
    })

    expect(parsed).toEqual([
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        inputModalities: ["text"],
        outputModalities: ["text"],
        effortLevels: ["low", "high", "max"],
        defaultEffort: "high",
      },
      {
        id: "deepseek-chat",
        name: "deepseek-chat",
      },
    ])
  })

  test("fetchDeepSeekModels sends bearer auth and parses response", async () => {
    let seenUrl = ""
    let seenAuth = ""
    const models = await fetchDeepSeekModels("sk-fixture", {
      baseURL: "https://api.deepseek.com/",
      fetch: async (url, init) => {
        seenUrl = url
        seenAuth = new Headers(init?.headers).get("Authorization") ?? ""
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "deepseek-reasoner",
                name: "DeepSeek Reasoner",
                effort: { supported_levels: ["none", "low", "high", "max"], default_level: "high" },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      },
    })

    expect(seenUrl).toBe("https://api.deepseek.com/models")
    expect(seenAuth).toBe("Bearer sk-fixture")
    expect(models).toEqual([
      {
        id: "deepseek-reasoner",
        name: "DeepSeek Reasoner",
        effortLevels: ["none", "low", "high", "max"],
        defaultEffort: "high",
      },
    ])
  })

  test("fetchDeepSeekModels fails on non-OK HTTP status", async () => {
    await expect(
      fetchDeepSeekModels("sk-fixture", {
        fetch: async () => new Response("unauthorized", { status: 401 }),
      }),
    ).rejects.toThrow("status 401")
  })

  test("fetchDeepSeekModels aborts when response body hangs past timeout", async () => {
    const hung = new ReadableStream<Uint8Array>({
      start() {},
    })
    await expect(
      fetchDeepSeekModels("sk-fixture", {
        timeoutMs: 25,
        fetch: async () => new Response(hung, { status: 200, headers: { "content-type": "application/json" } }),
      }),
    ).rejects.toThrow("timed out")
  })
})
