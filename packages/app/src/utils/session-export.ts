import type { SessionMessageInfo } from "@apexo/client/promise"
import type { ApexoClient, Message, Part, Session, SessionV2Info } from "@apexo/sdk/v2/client"
import { sessionTitle } from "./session-title"
import { authTokenFromCredentials } from "./server"
import { normalizeSessionInfo } from "./session"
import { compareMessages, normalizeSessionMessages } from "./session-message"
import type { ServerConnection } from "@/context/server"

// Matches the exact `{ info, messages: [{ info, parts }] }` structure produced by `apexo export` CLI
export type SessionExportData = {
  info: Session
  messages: {
    info: Message
    parts: Part[]
  }[]
}

export type SessionExportClient = Pick<ApexoClient, "v2">

export async function fetchSessionExport(input: {
  sessionID: string
  client: SessionExportClient
  fallbackMessages?: SessionExportData["messages"]
}): Promise<SessionExportData> {
  const loadMessages = async () => {
    const items: SessionMessageInfo[] = []
    let cursor: string | undefined
    while (true) {
      const page = await input.client.v2.session.messages(
        cursor
          ? { sessionID: input.sessionID, limit: 100, cursor }
          : { sessionID: input.sessionID, limit: 100, order: "asc" },
      )
      const rows = (page.data?.data ?? []) as unknown as SessionMessageInfo[]
      items.push(...rows)
      const next = page.data?.cursor?.next
      if (!rows.length || !next || next === cursor) break
      cursor = next
    }
    const normalized = normalizeSessionMessages(input.sessionID, items)
    return normalized.messages
      .slice()
      .sort(compareMessages)
      .map((info) => ({ info, parts: normalized.parts.get(info.id) ?? [] }))
  }

  const [sessionRes, fetchedMessages] = await Promise.all([
    input.client.v2.session.get({ sessionID: input.sessionID }),
    loadMessages(),
  ])

  const rawSession = sessionRes?.data?.data
  if (!rawSession) {
    throw new Error(`Session not found: ${input.sessionID}`)
  }
  const messages = fetchedMessages.length > 0 ? fetchedMessages : (input.fallbackMessages ?? fetchedMessages)

  return {
    info: normalizeSessionInfo(rawSession),
    messages,
  }
}

async function pickSessionJsonText(title?: string): Promise<string | null> {
  const api = (
    window as {
      api?: {
        openFilePicker?: (opts?: {
          multiple?: boolean
          title?: string
          extensions?: string[]
        }) => Promise<{ token: string; files: { path: string; name: string; size: number }[] } | null>
        readPickedFile?: (token: string, path: string) => Promise<ArrayBuffer>
        releasePickedFiles?: (token: string) => Promise<void>
      }
    }
  ).api
  if (api?.openFilePicker && api?.readPickedFile) {
    const picked = await api.openFilePicker({ multiple: false, title, extensions: ["json"] })
    const file = picked?.files?.[0]
    if (!picked || !file) return null
    const buffer = await api.readPickedFile(picked.token, file.path)
    await api.releasePickedFiles?.(picked.token).catch(() => undefined)
    return new TextDecoder().decode(buffer)
  }
  return new Promise<string | null>((resolve) => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = ".json,application/json"
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) {
        resolve(null)
        return
      }
      void file.text().then(resolve, () => resolve(null))
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}

export async function importSessionFromFile(input: {
  server: ServerConnection.HttpBase
  fetch?: typeof fetch
  directory?: string
  title?: string
}): Promise<Session | null> {
  const text = await pickSessionJsonText(input.title)
  if (!text) return null
  const parsed = JSON.parse(text) as Partial<SessionExportData>
  if (!parsed || typeof parsed !== "object" || !parsed.info || !Array.isArray(parsed.messages)) {
    throw new Error("Invalid session export file")
  }
  return importSessionExport({ ...input, data: parsed as SessionExportData })
}

export async function importSessionExport(input: {
  server: ServerConnection.HttpBase
  fetch?: typeof fetch
  directory?: string
  data: SessionExportData
}): Promise<Session> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  }
  if (input.server.password)
    headers.Authorization = `Basic ${authTokenFromCredentials({ username: input.server.username, password: input.server.password })}`
  if (input.directory) {
    headers["x-apexo-directory"] = encodeURIComponent(input.directory)
  }
  const response = await (input.fetch ?? fetch)(`${input.server.url.replace(/\/+$/, "")}/api/session/import`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...(input.directory ? { location: { directory: input.directory } } : {}),
      title: input.data.info.title,
      info: input.data.info,
      messages: input.data.messages,
    }),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    throw new Error(detail || `Import failed (${response.status})`)
  }
  const body = (await response.json()) as { data?: SessionV2Info } | Session
  if (body && typeof body === "object" && "data" in body && body.data) {
    return normalizeSessionInfo(body.data)
  }
  return normalizeSessionInfo(body as Session)
}

export function sessionExportFilename(session: { id: string; title?: string; slug?: string }) {
  const name = sessionTitle(session.title) || session.slug || session.id
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
  return `${clean || session.id}.json`
}

export async function downloadSessionExport(filename: string, data: unknown, title?: string): Promise<string | null> {
  const json = JSON.stringify(data, null, 2)
  const desktopSave = (
    window as {
      api?: {
        saveTextFile?: (opts: { title?: string; defaultPath?: string; content: string }) => Promise<string | null>
      }
    }
  ).api?.saveTextFile
  if (desktopSave) {
    return desktopSave({ title, defaultPath: filename, content: json })
  }
  const blob = new Blob([json], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  return filename
}

/**
 * `/copy [N]`: the source markdown of the Nth-latest assistant response (1 = latest). Responses are assistant messages
 * with text, so tool-only steps between them do not count.
 */
export function sessionResponse(data: SessionExportData, index = 1) {
  const responses = data.messages.flatMap((item) => {
    if (item.info.role !== "assistant") return []
    const text = item.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim()
    return text ? [text] : []
  })
  return index >= 1 ? responses.at(-index) : undefined
}

// Desktop counterparts of the CLI `/copy`, `/usage` and `/trace` surfaces share one implementation with the TUI.
export {
  sessionTrace,
  sessionTranscript,
  sessionUsage,
  type SessionUsageModel,
  type SessionUsageSummary,
} from "@apexo/sdk/v2/session-report"
