import { on } from "node:events"
import { parentPort, workerData } from "node:worker_threads"
import quickjs from "@jitl/quickjs-singlefile-cjs-release-sync"
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core"
import { WorkflowLimits } from "./limits"
import type { WorkflowJsRunner } from "./js-runner"

const instructionTimeoutMs = 10_000

// Only JSON crosses the WebAssembly boundary. The script receives JavaScript
// functions created inside QuickJS, so it can't reach host callbacks or objects.
const bootstrap = `
(() => {
  "use strict";
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const pending = [];
  let active;
  let nextId = 0;
  let terminal;
  const EXIT = Object.freeze({});

  for (const fn of [function () {}, async function () {}, function* () {}, async function* () {}]) {
    Object.defineProperty(Object.getPrototypeOf(fn), "constructor", { value: undefined });
  }
  delete globalThis.eval;
  delete globalThis.Function;

  const normalizePauseKind = (value) => {
    if (["user", "back_off", "no_progress", "verification", "infra"].includes(value)) return value;
    if (value === "backoff") return "back_off";
    if (value === "blocked") return "verification";
    throw new TypeError("Unknown workflow pause kind: " + String(value));
  };

  const normalizeAgentTask = (input, options = {}) => {
    const task = typeof input === "string" ? options : input;
    if (!task || typeof task !== "object" || Array.isArray(task)) {
      throw new TypeError("Agent options must be an object");
    }
    const keys = {
      resumeFrom: "resume_from",
      isolationWorktree: "isolation_worktree",
      agentType: "agent_type",
      capabilityMode: "capability_mode",
      outputSchema: "output_schema",
    };
    const normalized = Object.fromEntries(Object.entries(task).flatMap(([key, value]) =>
      value === undefined ? [] : [[Object.hasOwn(keys, key) ? keys[key] : key, value]],
    ));
    if (typeof input === "string") normalized.prompt = input;
    return normalized;
  };

  const rpc = (kind, payload) => new Promise((resolve, reject) => {
    if (terminal) throw EXIT;
    const value = stringify(payload) ?? "null";
    if (nextId >= ${WorkflowLimits.hostCalls}) throw new Error("Workflow host-call limit exceeded");
    const id = nextId++;
    const line = stringify({ type: "call", id, kind, payload: parse(value) });
    pending.push({ id, line, resolve, reject });
  });

  const agent = (prompt, options) => rpc("agent", normalizeAgentTask(prompt, options));
  const parallel = async (tasks) => {
    if (!Array.isArray(tasks)) throw new TypeError("parallel expects an array of tasks");
    return rpc("parallel", tasks.map((task) => normalizeAgentTask(task)));
  };
  const readScratchFile = (value) => rpc("read_scratch_file", { value: String(value) });
  const writeScratchFile = (name, content) => rpc("write_scratch_file", { name: String(name), content: String(content) });
  const renderTemplate = (name, vars = {}) => rpc("render_template", { name: String(name), vars });
  const gitDiffSince = (value) => rpc("git_diff_since", { value: String(value) });
  const awaitUser = async (kind, message) => rpc("await_user", { kind: normalizePauseKind(kind), message: String(message) });
  const jsonEncode = (value) => {
    const encoded = stringify(value);
    if (encoded === undefined) throw new TypeError("Value is not JSON-serializable");
    return encoded;
  };
  const jsonDecode = (value) => parse(String(value));
  const result = (value) => '{"type":"complete","value":' + jsonEncode(value === undefined ? null : value) + '}';

  Object.assign(globalThis, {
    agent, spawnAgent: agent, parallel, spawnParallel: parallel,
    phase: (value) => rpc("phase", { value: String(value) }),
    log: (value) => rpc("log", { value: String(value) }),
    budget: () => rpc("budget", null),
    readScratchFile, read_scratch_file: readScratchFile,
    writeScratchFile, write_scratch_file: writeScratchFile,
    renderTemplate, render_template: renderTemplate,
    gitDiffSince, git_diff_since: gitDiffSince,
    awaitUser, await_user: awaitUser,
    jsonEncode, json_encode: jsonEncode,
    jsonDecode, json_decode: jsonDecode,
    pause(kind, message) {
      terminal = stringify({ type: "paused", kind: normalizePauseKind(kind), message: String(message) });
      throw EXIT;
    },
    complete(value) {
      terminal = result(value);
      throw EXIT;
    },
  });

  return {
    async start(script, argsJson) {
      globalThis.args = parse(argsJson);
      try {
        const value = await script();
        terminal ??= result(value);
      } catch (error) {
        terminal ??= stringify({ type: "error", message: String(error?.message ?? error) });
      }
    },
    next() {
      if (terminal) return terminal;
      active = pending.shift();
      return active?.line;
    },
    respond(raw) {
      const reply = parse(raw);
      if (!active || active.id !== reply.id) throw new Error("Host reply sequence mismatch");
      if (typeof reply.error === "string") active.reject(new Error(reply.error));
      else active.resolve(reply.value ?? null);
      active = undefined;
    },
  };
})()
`

const port = parentPort
if (!port) throw new Error("JavaScript workflow worker requires a parent")
const request: WorkflowJsRunner.Request = workerData

try {
  if (typeof request.script !== "string" || Buffer.byteLength(request.script) > 512_000)
    throw new Error("Missing or oversized JavaScript workflow script")

  const module = await newQuickJSWASMModuleFromVariant(quickjs)
  using runtime = module.newRuntime({ memoryLimitBytes: 32 * 1024 * 1024, maxStackSizeBytes: 512 * 1024 })
  using context = runtime.newContext()
  let deadline = performance.now() + instructionTimeoutMs
  runtime.setInterruptHandler(() => performance.now() >= deadline)

  const source = '(async () => {\n"use strict";\n' + request.script + "\n})"
  if (request.validate) {
    using bytecode = context.unwrapResult(context.evalCode(source, "workflow.js", { compileOnly: true }))
    port.postMessage(JSON.stringify({ type: "validated" }))
  }

  if (!request.validate) {
    using bridge = context.unwrapResult(context.evalCode(bootstrap, "workflow-runtime.js"))
    using script = context.unwrapResult(context.evalCode(source, "workflow.js"))
    using args = context.newString(JSON.stringify(request.args ?? null))
    using start = context.getProp(bridge, "start")
    using next = context.getProp(bridge, "next")
    using respond = context.getProp(bridge, "respond")
    using started = context.unwrapResult(context.callFunction(start, bridge, script, args))

    // A pending Promise can make progress only through a guest job or a host reply.
    // Bound each guest turn independently of the time spent in a host operation.
    const sendNext = () => {
      while (runtime.hasPendingJob()) {
        context.unwrapResult(runtime.executePendingJobs(256))
        if (performance.now() >= deadline) throw new Error("JavaScript workflow exceeded its execution time limit")
      }
      using message = context.unwrapResult(context.callFunction(next, bridge))
      if (context.typeof(message) !== "string")
        throw new Error("JavaScript workflow is waiting without a pending host call")
      const line = context.getString(message)
      if (Buffer.byteLength(line) > WorkflowLimits.valueBytes + 1024)
        throw new Error("Workflow interpreter message capacity exceeded")
      port.postMessage(line)
      return JSON.parse(line).type === "call"
    }

    if (sendNext()) {
      for await (const [reply] of on(port, "message")) {
        deadline = performance.now() + instructionTimeoutMs
        using raw = context.newString(reply)
        using returned = context.unwrapResult(context.callFunction(respond, bridge, raw))
        if (!sendNext()) break
      }
    }
  }
} catch (error) {
  port.postMessage(JSON.stringify({ type: "error", message: error instanceof Error ? error.message : String(error) }))
} finally {
  port.close()
}
