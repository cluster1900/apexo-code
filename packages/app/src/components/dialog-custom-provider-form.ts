import { openAIResponsesOverride } from "@apexo/core/provider/openai-responses-models"
import { ReasoningEffort } from "@apexo/schema/llm"

const PROVIDER_ID = /^[a-z0-9][a-z0-9-_]*$/

const packages = {
  chat: "@ai-sdk/openai-compatible",
  responses: "@ai-sdk/openai",
} as const

export type CustomProviderApi = keyof typeof packages | "auto"

export function isCustomProviderConfig(providerID: string, provider?: { npm?: string; models?: object }) {
  return (
    (provider?.npm === packages.chat || (provider?.npm === packages.responses && providerID !== "openai")) &&
    !!provider.models &&
    Object.keys(provider.models).length > 0
  )
}

type Translator = (key: string, vars?: Record<string, string | number | boolean>) => string

export type ModelErr = {
  id?: string
  name?: string
}

export type HeaderErr = {
  key?: string
  value?: string
}

export type ModelRow = {
  row: string
  id: string
  name: string
  efforts: ReasoningEffort[]
  err: ModelErr
}

export type HeaderRow = {
  row: string
  key: string
  value: string
  err: HeaderErr
}

export type FormState = {
  providerID: string
  name: string
  baseURL: string
  api?: CustomProviderApi
  apiKey: string
  models: ModelRow[]
  headers: HeaderRow[]
  err: {
    providerID?: string
    name?: string
    baseURL?: string
    apiKey?: string
  }
}

type ValidateArgs = {
  form: FormState
  t: Translator
  disabledProviders: string[]
  existingProviderIDs: Set<string>
  skipKeyFormatHeuristic?: boolean
}

export function validateCustomProvider(input: ValidateArgs) {
  const providerID = input.form.providerID.trim()
  const name = input.form.name.trim()
  const baseURL = input.form.baseURL.trim()
  const apiKey = input.form.apiKey.trim()

  const env = apiKey.match(/^\{env:([^}]+)\}$/)?.[1]?.trim()
  const key = apiKey && !env ? apiKey : undefined

  const keyError =
    key &&
    (/\s/.test(key) ||
      (!input.skipKeyFormatHeuristic &&
        (key.length < 16 ||
          /(.)\1{7,}/i.test(key) ||
          /(invalid|placeholder|example|dummy|fake|testkey|01234567|12345678|abcdefgh)/i.test(key))))
      ? input.t("provider.connect.apiKey.invalid")
      : undefined

  const idError = !providerID
    ? input.t("provider.custom.error.providerID.required")
    : !PROVIDER_ID.test(providerID)
      ? input.t("provider.custom.error.providerID.format")
      : undefined

  const nameError = !name ? input.t("provider.custom.error.name.required") : undefined
  const urlError = !baseURL
    ? input.t("provider.custom.error.baseURL.required")
    : !/^https?:\/\//.test(baseURL)
      ? input.t("provider.custom.error.baseURL.format")
      : undefined

  const disabled = input.disabledProviders.includes(providerID)
  const suggestedID = (() => {
    if (!providerID) return "my-provider"
    const customCandidate = `${providerID}-custom`
    if (!input.existingProviderIDs.has(customCandidate)) return customCandidate
    for (let i = 2; i < 100; i++) {
      const candidate = `${providerID}-${i}`
      if (!input.existingProviderIDs.has(candidate)) return candidate
    }
    return `${providerID}-custom`
  })()
  const existsError = idError
    ? undefined
    : input.existingProviderIDs.has(providerID) && !disabled
      ? input.t("provider.custom.error.providerID.exists", { id: suggestedID })
      : undefined

  const seenModels = new Set<string>()
  const models = input.form.models.map((m) => {
    const id = m.id.trim()
    const idError = !id
      ? input.t("provider.custom.error.required")
      : seenModels.has(id)
        ? input.t("provider.custom.error.duplicate")
        : (() => {
            seenModels.add(id)
            return undefined
          })()
    const nameError = !m.name.trim() ? input.t("provider.custom.error.required") : undefined
    return { id: idError, name: nameError }
  })
  const modelsValid = models.every((m) => !m.id && !m.name)
  const customModels = input.form.models.map((model) => ({
    id: model.id.trim(),
    name: model.name.trim(),
    ...(model.efforts.length > 0 && { reasoningEfforts: [...model.efforts] }),
  }))
  const modelConfig = Object.fromEntries(
    customModels.map((model) => {
      const efforts = model.reasoningEfforts ?? []
      return [
        model.id,
        {
          name: model.name,
          // Custom models must be usable by tool-driven flows (goals, subagents) and accept text by default.
          tool_call: true,
          modalities: { input: ["text" as const], output: ["text" as const] },
          // A model that only offers "none" cannot reason, so only mark it as reasoning when another effort is selected.
          ...(efforts.some((effort) => effort !== "none") ? { reasoning: true } : {}),
          ...(efforts.length > 0 && {
            // Disable unchecked efforts so legacy provider defaults do not reappear in the selector.
            variants: Object.fromEntries(
              ReasoningEffort.literals.map((effort) => [
                effort,
                efforts.includes(effort) ? { reasoningEffort: effort } : { disabled: true },
              ]),
            ),
          }),
        },
      ]
    }),
  )

  const seenHeaders = new Set<string>()
  const headers = input.form.headers.map((h) => {
    const key = h.key.trim()
    const value = h.value.trim()

    if (!key && !value) return {}
    const keyError = !key
      ? input.t("provider.custom.error.required")
      : seenHeaders.has(key.toLowerCase())
        ? input.t("provider.custom.error.duplicate")
        : (() => {
            seenHeaders.add(key.toLowerCase())
            return undefined
          })()
    const valueError = !value ? input.t("provider.custom.error.required") : undefined
    return { key: keyError, value: valueError }
  })
  const headersValid = headers.every((h) => !h.key && !h.value)
  const headerConfig = Object.fromEntries(
    input.form.headers
      .map((h) => ({ key: h.key.trim(), value: h.value.trim() }))
      .filter((h) => !!h.key && !!h.value)
      .map((h) => [h.key, h.value]),
  )

  const err = {
    providerID: idError ?? existsError,
    name: nameError,
    baseURL: urlError,
    apiKey: keyError,
  }

  const ok = !idError && !existsError && !nameError && !urlError && !keyError && modelsValid && headersValid
  if (!ok) return { err, models, headers }

  return {
    err,
    models,
    headers,
    result: {
      providerID,
      name,
      key,
      api: input.form.api ?? "auto",
      models: customModels,
      config: {
        npm: packages[input.form.api === "responses" ? "responses" : "chat"],
        name,
        ...(env ? { env: [env] } : {}),
        options: {
          baseURL,
          autoResponses: input.form.api !== "chat",
          ...(Object.keys(headerConfig).length ? { headers: headerConfig } : {}),
        },
        models: modelConfig,
      },
    },
  }
}

type CustomProvider = NonNullable<ReturnType<typeof validateCustomProvider>["result"]>

export function customProviderConfigPatch(
  provider: CustomProvider,
  config: { enabled_providers?: string[]; disabled_providers?: string[] },
) {
  return {
    provider: { [provider.providerID]: provider.config },
    ...(config.enabled_providers && !config.enabled_providers.includes(provider.providerID)
      ? { enabled_providers: [...config.enabled_providers, provider.providerID] }
      : {}),
    ...(config.disabled_providers?.includes(provider.providerID)
      ? { disabled_providers: config.disabled_providers.filter((id) => id !== provider.providerID) }
      : {}),
  }
}

export async function customProviderProbeFailure(provider: CustomProvider) {
  if (!provider.key) return
  const options = provider.config.options
  const base = options.baseURL.replace(/\/+$/, "")
  const headers = { Authorization: `Bearer ${provider.key}`, ...options.headers }
  const catalog = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(6000) }).catch(() => undefined)
  // The server can reach providers that the renderer cannot probe directly.
  if (!catalog || catalog.ok) return
  if (catalog.status !== 404) return catalog.status

  const model = Object.keys(provider.config.models)[0]!
  const sdk = openAIResponsesOverride(model, base, provider.config.npm, options.autoResponses) ?? provider.config.npm
  const responses = sdk === packages.responses
  const response = await fetch(`${base}${responses ? "/responses" : "/chat/completions"}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(
      responses
        ? { model, input: "ping", max_output_tokens: 16, store: false }
        : { model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 },
    ),
    signal: AbortSignal.timeout(6000),
  }).catch(() => undefined)
  if (response && !response.ok) return response.status
}

let row = 0

const nextRow = () => `row-${row++}`

export const modelRow = (): ModelRow => ({ row: nextRow(), id: "", name: "", efforts: [], err: {} })
export const headerRow = (): HeaderRow => ({ row: nextRow(), key: "", value: "", err: {} })
