import type { ApexoClient } from "@apexo/sdk/v2"
import { nativeSessionTransport, type NativeSessionTransport } from "@apexo/tui/transport/native-session"
import type {
  FooterApi,
  LocalReplayAnchor,
  LocalReplayRow,
  RunFilePart,
  RunInput,
  RunPrompt,
  RunProvider,
} from "./types"

type Trace = {
  write(type: string, data?: unknown): void
}

export type StreamInput = {
  onPermissionReview?: (mode: "manual" | "review") => void
  onSelection?: (session: Awaited<ReturnType<NativeSessionTransport["get"]>>) => void
  native?: NativeSessionTransport
  sdk: ApexoClient
  directory?: string
  sessionID: string
  thinking: boolean
  replay?: boolean
  replayLimit?: number
  limits: () => Record<string, number>
  providers?: () => RunProvider[]
  footer: FooterApi
  trace?: Trace
  signal?: AbortSignal
}

export type SessionTurnInput = {
  agent: string | undefined
  model: RunInput["model"]
  variant: string | undefined
  prompt: RunPrompt
  files: RunFilePart[]
  includeFiles: boolean
  onVisibleOutput?: (anchor: LocalReplayAnchor) => void
  signal?: AbortSignal
}

export type SessionTransport = {
  runPromptTurn(input: SessionTurnInput): Promise<void>
  selectSubagent(sessionID: string | undefined): void
  replayOnResize(input: SessionResizeReplayInput): Promise<boolean>
  close(): Promise<void>
}

export type SessionResizeReplayInput = {
  localRows: () => LocalReplayRow[]
  reset: () => Promise<void>
}

export function formatUnknownError(error: unknown): string {
  if (typeof error === "string") {
    return error
  }

  if (error instanceof Error) {
    return error.message || error.name
  }

  if (error && typeof error === "object") {
    const value = error as { message?: unknown; name?: unknown }
    if (typeof value.message === "string" && value.message.trim()) {
      return value.message
    }

    if (typeof value.name === "string" && value.name.trim()) {
      return value.name
    }
  }

  return "unknown error"
}

export async function createSessionTransport(input: StreamInput): Promise<SessionTransport> {
  const { createNativeSessionTransport } = await import("./stream.native")
  const native = input.native ?? nativeSessionTransport(input.sdk, input.directory, input.signal)
  return createNativeSessionTransport(input, native)
}
