const modelsByEndpoint = new Map([
  [
    "https://api.openai.com/v1",
    new Set([
      // The Chat Completions reference excludes the o-series from max_tokens.
      "o3",
      "o3-2025-04-16",
      "o3-pro",
      "o3-pro-2025-06-10",
      // OpenAI documents these Pro models for the Responses API.
      "gpt-5-pro",
      "gpt-5-pro-2025-10-06",
      "gpt-5.2-pro",
      "gpt-5.2-pro-2025-12-11",
      "gpt-5.4-pro",
      "gpt-5.4-pro-2026-03-05",
      "gpt-5.5-pro",
      "gpt-5.5-pro-2026-04-23",
    ]),
  ],
  // This gateway rejects both Chat cap fields for Terra and accepts the Responses cap.
  ["https://gateway.example.invalid/v1", new Set(["gpt-5.6-terra"])],
])

export function openAIResponsesOverride(
  modelID: string,
  baseURL: string | undefined,
  sdk: string | undefined,
  autoResponses?: unknown,
) {
  if (autoResponses === false || sdk !== "@ai-sdk/openai-compatible" || !baseURL || !URL.canParse(baseURL)) return
  const endpoint = new URL(baseURL)
  const models = modelsByEndpoint.get(endpoint.origin + endpoint.pathname.replace(/\/+$/, ""))
  if (models?.has(modelID)) return "@ai-sdk/openai" as const
}
