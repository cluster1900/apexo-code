import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useRenderer } from "@opentui/solid"
import { useSync } from "../context/sync"
import { map, pipe, sortBy } from "remeda"
import { DialogSelect } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useSDK } from "../context/sdk"
import { DialogPrompt } from "../ui/dialog-prompt"
import { Link } from "../ui/link"
import { useTheme } from "../context/theme"
import { TextAttributes } from "@opentui/core"
import type { IntegrationAttempt, IntegrationMethod, ProviderAuthMethod } from "@apexo/sdk/v2"
import { DialogModel } from "./dialog-model"
import { useToast } from "../ui/toast"
import { useConnected } from "./use-connected"
import { useBindings } from "../keymap"
import { useClipboard } from "../context/clipboard"

const PROVIDER_PRIORITY: Record<string, number> = {
  xai: 0,
  openai: 1,
  anthropic: 2,
  google: 3,
}

const CUSTOM_PROVIDER_OPTION_VALUE = "__apexo_custom_provider__"
const CUSTOM_PROVIDER_ID = /^[a-z0-9][a-z0-9-_]*$/

type ProviderOptionBase = {
  title: string
  value: string
  description?: string
  category: string
}

type ProviderOption =
  | (ProviderOptionBase & {
      type: "provider"
      providerID: string
    })
  | (ProviderOptionBase & {
      type: "custom"
    })

export function providerOptions(list: { id: string; name: string }[]): ProviderOption[] {
  return [
    ...pipe(
      list,
      sortBy(
        (x) => PROVIDER_PRIORITY[x.id] ?? 99,
        (x) => x.name.toLowerCase(),
        (x) => x.id,
      ),
      map((provider) => ({
        type: "provider" as const,
        title: provider.name,
        value: provider.id,
        providerID: provider.id,
        description: {
          xai: "(SuperGrok / X Premium or API key)",
          openai: "(API key)",
          anthropic: "(API key)",
          google: "(API key)",
        }[provider.id],
        category: provider.id in PROVIDER_PRIORITY ? "Popular" : "Providers",
      })),
    ),
    {
      type: "custom",
      title: "Other",
      value: CUSTOM_PROVIDER_OPTION_VALUE,
      description: "Custom provider",
      category: "Providers",
    },
  ]
}

export function normalizeCustomProviderID(value: string) {
  const providerID = value.trim().replace(/^@ai-sdk\//, "")
  if (!CUSTOM_PROVIDER_ID.test(providerID)) return
  return providerID
}

export function createDialogProviderOptions() {
  const renderer = useRenderer()
  const sync = useSync()
  const dialog = useDialog()
  const sdk = useSDK()
  const toast = useToast()
  const { theme } = useTheme()
  const onboarded = useConnected()

  async function promptCustomProviderID(): Promise<string | undefined> {
    const value = await DialogPrompt.show(dialog, "Other", {
      placeholder: "Provider id",
      description: () => (
        <text fg={theme.textMuted}>This only stores a credential. Configure the provider in apexo.json to use it.</text>
      ),
    })
    if (value === null) return

    const providerID = normalizeCustomProviderID(value)
    if (providerID) return providerID

    toast.show({
      variant: "error",
      message:
        "Provider ids must start with a lowercase letter or number and only use lowercase letters, numbers, hyphens, and underscores",
    })
    return promptCustomProviderID()
  }

  const options = createMemo(() => {
    return pipe(
      providerOptions(sync.data.provider_next.all),
      map((provider) => {
        if (provider.type === "custom") {
          return {
            title: provider.title,
            value: provider.value,
            description: provider.description,
            category: provider.category,
            async onSelect() {
              const providerID = await promptCustomProviderID()
              if (!providerID) return
              return dialog.replace(() => <ApiMethod providerID={providerID} title="API key" custom />)
            },
          }
        }

        const providerID = provider.providerID
        const connected = sync.data.provider_next.connected.includes(providerID)

        return {
          title: provider.title,
          value: provider.value,
          description: provider.description,
          category: provider.category,
          gutter: connected && onboarded() ? () => <text fg={theme.success}>✓</text> : undefined,
          async onSelect() {
            const location = sdk.directory ? { directory: sdk.directory } : undefined
            const integration = await sdk.client.v2.integration
              .get({ integrationID: providerID, location })
              .then((res) => res.data?.data)
              .catch(() => undefined)
            const methods = (integration?.methods ?? []).filter(
              (m): m is Exclude<IntegrationMethod, { type: "env" }> => m.type !== "env",
            )
            const resolvedMethods: Exclude<IntegrationMethod, { type: "env" }>[] =
              methods.length > 0 ? methods : [{ type: "key", label: "API key" }]
            let index: number | null = 0
            if (resolvedMethods.length > 1) {
              index = await new Promise<number | null>((resolve) => {
                dialog.replace(
                  () => (
                    <DialogSelect
                      title="Select auth method"
                      options={resolvedMethods.map((x, idx) => ({
                        title: x.type === "key" ? (x.label ?? "API key") : x.label,
                        value: idx,
                      }))}
                      onSelect={(option) => resolve(option.value)}
                    />
                  ),
                  () => resolve(null),
                )
              })
            }
            if (index == null) return
            const method = resolvedMethods[index]
            if (method.type === "external") {
              const connect = (signal?: AbortSignal) =>
                sdk.client.v2.integration.connect
                  .external({ integrationID: providerID, methodID: method.id, location }, { throwOnError: true, signal })
                  .then((result) => result.data?.data ?? false)
              const login = async () => {
                if (!sdk.local) return connect()
                const { externalLogin } = await import("../external-login")
                return externalLogin({ command: [...method.command], renderer, cwd: sdk.directory, connect })
              }
              const result = await login().catch(toast.error)
              if (result === undefined) return
              if (!result && sdk.local) return
              if (!result) {
                const answer = await DialogPrompt.show(dialog, method.label, {
                  placeholder: "Press Enter after signing in",
                  description: () => (
                    <text fg={theme.textMuted}>
                      Run {method.command.join(" ") || "agy"} in a terminal on the Apexo server, complete sign-in, then
                      return here.
                    </text>
                  ),
                })
                if (answer === null) return
                const retry = await connect().catch(toast.error)
                if (retry === undefined) return
                if (!retry) {
                  toast.show({
                    variant: "error",
                    message: "Native login is not available. Complete sign-in with agy and reconnect.",
                  })
                  return
                }
              }
              await sdk.client.v2.location.dispose({ location }).catch(() => undefined)
              await sync.bootstrap()
              dialog.replace(() => <DialogModel providerID={providerID} />)
              return
            }
            if (method.type === "oauth") {
              let inputs: Record<string, string> = {}
              if (method.prompts?.length) {
                const value = await PromptsMethod({
                  dialog,
                  prompts: method.prompts as NonNullable<ProviderAuthMethod["prompts"]>,
                })
                if (!value) return
                inputs = value
              }

              const result = await sdk.client.v2.integration.connect.oauth({
                integrationID: providerID,
                methodID: method.id,
                inputs,
                location,
              })
              if (result.error || !result.data?.data) {
                toast.show({
                  variant: "error",
                  message: JSON.stringify(result.error ?? "Failed to start OAuth connection"),
                })
                dialog.clear()
                return
              }
              const attempt = result.data.data
              if (attempt.mode === "code") {
                dialog.replace(() => <CodeMethod providerID={providerID} title={method.label} attempt={attempt} />)
                return
              }
              dialog.replace(() => <AutoMethod providerID={providerID} title={method.label} attempt={attempt} />)
              return
            }
            if (method.type === "key") {
              return dialog.replace(() => (
                <ApiMethod providerID={providerID} title={method.label ?? "API key"} />
              ))
            }
          },
        }
      }),
    )
  })
  return options
}

export function DialogProvider() {
  const options = createDialogProviderOptions()
  return <DialogSelect title="Connect a provider" options={options()} />
}

interface AutoMethodProps {
  providerID: string
  title: string
  attempt: IntegrationAttempt
}
function AutoMethod(props: AutoMethodProps) {
  const { theme } = useTheme()
  const sdk = useSDK()
  const dialog = useDialog()
  const sync = useSync()
  const toast = useToast()
  const clipboard = useClipboard()

  useBindings(() => ({
    bindings: [
      {
        key: "c",
        desc: "Copy provider code",
        group: "Dialog",
        cmd: () => {
          const code =
            props.attempt.instructions.match(/[A-Z0-9]{4}-[A-Z0-9]{4,5}/)?.[0] ?? props.attempt.url
          clipboard
            .write?.(code)
            .then(() => toast.show({ message: "Copied to clipboard", variant: "info" }))
            .catch(toast.error)
        },
      },
    ],
  }))

  let cancelled = false
  onCleanup(() => {
    cancelled = true
    const location = sdk.directory ? { directory: sdk.directory } : undefined
    void sdk.client.v2.integration.attempt.cancel({ attemptID: props.attempt.attemptID, location }).catch(() => undefined)
  })

  onMount(async () => {
    const location = sdk.directory ? { directory: sdk.directory } : undefined
    while (!cancelled) {
      const result = await sdk.client.v2.integration.attempt.status({
        attemptID: props.attempt.attemptID,
        location,
      })
      if (cancelled) return
      const status = result.data?.data
      if (result.error || !status) {
        toast.show({
          variant: "error",
          message: "OAuth authorization failed. Try /connect again.",
        })
        dialog.clear()
        return
      }
      if (status.status === "complete") {
        await sdk.client.v2.location.dispose({ location }).catch(() => undefined)
        await sync.bootstrap()
        dialog.replace(() => <DialogModel providerID={props.providerID} />)
        return
      }
      if (status.status === "failed" || status.status === "expired") {
        toast.show({
          variant: "error",
          message:
            status.status === "failed"
              ? status.message || "OAuth authorization failed. Try /connect again."
              : "OAuth authorization expired. Try /connect again.",
        })
        dialog.clear()
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  })

  return (
    <box paddingLeft={2} paddingRight={2} gap={1} paddingBottom={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text attributes={TextAttributes.BOLD} fg={theme.text}>
          {props.title}
        </text>
        <text fg={theme.textMuted} onMouseUp={() => dialog.clear()}>
          esc
        </text>
      </box>
      <box gap={1}>
        <Link href={props.attempt.url} fg={theme.primary} />
        <text fg={theme.textMuted}>{props.attempt.instructions}</text>
      </box>
      <text fg={theme.textMuted}>Waiting for authorization…</text>
      <text fg={theme.text}>
        c <span style={{ fg: theme.textMuted }}>copy</span>
      </text>
    </box>
  )
}

interface CodeMethodProps {
  title: string
  providerID: string
  attempt: IntegrationAttempt
}
function CodeMethod(props: CodeMethodProps) {
  const { theme } = useTheme()
  const sdk = useSDK()
  const sync = useSync()
  const dialog = useDialog()
  const [error, setError] = createSignal(false)

  return (
    <DialogPrompt
      title={props.title}
      placeholder="Authorization code"
      onConfirm={async (value) => {
        const location = sdk.directory ? { directory: sdk.directory } : undefined
        const { error } = await sdk.client.v2.integration.attempt.complete({
          attemptID: props.attempt.attemptID,
          code: value,
          location,
        })
        if (!error) {
          await sdk.client.v2.location.dispose({ location }).catch(() => undefined)
          await sync.bootstrap()
          dialog.replace(() => <DialogModel providerID={props.providerID} />)
          return
        }
        setError(true)
      }}
      description={() => (
        <box gap={1}>
          <text fg={theme.textMuted}>{props.attempt.instructions}</text>
          <Link href={props.attempt.url} fg={theme.primary} />
          <Show when={error()}>
            <text fg={theme.error}>Invalid code</text>
          </Show>
        </box>
      )}
    />
  )
}

interface ApiMethodProps {
  providerID: string
  title: string
  custom?: boolean
}
function ApiMethod(props: ApiMethodProps) {
  const dialog = useDialog()
  const sdk = useSDK()
  const sync = useSync()
  const toast = useToast()

  return (
    <DialogPrompt
      title={props.title}
      placeholder="API key"
      onConfirm={async (value) => {
        if (!value) return
        const location = sdk.directory ? { directory: sdk.directory } : undefined
        await sdk.client.v2.integration.connect.key({
          integrationID: props.providerID,
          key: value,
          location,
        })
        await sdk.client.v2.location.dispose({ location }).catch(() => undefined)
        await sync.bootstrap()
        if (props.custom && !sync.data.provider_next.all.some((provider) => provider.id === props.providerID)) {
          toast.show({
            variant: "info",
            message: `Saved credential for ${props.providerID}. Configure it in apexo.json to use it.`,
          })
          dialog.clear()
          return
        }
        dialog.replace(() => <DialogModel providerID={props.providerID} />)
      }}
    />
  )
}

interface PromptsMethodProps {
  dialog: ReturnType<typeof useDialog>
  prompts: NonNullable<ProviderAuthMethod["prompts"]>[number][]
}
async function PromptsMethod(props: PromptsMethodProps) {
  const inputs: Record<string, string> = {}
  for (const prompt of props.prompts) {
    if (prompt.when) {
      const value = inputs[prompt.when.key]
      if (value === undefined) continue
      const matches = prompt.when.op === "eq" ? value === prompt.when.value : value !== prompt.when.value
      if (!matches) continue
    }

    if (prompt.type === "select") {
      const value = await new Promise<string | null>((resolve) => {
        props.dialog.replace(
          () => (
            <DialogSelect
              title={prompt.message}
              options={prompt.options.map((x) => ({
                title: x.label,
                value: x.value,
                description: x.hint,
              }))}
              onSelect={(option) => resolve(option.value)}
            />
          ),
          () => resolve(null),
        )
      })
      if (value === null) return null
      inputs[prompt.key] = value
      continue
    }

    const value = await new Promise<string | null>((resolve) => {
      props.dialog.replace(
        () => (
          <DialogPrompt title={prompt.message} placeholder={prompt.placeholder} onConfirm={(value) => resolve(value)} />
        ),
        () => resolve(null),
      )
    })
    if (value === null) return null
    inputs[prompt.key] = value
  }
  return inputs
}
