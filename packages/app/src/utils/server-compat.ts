import { loopPrompt } from "@apexo/sdk/v2/command-prompt"
import type { ServerApi } from "./server"
import type { ServerProtocol } from "./server-protocol"
import type { AgentPartInput, FilePartInput, ApexoClient, Session, TextPartInput } from "@apexo/sdk/v2/client"
import type {
  Project,
  ProjectCurrent,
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
  "create" | "prompt" | "command" | "shell" | "compact" | "rename" | "archive" | "remove"
> & {
  create: (input?: Parameters<SessionApi["create"]>[0] & { commandSandbox?: string }) => ReturnType<SessionApi["create"]>
  prompt: (input: SessionPromptInput & LegacyPrompt) => Promise<SessionPromptOutput>
  command: (input: SessionCommandInput) => Promise<SessionCommandOutput>
  shell: (input: SessionShellInput & LegacyPrompt) => Promise<SessionShellOutput>
  compact: (input: SessionCompactInput & { model?: LegacyPrompt["model"] }) => Promise<SessionCompactOutput>
  rename: (input: Parameters<SessionApi["rename"]>[0] & LegacyLocation) => ReturnType<SessionApi["rename"]>
  // archive: (input: Parameters<SessionApi["archive"]>[0] & LegacyLocation) => ReturnType<SessionApi["archive"]>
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

function mime(uri: string) {
  const match = /^data:([^;,]+)/.exec(uri)
  return match?.[1] ?? "application/octet-stream"
}

function sessionInfo(session: Session): SessionInfo {
  return {
    id: session.id,
    parentID: session.parentID,
    projectID: session.projectID,
    agent: session.agent,
    model: session.model && {
      id: session.model.id,
      providerID: session.model.providerID,
      variant: session.model.variant,
    },
    cost: session.cost ?? 0,
    tokens: session.tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: session.time,
    title: session.title,
    location: { directory: session.directory, workspaceID: session.workspaceID },
    subpath: session.path,
    revert: session.revert && {
      messageID: session.revert.messageID,
      partID: session.revert.partID,
      snapshot: session.revert.snapshot,
    },
  }
}

const nativeSessions = new Set<string>()

// V1 sessions also emit these durable events through the shared session endpoints.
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

export async function restoreNativeSession(client: ApexoClient, sessionID: string) {
  let after: number | undefined
  while (!isNativeSession(sessionID)) {
    // A native session can start with shared metadata before its first admission.
    const page = await client.v2.session.history(
      after === undefined ? { sessionID, limit: 1 } : { sessionID, after, limit: 16 },
      { throwOnError: true },
    )
    if (page.data.data.some((event) => isNativeSessionEvent(event.type))) {
      markNativeSession(sessionID)
      return true
    }
    const next = page.data.data.at(-1)?.durable?.seq
    if (!page.data.hasMore || next === undefined || next <= (after ?? -1)) break
    after = next
  }
  return isNativeSession(sessionID)
}

export function markNativeSession(sessionID: string) {
  nativeSessions.add(sessionID)
}

export function isNativeSession(sessionID: string) {
  return nativeSessions.has(sessionID)
}

export function createCompatibleApi(input: CompatibleInput): CompatibleApi {
  const current: CompatibleApi = {
    ...input.current,
    integration: {
      ...input.current.integration,
      connect: {
        ...input.current.integration.connect,
        async external(value: ExternalConnectInput) {
          const result = await input
            .legacy(value.location?.directory ?? input.directory)
            .v2.integration.connect.external(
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
          const result = await input
            .legacy(value.location?.directory ?? input.directory)
            .v2.session.create(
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
        return input.current.session.rename(value).catch(async () => {
          await input.legacy(value.directory ?? input.directory).session.update({
            sessionID: value.sessionID,
            title: value.title,
          })
        })
      },
      async fork(value: Parameters<ServerApi["session"]["fork"]>[0]) {
        return input
          .legacy(input.directory)
          .v2.session.fork(value, { throwOnError: true })
          .then((result) => {
            const info = result.data.data as unknown as SessionInfo
            markNativeSession(info.id)
            return info
          })
          .catch(async () => {
            const result = await input.legacy(input.directory).session.fork(value)
            if (!result.data) throw new Error("Failed to fork session")
            return sessionInfo(result.data)
          })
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
          const text = await loopPrompt(input.legacy(input.directory), {
            arguments: value.arguments ?? "",
            directory: input.directory,
          })
          return current.session.prompt({ ...draft, text })
        }
        const commands = await input
          .legacy(input.directory)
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
          ? await loopPrompt(input.legacy(input.directory), { arguments: match[1], directory: input.directory })
          : value.text
        const sessions = input.legacy(input.directory).v2.session
        if (value.model || value.agent) {
          const { data } = await sessions.get({ sessionID: value.sessionID }, { throwOnError: true })
          if (value.agent && value.agent !== data.data.agent)
            await sessions.switchAgent({ sessionID: value.sessionID, agent: value.agent }, { throwOnError: true })
          const current = data.data.model
          if (
            value.model &&
            (value.model.modelID !== current?.id ||
              value.model.providerID !== current.providerID ||
              value.variant !== (current.variant ?? undefined))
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
        await input.legacy(input.directory).v2.skill.reload({ location: { directory: input.directory } })
      },
    },
    permission: {
      ...input.current.permission,
      // A scope-picker selection travels as `save`, which only the regenerated SDK sends.
      async reply(value: Parameters<CompatiblePermissionApi["reply"]>[0]) {
        const always = (value as { always?: readonly string[] }).always
        if (!always) return input.current.permission.reply(value)
        await input
          .legacy(value.location?.directory ?? input.directory)
          .v2.session.permission.reply(
            { sessionID: value.sessionID, requestID: value.requestID, reply: value.reply, save: [...always] },
            { throwOnError: true },
          )
        return undefined as unknown as Awaited<ReturnType<ServerApi["permission"]["reply"]>>
      },
    },
  }
  const v1 = createV1Api(input, current)
  return lazyApi(
    input.protocol.then((protocol) => (protocol === "v1" ? v1 : current)),
    current,
  )
}

const chosen = (value: object) => (value as { always?: readonly string[] }).always

function lazyApi<T extends object>(implementation: Promise<T>, shape: T): T {
  const cache = new Map<PropertyKey, unknown>()
  return new Proxy(shape, {
    get(target, property, receiver) {
      const sample = Reflect.get(target, property, receiver)
      if (typeof sample === "function") {
        return (...args: unknown[]) =>
          implementation.then((value) => {
            const method = Reflect.get(value, property)
            if (typeof method !== "function") throw new Error(`API method unavailable: ${String(property)}`)
            return Reflect.apply(method, value, args)
          })
      }
      if (sample === null || typeof sample !== "object") return sample
      if (cache.has(property)) return cache.get(property)
      const nested = lazyApi(
        implementation.then((value) => {
          const result = Reflect.get(value, property)
          if (result === null || typeof result !== "object") {
            throw new Error(`API namespace unavailable: ${String(property)}`)
          }
          return result
        }),
        sample,
      )
      cache.set(property, nested)
      return nested
    },
  })
}

function createV1Api(input: CompatibleInput, current: CompatibleApi): CompatibleApi {
  const directory = (location?: { directory?: string }) => location?.directory ?? input.directory
  const legacy = (location?: { directory?: string }) => input.legacy(directory(location))
  const located = <T>(data: T, value?: { directory?: string }) => ({
    location: {
      directory: directory(value) ?? "",
      project: { id: "", directory: directory(value) ?? "" },
    },
    data,
  })
  const probeNativeSession = async (sessionID: string) => {
    if (isNativeSession(sessionID)) return true
    const sandbox = await legacy()
      .v2.session.sandbox({ sessionID }, { throwOnError: true })
      .then((res) => res.data)
      .catch(() => undefined)
    if (sandbox?.profile && sandbox.profile !== "off") {
      markNativeSession(sessionID)
      return true
    }
    return false
  }

  return {
    ...input.current,
    skill: {
      ...input.current.skill,
      async reload() {
        await legacy().skill.reload({ directory: directory() })
      },
    },
    session: {
      ...input.current.session,
      async list(
        value?: Parameters<ServerApi["session"]["list"]>[0],
        options?: Parameters<ServerApi["session"]["list"]>[1],
      ) {
        if (!value?.directory && value?.search !== undefined) {
          const result = await legacy().experimental.session.list(
            {
              roots: value.parentID === null ? true : undefined,
              search: value.search,
              limit: value.limit,
            },
            options,
          )
          return { data: (result.data ?? []).map(sessionInfo), cursor: {} }
        }
        const result = await legacy({ directory: value?.directory }).session.list({
          directory: value?.directory,
          roots: value?.parentID === null ? true : undefined,
          search: value?.search,
          limit: value?.limit,
        })
        return { data: (result.data ?? []).map(sessionInfo), cursor: {} }
      },
      async create(value?: Parameters<CompatibleSessionApi["create"]>[0]) {
        if (value?.commandSandbox && value.commandSandbox !== "off") {
          return current.session.create(value)
        }
        const result = await legacy(value?.location ?? undefined).session.create({
          directory: directory(value?.location ?? undefined),
        })
        if (!result.data) throw new Error("Failed to create session")
        return sessionInfo(result.data)
      },
      async get(value: Parameters<ServerApi["session"]["get"]>[0]) {
        const result = await legacy().session.get(value)
        if (!result.data) throw new Error(`Session not found: ${value.sessionID}`)
        return sessionInfo(result.data)
      },
      async active() {
        const [result, currentActive] = await Promise.all([
          legacy().session.status(),
          input.current.session.active().catch(() => ({})),
        ])
        return {
          ...Object.fromEntries(
            Object.entries(result.data ?? {}).flatMap(([sessionID, status]) =>
              status.type === "idle" ? [] : [[sessionID, { type: "running" as const }]],
            ),
          ),
          ...currentActive,
        }
      },
      async rename(value: Parameters<ServerApi["session"]["rename"]>[0] & LegacyLocation) {
        await legacy(value).session.update({ sessionID: value.sessionID, title: value.title })
      },
      // async archive(value: Parameters<ServerApi["session"]["archive"]>[0] & LegacyLocation) {
      //   await legacy(value).session.update({ sessionID: value.sessionID, time: { archived: Date.now() } })
      // },
      async remove(value: Parameters<ServerApi["session"]["remove"]>[0] & LegacyLocation) {
        await legacy(value).session.delete(value)
      },
      async fork(value: Parameters<ServerApi["session"]["fork"]>[0]) {
        const currentResult = await current.session.fork(value).catch(() => undefined)
        if (currentResult) return currentResult
        const result = await legacy().session.fork(value)
        if (!result.data) throw new Error("Failed to fork session")
        return sessionInfo(result.data)
      },
      async interrupt(value: Parameters<ServerApi["session"]["interrupt"]>[0]) {
        if (isNativeSession(value.sessionID)) {
          await current.session.interrupt(value)
          return
        }
        await Promise.all([legacy().session.abort(value), current.session.interrupt(value).catch(() => undefined)])
      },
      async prompt(value: SessionPromptInput & LegacyPrompt) {
        if (isNativeSession(value.sessionID)) return current.session.prompt(value)
        try {
          await legacy().session.promptAsync({
            sessionID: value.sessionID,
            messageID: value.id ?? undefined,
            agent: value.agent,
            model: value.model,
            variant: value.variant,
            ...(value.contextWindow ? { contextWindow: value.contextWindow } : {}),
            parts: value.legacyParts ?? [
              { type: "text", text: value.text },
              ...(value.files ?? []).map((file) => ({
                type: "file" as const,
                mime: file.mention ? "text/plain" : mime(file.uri),
                url: file.uri,
                filename: file.name,
                source: file.mention
                  ? {
                      type: "file" as const,
                      text: { value: file.mention.text, start: file.mention.start, end: file.mention.end },
                      path: file.uri,
                    }
                  : undefined,
              })),
              ...(value.agents ?? []).map((agent) => ({
                type: "agent" as const,
                name: agent.name,
                source: agent.mention
                  ? { value: agent.mention.text, start: agent.mention.start, end: agent.mention.end }
                  : undefined,
              })),
            ],
          })
        } catch (error) {
          if (await probeNativeSession(value.sessionID)) return current.session.prompt(value)
          throw error
        }
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "user",
          data: { text: value.text },
          delivery: value.delivery ?? "steer",
        }
      },
      async command(value: SessionCommandInput) {
        if (isNativeSession(value.sessionID)) return current.session.command(value)
        try {
          await legacy().session.command({
            sessionID: value.sessionID,
            messageID: value.id ?? undefined,
            command: value.command,
            arguments: value.arguments ?? "",
            agent: value.agent ?? undefined,
            model: value.model ? `${value.model.providerID}/${value.model.id}` : undefined,
            variant: value.model?.variant,
            parts: value.files?.map((file) => ({
              type: "file" as const,
              mime: mime(file.uri),
              url: file.uri,
              filename: file.name,
            })),
          })
        } catch (error) {
          if (await probeNativeSession(value.sessionID)) return current.session.command(value)
          throw error
        }
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "user",
          data: { text: `/${value.command} ${value.arguments ?? ""}`.trim() },
          delivery: value.delivery ?? "steer",
        }
      },
      async shell(value: SessionShellInput & LegacyPrompt) {
        if (isNativeSession(value.sessionID)) return current.session.shell(value)
        try {
          await legacy().session.shell({
            sessionID: value.sessionID,
            command: value.command,
            agent: value.agent,
            model: value.model,
          })
        } catch (error) {
          if (await probeNativeSession(value.sessionID)) return current.session.shell(value)
          throw error
        }
      },
      compact: async (value: SessionCompactInput & { model?: LegacyPrompt["model"] }) => {
        if (!value.model) throw new Error("A model is required to compact a V1 session")
        await legacy().session.summarize({
          sessionID: value.sessionID,
          providerID: value.model.providerID,
          modelID: value.model.modelID,
        })
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "compaction",
        }
      },
      revert: {
        stage: async (value: Parameters<ServerApi["session"]["revert"]["stage"]>[0]) => {
          if (isNativeSession(value.sessionID)) return input.current.session.revert.stage(value)
          await legacy().session.revert(value)
          return { messageID: value.messageID }
        },
        clear: async (value: Parameters<ServerApi["session"]["revert"]["clear"]>[0]) => {
          if (isNativeSession(value.sessionID)) return input.current.session.revert.clear(value)
          await legacy().session.unrevert(value)
        },
        commit: async (value: Parameters<ServerApi["session"]["revert"]["commit"]>[0]) => {
          if (isNativeSession(value.sessionID)) return input.current.session.revert.commit(value)
          const session = await legacy()
            .session.get({ sessionID: value.sessionID })
            .then((res) => res.data)
            .catch(() => undefined)
          const revert = session?.revert
          if (revert?.messageID && !revert.partID) {
            const msgs = await legacy()
              .session.messages({ sessionID: value.sessionID })
              .then((res) => res.data ?? [])
              .catch(() => [])
            const index = msgs.findIndex((msg) => msg.info.id === revert.messageID)
            const remove = index < 0 ? [] : msgs.slice(index)
            for (const msg of remove) {
              await legacy()
                .session.deleteMessage({ sessionID: value.sessionID, messageID: msg.info.id })
                .catch(() => undefined)
            }
          }
          await input.current.session.revert.commit(value).catch(() => undefined)
        },
      },
    },
    project: {
      ...input.current.project,
      async list() {
        return ((await legacy().project.list()).data ?? []) as Project[]
      },
      async current(value?: Parameters<ServerApi["project"]["current"]>[0]) {
        const result = await legacy(value?.location).project.current()
        if (!result.data) throw new Error("Project not found")
        return { id: result.data.id, directory: result.data.worktree } satisfies ProjectCurrent
      },
      // async update(value: Parameters<ServerApi["project"]["update"]>[0]) {
      //   const project = (await legacy().project.list()).data?.find((item) => item.id === value.projectID)
      //   const result = await legacy({ directory: project?.worktree }).project.update({
      //     ...value,
      //     directory: project?.worktree,
      //   })
      //   if (!result.data) throw new Error(`Project not found: ${value.projectID}`)
      //   return result.data as Project
      // },
      async directories(value: Parameters<ServerApi["project"]["directories"]>[0]) {
        const result = await legacy(value.location).worktree.list()
        return (result.data ?? []).map((item) => ({ directory: item }))
      },
    },
    // path: {
    //   ...input.current.path,
    //   async get(value?: Parameters<ServerApi["path"]["get"]>[0]) {
    //     const result = await legacy(value?.location).path.get()
    //     if (!result.data) throw new Error("Path unavailable")
    //     return result.data
    //   },
    // },
    vcs: {
      ...input.current.vcs,
      // async get(value?: Parameters<ServerApi["vcs"]["get"]>[0]) {
      //   const result = await legacy(value?.location).vcs.get()
      //   return located({ branch: result.data?.branch, defaultBranch: result.data?.default_branch }, value?.location)
      // },
      async status(value?: Parameters<ServerApi["vcs"]["status"]>[0]) {
        const result = await legacy(value?.location).vcs.status()
        return located(result.data ?? [], value?.location)
      },
      async diff(value: Parameters<ServerApi["vcs"]["diff"]>[0]) {
        const result = await legacy(value.location).vcs.diff({
          mode: value.mode === "working" ? "git" : value.mode,
          context: value.context,
        })
        return located(
          (result.data ?? []).map((file) => ({
            file: file.file,
            patch: file.patch ?? "",
            additions: file.additions,
            deletions: file.deletions,
            status: file.status ?? "modified",
          })),
          value.location,
        )
      },
    },
    file: {
      ...input.current.file,
      async list(value?: Parameters<ServerApi["file"]["list"]>[0]) {
        const result = await legacy(value?.location).file.list({ path: value?.path ?? "" })
        return located(result.data ?? [], value?.location)
      },
      async find(value: Parameters<ServerApi["file"]["find"]>[0]) {
        const result = await legacy(value.location).find.files({
          query: value.query,
          dirs: value.type === undefined ? undefined : value.type === "directory" ? "true" : "false",
          limit: value.limit,
        })
        return located(
          (result.data ?? []).map((path) => ({ path, type: value.type ?? "file" })),
          value.location,
        )
      },
    },
    integration: {
      ...input.current.integration,
      async get(value: Parameters<ServerApi["integration"]["get"]>[0]) {
        const methods = ((await legacy(value.location).provider.auth()).data?.[value.integrationID] ?? []).map(
          (method, index) =>
            method.type === "external"
              ? {
                  type: "external" as const,
                  id: String(index),
                  label: method.label,
                  command: method.command ?? ["agy"],
                }
              : method.type === "api"
                ? { type: "key" as const, label: method.label }
                : { type: "oauth" as const, id: String(index), label: method.label, prompts: method.prompts },
        )
        return located(
          {
            id: value.integrationID,
            name: value.integrationID,
            methods,
            connections: [],
          },
          value.location,
        )
      },
      connect: {
        ...input.current.integration.connect,
        async external(value: ExternalConnectInput) {
          const result = await legacy(value.location).provider.external(
            { providerID: value.integrationID, method: Number(value.methodID) },
            { throwOnError: true },
          )
          if (result.data) {
            await legacy(value.location).instance.dispose()
            await input.legacy().instance.dispose()
          }
          return { data: result.data ?? false }
        },
        key: async (value: Parameters<ServerApi["integration"]["connect"]["key"]>[0]) => {
          await legacy(value.location).auth.set({
            providerID: value.integrationID,
            auth: { type: "api", key: value.key },
          })
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
        },
      },
      oauth: {
        ...input.current.integration.oauth,
        connect: async (value: Parameters<ServerApi["integration"]["oauth"]["connect"]>[0]) => {
          const method = Number(value.methodID)
          const result = await legacy(value.location).provider.oauth.authorize(
            { providerID: value.integrationID, method, inputs: value.inputs },
            { throwOnError: true },
          )
          if (!result.data) throw new Error("Failed to start OAuth authorization")
          return located(
            {
              attemptID: `${value.integrationID}:${method}`,
              url: result.data.url,
              instructions: result.data.instructions,
              mode: result.data.method,
              time: { created: Date.now(), expires: Date.now() + 10 * 60 * 1000 },
            },
            value.location,
          )
        },
        complete: async (value: Parameters<ServerApi["integration"]["oauth"]["complete"]>[0]) => {
          const method = Number(value.attemptID.split(":").at(-1))
          await legacy(value.location).provider.oauth.callback(
            { providerID: value.integrationID, method, code: value.code },
            { throwOnError: true },
          )
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
        },
        status: async (value: Parameters<ServerApi["integration"]["oauth"]["status"]>[0]) => {
          const method = Number(value.attemptID.split(":").at(-1))
          await legacy(value.location).provider.oauth.callback(
            { providerID: value.integrationID, method },
            { throwOnError: true },
          )
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
          return located(
            { status: "complete" as const, time: { created: Date.now(), expires: Date.now() } },
            value.location,
          )
        },
      },
    },
    pty: {
      ...input.current.pty,
      // async shells(value?: Parameters<ServerApi["pty"]["shells"]>[0]) {
      //   return located((await legacy(value?.location).pty.shells()).data ?? [], value?.location)
      // },
      async list(value?: Parameters<ServerApi["pty"]["list"]>[0]) {
        return located((await legacy(value?.location).pty.list()).data ?? [], value?.location)
      },
      async create(value?: Parameters<ServerApi["pty"]["create"]>[0]) {
        const result = await legacy(value?.location).pty.create({
          command: value?.command,
          args: value?.args ? [...value.args] : undefined,
          cwd: value?.cwd,
          title: value?.title,
          env: value?.env,
        })
        if (!result.data) throw new Error("Failed to create terminal")
        return located(result.data, value?.location)
      },
      async get(value: Parameters<ServerApi["pty"]["get"]>[0]) {
        const result = await legacy(value.location).pty.get({ ptyID: value.ptyID })
        if (!result.data) throw new Error(`Terminal not found: ${value.ptyID}`)
        return located(result.data, value.location)
      },
      async update(value: Parameters<ServerApi["pty"]["update"]>[0]) {
        const result = await legacy(value.location).pty.update({
          ptyID: value.ptyID,
          title: value.title,
          size: value.size,
        })
        if (!result.data) throw new Error(`Terminal not found: ${value.ptyID}`)
        return located(result.data, value.location)
      },
      async remove(value: Parameters<ServerApi["pty"]["remove"]>[0]) {
        await legacy(value.location).pty.remove({ ptyID: value.ptyID })
      },
      // async connectToken(value: Parameters<ServerApi["pty"]["connectToken"]>[0]) {
      //   const result = await legacy(value.location).pty.connectToken({ ptyID: value.ptyID })
      //   if (!result.data) throw new Error(`Failed to connect terminal: ${value.ptyID}`)
      //   return located(result.data, value.location)
      // },
    },
    permission: {
      ...input.current.permission,
      async reply(value: Parameters<ServerApi["permission"]["reply"]>[0] & { location?: { directory?: string } }) {
        if (isNativeSession(value.sessionID)) {
          return current.permission.reply(value)
        }
        try {
          await legacy(value.location).permission.respond({
            sessionID: value.sessionID,
            permissionID: value.requestID,
            response: value.reply,
            ...(chosen(value) ? { always: [...chosen(value)!] } : {}),
            directory: directory(value.location),
          })
        } catch {
          return current.permission.reply(value)
        }
      },
    },
    question: {
      ...input.current.question,
      async reply(value: Parameters<ServerApi["question"]["reply"]>[0]) {
        if (isNativeSession(value.sessionID)) {
          return current.question.reply(value)
        }
        try {
          await legacy().question.reply({
            requestID: value.requestID,
            answers: value.answers.map((answer) => [...answer]),
          })
        } catch {
          return current.question.reply(value)
        }
      },
      async reject(value: Parameters<ServerApi["question"]["reject"]>[0]) {
        if (isNativeSession(value.sessionID)) {
          return current.question.reject(value)
        }
        try {
          await legacy().question.reject({ requestID: value.requestID })
        } catch {
          return current.question.reject(value)
        }
      },
    },
  }
}
