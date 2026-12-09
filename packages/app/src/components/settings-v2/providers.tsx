import { ButtonV2 } from "@apexo/ui/v2/button-v2"
import { Tag } from "@apexo/ui/v2/badge-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@apexo/ui/v2/dialog-v2"
import { DividerV2 } from "@apexo/ui/v2/divider-v2"
import { useDialog } from "@apexo/ui/context/dialog"
import { ProviderIcon } from "@apexo/ui/provider-icon"
import { showToast } from "@/utils/toast"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import { createMemo, createResource, createSignal, type Accessor, type Component, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerProtocol, useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { DialogConnectProvider, useProviderConnectController } from "../dialog-connect-provider"
import { DialogCustomProvider } from "../dialog-custom-provider"
import {
  configToCustomProviderInitial,
  isCustomProviderConfig,
  savedCustomToInitial,
  type CustomProviderInitial,
} from "../dialog-custom-provider-form"
import { SettingsListV2 } from "./parts/list"
import "./settings-v2.css"

type ProviderSource = "env" | "api" | "config" | "custom"
type ProviderItem = ReturnType<ReturnType<typeof useProviders>["connected"]>[number]

const PROVIDER_NOTES = [
  { match: (id: string) => id === "anthropic", key: "dialog.provider.anthropic.note" },
  { match: (id: string) => id === "openai", key: "dialog.provider.openai.note" },
  { match: (id: string) => id === "google", key: "dialog.provider.google.note" },
  { match: (id: string) => id === "deepseek", key: "dialog.provider.deepseek.note" },
] as const

const PROVIDER_ICON_SIZE = 16

export const SettingsProvidersV2: Component<{
  directory: Accessor<string | undefined>
  onBack?: () => void
}> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const protocol = useServerProtocol()
  const serverSync = useServerSync()
  const providers = useProviders(props.directory)
  const providerConnect = useProviderConnectController({ onBack: props.onBack })
  const [customRev, setCustomRev] = createSignal(0)

  const [savedV2Custom] = createResource(
    () => (protocol() === "v2" ? { dir: props.directory(), rev: customRev() } : undefined),
    async (source) => {
      const location = source.dir ? { directory: source.dir } : undefined
      const res = await serverSdk().client.v2.provider.listCustom(location ? { location } : undefined).catch(() => undefined)
      return res?.data?.data ?? []
    },
  )

  const reloadCustom = () => {
    setCustomRev((n) => n + 1)
    void serverSync().refreshProviders().catch(() => undefined)
  }

  const connect = (provider?: string) => {
    providerConnect.select(provider)
    void dialog.show(
      () => <DialogConnectProvider directory={props.directory} controller={providerConnect} />,
      props.onBack,
    )
  }

  const openCustomDialog = (initial?: CustomProviderInitial, reconnect?: boolean) => {
    dialog.show(
      () => (
        <DialogCustomProvider
          initial={initial}
          reconnect={reconnect}
          onSaved={reloadCustom}
          onBack={props.onBack ?? dialog.close}
        />
      ),
      props.onBack,
    )
  }

  const connected = createMemo(() => {
    return providers.connected()
  })

  const connectedIDs = createMemo(() => new Set(connected().map((p) => p.id)))

  const savedCustomMap = createMemo(() => {
    const map = new Map<string, CustomProviderInitial>()
    const active = connectedIDs()
    if (protocol() === "v2") {
      for (const item of savedV2Custom() ?? []) {
        map.set(item.id, savedCustomToInitial(item))
      }
      return map
    }
    for (const [id, cfg] of Object.entries(serverSync().data.config.provider ?? {})) {
      if (!cfg) continue
      const initial = configToCustomProviderInitial(id, cfg, !active.has(id))
      if (initial) map.set(id, initial)
    }
    return map
  })

  const disconnectedCustom = createMemo(() => {
    const active = connectedIDs()
    return [...savedCustomMap().values()]
      .filter((item) => !active.has(item.providerID))
      .sort((a, b) => a.name.localeCompare(b.name))
  })

  const popular = createMemo(() => {
    const active = connectedIDs()
    const items = providers
      .popular()
      .filter((p) => !active.has(p.id))
      .slice()
    items.sort((a, b) => popularProviders.indexOf(a.id) - popularProviders.indexOf(b.id))
    return items
  })

  const source = (item: ProviderItem): ProviderSource | undefined => {
    if (!("source" in item)) return
    const value = item.source
    if (value === "env" || value === "api" || value === "config" || value === "custom") return value
    return
  }

  const type = (item: ProviderItem) => {
    const current = source(item)
    if (current === "env") return language.t("settings.providers.tag.environment")
    if (current === "api") return language.t("provider.connect.method.apiKey")
    if (current === "config") {
      if (isConfigCustom(item.id)) return language.t("settings.providers.tag.custom")
      return language.t("settings.providers.tag.config")
    }
    if (current === "custom") return language.t("settings.providers.tag.custom")
    return language.t("settings.providers.tag.other")
  }

  const canDisconnect = (item: ProviderItem) => source(item) !== "env"

  const note = (id: string) => PROVIDER_NOTES.find((item) => item.match(id))?.key

  const isConfigCustom = (providerID: string) =>
    isCustomProviderConfig(providerID, serverSync().data.config.provider?.[providerID])

  const disableProvider = async (providerID: string, name: string) => {
    const before = serverSync().data.config.disabled_providers ?? []
    const next = before.includes(providerID) ? before : [...before, providerID]
    serverSync().set("config", "disabled_providers", next)

    await serverSync()
      .updateConfig({ disabled_providers: next })
      .then(() => {
        reloadCustom()
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("provider.disconnect.toast.disconnected.title", { provider: name }),
          description: language.t("provider.disconnect.toast.disconnected.description", { provider: name }),
        })
      })
      .catch((err: unknown) => {
        serverSync().set("config", "disabled_providers", before)
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  const performDisconnect = async (providerID: string, name: string) => {
    const imported = serverSync().data.provider.all.get(providerID)?.imported
    const isV2Custom = protocol() === "v2" && (imported || savedCustomMap().has(providerID))
    if (!isV2Custom && isConfigCustom(providerID)) {
      await serverSdk()
        .client.auth.remove({ providerID })
        .catch(() => undefined)
      await disableProvider(providerID, name)
      return
    }
    const client = serverSdk().client
    await (isV2Custom
      ? client.v2.provider.disconnectCustom({ providerID }, { throwOnError: true })
      : client.auth.remove({ providerID }))
      .then(async () => {
        if (!isV2Custom) await client.global.dispose()
        reloadCustom()
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("provider.disconnect.toast.disconnected.title", { provider: name }),
          description: language.t("provider.disconnect.toast.disconnected.description", { provider: name }),
        })
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  const performDeleteCustom = async (providerID: string, name: string, storage?: "v2" | "config") => {
    const client = serverSdk().client
    const useV2 = storage ? storage === "v2" : protocol() === "v2"
    await (useV2
      ? client.v2.provider.removeCustom({ providerID }, { throwOnError: true })
      : client.provider.remove({ providerID }, { throwOnError: true }))
      .then(async () => {
        if (!useV2) {
          const prev = serverSync().data.config.provider
          if (prev && providerID in prev) {
            const rest = Object.fromEntries(Object.entries(prev).filter(([id]) => id !== providerID))
            serverSync().set("config", "provider", rest)
          }
          const disabled = serverSync().data.config.disabled_providers
          if (disabled?.includes(providerID)) {
            serverSync().set(
              "config",
              "disabled_providers",
              disabled.filter((id) => id !== providerID),
            )
          }
        }
        reloadCustom()
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("provider.delete.toast.deleted.title", { provider: name }),
          description: language.t("provider.delete.toast.deleted.description", { provider: name }),
        })
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  const disconnect = (providerID: string, name: string) => {
    dialog.push(() => (
      <Dialog fit class="settings-v2-server-dialog">
        <DialogHeader hideClose={true}>
          <DialogTitle>{language.t("provider.disconnect.confirm.title", { provider: name })}</DialogTitle>
        </DialogHeader>
        <DividerV2 />
        <DialogBody class="flex w-full min-w-0 flex-1 flex-col px-6 pt-4 pb-2">
          <p class="text-13-regular text-[var(--v2-text-text-muted)]">
            {language.t("provider.disconnect.confirm.description", { provider: name })}
          </p>
        </DialogBody>
        <DialogFooter>
          <ButtonV2 variant="neutral" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </ButtonV2>
          <ButtonV2
            variant="danger"
            onClick={() => {
              dialog.close()
              void performDisconnect(providerID, name)
            }}
          >
            {language.t("common.disconnect")}
          </ButtonV2>
        </DialogFooter>
      </Dialog>
    ))
  }

  const confirmDeleteCustom = (providerID: string, name: string, storage?: "v2" | "config") => {
    dialog.push(() => (
      <Dialog fit class="settings-v2-server-dialog">
        <DialogHeader hideClose={true}>
          <DialogTitle>{language.t("provider.delete.confirm.title", { provider: name })}</DialogTitle>
        </DialogHeader>
        <DividerV2 />
        <DialogBody class="flex w-full min-w-0 flex-1 flex-col px-6 pt-4 pb-2">
          <p class="text-13-regular text-[var(--v2-text-text-muted)]">
            {language.t("provider.delete.confirm.description", { provider: name })}
          </p>
        </DialogBody>
        <DialogFooter>
          <ButtonV2 variant="neutral" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </ButtonV2>
          <ButtonV2
            variant="danger"
            onClick={() => {
              dialog.close()
              void performDeleteCustom(providerID, name, storage)
            }}
          >
            {language.t("common.delete")}
          </ButtonV2>
        </DialogFooter>
      </Dialog>
    ))
  }

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.providers.title")}</h2>
      </div>

      <div class="settings-v2-tab-body settings-v2-providers">
        <div class="settings-v2-section" data-component="connected-providers-section">
          <h3 class="settings-v2-section-title">{language.t("settings.providers.section.connected")}</h3>
          <SettingsListV2>
            <Show
              when={connected().length > 0}
              fallback={
                <div class="settings-v2-provider-empty">{language.t("settings.providers.connected.empty")}</div>
              }
            >
              <For each={connected()}>
                {(item) => {
                  const editable = () => savedCustomMap().get(item.id)
                  return (
                    <div class="settings-v2-provider-row group">
                      <div class="settings-v2-provider-lead">
                        <ProviderIcon
                          id={item.id}
                          width={PROVIDER_ICON_SIZE}
                          height={PROVIDER_ICON_SIZE}
                          class="settings-v2-provider-icon shrink-0"
                        />
                        <div class="settings-v2-provider-main">
                          <span class="settings-v2-provider-name truncate">{item.name}</span>
                          <Tag>{type(item)}</Tag>
                        </div>
                      </div>
                      <Show
                        when={canDisconnect(item)}
                        fallback={
                          <span class="settings-v2-provider-env-hint">
                            {language.t("settings.providers.connected.environmentDescription")}
                          </span>
                        }
                      >
                        <div class="flex items-center gap-1.5">
                          <Show when={editable()}>
                            {(initial) => (
                              <ButtonV2
                                size="normal"
                                variant="ghost-muted"
                                onClick={() => openCustomDialog(initial())}
                              >
                                {language.t("common.edit")}
                              </ButtonV2>
                            )}
                          </Show>
                          <ButtonV2
                            size="normal"
                            variant="ghost-muted"
                            onClick={() => void disconnect(item.id, item.name)}
                          >
                            {language.t("common.disconnect")}
                          </ButtonV2>
                        </div>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </Show>
          </SettingsListV2>
        </div>

        <Show when={disconnectedCustom().length > 0}>
          <div class="settings-v2-section" data-component="disconnected-custom-providers-section">
            <h3 class="settings-v2-section-title">{language.t("settings.providers.section.disconnectedCustom")}</h3>
            <SettingsListV2>
              <For each={disconnectedCustom()}>
                {(item) => (
                  <div class="settings-v2-provider-row group" data-provider-id={item.providerID}>
                    <div class="settings-v2-provider-lead">
                      <ProviderIcon
                        id={item.providerID}
                        width={PROVIDER_ICON_SIZE}
                        height={PROVIDER_ICON_SIZE}
                        class="settings-v2-provider-icon shrink-0"
                      />
                      <div class="settings-v2-provider-copy">
                        <div class="settings-v2-provider-main">
                          <span class="settings-v2-provider-name truncate">{item.name}</span>
                          <Tag>{language.t("settings.providers.tag.custom")}</Tag>
                          <Tag>{language.t("settings.providers.tag.disconnected")}</Tag>
                        </div>
                        <Show when={item.baseURL}>
                          <p class="settings-v2-provider-description truncate">{item.baseURL}</p>
                        </Show>
                      </div>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <ButtonV2 size="normal" variant="ghost-muted" onClick={() => openCustomDialog(item)}>
                        {language.t("common.edit")}
                      </ButtonV2>
                      <ButtonV2 size="normal" variant="neutral" onClick={() => openCustomDialog(item, true)}>
                        {language.t("settings.providers.action.reconnect")}
                      </ButtonV2>
                      <ButtonV2
                        size="normal"
                        variant="ghost-muted"
                        onClick={() => confirmDeleteCustom(item.providerID, item.name, item.storage)}
                      >
                        {language.t("common.delete")}
                      </ButtonV2>
                    </div>
                  </div>
                )}
              </For>
            </SettingsListV2>
          </div>
        </Show>

        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.providers.section.popular")}</h3>
          <SettingsListV2>
            <For each={popular()}>
              {(item) => (
                <div class="settings-v2-provider-row">
                  <div class="settings-v2-provider-lead">
                    <ProviderIcon
                      id={item.id}
                      width={PROVIDER_ICON_SIZE}
                      height={PROVIDER_ICON_SIZE}
                      class="settings-v2-provider-icon shrink-0"
                    />
                    <div class="settings-v2-provider-copy">
                      <div class="settings-v2-provider-main">
                        <span class="settings-v2-provider-name">{item.name}</span>
                      </div>
                      <Show when={note(item.id)}>
                        {(key) => <p class="settings-v2-provider-description">{language.t(key())}</p>}
                      </Show>
                    </div>
                  </div>
                  <ButtonV2 size="normal" variant="neutral" icon="plus" onClick={() => connect(item.id)}>
                    {language.t("common.connect")}
                  </ButtonV2>
                </div>
              )}
            </For>

            <div class="settings-v2-provider-row" data-component="custom-provider-section">
              <div class="settings-v2-provider-lead">
                <ProviderIcon
                  id="synthetic"
                  width={PROVIDER_ICON_SIZE}
                  height={PROVIDER_ICON_SIZE}
                  class="settings-v2-provider-icon shrink-0"
                />
                <div class="settings-v2-provider-copy">
                  <div class="settings-v2-provider-main">
                    <span class="settings-v2-provider-name">{language.t("provider.custom.title")}</span>
                    <Tag>{language.t("settings.providers.tag.custom")}</Tag>
                  </div>
                  <p class="settings-v2-provider-description">
                    {language.t("settings.providers.custom.description")}
                  </p>
                </div>
              </div>
              <ButtonV2
                size="normal"
                variant="neutral"
                icon="plus"
                onClick={() => openCustomDialog()}
              >
                {language.t("common.connect")}
              </ButtonV2>
            </div>
          </SettingsListV2>

          <button type="button" class="settings-v2-providers-view-all" onClick={() => connect()}>
            {language.t("dialog.provider.viewAll")}
          </button>
        </div>
      </div>
    </>
  )
}
