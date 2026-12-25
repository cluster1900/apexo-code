import { expect, test } from "bun:test"
import { copyCommand, pasteCommand } from "@apexo/tui/clipboard"

test("clipboard commands prefer the desktop session and preserve pasted newlines", () => {
  const tools = new Set(["wl-copy", "wl-paste", "xclip", "xsel"])
  const has = (name: string) => tools.has(name)
  expect(copyCommand("linux", true, has)).toEqual(["wl-copy"])
  expect(pasteCommand("linux", true, has)).toEqual(["wl-paste", "--no-newline", "--type", "text"])
  expect(pasteCommand("linux", false, has)).toEqual(["xclip", "-selection", "clipboard", "-o"])
  tools.delete("xclip")
  expect(copyCommand("linux", false, has)).toEqual(["xsel", "--clipboard", "--input"])
  expect(pasteCommand("linux", false, has)).toEqual(["xsel", "--clipboard", "--output"])
  tools.clear()
  expect(pasteCommand("linux", true, has)).toBeUndefined()
  expect(copyCommand("linux", false, has)).toBeUndefined()
})

test("macOS, Termux and Windows use native clipboard tools including WSL interop", () => {
  const has = () => true
  expect(pasteCommand("darwin", false, has)).toEqual(["pbpaste"])
  expect(copyCommand("darwin", false, has)).toEqual(["pbcopy"])
  expect(pasteCommand("android", false, has)).toEqual(["termux-clipboard-get"])
  expect(copyCommand("android", false, has)).toEqual(["termux-clipboard-set"])
  const powershell = (name: string) => name === "powershell.exe"
  expect(pasteCommand("win32", false, powershell)?.at(-1)).toContain("Get-Clipboard -Raw")
  expect(pasteCommand("linux", false, powershell, true)).toEqual(pasteCommand("win32", false, powershell))
  expect(copyCommand("linux", false, powershell, true)).toEqual(copyCommand("win32", false, powershell))
})
