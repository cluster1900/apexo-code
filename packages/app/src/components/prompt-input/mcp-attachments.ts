import type { McpAttachmentResult } from "@apexo/sdk/v2/mcp-attachment"
import type { Prompt } from "@/context/prompt"

export function removeMcpPickerQuery(prompt: Prompt, cursor: number) {
  const current = prompt.find((part) => part.type === "text" && part.start < cursor && part.end >= cursor)
  if (!current || current.type !== "text") return { prompt, cursor }
  const offset = cursor - current.start
  const before = current.content.slice(0, offset)
  // Add context appends a bare @ without a separator. Typed queries still require a word boundary.
  const query = before.endsWith("@") ? "@" : before.match(/(?:^|\s)(@[^\s@]+)$/)?.[1]
  if (!query) return { prompt, cursor }
  return {
    prompt: prompt.map((part) => {
      if (part.type === "image") return part
      if (part === current && part.type === "text")
        return {
          ...part,
          content: part.content.slice(0, offset - query.length) + part.content.slice(offset),
          end: part.end - query.length,
        }
      if (part.start >= cursor) return { ...part, start: part.start - query.length, end: part.end - query.length }
      return part
    }),
    cursor: cursor - query.length,
  }
}

export function appendMcpAttachments(prompt: Prompt, prepared: NonNullable<McpAttachmentResult["prepared"]>): Prompt {
  const start = prompt.reduce((end, part) => (part.type === "image" ? end : Math.max(end, part.end)), 0)
  const additions = prepared.files.reduce<{ parts: Prompt; end: number }>(
    (result, file) => {
      const content = `@${file.name}`
      const offset = result.end + 1
      return {
        end: offset + content.length,
        parts: [
          ...result.parts,
          { type: "text", content: " ", start: result.end, end: offset },
          {
            type: "file",
            path: prepared.resourceURI,
            content,
            start: offset,
            end: offset + content.length,
            filename: file.name,
            mime: file.mimeType,
            url: file.uri,
          },
        ],
      }
    },
    { parts: [], end: start },
  )
  return [...prompt, ...additions.parts]
}
