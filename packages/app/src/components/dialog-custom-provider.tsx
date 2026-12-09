import { ReasoningEffort } from "@apexo/schema/llm"
import { Button } from "@apexo/ui/button"
import { Checkbox } from "@apexo/ui/checkbox"
import { useDialog } from "@apexo/ui/context/dialog"
import { Dialog } from "@apexo/ui/dialog"
import { IconButton } from "@apexo/ui/icon-button"
import { ProviderIcon } from "@apexo/ui/provider-icon"
import { Select } from "@apexo/ui/select"
import { useMutation } from "@tanstack/solid-query"
import { TextField } from "@apexo/ui/text-field"
import { showToast } from "@/utils/toast"
import { batch, createSignal, For, Show } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { ExternalLink } from "@/components/external-link"
import { useModels } from "@/context/models"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import {
  type CustomProviderApi,
  type CustomProviderInitial,
  type FormState,
  customProviderConfigPatch,
  customProviderProbeFailure,
  headerRow,
  initialToFormState,
  modelRow,
  validateCustomProvider,
} from "./dialog-custom-provider-form"

const apiOptions: CustomProviderApi[] = ["auto", "chat", "responses"]

type Props = {
  onBack: () => void
  initial?: CustomProviderInitial
  reconnect?: boolean
  onSaved?: () => void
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
      <CustomProviderForm
        initial={props.initial}
        reconnect={props.reconnect}
        onComplete={() => {
          props.onSaved?.()
          props.onBack()
        }}
      />
    </Dialog>
  )
}

export function CustomProviderForm(
  props: { autofocus?: boolean; initial?: CustomProviderInitial; reconnect?: boolean; onComplete?: () => void } = {},
) {
  const dialog = useDialog()
  const models = useModels()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const editing = Boolean(props.initial)
  const [headersTouched, setHeadersTouched] = createSignal(false)
  const hasSavedHeaders = () => Boolean(props.initial?.headerNames?.length) && !headersTouched()

  const [form, setForm] = createStore<FormState>(initialToFormState(props.initial))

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
    setHeadersTouched(true)
    setForm(
      "headers",
      produce((rows) => {
        rows.push(headerRow())
      }),
    )
  }

  const removeHeader = (index: number) => {
    setHeadersTouched(true)
    if (form.headers.length <= 1) return
    setForm(
      "headers",
      produce((rows) => {
        rows.splice(index, 1)
      }),
    )
  }

  const clearSavedHeaders = () => {
    setHeadersTouched(true)
    setForm("headers", [headerRow()])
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

  const setModelEffort = (index: number, effort: ReasoningEffort, checked: boolean) => {
    setForm("models", index, "efforts", (current) =>
      ReasoningEffort.literals.filter((item) => (item === effort ? checked : current.includes(item))),
    )
  }

  const setHeader = (index: number, key: "key" | "value", value: string) => {
    setHeadersTouched(true)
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
      editing,
      requireApiKey: Boolean(props.initial?.disconnected && props.initial?.useStoredKey),
      skipKeyFormatHeuristic: true,
    })
    batch(() => {
      setForm("err", output.err)
      output.models.forEach((err, index) => setForm("models", index, "err", err))
      output.headers.forEach((err, index) => setForm("headers", index, "err", err))
    })
    return output.result
  }

  const saveMutation = useMutation(() => ({
    mutationFn: async (result: NonNullable<ReturnType<typeof validate>>) => {
      // Skip renderer probing when secret saved headers live only on the server, avoiding false 401/403.
      const status = hasSavedHeaders() ? undefined : await customProviderProbeFailure(result)
      if (status !== undefined) {
        const label =
          status === 401 || status === 403
            ? language.t("provider.connect.apiKey.invalid")
            : language.t("common.requestFailed")
        const verifyError = `${label} (HTTP ${status})`
        setForm("err", "apiKey", verifyError)
        throw new Error(verifyError)
      }
      const sdk = serverSDK()
      const useConfigStorage = editing && props.initial?.storage === "config"
      if ((await sdk.protocol) === "v2" && !useConfigStorage) {
        const options = result.config.options
        const nextHeaders = editing
          ? headersTouched()
            ? (options.headers ?? {})
            : undefined
          : options.headers
        await sdk.client.v2.provider.importCustom(
          {
            providerID: result.providerID,
            definition: {
              name: result.name,
              baseURL: options.baseURL,
              api: result.api,
              models: result.models,
              ...(nextHeaders !== undefined && { headers: nextHeaders }),
              ...(result.config.env?.[0] && { env: result.config.env[0] }),
            },
            ...(result.key && { apiKey: result.key }),
            ...(editing && { replace: true }),
          },
          { throwOnError: true },
        )
      } else {
        if (result.key)
          await sdk.client.auth.set(
            { providerID: result.providerID, auth: { type: "api", key: result.key } },
            { throwOnError: true },
          )
        await serverSync().updateConfig(customProviderConfigPatch(result, serverSync().data.config))
      }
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
      if (/api key/i.test(message)) setForm("err", "apiKey", message)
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
        <div class="text-16-medium text-text-strong">
          {language.t(
            props.reconnect
              ? "provider.custom.reconnect.title"
              : editing
                ? "provider.custom.edit.title"
                : "provider.custom.title",
          )}
        </div>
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
            autofocus={!editing && (props.autofocus ?? true)}
            disabled={editing}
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
          <div class="flex items-center justify-between gap-4">
            <span class="text-12-medium text-text-weak">{language.t("provider.custom.field.api.label")}</span>
            <Select
              options={apiOptions}
              current={form.api}
              label={(option) => language.t(`provider.custom.field.api.${option}`)}
              onSelect={(option) => option && setForm("api", option)}
              variant="secondary"
              aria-label={language.t("provider.custom.field.api.label")}
            />
          </div>
          <TextField
            autofocus={Boolean(props.reconnect)}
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
                    <For each={ReasoningEffort.literals}>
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
          <div class="flex items-center justify-between gap-2">
            <label class="text-12-medium text-text-weak">{language.t("provider.custom.headers.label")}</label>
            <Show when={hasSavedHeaders()}>
              <Button type="button" size="small" variant="ghost" onClick={clearSavedHeaders}>
                {language.t("provider.custom.headers.clear")}
              </Button>
            </Show>
          </div>
          <Show when={hasSavedHeaders()}>
            <p class="text-12-regular text-text-weak">
              {language.t("provider.custom.headers.saved", {
                names: props.initial?.headerNames?.join(", ") ?? "",
              })}
            </p>
          </Show>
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
