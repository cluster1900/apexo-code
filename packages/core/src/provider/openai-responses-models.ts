const models = new Set([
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
])

export function openAIResponsesOverride(
  modelID: string,
  baseURL: string | undefined,
  sdk: string | undefined,
  autoResponses?: unknown,
) {
  if (autoResponses === false || sdk !== "@ai-sdk/openai-compatible" || !baseURL || !URL.canParse(baseURL)) return
  const endpoint = new URL(baseURL)
  if (endpoint.origin !== "https://api.openai.com" || endpoint.pathname.replace(/\/+$/, "") !== "/v1") return
  if (models.has(modelID)) return "@ai-sdk/openai" as const
}
