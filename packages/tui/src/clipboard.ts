import { execFile, spawn } from "node:child_process"
import { readFile, rm } from "node:fs/promises"
import { platform, release, tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)
const wsl = platform() === "linux" && /microsoft|wsl/i.test(release())

function command(command: string, args: string[] = [], input?: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [input === undefined ? "ignore" : "pipe", input === undefined ? "pipe" : "ignore", "ignore"],
      detached: input !== undefined,
    })
    const output: Buffer[] = []
    child.on("error", reject)
    child.stdout?.on("data", (chunk: Buffer) => output.push(chunk))
    child.on(input === undefined ? "close" : "exit", (code) => {
      if (input !== undefined) child.unref()
      if (code === 0) return resolve(Buffer.concat(output))
      reject(new Error(`${command} exited with code ${code}`))
    })
    if (input !== undefined) {
      child.stdin?.on("error", reject)
      child.stdin?.end(input)
    }
  })
}

function writeOsc52(text: string) {
  if (!process.stdout.isTTY) return
  const sequence = `\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`
  const passthrough = `\x1bPtmux;\x1b${sequence}\x1b\\`
  process.stdout.write(process.env.TMUX ? sequence + passthrough : process.env.STY ? passthrough : sequence)
}

export async function read() {
  if (platform() === "darwin") {
    const file = path.join(tmpdir(), "apexo-clipboard.png")
    try {
      await exec("osascript", [
        "-e",
        'set imageData to the clipboard as "PNGf"',
        "-e",
        `set fileRef to open for access POSIX file "${file}" with write permission`,
        "-e",
        "set eof fileRef to 0",
        "-e",
        "write imageData to fileRef",
        "-e",
        "close access fileRef",
      ])
      return { data: (await readFile(file)).toString("base64"), mime: "image/png" }
    } catch {
      // Fall through to text clipboard.
    } finally {
      await rm(file, { force: true }).catch(() => {})
    }
  }

  if (platform() === "win32" || wsl) {
    const script =
      "Add-Type -AssemblyName System.Windows.Forms; $img = [System.Windows.Forms.Clipboard]::GetImage(); if ($img) { $ms = New-Object System.IO.MemoryStream; $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); [System.Convert]::ToBase64String($ms.ToArray()) }"
    const image = await command("powershell.exe", ["-NonInteractive", "-NoProfile", "-command", script]).catch(() =>
      Buffer.alloc(0),
    )
    if (image.length) return { data: image.toString().trim(), mime: "image/png" }
  }

  if (platform() === "linux") {
    const wayland = await command("wl-paste", ["-t", "image/png"]).catch(() => Buffer.alloc(0))
    if (wayland.length) return { data: wayland.toString("base64"), mime: "image/png" }
    const x11 = await command("xclip", ["-selection", "clipboard", "-t", "image/png", "-o"]).catch(() =>
      Buffer.alloc(0),
    )
    if (x11.length) return { data: x11.toString("base64"), mime: "image/png" }
  }

  const { which } = await import("@apexo/core/util/which")
  const native = pasteCommand(platform(), Boolean(process.env.WAYLAND_DISPLAY), (name) => Boolean(which(name)), wsl)
  if (!native) return
  const text = await command(native[0], native.slice(1)).catch(() => undefined)
  if (text?.length) return { data: text.toString(), mime: "text/plain" }
}

export function pasteCommand(os: NodeJS.Platform, wayland: boolean, has: (name: string) => boolean, wsl = false) {
  if (os === "darwin" && has("pbpaste")) return ["pbpaste"]
  if (os === "android" && has("termux-clipboard-get")) return ["termux-clipboard-get"]
  if (os === "linux" && wayland && has("wl-paste")) return ["wl-paste", "--no-newline", "--type", "text"]
  if (os === "linux" && has("xclip")) return ["xclip", "-selection", "clipboard", "-o"]
  if (os === "linux" && has("xsel")) return ["xsel", "--clipboard", "--output"]
  if ((os === "win32" || wsl) && has("powershell.exe")) {
    return [
      "powershell.exe",
      "-NonInteractive",
      "-NoProfile",
      "-Command",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::Write((Get-Clipboard -Raw))",
    ]
  }
}

export function copyCommand(
  os: NodeJS.Platform,
  wayland: boolean,
  has: (name: string) => boolean,
  wsl = false,
): string[] | undefined {
  if (os === "android" && has("termux-clipboard-set")) return ["termux-clipboard-set"]
  if (os === "darwin" && has("pbcopy")) return ["pbcopy"]
  if (os === "darwin" && has("osascript")) return ["osascript"]
  if (os === "linux" && wayland && has("wl-copy")) return ["wl-copy"]
  if (os === "linux" && has("xclip")) return ["xclip", "-selection", "clipboard"]
  if (os === "linux" && has("xsel")) return ["xsel", "--clipboard", "--input"]
  if ((os === "win32" || wsl) && has("powershell.exe")) {
    return [
      "powershell.exe",
      "-NonInteractive",
      "-NoProfile",
      "-Command",
      "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
    ]
  }
}

async function getCopyMethod() {
  const { which } = await import("@apexo/core/util/which")
  const native = copyCommand(platform(), Boolean(process.env.WAYLAND_DISPLAY), (name) => Boolean(which(name)), wsl)
  if (native?.[0] === "osascript") {
    return async (text: string) => {
      const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
      await command("osascript", ["-e", `set the clipboard to "${escaped}"`])
    }
  }
  if (native) {
    return async (text: string) => {
      await command(native[0], native.slice(1), text)
    }
  }
  throw new Error("No clipboard utility found (install xclip, xsel, wl-copy, or pbcopy)")
}

export async function write(text: string) {
  writeOsc52(text)
  const method = await getCopyMethod()
  await method(text)
}
