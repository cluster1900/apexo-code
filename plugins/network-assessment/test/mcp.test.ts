import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")

function createRpcClient(command, env) {
  const child = spawn(command, [], {
    cwd: root,
    env: env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
  })
  let buffer = ""
  const pending = new Map()
  let stderr = ""
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8")
  })
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8")
    for (;;) {
      const idx = buffer.indexOf("\n")
      if (idx === -1) break
      const line = buffer.slice(0, idx).replace(/\r$/, "").trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id)
        pending.delete(msg.id)
        resolve(msg)
      }
    }
  })

  let nextId = 1
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`RPC timeout for ${method}; stderr=${stderr}`))
      }, 15_000)
      pending.set(id, (msg) => {
        clearTimeout(timer)
        resolve(msg)
      })
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
    })

  const notify = (method, params = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`)
  }

  const close = () =>
    new Promise((resolve) => {
      child.once("exit", (code) => resolve({ code, stderr }))
      child.stdin.end()
    })

  return { request, notify, close }
}

test("MCP stdio server completes handshake, lists tools, executes read-only tools, and exits cleanly", async () => {
  const localServer = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      return new Response("ok", { status: 200 })
    },
  })
  const rpc = createRpcClient(path.join(root, "bin/mcp"), {
    ...process.env,
    APEXO_NETWORK_RUNTIME: process.execPath,
    HTTPS_PROXY: "http://secretuser:secretpass@127.0.0.1:1",
  })
  try {
    const init = await rpc.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    })
    expect(init.result.protocolVersion).toBe("2025-03-26")
    expect(init.result.serverInfo.name).toBe("network-assessment")
    expect(init.result.capabilities).toEqual({ tools: {} })

    rpc.notify("notifications/initialized")
    const ping = await rpc.request("ping")
    expect(ping.result).toEqual({})

    const list = await rpc.request("tools/list")
    const names = list.result.tools.map((t) => t.name)
    expect(names).toEqual([
      "assess_all",
      "inspect_vpn",
      "inspect_local",
      "inspect_dns_proxy",
      "probe_connectivity",
    ])

    const dnsProxyRes = await rpc.request("tools/call", {
      name: "inspect_dns_proxy",
      arguments: { timeout_ms: 1500 },
    })
    expect(dnsProxyRes.result.isError).toBeUndefined()
    const dnsProxyText = dnsProxyRes.result.content[0].text
    expect(dnsProxyText).not.toContain("secretpass")
    expect(dnsProxyText).not.toContain("secretuser")
    const dnsProxy = JSON.parse(dnsProxyText)
    expect(dnsProxy.envProxy.enabled).toBe(true)
    expect(dnsProxy.consistency.unreachableProxies.some((p) => p.port === 1)).toBe(true)

    const assessRes = await rpc.request("tools/call", {
      name: "assess_all",
      arguments: {
        include_external: false,
        include_ports: false,
        targets: [`http://127.0.0.1:${localServer.port}/health`],
        timeout_ms: 2000,
      },
    })
    expect(assessRes.result.isError).toBeUndefined()
    const report = JSON.parse(assessRes.result.content[0].text)
    expect(report.local.host.platform).toBe(process.platform)
    expect(report.connectivity.externalSkipped).toBe(true)
    expect(report.connectivity.customTargets).toHaveLength(1)
    expect(report.connectivity.customTargets[0]).toMatchObject({ ok: true, statusCode: 200 })

    const unknown = await rpc.request("tools/call", { name: "does_not_exist", arguments: {} })
    expect(unknown.result.isError).toBe(true)

    const badMethod = await rpc.request("unknown/method")
    expect(badMethod.error.code).toBe(-32601)
  } finally {
    localServer.stop(true)
    const closed = await rpc.close()
    expect(closed.code).toBe(0)
    expect(closed.stderr).toBe("")
  }
})

test("standalone bin/assess CLI outputs clean JSON and Markdown without external network", () => {
  const res = Bun.spawnSync([path.join(root, "bin/assess"), "--json", "--no-external", "--no-ports"], {
    env: { ...process.env, APEXO_NETWORK_RUNTIME: process.execPath },
  })
  expect(res.exitCode).toBe(0)
  expect(res.stderr.toString()).toBe("")
  const parsed = JSON.parse(res.stdout.toString())
  expect(parsed.local.host.platform).toBe(process.platform)
  expect(parsed.vpn).toBeDefined()
  expect(parsed.dnsProxy).toBeDefined()

  const md = Bun.spawnSync([path.join(root, "bin/assess"), "--markdown", "--no-external", "--no-ports"], {
    env: { ...process.env, APEXO_NETWORK_RUNTIME: process.execPath },
  })
  expect(md.exitCode).toBe(0)
  expect(md.stdout.toString()).toContain("# Local Network & VPN Assessment Report")
})
