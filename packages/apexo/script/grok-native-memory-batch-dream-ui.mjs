import { openComposerAction } from "./grok-composer-actions.mjs"
import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { mkdir, readFile, writeFile, rm } from "node:fs/promises"
import { createServer, request } from "node:http"
import { basename, join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { poll, deadline } from "./grok-shell-fixture.mjs"
import { startMemoryOperationUiFixture } from "./grok-memory-batch-dream-ui-fixture.mjs"
const kind = process.argv[2] ?? "browser"
const deferred = process.argv.includes("--deferred")
const fixture = await startMemoryOperationUiFixture({ deferred })
const { runtime, repo } = fixture
const previewGate = { enabled: false, entered: false, release: undefined }
const statusGate = { enabled: false, entered: false, release: undefined }
const requests = []
const server = createServer((incoming, response) => {
  const chunks = []
  incoming.on("data", (chunk) => chunks.push(chunk))
  response.on("finish", () =>
    requests.push({
      method: incoming.method,
      path: incoming.url,
      status: response.statusCode,
      body: Buffer.concat(chunks).toString(),
    }),
  )
  const url = new URL(incoming.url, "http://localhost")
  const document = incoming.headers.accept?.includes("text/html")
  if (document || url.pathname.startsWith("/assets/") || /favicon|apple-touch-icon/.test(url.pathname)) {
    const file = Bun.file(join(repo, "packages/app/dist", document ? "index.html" : url.pathname))
    void file.arrayBuffer().then(
      (content) => {
        response.writeHead(200, { "content-type": file.type })
        response.end(Buffer.from(content))
      },
      () => {
        response.writeHead(404)
        response.end()
      },
    )
    return
  }
  const target = new URL(runtime.url)
  const upstream = request(
    {
      hostname: target.hostname,
      port: target.port,
      path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, host: target.host },
      agent: false,
    },
    (reply) => {
      const gate =
        incoming.method === "GET"
          ? url.pathname.endsWith("/memory/recovery") && previewGate.enabled
            ? previewGate
            : url.pathname.endsWith("/memory/operation") && statusGate.enabled
              ? statusGate
              : undefined
          : undefined
      if (gate) {
        gate.enabled = false
        gate.entered = true
        const chunks = []
        reply.on("data", (chunk) => chunks.push(chunk))
        reply.on("end", () => {
          void gate.release.promise.then(() => {
            if (!response.destroyed) {
              response.writeHead(reply.statusCode, reply.headers)
              response.end(Buffer.concat(chunks))
            }
          })
        })
        response.on("close", () => reply.destroy())
        return
      }
      response.writeHead(reply.statusCode, reply.headers)
      reply.pipe(response)
      response.on("close", () => reply.destroy())
    },
  )
  upstream.on("error", () => {
    if (!response.headersSent) response.writeHead(502)
    response.end()
  })
  response.on("close", () => upstream.destroy())
  incoming.pipe(upstream)
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
const scopeServer = createServer(server.listeners("request")[0])
await new Promise((resolve) => scopeServer.listen(0, "127.0.0.1", resolve))
const browserSession = `native-memory-operations-${kind}-${basename(runtime.output)}`
const history = []
const native = { child: undefined, exited: undefined, port: undefined }
const nativeLogs = []
if (kind === "native") {
  const appData = join(runtime.output, "native-app-data")
  await mkdir(join(appData, "com.apexolab.desktop.dev"), { recursive: true })
  await writeFile(
    join(appData, "com.apexolab.desktop.dev/apexo.settings"),
    JSON.stringify({ firstLaunchOnboardingComplete: true }),
  )
  const desktop = join(repo, "packages/desktop")
  const wrapper = join(runtime.output, "native.cjs")
  await writeFile(
    wrapper,
    `const {app}=require('electron');console.log('Memory fixture initial app path:',app.getAppPath());if(!${JSON.stringify(process.argv.includes("--probe-original"))})app.setAppPath(${JSON.stringify(desktop)});console.log('Memory fixture corrected app path:',app.getAppPath());app.setPath('appData',${JSON.stringify(appData)});import(${JSON.stringify(pathToFileURL(join(desktop, "out/main/index.js")).href)});`,
  )
  const reservation = createServer()
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve))
  native.port = reservation.address().port
  await new Promise((resolve) => reservation.close(resolve))
  native.child = spawn(
    join(
      desktop,
      "node_modules/electron/dist",
      (await readFile(join(desktop, "node_modules/electron/path.txt"), "utf8")).trim(),
    ),
    [wrapper, `--remote-debugging-port=${native.port}`],
    {
      cwd: runtime.directory,
      env: {
        ...runtime.env,
        SHELL: "/bin/sh",
        APEXO_PORT: "",
        APEXO_TEST_ONBOARDING: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  native.exited = new Promise((resolve) => native.child.once("exit", resolve))
  native.child.stdout.on("data", (chunk) => nativeLogs.push(chunk))
  native.child.stderr.on("data", (chunk) => nativeLogs.push(chunk))
}
const command = async (...args) => {
  const result = await promisify(execFile)(
    process.env.APEXO_AGENT_BROWSER ?? "bunx",
    [
      ...(process.env.APEXO_AGENT_BROWSER ? [] : ["agent-browser"]),
      "--session",
      browserSession,
      ...(kind === "native"
        ? ["--cdp", String(native.port)]
        : [
            "--executable-path",
            process.env.CHROMIUM_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          ]),
      ...args,
    ],
    { timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
  )
  history.push({ args, output: result.stdout })
  return result.stdout
}
const checks = []
const before = runtime.calls.length
const browserUrl = `http://127.0.0.1:${server.address().port}`
const scopeUrl = `http://127.0.0.1:${scopeServer.address().port}`
const savedServers = {
  list: [browserUrl, scopeUrl].map((url) => ({ type: "http", http: { url } })),
  projects: {},
  lastProject: {},
  recentlyClosed: {},
}
const route = (session, url = browserUrl) => `/server/${Buffer.from(url).toString("base64url")}/session/${session.id}`
const go = async (session, controls = true, url = browserUrl) => {
  await command(
    "eval",
    kind === "native"
      ? `(()=>{const link=document.createElement("a");link.href=${JSON.stringify(route(session, url))};link.setAttribute("link","");document.body.append(link);link.click();link.remove()})()`
      : `history.pushState({},"",${JSON.stringify(route(session, url))});dispatchEvent(new PopStateEvent("popstate"))`,
  )
  if (controls) await command("wait", '[data-action="composer-more"]')
}
const text = () => command("eval", "document.body.innerText")
const memoryText = () => command("eval", 'document.querySelector("[data-component=memory-browser]")?.innerText ?? ""')
const show = async () => {
  await openComposerAction(command, "memory")
  await command("wait", '[data-component="memory-browser"]')
}
try {
  if (kind === "native") {
    await poll(
      () =>
        fetch(`http://127.0.0.1:${native.port}/json/list`)
          .then((r) => r.json())
          .then((tabs) => tabs.some((tab) => tab.type === "page"))
          .catch(() => false),
      "native Memory window",
    )
    await command("wait", "--fn", "!!window.api?.awaitInitialization")
    await command("eval", "window.api.awaitInitialization()")
    await command("eval", `window.api.setDefaultServerUrl(${JSON.stringify(browserUrl)})`)
    await command(
      "eval",
      `window.api.storeSet("apexo.global.dat","server",${JSON.stringify(JSON.stringify(savedServers))})`,
    )
    await command(
      "eval",
      `(async()=>{const id=await window.api.getWindowID();localStorage.setItem('apexo.desktop.window.'+id+'.last-active-url',${JSON.stringify(route(fixture.session))});return true})()`,
    )
    await command("reload")
  } else {
    await command("open", `${browserUrl}${route(fixture.session)}`)
    await command(
      "eval",
      `localStorage.setItem("apexo.global.dat:server",${JSON.stringify(JSON.stringify(savedServers))})`,
    )
    await command("reload")
  }
  const view = () => command("eval", 'document.querySelector("[data-component=memory-operations]")?.innerText ?? ""')
  const open = async () => {
    await show()
    await command("click", '[data-action="memory-operations-open"]')
    await command("wait", '[data-component="memory-operations"]')
    await ready()
  }
  const ready = () =>
    command("wait", "--fn", 'document.querySelector("[data-action=memory-operation-prepare]")?.disabled === false')
  const choose = async (choice) => {
    await ready()
    await command("select", '[data-action="memory-operation-choice"]', choice)
  }
  const prepare = async (choice) => {
    await choose(choice)
    await command("click", '[data-action="memory-operation-prepare"]')
    await ready()
  }
  const rows = () => runtime.api(`${fixture.root}/operation`)
  const waitResult = async (operation, expected) => {
    const row = await poll(
      async () =>
        (await rows()).find(
          (row) => row.kind === operation && row.state === "finished" && row.result.status === expected,
        ),
      `${operation} ${expected}`,
      20000,
    )
    await command("wait", `[data-operation-id="${row.id}"]`)
    return row
  }
  await command("wait", '[data-action="composer-more"]')
  await command("fill", '[contenteditable="true"]', "/dream")
  await command("press", "Enter")
  await command("wait", '[data-component="memory-operations"]')
  await ready()
  assert.equal(runtime.calls.length, before)
  checks.push("dream-slash-opens-passive-confirmed-action-view")
  await prepare("dream")
  const dream = await waitResult("dream", deferred ? "retry_required" : "completed")
  assert.equal(fixture.state.dream, 1)
  assert.match(await readFile(fixture.file, "utf8"), /BATCH_DREAM_UI_RESULT/)
  checks.push("explicit-native-batch-dream-publishes-visible-result")
  await command("click", `[data-operation-id="${dream.id}"]`)
  await ready()
  await command("wait", "--fn", 'document.querySelector("[data-action=memory-operation-retry]")?.disabled === false')
  await command("wait", '[data-component="memory-operation-detail"] [role="status"]')
  await command(
    "wait",
    "--fn",
    `document.querySelector("[data-component=memory-batch-outcome]")?.textContent.includes("Deferred notes: ${deferred ? 1 : 0} · Unplaced notes archived: 0")`,
  )
  if (deferred) {
    await command(
      "wait",
      "--fn",
      `(() => {
      const detail = document.querySelector('[data-component="memory-operation-detail"]')
      return detail?.querySelectorAll('[data-component="memory-batch-outcome"]').length === 1 &&
        detail.querySelector('[role="status"]')?.textContent.includes('Deferred notes: 1') &&
        !detail.textContent.includes('This operation requires an explicit retry.')
    })()`,
    )
    checks.push("settled-deferred-status-shows-counts-once-and-new-dream-action")
  }
  await command("screenshot", join(runtime.output, "batch-dream-completed.png"))
  await command("click", '[data-action="memory-operation-retry"]')
  await ready()
  await poll(
    async () => (await rows()).some((row) => row.retryOf === dream.id && row.state === "finished"),
    "server-derived original retry",
    20000,
  )
  assert.equal(fixture.state.dream, 1)
  checks.push("server-derived-retry-preserves-original-plan-without-provider-replay")
  if (deferred) {
    for (let attempt = 2; attempt <= 3; attempt++) {
      await command(
        "wait",
        "--fn",
        'document.querySelector("[data-action=memory-operation-dream-deferred]")?.disabled === false',
      )
      await command("click", '[data-action="memory-operation-dream-deferred"]')
      await ready()
      const next = await poll(
        async () =>
          (await rows()).find(
            (row) =>
              row.kind === "dream" &&
              row.state === "finished" &&
              !row.retryOf &&
              row.id !== dream.id &&
              row.result.unplaceable === (attempt === 3 ? 1 : 0) &&
              row.result.processed === 0,
          ),
        "new independent deferral attempt",
        20000,
      )
      await command("click", `[data-operation-id="${next.id}"]`)
      await ready()
      await command(
        "wait",
        "--fn",
        `document.querySelector("[data-component=memory-batch-outcome]")?.textContent.includes("Deferred notes: ${attempt === 3 ? 0 : 1} · Unplaced notes archived: ${attempt === 3 ? 1 : 0}")`,
      )
      assert.equal(next.result.status, attempt === 3 ? "completed" : "retry_required")
    }
    assert.equal(fixture.state.dream, 3)
    await command("screenshot", join(runtime.output, "batch-dream-unplaceable.png"))
    checks.push("mixed-pending-and-third-attempt-unplaceable-counts-visible")
  }
  const records = await fixture.records()
  assert.ok(!records.some((item) => item.path.includes("/experimental/") && item.path.includes("memory")))
  assert.ok(
    requests.some(
      (item) =>
        item.method === "POST" && item.path.includes("/memory/retry") && JSON.parse(item.body).retryOf === dream.id,
    ),
  )
  checks.push("canonical-native-api-only-with-server-derived-retry")
  console.log(JSON.stringify({ kind, checks, providerCalls: runtime.calls.length, output: runtime.output }, null, 2))
} catch (error) {
  await command("eval", "document.body.innerText")
    .then((value) => writeFile(join(runtime.output, "failure.txt"), value))
    .catch(() => {})
  await command("screenshot", join(runtime.output, "failure.png")).catch(() => {})
  throw error
} finally {
  previewGate.release?.resolve()
  statusGate.release?.resolve()
  await command("close").catch(() => {})
  if (native.child && native.child.exitCode === null) {
    native.child.kill("SIGTERM")
    await deadline(native.exited, 15000, "Memory native cleanup").catch(async () => {
      native.child.kill("SIGKILL")
      await native.exited
    })
  }
  if (kind === "native") await writeFile(join(runtime.output, "native.log"), Buffer.concat(nativeLogs))
  scopeServer.closeAllConnections()
  await new Promise((resolve) => scopeServer.close(resolve))
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await fixture.close()
  await writeFile(
    join(runtime.output, "memory-operations-ui.json"),
    JSON.stringify({ checks, history, requests }, null, 2),
  )
  console.error(`Memory operation UI evidence: ${runtime.output}`)
}
