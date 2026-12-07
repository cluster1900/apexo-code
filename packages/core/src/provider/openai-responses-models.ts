const responsesModels = new Set([
  // OpenAI excludes these o-series models from the legacy Chat Completions token cap.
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
  // Verified with capped requests through an OpenAI-compatible gateway.
  "gpt-5.6-terra",
  // xAI requires Responses for this multi-agent model and its documented aliases.
  "grok-4.20-multi-agent",
  "grok-4.20-multi-agent-0309",
  "grok-4.20-multi-agent-latest",
  "grok-4.20-multi-agent-beta-0309",
  "grok-4.20-multi-agent-beta-latest",
  "grok-4.20-multi-agent-experimental-beta-0304",
  "grok-4.20-multi-agent-experimental-beta-latest",
])

export function openAIResponsesOverride(
  modelID: string,
  baseURL: string | undefined,
  sdk: string | undefined,
  autoResponses?: unknown,
) {
  if (autoResponses === false || sdk !== "@ai-sdk/openai-compatible" || !responsesModels.has(modelID)) return
  // Keep the provider's explicit endpoint when switching SDK packages.
  if (!baseURL || !URL.canParse(baseURL)) return
  const endpoint = new URL(baseURL)
  if (endpoint.protocol === "https:" || endpoint.protocol === "http:") return "@ai-sdk/openai" as const
}

/**
 * Whether a native AI SDK model is served through xAI's Responses API. Explicit `api: "chat"` imports use the
 * OpenAI-compatible package with `autoResponses: false` and must stay on Chat Completions even under the `xai` ID.
 */
export function usesXaiResponses(
  providerID: string,
  packageName: string,
  settings?: Readonly<Record<string, unknown>>,
) {
  if (packageName === "@ai-sdk/xai") return true
  if (providerID !== "xai") return false
  return !(packageName === "@ai-sdk/openai-compatible" && settings?.autoResponses === false)
}

/** Maps a V1/models.dev `interleaved` declaration onto the reasoning_content replay setting. */
export function reasoningContentFallback(interleaved: unknown) {
  if (interleaved === false) return false
  const field =
    typeof interleaved === "object" && interleaved !== null ? Reflect.get(interleaved, "field") : interleaved
  return field === "reasoning_content" ? true : undefined
}
