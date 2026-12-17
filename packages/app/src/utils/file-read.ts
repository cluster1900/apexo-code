import type { FileContent } from "@apexo/sdk/v2/client"
import type { ServerApi } from "./server"

function bytesToBase64(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export async function readFileContent(
  api: Pick<ServerApi, "file">,
  input: { path: string; directory?: string },
): Promise<FileContent> {
  const bytes = await api.file.read({
    path: input.path,
    location: input.directory ? { directory: input.directory } : undefined,
  })
  if (!bytes.includes(0)) {
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
      return { type: "text", content }
    } catch {
      // Fall through to binary encoding below.
    }
  }
  return {
    type: "binary",
    content: bytesToBase64(bytes),
    encoding: "base64",
    mimeType: "application/octet-stream",
  }
}
