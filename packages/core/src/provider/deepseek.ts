export const DEEPSEEK_PROVIDER_ID = "deepseek"
export const DEEPSEEK_BASE_URL = "https://api.deepseek.com"
const DEFAULT_TIMEOUT_MS = 8_000

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type DeepSeekModelInfo = {
  id: string
  name: string
  contextWindow?: number
  maxOutputTokens?: number
  inputModalities?: readonly string[]
  outputModalities?: readonly string[]
  effortLevels?: readonly string[]
  defaultEffort?: string
}

export function isDeepSeekEndpoint(url?: string): boolean {
  if (!url || !URL.canParse(url)) return false
  const hostname = new URL(url).hostname.toLowerCase()
  return hostname === "api.deepseek.com" || hostname.endsWith(".deepseek.com")
}

export function deepSeekEffortLevels(levels: readonly string[]): string[] {
  // DeepSeek's live `supported_levels` lists thinking-enabled levels only; preserve `"none"` to disable thinking.
  return levels.includes("none") ? [...levels] : ["none", ...levels]
}

export function deepSeekChatVariantBody(
  effort: string,
): { readonly thinking: { readonly type: "disabled" } } | { readonly reasoning_effort: string } {
  if (effort === "none") return { thinking: { type: "disabled" } }
  return { reasoning_effort: effort }
}

export function deepSeekV1VariantOptions(
  effort: string,
): { readonly thinking: { readonly type: "disabled" } } | { readonly reasoningEffort: string } {
  if (effort === "none") return { thinking: { type: "disabled" } }
  return { reasoningEffort: effort }
}

export function parseDeepSeekModelsResponse(payload: unknown): DeepSeekModelInfo[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return []

  const models: DeepSeekModelInfo[] = []
  const seen = new Set<string>()
  for (const item of payload.data) {
    if (!isRecord(item) || typeof item.id !== "string") continue
    const id = item.id.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)

    const effort = isRecord(item.effort) ? item.effort : undefined
    const levels = Array.isArray(effort?.supported_levels)
      ? [...new Set(effort.supported_levels.filter((level): level is string => typeof level === "string" && level.trim().length > 0).map((level) => level.trim()))]
      : undefined

    models.push({
      id,
      name: typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : id,
      ...(typeof item.context_window === "number" && Number.isFinite(item.context_window) && item.context_window > 0
        ? { contextWindow: item.context_window }
        : {}),
      ...(typeof item.max_output_tokens === "number" && Number.isFinite(item.max_output_tokens) && item.max_output_tokens > 0
        ? { maxOutputTokens: item.max_output_tokens }
        : {}),
      ...(Array.isArray(item.input_modalities)
        ? {
            inputModalities: item.input_modalities.filter((m): m is string => typeof m === "string" && m.length > 0),
          }
        : {}),
      ...(Array.isArray(item.output_modalities)
        ? {
            outputModalities: item.output_modalities.filter((m): m is string => typeof m === "string" && m.length > 0),
          }
        : {}),
      ...(levels && levels.length > 0 ? { effortLevels: levels } : {}),
      ...(typeof effort?.default_level === "string" && effort.default_level.trim().length > 0
        ? { defaultEffort: effort.default_level.trim() }
        : {}),
    })
  }
  return models
}

export async function fetchDeepSeekModels(
  apiKey: string,
  options?: {
    baseURL?: string
    fetch?: FetchLike
    timeoutMs?: number
  },
): Promise<DeepSeekModelInfo[]> {
  const baseURL = (options?.baseURL ?? DEEPSEEK_BASE_URL).replace(/\/+$/, "")
  const controller = new AbortController()
  const timeoutError = new Error("DeepSeek models request timed out")
  const timer = setTimeout(() => controller.abort(timeoutError), options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  const payload = await (async () => {
    const response = await withAbort(
      (options?.fetch ?? fetch)(`${baseURL}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      }),
      controller.signal,
      timeoutError,
    )
    if (!response.ok) throw new Error(`DeepSeek models request failed with status ${response.status}`)
    return withAbort(response.json(), controller.signal, timeoutError)
  })().finally(() => clearTimeout(timer))

  return parseDeepSeekModelsResponse(payload)
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal, fallback: Error): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : fallback)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : fallback)
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
