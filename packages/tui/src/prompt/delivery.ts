import type { ApexoClient } from "@apexo/sdk/v2"
import type { EditorSelection } from "../context/editor"
import type { PromptInfo } from "./history"

export type PromptDraft = {
  sessionID: string
  agentName: string
  model: { providerID: string; modelID: string }
  variant?: string
  contextWindow?: number
  mode: "normal" | "shell"
  inputText: string
  nonTextParts: PromptInfo["parts"]
  editorSelection?: EditorSelection
  editorParts: Array<{
    type: "text"
    text: string
    synthetic: true
    metadata: {
      kind: "editor_context"
      source: string
      filePath: string
      ranges: EditorSelection["ranges"]
    }
  }>
  historyPrompt: PromptInfo
}

export async function deliverPrompt(
  session: ApexoClient["v2"]["session"],
  _commands: readonly { name: string }[],
  draft: PromptDraft,
) {
  if (draft.mode === "shell") {
    return session.shell({ sessionID: draft.sessionID, command: draft.inputText }, { throwOnError: true })
  }
  const current = (await session.get({ sessionID: draft.sessionID }, { throwOnError: true })).data.data
  if (draft.agentName !== current.agent) {
    await session.switchAgent({ sessionID: draft.sessionID, agent: draft.agentName }, { throwOnError: true })
  }
  if (
    draft.model.modelID !== current.model?.id ||
    draft.model.providerID !== current.model?.providerID ||
    draft.variant !== (current.model?.variant ?? undefined)
  ) {
    await session.switchModel(
      {
        sessionID: draft.sessionID,
        model: { id: draft.model.modelID, providerID: draft.model.providerID, variant: draft.variant },
      },
      { throwOnError: true },
    )
  }
  return session.prompt(
    {
      sessionID: draft.sessionID,
      prompt: {
        text: draft.inputText,
        files: draft.nonTextParts
          .filter((part) => part.type === "file")
          .map((file) => ({ uri: file.url, mime: file.mime, name: file.filename })),
        agents: draft.nonTextParts
          .filter((part) => part.type === "agent")
          .map((agent) => ({
            name: agent.name,
            source: agent.source ? { text: agent.source.value, start: agent.source.start, end: agent.source.end } : undefined,
          })),
      },
    },
    { throwOnError: true },
  )
}

export function shouldQueuePrompt(input: {
  delivery: "steer" | "queue"
  busy: boolean
  pending: boolean
  mode: "normal" | "shell"
}) {
  if (input.delivery !== "queue" || input.mode !== "normal") return false
  return input.busy || input.pending
}
