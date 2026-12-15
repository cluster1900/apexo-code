export * as McpStdio from "./mcp-stdio"

import { execFile } from "node:child_process"
import spawn from "cross-spawn"
import { ReadBuffer, serializeMessage } from "@modelcontextprotocol/sdk/shared/stdio.js"
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js"
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js"

const LOCAL_STARTUP_TIMEOUT_MS = 30_000
const PACKAGE_RUNNER_STARTUP_TIMEOUT_MS = 120_000
const PACKAGE_RUNNER_BINARIES = new Set(["uvx", "npx", "bunx", "pnpx", "pipx"])

function commandBaseName(raw: string | undefined): string {
  if (!raw) return ""
  const base = raw.split(/[\\/]/).pop() ?? ""
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "")
}

export function isPackageRunnerCommand(command: readonly string[]): boolean {
  const binary = commandBaseName(command[0])
  if (!binary) return false
  if (PACKAGE_RUNNER_BINARIES.has(binary)) return true
  const sub = command[1]?.toLowerCase()
  const sub2 = command[2]?.toLowerCase()
  if (binary === "uv" && sub === "tool" && sub2 === "run") return true
  if (binary === "npm" && sub === "exec") return true
  if (binary === "pnpm" && sub === "dlx") return true
  if (binary === "yarn" && sub === "dlx") return true
  if (binary === "bun" && sub === "x") return true
  return false
}

export function defaultStartupTimeout(command: readonly string[], fallbackMs = LOCAL_STARTUP_TIMEOUT_MS): number {
  if (isPackageRunnerCommand(command)) return PACKAGE_RUNNER_STARTUP_TIMEOUT_MS
  return fallbackMs
}

export function defaultEnvironment(command: readonly string[]): Record<string, string> {
  const binary = commandBaseName(command[0])
  if (binary === "npx" || binary === "npm") {
    return {
      npm_config_yes: "true",
      npm_config_update_notifier: "false",
    }
  }
  return {}
}

/** SDK protocol framing with an Apexo-owned process group and bounded shutdown. */
export function make(input: { command: string[]; cwd: string; environment?: Record<string, string> }): Transport {
  const state: { process?: ReturnType<typeof spawn>; closed?: Promise<void>; closing?: Promise<void> } = {}
  const buffer = new Framing()
  const transport: Transport = {
    start: () =>
      new Promise<void>((resolve, reject) => {
        if (state.process) return reject(new Error("MCP transport already started"))
        const child = spawn(input.command[0]!, input.command.slice(1), {
          cwd: input.cwd,
          env: {
            ...defaultEnvironment(input.command),
            ...process.env,
            ...input.environment,
          },
          stdio: ["pipe", "pipe", "pipe"],
          detached: process.platform !== "win32",
          windowsHide: true,
        })
        state.process = child
        // An abruptly exited MCP process can leave descendants holding its pipes
        // open. Retire the group on exit and publish onclose only after cleanup.
        child.once("exit", retire)
        state.closed = new Promise<void>((done) =>
          child.once("close", () => {
            done()
            retire()
          }),
        )
        child.once("spawn", resolve)
        child.on("error", (error) => {
          transport.onerror?.(error)
          reject(error)
        })
        for (const pipe of [child.stdin, child.stdout, child.stderr]) {
          pipe?.on("error", (error) => {
            if (state.closing) return
            transport.onerror?.(error)
            retire()
          })
        }
        // Drain stderr without exposing server-provided secrets or filling its pipe.
        child.stderr?.resume()
        child.stdout?.on("data", (chunk: Buffer) => {
          try {
            buffer.append(chunk)
            for (let message = buffer.readMessage(); message; message = buffer.readMessage()) {
              transport.onmessage?.(message)
            }
          } catch (error) {
            transport.onerror?.(error instanceof Error ? error : new Error("Invalid MCP message"))
            retire()
          }
        })
      }),
    send: (message: JSONRPCMessage) =>
      new Promise<void>((resolve, reject) => {
        if (!state.process?.stdin?.writable) return reject(new Error("MCP transport is closed"))
        state.process.stdin.write(serializeMessage(message), (error) => (error ? reject(error) : resolve()))
      }),
    close: () =>
      (state.closing ??= (async () => {
        const child = state.process
        if (!child) return
        try {
          child.stdin?.end()
          await Promise.race([state.closed, new Promise<void>((resolve) => setTimeout(resolve, 100))])
          if (child.pid && process.platform === "win32") {
            await new Promise<void>((resolve) =>
              execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => resolve()),
            )
          }
          if (child.pid && process.platform !== "win32") {
            // The group can outlive its leader; kill it even if the direct child exited.
            for (const signal of ["SIGTERM", "SIGKILL"] as const) {
              try {
                process.kill(-child.pid, signal)
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw new Error("MCP process cleanup failed")
              }
              if (signal === "SIGTERM")
                await Promise.race([state.closed, new Promise<void>((resolve) => setTimeout(resolve, 100))])
            }
          }
          if (state.closed)
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error("MCP child did not close after forced shutdown")), 2_000)
              state.closed!.then(() => {
                clearTimeout(timer)
                resolve()
              }, reject)
            })
        } finally {
          child.stdout?.destroy()
          child.stderr?.destroy()
          buffer.clear()
          transport.onclose?.()
        }
      })()),
  }
  return transport

  function retire() {
    if (state.closing) return
    void transport
      .close()
      .catch((error: unknown) => transport.onerror?.(error instanceof Error ? error : new Error("MCP cleanup failed")))
  }
}

/** Bound each wire frame, including a partial frame following a complete one. */
export class Framing {
  private readonly buffer = new ReadBuffer()
  private bytes = 0
  constructor(private readonly limit = 16 * 1024 * 1024) {}
  append(chunk: Buffer) {
    for (let offset = 0; offset < chunk.length; ) {
      const newline = chunk.indexOf(10, offset)
      const end = newline < 0 ? chunk.length : newline + 1
      this.bytes += end - offset
      if (this.bytes > this.limit) throw new Error("MCP stdio message exceeds its byte limit")
      if (newline >= 0) this.bytes = 0
      offset = end
    }
    this.buffer.append(chunk)
  }
  readMessage() {
    return this.buffer.readMessage()
  }
  clear() {
    this.buffer.clear()
    this.bytes = 0
  }
}
