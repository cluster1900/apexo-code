// Count actual Task, Process and Schedule list requests while idle and with the real manager open.
import assert from "node:assert/strict"
import { Terminal } from "@xterm/headless"
import { execFile } from "node:child_process"
import { createServer, request } from "node:http"
import { basename, join, resolve } from "node:path"
import { promisify } from "node:util"
import { startTaskUiFixture } from "./grok-task-ui-fixture.mjs"
import { deadline, poll } from "./grok-shell-fixture.mjs"

const fixture = await startTaskUiFixture()
const { runtime, repo } = fixture
const mode = process.argv[2] ?? "browser"
const duration = 8_000
const session = (await runtime.api("/api/session", { location: { directory: runtime.directory } })).data
const count = async (id = session.id) => {
  const prefix = `/api/session/${id}/`
  const records = await fixture.records()
  return Object.fromEntries(
    ["task", "process", "schedule"].map((domain) => [
      domain,
      records.filter((row) => row.method === "GET" && row.path === prefix + domain).length,
    ]),
  )
}
const results = []
const sample = async (state, id = session.id) => {
  const start = await count(id)
  await Bun.sleep(duration)
  const end = await count(id)
  const requests = Object.fromEntries(Object.keys(start).map((domain) => [domain, end[domain] - start[domain]]))
  results.push({
    state,
    duration,
    requests,
    total: Object.values(requests).reduce((total, current) => total + current, 0),
  })
}
const ready = (id = session.id) =>
  poll(async () => Object.values(await count(id)).every((value) => value > 0), "initial task list")
const verify = process.argv.includes("--verify")
let browser, child, server
try {
  if (mode === "browser") {
    server = createServer((incoming, response) => {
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
    const browserURL = `http://127.0.0.1:${server.address().port}`
    const name = `task-poll-${basename(runtime.output)}`
    browser = async (...args) =>
      (
        await promisify(execFile)(
          "bunx",
          [
            "agent-browser",
            "--session",
            name,
            "--executable-path",
            process.env.CHROMIUM_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            ...args,
          ],
          { timeout: 45000 },
        )
      ).stdout
    await browser("open", `${browserURL}/server/${Buffer.from(browserURL).toString("base64url")}/session/${session.id}`)
    await browser("wait", '[data-action="session-tasks"]')
    await ready()
    await sample("idle-closed")
    await browser("click", '[data-action="session-tasks"]')
    await browser("wait", '[data-component="background-tasks"]')
    await sample("idle-open")
    await browser("press", "Escape")
    await browser("wait", "--fn", `!document.querySelector('[data-component="background-tasks"]')`)
    await sample("idle-after-close")
    if (verify) {
      const old = await count()
      const active = fixture.session.id
      const route = `/server/${Buffer.from(browserURL).toString("base64url")}/session/${active}`
      await browser(
        "eval",
        `history.pushState(null,'',${JSON.stringify(route)});window.dispatchEvent(new PopStateEvent('popstate'));true`,
      )
      await browser("wait", '[data-action="session-tasks"]')
      await ready(active)
      await browser("click", '[data-action="session-tasks"]')
      await browser("wait", '[data-task-status="running"]')
      await browser("wait", '[data-task-status="interrupted"]')
      await browser("press", "Escape")
      await browser("wait", "--fn", `!document.querySelector('[data-component="background-tasks"]')`)
      await sample("active-after-switch", active)
      assert.ok(results.at(-1).total >= 6, "an active session continues to refresh with the manager closed")
      assert.deepEqual(await count(), old, "the previous session no longer polls")
      const before = await count(active)
      await browser(
        "eval",
        `Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange')); true`,
      )
      await sample("active-hidden", active)
      assert.equal(results.at(-1).total, 0, "hidden document pauses periodic polling")
      await browser("eval", `delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true`)
      await poll(async () => (await count(active)).task > before.task, "visible document refreshes", 5_000)
    }
  } else {
    assert.ok(mode === "fullscreen" || mode === "mini")
    const mini = mode === "mini"
    const terminal = new Terminal({ cols: 140, rows: 45, allowProposedApi: true })
    const plain = () =>
      Array.from({ length: terminal.rows }, (_, row) =>
        terminal.buffer.active.getLine(terminal.buffer.active.viewportY + row)?.translateToString(true),
      ).join("\n")
    const decoder = new TextDecoder()
    child = Bun.spawn(
      [
        process.execPath,
        resolve("src/index.ts"),
        "attach",
        runtime.url,
        ...(mini ? ["--mini", "--no-replay"] : []),
        "--session-protocol",
        "native",
        "--dir",
        runtime.directory,
        "--session",
        session.id,
      ],
      {
        env: { ...runtime.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
        terminal: {
          cols: 140,
          rows: 45,
          data(pty, bytes) {
            const text = decoder.decode(bytes, { stream: true })
            terminal.write(text)
            if (text.includes("\x1b[6n")) pty.write("\x1b[1;1R")
          },
        },
      },
    )
    await poll(() => plain().includes(mini ? "ctrl+p" : "0 running"), "task status ready", 30_000)
    await ready()
    await sample("idle-closed")
    child.terminal.write("\x1b[200~/tasks\x1b[201~")
    await poll(
      () =>
        plain()
          .split("\n")
          .some((line) => line.includes("/tasks") && !line.includes("running")),
      "typed task command",
    )
    child.terminal.write("\r")
    await poll(() => plain().includes("No tasks in this session"), "task dialog open", 15_000).catch((error) => {
      console.log(plain())
      throw error
    })
    await sample("idle-open")
    child.terminal.write("\x1b")
    await poll(() => !plain().includes("No tasks in this session"), "task dialog closed")
    await sample("idle-after-close")
    if (verify) {
      const before = await count()
      child.terminal.write("\x1b[O")
      await sample("idle-unfocused")
      assert.equal(results.at(-1).total, 0, "unfocused terminal stops polling")
      child.terminal.write("\x1b[I")
      await poll(async () => (await count()).task > before.task, "terminal focus refreshes", 5_000)
      const active = fixture.session.id
      const previousActive = await count(active)
      const switchStart = (await fixture.records()).length
      const command = mini ? "/new" : `/resume ${active}`
      child.terminal.write(`\x1b[200~${command}\x1b[201~`)
      await poll(() => plain().includes(mini ? "/new" : "/resume"), "typed session switch command")
      child.terminal.write("\r")
      if (mini) {
        const newID = await poll(
          async () => {
            const match = plain().match(/new session (ses_[A-Za-z0-9]+)/)
            return match && (await count(match[1])).task > 0 ? match[1] : undefined
          },
          "new mini session refreshes promptly",
          10_000,
        )
        assert.notEqual(newID, session.id)
      } else {
        await poll(
          async () => (await count(active)).task > previousActive.task,
          "resumed terminal session refreshes promptly",
        )
        await poll(() => plain().includes("1 running"), "active task status after session switch")
      }
      const old = await count()
      if (!mini) {
        await sample("active-after-switch", active)
        assert.ok(results.at(-1).total >= 6, "active terminal session keeps refreshing")
      } else await Bun.sleep(duration)
      assert.deepEqual(await count(), old, "the previous terminal session no longer polls")
    }
  }
  if (verify) {
    assert.ok(results[0].total <= 3, "closed idle manager uses the slow cadence")
    assert.ok(results[1].total <= Math.ceil(duration / 2_000) * 3 + 3, "open manager has one list poller")
    assert.ok(results[2].total <= 3, "closing the manager resumes the slow cadence")
  }
  console.log(JSON.stringify({ mode, results }, null, 2))
} finally {
  await browser?.("close").catch(() => {})
  if (server) {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
  if (child) {
    child.kill("SIGTERM")
    await deadline(child.exited, 10000, "owned terminal exit").catch(async () => {
      child.kill("SIGKILL")
      await child.exited
    })
    child.terminal?.close()
  }
  await fixture.close()
}
