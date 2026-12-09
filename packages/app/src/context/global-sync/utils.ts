import type {
  AgentListOutput,
  ModelDefaultOutput,
  ModelListOutput,
  PermissionV2Request,
  ProviderListOutput,
} from "@apexo/client/promise"
import type {
  ModelV2Info,
  ProviderV2Info,
  AgentV2Info,
  Agent,
  PermissionRequest,
  Project,
  Provider,
  ProviderListResponse,
} from "@apexo/sdk/v2/client"
import type { Project as CurrentProject } from "@apexo/client/promise"
import { NormalizedProviderListResponse } from "@apexo/session-ui/context"
export { pathKey as directoryKey, type PathKey as DirectoryKey } from "@/utils/path-key"

export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function normalizeAgentList(input: AgentListOutput["data"] | AgentV2Info[] | Agent[]): Agent[] {
  if (input.every((agent) => !("request" in agent))) return input as Agent[]
  return (input as (AgentListOutput["data"][number] | AgentV2Info)[]).map((agent) => {
    const settings = "settings" in agent.request ? agent.request.settings : agent.request.body
    return {
      name: agent.id,
      description: agent.description,
      mode: agent.mode,
      hidden: agent.hidden,
      temperature: typeof settings.temperature === "number" ? settings.temperature : undefined,
      topP: typeof settings.topP === "number" ? settings.topP : undefined,
      color: agent.color,
      permission: agent.permissions.map((rule) => ({
        permission: rule.action,
        pattern: rule.resource,
        action: rule.effect,
      })),
      model: agent.model && { providerID: agent.model.providerID, modelID: agent.model.id },
      variant: agent.model?.variant,
      prompt: agent.system,
      options: settings,
      steps: agent.steps,
    }
  })
}

export function normalizePermissionRequest(input: PermissionV2Request | PermissionRequest): PermissionRequest {
  if ("permission" in input) return input
  return {
    id: input.id,
    sessionID: input.sessionID,
    permission: input.action,
    patterns: input.resources,
    always: input.save ?? [],
    metadata: { ...input.metadata, nativePermission: true, ...("review" in input && input.review ? { nativeReview: input.review } : {}) },
    tool:
      input.source?.type === "tool" ? { messageID: input.source.messageID, callID: input.source.callID } : undefined,
  }
}

type ConnectableIntegration = {
  readonly id: string
  readonly name: string
  readonly methods?: readonly { readonly type: string; readonly names?: readonly string[] }[]
}

export function normalizeProviderList(
  providers: ProviderListOutput["data"] | ProviderV2Info[] | ProviderListResponse,
  models?: ModelListOutput["data"] | ModelV2Info[],
  defaultModel?: ModelDefaultOutput["data"],
  integrations?: readonly ConnectableIntegration[],
): NormalizedProviderListResponse {
  if (!Array.isArray(providers)) {
    return {
      ...providers,
      all: new Map(
        providers.all.map((provider) => [
          provider.id,
          {
            ...provider,
            models: Object.fromEntries(
              Object.entries(provider.models).filter(([, model]) => model.status !== "deprecated"),
            ),
          },
        ]),
      ),
    }
  }
  const all: NormalizedProviderListResponse["all"] = new Map()

  for (const provider of providers) {
    all.set(provider.id, {
      id: provider.id,
      name: provider.name,
      source: "custom",
      ...("imported" in provider && provider.imported === true && { imported: true }),
      env: [],
      options:
        "request" in provider
          ? {
              ...provider.request.body,
              ...(provider.api.url ? { baseURL: provider.api.url } : {}),
              ...(Object.keys(provider.request.headers ?? {}).length > 0 ? { headers: provider.request.headers } : {}),
            }
          : (provider.settings ?? {}),
      models: {},
    })
  }

  for (const integration of integrations ?? []) {
    if (integration.id.startsWith("custom:") || all.has(integration.id)) continue
    const env = (integration.methods ?? []).flatMap((method) =>
      method.type === "env" && Array.isArray(method.names) ? [...method.names] : [],
    )
    all.set(integration.id, {
      id: integration.id,
      name: integration.name,
      source: "custom",
      env,
      options: {},
      models: {},
    })
  }

  for (const model of models ?? []) {
    const provider = all.get(model.providerID)
    if (!provider || model.status === "deprecated") continue
    const cost = model.cost.find((item) => item.tier === undefined) ?? model.cost[0]
    provider.models[model.id] = {
      id: model.id,
      providerID: model.providerID,
      api: {
        id: "api" in model ? model.api.id : model.modelID,
        url: "api" in model && "url" in model.api ? (model.api.url ?? "") : "",
        npm:
          "api" in model ? ("package" in model.api ? model.api.package : provider.id) : (model.package ?? provider.id),
      },
      name: model.name,
      family: model.family,
      capabilities: {
        temperature: false,
        reasoning: false,
        attachment: model.capabilities.input.some((item) => item !== "text"),
        toolcall: model.capabilities.tools,
        input: {
          text: model.capabilities.input.includes("text"),
          audio: model.capabilities.input.includes("audio"),
          image: model.capabilities.input.includes("image"),
          video: model.capabilities.input.includes("video"),
          pdf: model.capabilities.input.includes("pdf"),
        },
        output: {
          text: model.capabilities.output.includes("text"),
          audio: model.capabilities.output.includes("audio"),
          image: model.capabilities.output.includes("image"),
          video: model.capabilities.output.includes("video"),
          pdf: model.capabilities.output.includes("pdf"),
        },
        interleaved: false,
      },
      cost: {
        input: cost?.input ?? 0,
        output: cost?.output ?? 0,
        cache: {
          read: cost?.cache.read ?? 0,
          write: cost?.cache.write ?? 0,
        },
      },
      limit: model.limit,
      status: model.status,
      options: "request" in model ? model.request.body : (model.settings ?? {}),
      headers: "request" in model ? model.request.headers : (model.headers ?? {}),
      release_date: model.time.released === 0 ? "" : new Date(model.time.released).toISOString().slice(0, 10),
      variants: Object.fromEntries(
        model.variants.map((variant) => [
          variant.id,
          "body" in variant ? (variant.body ?? {}) : (variant.settings ?? {}),
        ]),
      ),
    }
  }

  return {
    all,
    connected: providers.map((provider) => provider.id),
    defaultModel: defaultModel ? { providerID: defaultModel.providerID, modelID: defaultModel.id } : null,
    default: Object.fromEntries(
      providers.flatMap((provider) => {
        const model =
          defaultModel?.providerID === provider.id
            ? defaultModel
            : models?.find((item) => item.providerID === provider.id && item.status !== "deprecated")
        return model ? [[provider.id, model.id]] : []
      }),
    ),
  }
}

export function sanitizeProject(project: Project) {
  if (!project.icon?.url && !project.icon?.override) return project
  return {
    ...project,
    icon: {
      ...project.icon,
      url: undefined,
      override: undefined,
    },
  }
}

export function normalizeProjectInfo(project: Project | CurrentProject): Project {
  return {
    ...project,
    vcs: project.vcs === "git" ? "git" : undefined,
  }
}
