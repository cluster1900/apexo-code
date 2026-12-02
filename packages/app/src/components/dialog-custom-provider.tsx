import { Button } from "@apexo/ui/button"
import { Checkbox } from "@apexo/ui/checkbox"
import { useDialog } from "@apexo/ui/context/dialog"
import { Dialog } from "@apexo/ui/dialog"
import { IconButton } from "@apexo/ui/icon-button"
import { ProviderIcon } from "@apexo/ui/provider-icon"
import { useMutation } from "@tanstack/solid-query"
import { TextField } from "@apexo/ui/text-field"
import { showToast } from "@/utils/toast"
import { batch, For } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { ExternalLink } from "@/components/external-link"
import { useModels } from "@/context/models"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import {
  type FormState,
  headerRow,
  MODEL_EFFORTS,
  type ModelEffort,
  modelRow,
  validateCustomProvider,
} from "./dialog-custom-provider-form"

type Props = {
  onBack: () => void
}

export function DialogCustomProvider(props: Props) {
  const language = useLanguage()

  return (
    <Dialog
      class="h-full"
      title={
        <IconButton
          tabIndex={-1}
          icon="arrow-left"
          variant="ghost"
          onClick={props.onBack}
          aria-label={language.t("common.goBack")}
        />
      }
      transition
    >
      <CustomProviderForm onComplete={props.onBack} />
    </Dialog>
  )
}

export function CustomProviderForm(props: { autofocus?: boolean; onComplete?: () => void } = {}) {
  const dialog = useDialog()
  const models = useModels()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()

  const [form, setForm] = createStore<FormState>({
    providerID: "",
    name: "",
    baseURL: "",
    apiKey: "",
    models: [modelRow()],
    headers: [headerRow()],
    err: {},
  })

  const addModel = () => {
    setForm(
      "models",
      produce((rows) => {
        rows.push(modelRow())
      }),
    )
  }

  const removeModel = (index: number) => {
    if (form.models.length <= 1) return
    setForm(
      "models",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const addHeader = () => {
    setForm(
      "headers",
      produce((rows) => {
        rows.push(headerRow())
      }),
    )
  }

  const removeHeader = (index: number) => {
    if (form.headers.length <= 1) return
    setForm(
      "headers",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const setField = (key: "providerID" | "name" | "baseURL" | "apiKey", value: string) => {
    setForm(key, value)
    setForm("err", key, undefined)
  }

  const setModel = (index: number, key: "id" | "name", value: string) => {
    batch(() => {
      setForm("models", index, key, value)
      setForm("models", index, "err", key, undefined)
    })
  }

  const setModelEffort = (index: number, effort: ModelEffort, checked: boolean) => {
    setForm("models", index, "efforts", (current) =>
      MODEL_EFFORTS.filter((item) => (item === effort ? checked : current.includes(item))),
    )
  }

  const setHeader = (index: number, key: "key" | "value", value: string) => {
    batch(() => {
      setForm("headers", index, key, value)
      setForm("headers", index, "err", key, undefined)
    })
  }

  const validate = () => {
    const output = validateCustomProvider({
      form,
      t: language.t,
      disabledProviders: serverSync().data.config.disabled_providers ?? [],
      existingProviderIDs: new Set(serverSync().data.provider.all.keys()),
      skipKeyFormatHeuristic: true,
    })
    batch(() => {
      setForm("err", output.err)
      output.models.forEach((err, index) => setForm("models", index, "err", err))
      output.headers.forEach((err, index) => setForm("headers", index, "err", err))
    })
    return output.result
  }

  const verifyCustomEndpoint = async (result: NonNullable<ReturnType<typeof validate>>) => {
    if (!result.key) return undefined
    const base = result.config.options.baseURL.replace(/\/+$/, "")
    const extraHeaders = result.config.options.headers ?? {}
    const headers: Record<string, string> = {
      Authorization: `Bearer ${result.key}`,
      ...extraHeaders,
    }
    const res = await fetch(`${base}/models`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(6000),
    }).catch(() => undefined)
    if (!res) {
      await fetch(`${base}/models`, {
        method: "GET",
        mode: "no-cors",
        signal: AbortSignal.timeout(3000),
      }).catch(() => undefined)
      return language.t("provider.connect.apiKey.invalid")
    }
    if (res.status === 401 || res.status === 403) {
      return `${language.t("provider.connect.apiKey.invalid")} (HTTP ${res.status})`
    }
    if (res.status === 404) {
      const modelID = Object.keys(result.config.models ?? {})[0] ?? "default"
      const probe = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelID, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
        signal: AbortSignal.timeout(6000),
      }).catch(() => undefined)
      if (!probe) return language.t("provider.connect.apiKey.invalid")
      if (probe.status === 401 || probe.status === 403 || !probe.ok) {
        return `${language.t("provider.connect.apiKey.invalid")} (HTTP ${probe.status})`
      }
      return undefined
    }
    if (!res.ok) {
      return `${language.t("provider.connect.apiKey.invalid")} (HTTP ${res.status})`
    }
    return undefined
  }

  const saveMutation = useMutation(() => ({
    mutationFn: async (result: NonNullable<ReturnType<typeof validate>>) => {
      const verifyError = await verifyCustomEndpoint(result)
      if (verifyError) {
        setForm("err", "apiKey", verifyError)
        throw new Error(verifyError)
      }
      const disabledProviders = serverSync().data.config.disabled_providers ?? []
      const nextDisabled = disabledProviders.filter((id) => id !== result.providerID)

      if (result.key) {
        await serverSDK().client.auth.set({
          providerID: result.providerID,
          auth: {
            type: "api",
            key: result.key,
          },
        })
      }

      await serverSync().updateConfig({
        provider: { [result.providerID]: result.config },
        disabled_providers: nextDisabled,
      })
      await serverSync()
        .refreshProviders()
        .catch(() => undefined)
      return result
    },
    onSuccess: (result) => {
      const firstModelID = Object.keys(result.config.models ?? {})[0]
      if (firstModelID) models.recent.push({ providerID: result.providerID, modelID: firstModelID })
      if (props.onComplete) props.onComplete()
      else dialog.close()
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("provider.connect.toast.connected.title", { provider: result.name }),
        description: language.t("provider.connect.toast.connected.description", { provider: result.name }),
      })
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : String(err)
      showToast({ title: language.t("common.requestFailed"), description: message })
    },
  }))

  const save = (e: SubmitEvent) => {
    e.preventDefault()
    if (saveMutation.isPending) return

    const result = validate()
    if (!result) return
    saveMutation.mutate(result)
  }

  return (
    <div class="flex flex-col gap-6 px-2.5 pb-3 overflow-y-auto max-h-[60vh]">
      <div class="px-2.5 flex gap-4 items-center">
        <ProviderIcon id="synthetic" class="size-5 shrink-0 icon-strong-base" />
        <div class="text-16-medium text-text-strong">{language.t("provider.custom.title")}</div>
      </div>

      <form onSubmit={save} class="px-2.5 pb-6 flex flex-col gap-6">
        <p class="text-14-regular text-text-base">
          {language.t("provider.custom.description.prefix")}
          <ExternalLink href="https://github.com/cluster1900/apexo-code#readme" tabIndex={-1}>
            {language.t("provider.custom.description.link")}
          </ExternalLink>
          {language.t("provider.custom.description.suffix")}
        </p>

        <div class="flex flex-col gap-4">
          <TextField
            autofocus={props.autofocus ?? true}
            label={language.t("provider.custom.field.providerID.label")}
            placeholder={language.t("provider.custom.field.providerID.placeholder")}
            description={language.t("provider.custom.field.providerID.description")}
            value={form.providerID}
            onChange={(v) => setField("providerID", v)}
            validationState={form.err.providerID ? "invalid" : undefined}
            error={form.err.providerID}
          />
          <TextField
            label={language.t("provider.custom.field.name.label")}
            placeholder={language.t("provider.custom.field.name.placeholder")}
            value={form.name}
            onChange={(v) => setField("name", v)}
            validationState={form.err.name ? "invalid" : undefined}
            error={form.err.name}
          />
          <TextField
            label={language.t("provider.custom.field.baseURL.label")}
            placeholder={language.t("provider.custom.field.baseURL.placeholder")}
            value={form.baseURL}
            onChange={(v) => setField("baseURL", v)}
            validationState={form.err.baseURL ? "invalid" : undefined}
            error={form.err.baseURL}
          />
          <TextField
            type="password"
            label={language.t("provider.custom.field.apiKey.label")}
            placeholder={language.t("provider.custom.field.apiKey.placeholder")}
            description={language.t("provider.custom.field.apiKey.description")}
            value={form.apiKey}
            onChange={(v) => setField("apiKey", v)}
            validationState={form.err.apiKey ? "invalid" : undefined}
            error={form.err.apiKey}
          />
        </div>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1">
            <label class="text-12-medium text-text-weak">{language.t("provider.custom.models.label")}</label>
            <p class="text-12-regular text-text-weak">{language.t("provider.custom.models.description")}</p>
          </div>
          <For each={form.models}>
            {(m, i) => (
              <div class="flex flex-col gap-3 rounded-md border border-border-base p-3" data-row={m.row}>
                <div class="flex gap-2 items-start">
                  <div class="flex-1">
                    <TextField
                      label={language.t("provider.custom.models.id.label")}
                      hideLabel
                      placeholder={language.t("provider.custom.models.id.placeholder")}
                      value={m.id}
                      onChange={(v) => setModel(i(), "id", v)}
                      validationState={m.err.id ? "invalid" : undefined}
                      error={m.err.id}
                    />
                  </div>
                  <div class="flex-1">
                    <TextField
                      label={language.t("provider.custom.models.name.label")}
                      hideLabel
                      placeholder={language.t("provider.custom.models.name.placeholder")}
                      value={m.name}
                      onChange={(v) => setModel(i(), "name", v)}
                      validationState={m.err.name ? "invalid" : undefined}
                      error={m.err.name}
                    />
                  </div>
                  <IconButton
                    type="button"
                    icon="trash"
                    variant="ghost"
                    class="mt-1.5"
                    onClick={() => removeModel(i())}
                    disabled={form.models.length <= 1}
                    aria-label={language.t("provider.custom.models.remove")}
                  />
                </div>
                <div class="flex flex-col gap-2">
                  <div class="flex flex-col gap-1">
                    <span class="text-12-medium text-text-weak">
                      {language.t("provider.custom.models.efforts.label")}
                    </span>
                    <p class="text-12-regular text-text-weak">
                      {language.t("provider.custom.models.efforts.description")}
                    </p>
                  </div>
                  <div
                    class="flex flex-wrap gap-x-4 gap-y-2"
                    role="group"
                    aria-label={language.t("provider.custom.models.efforts.label")}
                  >
                    <For each={MODEL_EFFORTS}>
                      {(effort) => (
                        <Checkbox
                          class="text-12-regular text-text-base"
                          checked={m.efforts.includes(effort)}
                          onChange={(checked) => setModelEffort(i(), effort, checked)}
                        >
                          {effort}
                        </Checkbox>
                      )}
                    </For>
                  </div>
                </div>
              </div>
            )}
          </For>
          <Button type="button" size="small" variant="ghost" icon="plus-small" onClick={addModel} class="self-start">
            {language.t("provider.custom.models.add")}
          </Button>
        </div>

        <div class="flex flex-col gap-3">
          <label class="text-12-medium text-text-weak">{language.t("provider.custom.headers.label")}</label>
          <For each={form.headers}>
            {(h, i) => (
              <div class="flex gap-2 items-start" data-row={h.row}>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.headers.key.label")}
                    hideLabel
                    placeholder={language.t("provider.custom.headers.key.placeholder")}
                    value={h.key}
                    onChange={(v) => setHeader(i(), "key", v)}
                    validationState={h.err.key ? "invalid" : undefined}
                    error={h.err.key}
                  />
                </div>
                <div class="flex-1">
                  <TextField
                    label={language.t("provider.custom.headers.value.label")}
                    hideLabel
                    placeholder={language.t("provider.custom.headers.value.placeholder")}
                    value={h.value}
                    onChange={(v) => setHeader(i(), "value", v)}
                    validationState={h.err.value ? "invalid" : undefined}
                    error={h.err.value}
                  />
                </div>
                <IconButton
                  type="button"
                  icon="trash"
                  variant="ghost"
                  class="mt-1.5"
                  onClick={() => removeHeader(i())}
                  disabled={form.headers.length <= 1}
                  aria-label={language.t("provider.custom.headers.remove")}
                />
              </div>
            )}
          </For>
          <Button type="button" size="small" variant="ghost" icon="plus-small" onClick={addHeader} class="self-start">
            {language.t("provider.custom.headers.add")}
          </Button>
        </div>

        <Button
          class="w-auto self-start"
          type="submit"
          size="large"
          variant="primary"
          disabled={saveMutation.isPending}
        >
          {saveMutation.isPending ? language.t("common.saving") : language.t("common.submit")}
        </Button>
      </form>
    </div>
  )
}
