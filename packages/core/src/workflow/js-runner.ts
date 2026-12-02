export * as WorkflowJsRunner from "./js-runner"

import { Effect, Schema } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { AppProcess } from "../process"
import { WorkflowStore } from "./store"

/**
 * Isolated JavaScript workflow runner speaking the exact same JSONL protocol v1
 * as `apexo-workflow-script`. Runs inside a child subprocess with stripped env
 * and a `node:vm` context with string/wasm code generation disabled.
 */
const WORKER_SOURCE = `
"use strict";
const vm = require("node:vm");
const readline = require("node:readline");

const MAX_SCRIPT_BYTES = 512000;
const MAX_HOST_CALLS = 10000;
const SYNC_TIMEOUT_MS = 10000;

function writeLine(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

function normalizePauseKind(value) {
  if (typeof value !== "string") return null;
  if (value === "user" || value === "back_off" || value === "no_progress" || value === "verification" || value === "infra") {
    return value;
  }
  if (value === "backoff") return "back_off";
  if (value === "blocked") return "verification";
  return null;
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let started = false;
let cancelled = false;
let finished = false;
let terminal = null;
let nextId = 0;
let inFlight = null;
const pending = [];

function exitWith(obj, code) {
  if (finished) return;
  finished = true;
  rl.close();
  writeLine(obj);
  process.exit(code);
}

function failPending(message) {
  if (inFlight) {
    const active = inFlight;
    inFlight = null;
    active.onFail(message);
  }
  while (pending.length > 0) {
    const next = pending.shift();
    next.onFail(message);
  }
}

function pump() {
  if (finished || cancelled || terminal || inFlight || pending.length === 0) return;
  const item = pending.shift();
  const id = nextId++;
  if (id >= MAX_HOST_CALLS) {
    item.onFail("Workflow host-call limit exceeded");
    return;
  }
  let payload;
  try {
    payload = JSON.parse(item.payloadJson);
  } catch (err) {
    item.onFail("Invalid workflow host-call payload: " + String(err && err.message ? err.message : err));
    pump();
    return;
  }
  inFlight = { id, onDone: item.onDone, onFail: item.onFail };
  writeLine({ type: "call", id, kind: item.kind, payload });
}

function start(rawLine) {
  let req;
  try {
    req = JSON.parse(rawLine);
  } catch (err) {
    exitWith({ type: "error", message: String(err && err.message ? err.message : err) }, 1);
    return;
  }
  if (!req || typeof req !== "object" || req.version !== 1 || typeof req.script !== "string") {
    exitWith({ type: "error", message: "Unsupported workflow protocol request" }, 1);
    return;
  }
  if (Buffer.byteLength(req.script, "utf8") > MAX_SCRIPT_BYTES) {
    exitWith({ type: "error", message: "Unsupported version or oversized script" }, 1);
    return;
  }

  const wrapped = "(async () => {\\n\\"use strict\\";\\n" + req.script + "\\n})()";
  let compiled;
  try {
    compiled = new vm.Script(wrapped, { filename: "workflow.js" });
  } catch (err) {
    exitWith({ type: "error", message: String(err && err.message ? err.message : err) }, 1);
    return;
  }

  if (req.validate === true) {
    exitWith({ type: "validated" }, 0);
    return;
  }

  const ctx = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });

  const argsJson = JSON.stringify(req.args === undefined ? null : req.args);

  Object.defineProperty(ctx, "__args__", { configurable: true, writable: true, value: argsJson });
  Object.defineProperty(ctx, "__call__", {
    configurable: true,
    writable: true,
    value: (kind, payloadJson, onDone, onFail) => {
      if (terminal) {
        onFail("__TERMINAL__");
        return;
      }
      if (cancelled) {
        onFail("Workflow cancelled");
        return;
      }
      if (typeof kind !== "string" || typeof payloadJson !== "string") {
        onFail("Invalid workflow host call");
        return;
      }
      pending.push({ kind, payloadJson, onDone, onFail });
      pump();
    },
  });
  Object.defineProperty(ctx, "__term__", {
    configurable: true,
    writable: true,
    value: (type, kind, messageOrValueJson) => {
      if (type === "complete") {
        let value = null;
        try {
          value = JSON.parse(messageOrValueJson);
        } catch (err) {
          return String(err && err.message ? err.message : err);
        }
        terminal = { type: "complete", value };
        return null;
      }
      if (type === "paused") {
        const normalized = normalizePauseKind(kind);
        if (!normalized) return "Unknown workflow pause kind: " + String(kind);
        terminal = { type: "paused", kind: normalized, message: String(messageOrValueJson) };
        return null;
      }
      return "Unsupported terminal signal";
    },
  });
  Object.defineProperty(ctx, "__pauseKind__", {
    configurable: true,
    writable: true,
    value: (kind) => normalizePauseKind(kind),
  });
  Object.defineProperty(ctx, "__finish__", {
    configurable: true,
    writable: true,
    value: (ok, payload) => {
      if (terminal) {
        exitWith(terminal, 0);
        return;
      }
      if (!ok) {
        exitWith({ type: "error", message: String(payload || "Workflow script failed") }, 1);
        return;
      }
      let value = null;
      try {
        value = JSON.parse(payload);
      } catch (err) {
        exitWith({ type: "error", message: String(err && err.message ? err.message : err) }, 1);
        return;
      }
      exitWith({ type: "complete", value }, 0);
    },
  });

  const bootstrap = \`
    (() => {
      "use strict";
      const callHost = __call__;
      const termHost = __term__;
      const pauseKindHost = __pauseKind__;
      const finishHost = __finish__;
      const rawArgs = __args__;
      delete globalThis.__call__;
      delete globalThis.__term__;
      delete globalThis.__pauseKind__;
      delete globalThis.__finish__;
      delete globalThis.__args__;

      const parse = JSON.parse;
      const stringify = JSON.stringify;
      const EXIT = Object.freeze({ __apexoWorkflowExit: true });

      const normalizeOptionKeys = (input) => {
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          throw new TypeError("Agent options must be an object");
        }
        const out = {};
        const keyMap = {
          resumeFrom: "resume_from",
          isolationWorktree: "isolation_worktree",
          agentType: "agent_type",
          capabilityMode: "capability_mode",
          outputSchema: "output_schema",
        };
        for (const key of Object.keys(input)) {
          const val = input[key];
          if (val === undefined) continue;
          const mapped = Object.prototype.hasOwnProperty.call(keyMap, key) ? keyMap[key] : key;
          out[mapped] = val;
        }
        return out;
      };

      const normalizeAgentTask = (promptOrOpts, maybeOpts) => {
        if (typeof promptOrOpts === "string") {
          const base = maybeOpts === undefined ? {} : normalizeOptionKeys(maybeOpts);
          base.prompt = promptOrOpts;
          return base;
        }
        return normalizeOptionKeys(promptOrOpts);
      };

      const rpc = (kind, payload) =>
        new Promise((resolve, reject) => {
          let serialized;
          try {
            serialized = stringify(payload === undefined ? null : payload);
          } catch (err) {
            reject(new Error(String(err && err.message ? err.message : err)));
            return;
          }
          if (serialized === undefined) serialized = "null";
          callHost(
            kind,
            serialized,
            (resJson) => {
              try {
                resolve(parse(resJson));
              } catch (err) {
                reject(new Error(String(err && err.message ? err.message : err)));
              }
            },
            (errMsg) => {
              if (errMsg === "__TERMINAL__") reject(EXIT);
              else reject(new Error(String(errMsg)));
            },
          );
        });

      const agentFn = (prompt, options) => rpc("agent", normalizeAgentTask(prompt, options));
      const parallelFn = (tasks) => {
        if (!Array.isArray(tasks)) return Promise.reject(new TypeError("parallel expects an array of tasks"));
        return rpc("parallel", tasks.map((item) => normalizeAgentTask(item)));
      };
      const phaseFn = (value) => rpc("phase", { value: String(value) });
      const logFn = (value) => rpc("log", { value: String(value) });
      const readScratchFn = (value) => rpc("read_scratch_file", { value: String(value) });
      const writeScratchFn = (name, content) =>
        rpc("write_scratch_file", { name: String(name), content: String(content) });
      const renderTemplateFn = (name, vars) =>
        rpc("render_template", { name: String(name), vars: vars === undefined ? {} : vars });
      const gitDiffFn = (value) => rpc("git_diff_since", { value: String(value) });
      const budgetFn = () => rpc("budget", null);
      const awaitUserFn = (kind, message) => {
        const normalized = pauseKindHost(kind);
        if (!normalized) return Promise.reject(new Error("Unknown workflow pause kind: " + String(kind)));
        return rpc("await_user", { kind: normalized, message: String(message) });
      };
      const pauseFn = (kind, message) => {
        const err = termHost("paused", kind, String(message));
        if (err) throw new Error(err);
        throw EXIT;
      };
      const completeFn = (value) => {
        const serialized = stringify(value === undefined ? null : value);
        if (serialized === undefined) throw new TypeError("Workflow result must be JSON-serializable");
        const err = termHost("complete", "", serialized);
        if (err) throw new Error(err);
        throw EXIT;
      };
      const jsonEncodeFn = (value) => {
        const out = stringify(value);
        if (out === undefined) throw new TypeError("Value is not JSON-serializable");
        return out;
      };
      const jsonDecodeFn = (value) => parse(String(value));

      globalThis.args = parse(rawArgs);
      globalThis.agent = agentFn;
      globalThis.spawnAgent = agentFn;
      globalThis.parallel = parallelFn;
      globalThis.spawnParallel = parallelFn;
      globalThis.phase = phaseFn;
      globalThis.log = logFn;
      globalThis.read_scratch_file = readScratchFn;
      globalThis.readScratchFile = readScratchFn;
      globalThis.write_scratch_file = writeScratchFn;
      globalThis.writeScratchFile = writeScratchFn;
      globalThis.render_template = renderTemplateFn;
      globalThis.renderTemplate = renderTemplateFn;
      globalThis.git_diff_since = gitDiffFn;
      globalThis.gitDiffSince = gitDiffFn;
      globalThis.budget = budgetFn;
      globalThis.await_user = awaitUserFn;
      globalThis.awaitUser = awaitUserFn;
      globalThis.pause = pauseFn;
      globalThis.complete = completeFn;
      globalThis.json_encode = jsonEncodeFn;
      globalThis.jsonEncode = jsonEncodeFn;
      globalThis.json_decode = jsonDecodeFn;
      globalThis.jsonDecode = jsonDecodeFn;

      return (promise) => {
        Promise.resolve(promise).then(
          (result) => {
            let serialized;
            try {
              serialized = stringify(result === undefined ? null : result);
            } catch (err) {
              finishHost(false, String(err && err.message ? err.message : err));
              return;
            }
            if (serialized === undefined) {
              finishHost(false, "Workflow result must be JSON-serializable");
              return;
            }
            finishHost(true, serialized);
          },
          (err) => {
            if (err === EXIT) {
              finishHost(true, "null");
              return;
            }
            finishHost(false, String(err && err.message ? err.message : err));
          },
        );
      };
    })();
  \`;

  try {
    const attach = vm.runInContext(bootstrap, ctx, { timeout: SYNC_TIMEOUT_MS });
    const promise = compiled.runInContext(ctx, { timeout: SYNC_TIMEOUT_MS });
    attach(promise);
  } catch (err) {
    if (terminal) {
      exitWith(terminal, 0);
      return;
    }
    exitWith({ type: "error", message: String(err && err.message ? err.message : err) }, 1);
  }
}

rl.on("line", (line) => {
  if (finished) return;
  if (!started) {
    started = true;
    start(line);
    return;
  }
  let reply;
  try {
    reply = JSON.parse(line);
  } catch {
    cancelled = true;
    failPending("Host disconnected");
    return;
  }
  if (reply && reply.type === "cancel") {
    cancelled = true;
    failPending("Workflow cancelled");
    return;
  }
  if (!inFlight || reply.id !== inFlight.id) {
    exitWith({ type: "error", message: "Host reply sequence mismatch" }, 1);
    return;
  }
  const active = inFlight;
  inFlight = null;
  if (Object.prototype.hasOwnProperty.call(reply, "error") && reply.error !== undefined) {
    active.onFail(typeof reply.error === "string" ? reply.error : "Host operation failed");
  } else {
    active.onDone(JSON.stringify(reply.value === undefined ? null : reply.value));
  }
  pump();
});

rl.on("close", () => {
  if (finished) return;
  cancelled = true;
  failPending("Host disconnected");
});
`

export function command() {
  return ChildProcess.make(process.execPath, ["-e", WORKER_SOURCE], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { BUN_BE_BUN: "1" },
    extendEnv: false,
  })
}

export function validate(processes: AppProcess.Interface, script: string) {
  return Effect.gen(function* () {
    const result = yield* processes.run(command(), {
      stdin: `${JSON.stringify({ version: 1, script, validate: true })}\n`,
      maxOutputBytes: 64_000,
      maxErrorBytes: 16_000,
      timeout: "10 seconds",
    })
    if (result.stdoutTruncated)
      return yield* new WorkflowStore.Failure({
        code: "invalid",
        message: "Workflow validation output exceeded its limit",
      })
    const reply = yield* Schema.decodeUnknownEffect(Schema.UnknownFromJsonString)(
      result.stdout.toString("utf8").trim(),
    ).pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(Schema.Struct({ type: Schema.String, message: Schema.optional(Schema.String) })),
      ),
    )
    if (reply.type === "validated" && result.exitCode === 0) return { valid: true, diagnostics: [] as string[] }
    if (reply.type === "error") return { valid: false, diagnostics: [reply.message ?? "Invalid JavaScript workflow"] }
    return yield* new WorkflowStore.Failure({ code: "invalid", message: "Unexpected workflow validation protocol" })
  }).pipe(
    Effect.mapError((error) =>
      error instanceof WorkflowStore.Failure
        ? error
        : new WorkflowStore.Failure({ code: "invalid", message: String(error) }),
    ),
  )
}
