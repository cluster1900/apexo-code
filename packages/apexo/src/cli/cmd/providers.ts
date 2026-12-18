import type { Argv } from "yargs"
import { cmd } from "./cmd"
import { CliError, effectCmd, fail } from "../effect-cmd"
import { UI } from "../ui"
import * as Prompt from "../effect/prompt"
import { ModelsDev } from "@apexo/core/models-dev"
import { Credential } from "@apexo/core/credential"
import { Integration } from "@apexo/core/integration"
import { Global } from "@apexo/core/global"
import type { Hooks } from "@apexo/plugin"
import { Process } from "@/util/process"
import { errorMessage } from "@/util/error"
import { text } from "node:stream/consumers"
import path from "path"
import os from "os"
import { Effect, Option } from "effect"

const promptValue = <Value>(value: Option.Option<Value>) => {
  if (Option.isNone(value)) return Effect.die(new UI.CancelledError())
  return Effect.succeed(value.value)
}

const cliTry = <Value>(message: string, fn: () => PromiseLike<Value>) =>
  Effect.tryPromise({
    try: fn,
    catch: (error) => new CliError({ message: message + errorMessage(error) }),
  })

function validateApiKeyFormat(providerID: string, raw: string | undefined) {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed) return "Required"
  if (trimmed.length < 16 || /\s/.test(trimmed)) return "Invalid API key format"
  if (
    /(.)\1{7,}/i.test(trimmed) ||
    /(invalid|placeholder|example|dummy|fake|testkey|01234567|12345678|abcdefgh)/i.test(trimmed)
  ) {
    return "Invalid API key format (placeholder or test key rejected)"
  }
  if (providerID === "anthropic" && (!trimmed.startsWith("sk-ant-") || trimmed.length < 24)) {
    return "Invalid Anthropic API key format"
  }
  if (providerID === "openai" && (!trimmed.startsWith("sk-") || trimmed.length < 24)) {
    return "Invalid OpenAI API key format"
  }
  return undefined
}

export async function verifyProviderApiKey(
  providerID: string,
  rawKey: string,
  options?: { baseURL?: string },
): Promise<string | undefined> {
  const formatErr = validateApiKeyFormat(providerID, rawKey)
  if (formatErr) return formatErr
  const key = rawKey.trim()
  const endpoints: Record<string, { url: string; headers: Record<string, string> }> = {
    anthropic: {
      url: "https://api.anthropic.com/v1/models",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    },
    openai: {
      url: "https://api.openai.com/v1/models",
      headers: { Authorization: `Bearer ${key}` },
    },
    xai: {
      url: "https://api.x.ai/v1/models",
      headers: { Authorization: `Bearer ${key}` },
    },
    google: {
      url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
      headers: {},
    },
    openrouter: {
      url: "https://openrouter.ai/api/v1/auth/key",
      headers: { Authorization: `Bearer ${key}` },
    },
    deepseek: {
      url: "https://api.deepseek.com/models",
      headers: { Authorization: `Bearer ${key}` },
    },
    groq: {
      url: "https://api.groq.com/openai/v1/models",
      headers: { Authorization: `Bearer ${key}` },
    },
    mistral: {
      url: "https://api.mistral.ai/v1/models",
      headers: { Authorization: `Bearer ${key}` },
    },
  }
  const target = options?.baseURL
    ? {
        url: `${options.baseURL.replace(/\/+$/, "")}/models`,
        headers: { Authorization: `Bearer ${key}` },
      }
    : endpoints[providerID]
  if (!target) return undefined
  const res = await fetch(target.url, {
    method: "GET",
    headers: target.headers,
    signal: AbortSignal.timeout(6000),
  }).catch(() => undefined)
  if (!res) return `Could not verify API key against ${providerID} endpoint`
  if (res.status === 401 || res.status === 403 || (providerID === "google" && res.status === 400)) {
    return `API key rejected by ${providerID} (HTTP ${res.status})`
  }
  if (!res.ok) {
    return `API key verification failed for ${providerID} (HTTP ${res.status})`
  }
  return undefined
}

export function resolvePluginProviders(input: {
  hooks: Hooks[]
  existingProviders: Record<string, unknown>
  disabled: Set<string>
  enabled?: Set<string>
  providerNames: Record<string, string | undefined>
}): Array<{ id: string; name: string }> {
  const seen = new Set<string>()
  const result: Array<{ id: string; name: string }> = []

  for (const hook of input.hooks) {
    if (!hook.auth) continue
    const id = hook.auth.provider
    if (seen.has(id)) continue
    seen.add(id)
    if (Object.hasOwn(input.existingProviders, id)) continue
    if (input.disabled.has(id)) continue
    if (input.enabled && !input.enabled.has(id)) continue
    result.push({
      id,
      name: input.providerNames[id] ?? id,
    })
  }

  return result
}

export const ProvidersCommand = cmd({
  command: "providers",
  aliases: ["auth"],
  describe: "manage AI providers and credentials",
  builder: (yargs) =>
    yargs.command(ProvidersListCommand).command(ProvidersLoginCommand).command(ProvidersLogoutCommand).demandCommand(),
  async handler() {},
})

export const ProvidersListCommand = effectCmd({
  command: "list",
  aliases: ["ls"],
  describe: "list providers and credentials",
  instance: false,
  handler: Effect.fn("Cli.providers.list")(function* () {
    const credentials = yield* Credential.Service
    const modelsDev = yield* ModelsDev.Service

    UI.empty()
    const authPath = path.join(Global.Path.data, "auth.json")
    const homedir = os.homedir()
    const displayPath = authPath.startsWith(homedir) ? authPath.replace(homedir, "~") : authPath
    yield* Prompt.intro(`Credentials ${UI.Style.TEXT_DIM}${displayPath}`)
    const results = yield* credentials.all()
    const database = yield* modelsDev.get()

    for (const item of results) {
      const name = database[item.integrationID]?.name || item.integrationID
      yield* Prompt.log.info(`${name} ${UI.Style.TEXT_DIM}${item.value.type}`)
    }

    yield* Prompt.outro(`${results.length} credentials`)

    const activeEnvVars: Array<{ provider: string; envVar: string }> = []
    for (const [providerID, provider] of Object.entries(database)) {
      for (const envVar of provider.env) {
        if (process.env[envVar]) {
          activeEnvVars.push({
            provider: provider.name || providerID,
            envVar,
          })
        }
      }
    }

    if (activeEnvVars.length > 0) {
      UI.empty()
      yield* Prompt.intro("Environment")
      for (const { provider, envVar } of activeEnvVars) {
        yield* Prompt.log.info(`${provider} ${UI.Style.TEXT_DIM}${envVar}`)
      }
      yield* Prompt.outro(`${activeEnvVars.length} environment variable` + (activeEnvVars.length === 1 ? "" : "s"))
    }
  }),
})

export const ProvidersLoginCommand = effectCmd({
  command: "login [url]",
  describe: "log in to a provider",
  instance: (args) => !args.url,
  builder: (yargs: Argv) =>
    yargs
      .positional("url", {
        describe: "apexo auth provider",
        type: "string",
      })
      .option("provider", {
        alias: ["p"],
        describe: "provider id or name to log in to (skips provider selection)",
        type: "string",
      })
      .option("method", {
        alias: ["m"],
        describe: "login method label (skips method selection)",
        type: "string",
      }),
  handler: Effect.fn("Cli.providers.login")(function* (args) {
    const credentials = yield* Credential.Service

    UI.empty()
    yield* Prompt.intro("Add credential")
    if (args.url) {
      const url = args.url.replace(/\/+$/, "")
      const wellknown = (yield* cliTry(`Failed to load auth provider metadata from ${url}: `, () =>
        fetch(`${url}/.well-known/apexo`).then((x) => x.json()),
      )) as {
        auth: { command: string[]; env: string }
      }
      yield* Prompt.log.info(`Running \`${wellknown.auth.command.join(" ")}\``)
      const abort = new AbortController()
      const proc = Process.spawn(wellknown.auth.command, { stdout: "pipe", stderr: "inherit", abort: abort.signal })
      if (!proc.stdout) {
        yield* Prompt.log.error("Failed")
        yield* Prompt.outro("Done")
        return
      }
      const [exit, token] = yield* cliTry("Failed to run auth provider command: ", () =>
        Promise.all([proc.exited, text(proc.stdout!)]),
      ).pipe(Effect.ensuring(Effect.sync(() => abort.abort())))
      if (exit !== 0) {
        yield* Prompt.log.error("Failed")
        yield* Prompt.outro("Done")
        return
      }
      yield* credentials.create({
        integrationID: Integration.ID.make(url),
        value: { type: "key", key: token.trim() },
      })
      yield* Prompt.log.success("Logged into " + url)
      yield* Prompt.outro("Done")
      return
    }

    const integrationsSvc = yield* Integration.Service
    const modelsDev = yield* ModelsDev.Service
    yield* Effect.ignore(modelsDev.refresh(true))

    const allIntegrations = yield* integrationsSvc.list()
    const priority: Record<string, number> = {
      xai: 0,
      openai: 1,
      anthropic: 2,
      google: 3,
    }
    const sorted = [...allIntegrations].sort((a, b) => {
      const pa = priority[a.id] ?? 99
      const pb = priority[b.id] ?? 99
      if (pa !== pb) return pa - pb
      return (a.name ?? a.id).localeCompare(b.name ?? b.id)
    })
    const options = sorted.map((item) => ({
      label: item.name ?? item.id,
      value: String(item.id),
      hint: item.id === "xai" ? "SuperGrok / X Premium or API key" : undefined,
    }))

    let provider: string
    if (args.provider) {
      const input = args.provider
      const match =
        options.find((x) => x.value === input) ??
        options.find((x) => x.label.toLowerCase() === input.toLowerCase())
      if (!match) return yield* fail(`Unknown provider "${input}"`)
      provider = match.value
    } else {
      provider = yield* promptValue(
        yield* Prompt.autocomplete({
          message: "Select provider",
          maxItems: 8,
          options: [...options, { value: "other", label: "Other" }],
        }),
      )
    }

    if (provider === "other") {
      provider = (yield* promptValue(
        yield* Prompt.text({
          message: "Enter provider id",
          validate: (x) => (x && x.match(/^[0-9a-z-]+$/) ? undefined : "a-z, 0-9 and hyphens only"),
        }),
      )).replace(/^@ai-sdk\//, "")
      yield* Prompt.log.warn(
        `This only stores a credential for ${provider} - you will need to configure it in apexo.json.`,
      )
    }

    const integration = allIntegrations.find((item) => item.id === provider)
    const selectableMethods = (integration?.methods ?? []).filter((m) => m.type !== "env")

    if (integration && selectableMethods.length > 0) {
      const method = yield* Effect.gen(function* () {
        if (!args.method) {
          if (selectableMethods.length === 1) return selectableMethods[0]!
          const chosen = yield* promptValue(
            yield* Prompt.select({
              message: "Login method",
              options: selectableMethods.map((m, index) => ({ label: m.label ?? "API key", value: index })),
            }),
          )
          return selectableMethods[chosen]!
        }
        const match = selectableMethods.find(
          (m) => (m.label ?? "API key").toLowerCase() === args.method!.toLowerCase(),
        )
        if (!match) {
          return yield* fail(
            `Unknown method "${args.method}" for ${provider}. Available: ${selectableMethods.map((m) => m.label ?? "API key").join(", ")}`,
          )
        }
        return match
      })

      if (method.type === "oauth") {
        const inputs: Record<string, string> = {}
        for (const prompt of method.prompts ?? []) {
          if (prompt.when) {
            const val = inputs[prompt.when.key]
            if (val === undefined) continue
            const matches = prompt.when.op === "eq" ? val === prompt.when.value : val !== prompt.when.value
            if (!matches) continue
          }
          if (prompt.type === "select") {
            const val = yield* Prompt.select({ message: prompt.message, options: [...prompt.options] })
            inputs[prompt.key] = yield* promptValue(val)
            continue
          }
          const val = yield* Prompt.text({ message: prompt.message, placeholder: prompt.placeholder })
          inputs[prompt.key] = yield* promptValue(val)
        }

        const attempt = yield* integrationsSvc.connection
          .oauth({ integrationID: integration.id, methodID: method.id, inputs })
          .pipe(Effect.mapError((error) => new CliError({ message: `Failed to authorize: ${errorMessage(error)}` })))

        if (attempt.url) yield* Prompt.log.info("Go to: " + attempt.url)
        if (attempt.instructions) yield* Prompt.log.info(attempt.instructions)

        if (attempt.mode === "code") {
          const code = yield* promptValue(
            yield* Prompt.text({
              message: "Paste the authorization code here: ",
              validate: (x) => (x && x.length > 0 ? undefined : "Required"),
            }),
          )
          yield* integrationsSvc.attempt
            .complete({ attemptID: attempt.attemptID, code })
            .pipe(Effect.mapError((error) => new CliError({ message: `Failed to authorize: ${errorMessage(error)}` })))
          yield* Prompt.log.success("Login successful")
          yield* Prompt.outro("Done")
          return
        }

        const spinner = Prompt.spinner()
        yield* spinner.start("Waiting for authorization...")
        yield* integrationsSvc.attempt.complete({ attemptID: attempt.attemptID }).pipe(
          Effect.tap(() => spinner.stop("Login successful")),
          Effect.catch((error) =>
            spinner
              .stop("Failed to authorize", 1)
              .pipe(Effect.andThen(fail(`Failed to authorize: ${errorMessage(error)}`))),
          ),
        )
        yield* Prompt.outro("Done")
        return
      }

      if (method.type === "external") {
        const connected = yield* integrationsSvc.connection
          .external({ integrationID: integration.id, methodID: method.id })
          .pipe(Effect.mapError((error) => new CliError({ message: `Failed to connect: ${errorMessage(error)}` })))
        if (!connected) return yield* fail(`External credentials not found for ${provider}`)
        yield* Prompt.log.success("Login successful")
        yield* Prompt.outro("Done")
        return
      }
    }

    const key = yield* Prompt.password({
      message: "Enter your API key",
      validate: (x) => validateApiKeyFormat(provider, x),
    })
    const apiKey = yield* promptValue(key)
    const verifyErr = yield* Effect.promise(() => verifyProviderApiKey(provider, apiKey))
    if (verifyErr) {
      return yield* fail(verifyErr)
    }
    yield* integrationsSvc.connection
      .key({ integrationID: Integration.ID.make(provider), key: apiKey, allowCustom: true })
      .pipe(Effect.mapError((error) => new CliError({ message: `Failed to store credential: ${errorMessage(error)}` })))

    yield* Prompt.outro("Done")
  }),
})

export const ProvidersLogoutCommand = effectCmd({
  command: "logout [provider]",
  describe: "log out from a configured provider",
  builder: (yargs) =>
    yargs.positional("provider", {
      describe: "provider id or name to log out from",
      type: "string",
    }),
  instance: false,
  handler: Effect.fn("Cli.providers.logout")(function* (args) {
    const credentialsSvc = yield* Credential.Service
    const modelsDev = yield* ModelsDev.Service

    UI.empty()
    const all = yield* credentialsSvc.all()
    yield* Prompt.intro("Remove credential")
    if (all.length === 0) {
      yield* Prompt.log.error("No credentials found")
      return
    }
    const database = yield* modelsDev.get()
    const options = all.map((item) => ({
      label: (database[item.integrationID]?.name || item.integrationID) + UI.Style.TEXT_DIM + " (" + item.value.type + ")",
      value: item.id,
      integrationID: String(item.integrationID),
    }))
    const selectedID = args.provider
      ? options.find(
          (option) =>
            option.integrationID === args.provider ||
            database[option.integrationID]?.name?.toLowerCase() === args.provider?.toLowerCase(),
        )?.value
      : yield* promptValue(
          yield* Prompt.autocomplete({
            message: "Select provider",
            maxItems: 8,
            options: options.map(({ label, value }) => ({ label, value })),
          }),
        )
    if (!selectedID) return yield* fail(`Unknown configured provider "${args.provider}"`)
    yield* credentialsSvc.remove(selectedID)
    yield* Prompt.outro("Logout successful")
  }),
})
