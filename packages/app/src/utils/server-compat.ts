import { loopPrompt } from "@apexo/sdk/v2/command-prompt"
import type { ServerApi } from "./server"
import type { ServerProtocol } from "./server-protocol"
import type { AgentPartInput, FilePartInput, ApexoClient, TextPartInput } from "@apexo/sdk/v2/client"
import type {
  SessionApi,
  SessionCommandInput,
  SessionCommandOutput,
  SessionCompactInput,
  SessionCompactOutput,
  SessionInfo,
  SessionPromptInput,
  SessionPromptOutput,
  SessionShellInput,
  SessionShellOutput,
} from "@apexo/client/promise"

type LegacyClient = ApexoClient
type LegacyFor = (directory?: string) => LegacyClient
type CompatibleSessionApi = Omit<
  SessionApi,
  "create" | "prompt" | "command" | "shell" | "compact" | "rename" | "remove"
> & {
  create: (input?: Parameters<SessionApi["create"]>[0] & { commandSandbox?: string }) => ReturnType<SessionApi["create"]>
  prompt: (input: SessionPromptInput & LegacyPrompt) => Promise<SessionPromptOutput>
  command: (input: SessionCommandInput) => Promise<SessionCommandOutput>
  shell: (input: SessionShellInput & LegacyPrompt) => Promise<SessionShellOutput>
  compact: (input: SessionCompactInput & { model?: LegacyPrompt["model"] }) => Promise<SessionCompactOutput>
  rename: (input: Parameters<SessionApi["rename"]>[0] & LegacyLocation) => ReturnType<SessionApi["rename"]>
  remove: (input: Parameters<SessionApi["remove"]>[0] & LegacyLocation) => ReturnType<SessionApi["remove"]>
}
type CompatiblePermissionApi = Omit<ServerApi["permission"], "reply"> & {
  reply: (
    input: Parameters<ServerApi["permission"]["reply"]>[0] & { location?: { directory?: string } },
  ) => ReturnType<ServerApi["permission"]["reply"]>
}
export type ExternalLoginMethod = { type: "external"; id: string; label: string; command: readonly string[] }
type ExternalConnectInput = { integrationID: string; methodID: string; location?: { directory?: string } }
type IntegrationOutput = Awaited<ReturnType<ServerApi["integration"]["get"]>>
type IntegrationInfo = NonNullable<IntegrationOutput["data"]>
type CompatibleIntegrationApi = Omit<ServerApi["integration"], "get" | "connect"> & {
  get: (value: Parameters<ServerApi["integration"]["get"]>[0]) => Promise<
    Omit<IntegrationOutput, "data"> & {
      data:
        | (Omit<IntegrationInfo, "methods"> & {
            methods: readonly (IntegrationInfo["methods"][number] | ExternalLoginMethod)[]
          })
        | null
    }
  >
  connect: ServerApi["integration"]["connect"] & {
    external: (value: ExternalConnectInput) => Promise<{ data: boolean }>
  }
}
export type CompatibleApi = Omit<ServerApi, "session" | "permission" | "skill" | "integration"> & {
  readonly integration: CompatibleIntegrationApi
  readonly session: CompatibleSessionApi
  readonly permission: CompatiblePermissionApi
  readonly skill: ServerApi["skill"] & { reload: () => Promise<void> }
}
type LegacyPrompt = {
  agent?: string
  model?: { providerID: string; modelID: string }
  variant?: string
  contextWindow?: number
  legacyParts?: (TextPartInput | FilePartInput | AgentPartInput)[]
}
type LegacyLocation = { directory?: string }
type CompatibleInput = {
  protocol: Promise<ServerProtocol>
  current: ServerApi
  legacy: LegacyFor
  directory?: string
}

const nativeSessions = new Set<string>()

const sharedSessionEvents = new Set([
  "session.next.moved",
  "session.next.revert.staged",
  "session.next.revert.cleared",
  "session.next.revert.committed",
  "session.next.agent.switched",
  "session.next.model.switched",
])

export function isNativeSessionEvent(type: string) {
  if (type.startsWith("permission.v2.") || type.startsWith("question.v2.")) return true
  return type.startsWith("session.next.") && !sharedSessionEvents.has(type)
}

export async function restoreNativeSession(_client: ApexoClient, sessionID: string) {
  markNativeSession(sessionID)
  return true
}

export function markNativeSession(sessionID: string) {
  nativeSessions.add(sessionID)
}

export function isNativeSession(_sessionID: string) {
  return true
}

export function createCompatibleApi(input: CompatibleInput): CompatibleApi {
  const sdk = (directory?: string) => input.legacy(directory ?? input.directory)
  const current: CompatibleApi = {
    ...input.current,
    integration: {
      ...input.current.integration,
      connect: {
        ...input.current.integration.connect,
        async external(value: ExternalConnectInput) {
          const result = await sdk(value.location?.directory).v2.integration.connect.external(
            { ...value, location: value.location ?? { directory: input.directory } },
            { throwOnError: true },
          )
          return { data: result.data?.data ?? false }
        },
      },
    },
    session: {
      ...input.current.session,
      async create(value?: Parameters<CompatibleSessionApi["create"]>[0]) {
        if (value?.commandSandbox && value.commandSandbox !== "off") {
          const result = await sdk(value.location?.directory).v2.session.create(
            {
              id: value.id ?? undefined,
              agent: value.agent ?? undefined,
              model: value.model ?? undefined,
              location: value.location ?? undefined,
              commandSandbox: value.commandSandbox,
            },
            { throwOnError: true },
          )
          const info = result.data.data as unknown as SessionInfo
          markNativeSession(info.id)
          return info
        }
        const result = await input.current.session.create(value)
        markNativeSession(result.id)
        return result
      },
      async rename(value: Parameters<ServerApi["session"]["rename"]>[0] & LegacyLocation) {
        await sdk(value.directory).v2.session.update(
          { sessionID: value.sessionID, title: value.title },
          { throwOnError: true },
        )
      },
      async fork(value: Parameters<ServerApi["session"]["fork"]>[0]) {
        const result = await sdk().v2.session.fork(value, { throwOnError: true })
        const info = result.data.data as unknown as SessionInfo
        markNativeSession(info.id)
        return info
      },
      async shell(value: SessionShellInput & LegacyPrompt) {
        await sdk().v2.session.shell(
          { sessionID: value.sessionID, command: value.command },
          { throwOnError: true },
        )
      },
      async compact(value: SessionCompactInput & { model?: LegacyPrompt["model"] }) {
        await sdk().v2.session.compact({ sessionID: value.sessionID }, { throwOnError: true })
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "compaction",
        }
      },
      async command(value: SessionCommandInput): Promise<SessionCommandOutput> {
        const draft = {
          sessionID: value.sessionID,
          id: value.id,
          files: value.files,
          agent: value.agent ?? undefined,
          model: value.model ? { modelID: value.model.id, providerID: value.model.providerID } : undefined,
          variant: value.model?.variant ?? undefined,
        }
        if (value.command === "loop") {
          const text = await loopPrompt(sdk(), {
            arguments: value.arguments ?? "",
            directory: input.directory,
          })
          return current.session.prompt({ ...draft, text })
        }
        const commands = await sdk()
          .v2.command.list({ location: { directory: input.directory } }, { throwOnError: true })
          .then((res) => res.data?.data ?? [])
          .catch(() => [])
        const matched = commands.find((item) => item.name === value.command)
        const args = value.arguments?.trim() ?? ""
        const text = matched?.template
          ? matched.template.includes("$ARGUMENTS")
            ? matched.template.replaceAll("$ARGUMENTS", args)
            : args
              ? `${matched.template}\n\n${args}`
              : matched.template
          : args
            ? `/${value.command} ${args}`
            : `/${value.command}`
        return current.session.prompt({ ...draft, text })
      },
      async prompt(value: SessionPromptInput & LegacyPrompt): Promise<SessionPromptOutput> {
        markNativeSession(value.sessionID)
        const match = /^\/loop(?:[ \t]+|\r?\n|$)([\s\S]*)/u.exec(value.text ?? "")
        const text = match
          ? await loopPrompt(sdk(), { arguments: match[1], directory: input.directory })
          : value.text
        const sessions = sdk().v2.session
        if (value.model || value.agent) {
          const { data } = await sessions.get({ sessionID: value.sessionID }, { throwOnError: true })
          if (value.agent && value.agent !== data.data.agent)
            await sessions.switchAgent({ sessionID: value.sessionID, agent: value.agent }, { throwOnError: true })
          const currentModel = data.data.model
          if (
            value.model &&
            (value.model.modelID !== currentModel?.id ||
              value.model.providerID !== currentModel.providerID ||
              value.variant !== (currentModel.variant ?? undefined))
          ) {
            await sessions.switchModel(
              {
                sessionID: value.sessionID,
                model: { id: value.model.modelID, providerID: value.model.providerID, variant: value.variant },
              },
              { throwOnError: true },
            )
          }
        }
        const result = await sessions.prompt(
          {
            sessionID: value.sessionID,
            id: value.id ?? undefined,
            prompt: {
              text,
              files: value.files?.map((file) => ({
                uri: file.uri,
                name: file.name,
                description: file.description,
                source: file.mention,
              })),
              agents: value.agents?.map((agent) => ({ name: agent.name, source: agent.mention })),
            },
            delivery: value.delivery ?? undefined,
            resume: value.resume ?? undefined,
          },
          { throwOnError: true },
        )
        const admitted = result.data.data
        return {
          admittedSeq: admitted.admittedSeq,
          id: admitted.id,
          sessionID: admitted.sessionID,
          timeCreated: admitted.timeCreated,
          delivery: admitted.delivery,
          type: "user",
          data: { text: admitted.prompt.text },
        }
      },
    },
    skill: {
      ...input.current.skill,
      async reload() {
        await sdk().v2.skill.reload({ location: { directory: input.directory } })
      },
    },
    permission: {
      ...input.current.permission,
      // A scope-picker selection travels as `save`, which only the regenerated SDK sends.
      async reply(value: Parameters<CompatiblePermissionApi["reply"]>[0]) {
        const always = (value as { always?: readonly string[] }).always
        if (!always) return input.current.permission.reply(value)
        await sdk(value.location?.directory).v2.session.permission.reply(
          { sessionID: value.sessionID, requestID: value.requestID, reply: value.reply, save: [...always] },
          { throwOnError: true },
        )
        return undefined as unknown as Awaited<ReturnType<ServerApi["permission"]["reply"]>>
      },
    },
  }
  return current
}
