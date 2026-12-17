/**
 * End-to-end exerciser for the Effect HttpApi routes.
 *
 * The goal is not to be a normal unit test file. This is a route-coverage harness:
 * every public route should have a small scenario that proves the route decodes
 * requests, uses the right instance context, mutates storage when expected, and
 * returns the expected response shape.
 *
 * The script intentionally isolates `APEXO_DB` before importing modules that touch
 * storage. Scenarios may create/delete sessions and reset the database after each run,
 * so this must never point at a developer's real session database.
 *
 * DSL shape:
 * - `http.protected.get/post/...` starts a scenario for one OpenAPI route key.
 * - `.seeded(...)` creates typed per-scenario state using Effect helpers on `ctx`.
 * - `.at(...)` builds the request from that typed state.
 * - `.json(...)` / `.jsonEffect(...)` assert response shape and optional side effects.
 * - `.mutating()` tells the runner to reset isolated state after destructive routes.
 */
import { Effect } from "effect"
import { OpenApi } from "effect/unstable/httpapi"
import { TestLLMServer } from "../../lib/llm-server"
import path from "path"
import { array, boolean, check, isRecord, message, object, stable } from "./assertions"
import { controlledPtyInput, http, route } from "./dsl"
import {
  cleanupExercisePaths,
  exerciseConfigDirectory,
  exerciseDataDirectory,
  exerciseDatabasePath,
  exerciseGlobalRoot,
} from "./environment"
import { color, printHeader, printResults } from "./report"
import { coverageResult, parseOptions, routeKey, routeKeys, selectedScenarios } from "./routing"
import { runScenario } from "./runner"
import { call, disposeApps } from "./backend"
import { runtime } from "./runtime"
import { type Scenario, type ScenarioContext } from "./types"

function cursor(input: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(input)).toString("base64url")
}

function data(validate: (value: any) => void) {
  return (body: any) => {
    object(body)
    validate(body.data)
  }
}

function locationData(validate: (value: any) => void) {
  return (body: any) => {
    object(body)
    object(body.location)
    object(body.location.project)
    validate(body.data)
  }
}

const attachmentRead = { kind: "prepare", input: { kind: "resource", server: "local", uri: "fixture://http" } } as const
function reserveAttachment(ctx: ScenarioContext) {
  return Effect.gen(function* () {
    const session = yield* ctx.session({ title: "MCP attachment owner" })
    const result = yield* call(
      http.protected
        .post("/api/session/{sessionID}/mcp/operations", "attachment.seed")
        .at(() => ({
          path: `/api/session/${session.id}/mcp/operations`,
          headers: ctx.headers(),
          body: { request: attachmentRead },
        }))
        .json(),
      { ...ctx, state: undefined },
    )
    check(result.status === 200, "attachment reservation must succeed")
    object(result.body)
    check(typeof result.body.id === "string", "attachment reservation must return an operation ID")
    return { sessionID: session.id, operationID: String(result.body.id) }
  })
}

const scenarios: Scenario[] = [
  http.protected
    .get("/global/health", "global.health")
    .global()
    .json(200, (body) => {
      object(body)
      check(body.healthy === true, "server should report healthy")
    }),
  http.protected
    .get("/global/event", "global.event")
    .global()
    .stream()
    .status(
      200,
      (_ctx, result) =>
        Effect.sync(() => {
          check(result.contentType.includes("text/event-stream"), "global event should be an SSE stream")
          check(result.text.includes("server.connected"), "global event should emit initial connection event")
        }),
      "status",
    ),
  http.protected.get("/global/config", "global.config.get").global().json(),
  http.protected
    .patch("/global/config", "global.config.update")
    .global()
    .seeded(() =>
      Effect.promise(() =>
        Bun.write(
          path.join(exerciseConfigDirectory, "apexo.jsonc"),
          JSON.stringify({ username: "httpapi-global" }, null, 2),
        ),
      ),
    )
    .at(() => ({ path: "/global/config", body: { username: "httpapi-global" } }))
    .jsonEffect(
      200,
      (body) =>
        Effect.gen(function* () {
          object(body)
          check(body.username === "httpapi-global", "global config update should return patched config")
          const text = yield* Effect.promise(() => Bun.file(path.join(exerciseConfigDirectory, "apexo.jsonc")).text())
          check(text.includes('"username": "httpapi-global"'), "global config update should write isolated config file")
        }),
      "status",
    ),
  http.protected
    .post("/global/dispose", "global.dispose")
    .global()
    .mutating()
    .json(
      200,
      (body) => {
        check(body === true, "global dispose should return true")
      },
      "status",
    ),
  http.protected.get("/path", "path.get").json(200, (body, ctx) => {
    object(body)
    check(body.directory === ctx.directory, "directory should resolve from x-apexo-directory")
    check(body.worktree === ctx.directory, "worktree should resolve from x-apexo-directory")
  }),
  http.protected.get("/vcs", "vcs.get").json(),
  http.protected.get("/vcs/status", "vcs.status").json(200, array),
  http.protected
    .get("/vcs/diff", "vcs.diff")
    .at((ctx) => ({ path: "/vcs/diff?mode=git", headers: ctx.headers() }))
    .json(200, array),
  http.protected.get("/vcs/diff/raw", "vcs.diff.raw").status(
    200,
    (_ctx, result) =>
      Effect.sync(() => {
        check(typeof result.text === "string", "raw VCS diff should return text")
      }),
    "status",
  ),
  http.protected
    .post("/vcs/apply", "vcs.apply")
    .inProject({ git: false })
    .at((ctx) => ({ path: "/vcs/apply", headers: ctx.headers(), body: { patch: "" } }))
    .status(400, undefined, "status"),
  http.protected.get("/command", "command.list").json(200, array, "status"),
  http.protected.get("/hooks", "experimental.hooks").json(
    200,
    (body) => {
      object(body)
      array(body.hooks)
      array(body.diagnostics)
      check(typeof body.projectTrusted === "boolean", "hook inspection exposes trust state")
    },
    "status",
  ),
  http.protected.get("/agent", "app.agents").json(200, array, "status"),
  http.protected.get("/skill", "app.skills").json(200, array, "status"),
  http.protected.post("/skill/reload", "skill.reload").json(200, boolean, "status"),
  http.protected.get("/lsp", "lsp.status").json(200, array),
  http.protected.get("/formatter", "formatter.status").json(200, array),
  http.protected.get("/config", "config.get").json(200, undefined, "status"),
  http.protected
    .patch("/config", "config.update")
    .mutating()
    .at((ctx) => ({ path: "/config", headers: ctx.headers(), body: { username: "httpapi-local" } }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.username === "httpapi-local", "local config update should return patched config")
      },
      "status",
    ),
  http.protected
    .patch("/config", "config.update.invalid")
    .at((ctx) => ({ path: "/config", headers: ctx.headers(), body: { username: 1 } }))
    .status(400),
  http.protected.get("/config/providers", "config.providers").json(),
  http.protected.get("/config/import-claude", "config.claudeImport.preview").json(
    200,
    (body) => {
      object(body)
      array(body.sections)
    },
    "status",
  ),
  http.protected
    .post("/config/import-claude", "config.claudeImport.apply")
    .mutating()
    .at((ctx) => ({ path: "/config/import-claude", headers: ctx.headers(), body: { sections: [] } }))
    .json(
      200,
      (body) => {
        object(body)
        array(body.applied)
      },
      "status",
    ),
  http.protected.get("/plugins", "plugins.list").json(
    200,
    (body) => {
      object(body)
      array(body.sources)
      array(body.items)
    },
    "status",
  ),
  http.protected
    .get("/plugins/detail", "plugins.detail.missing")
    .at((ctx) => ({ path: "/plugins/detail?id=missing", headers: ctx.headers() }))
    .status(400),
  http.protected
    .post("/plugins/manage", "plugins.manage.trust")
    .at((ctx) => ({
      path: "/plugins/manage",
      headers: ctx.headers(),
      body: { action: "install", source: "/does-not-exist" },
    }))
    .status(400),
  http.protected.post("/plugins/reload", "plugins.reload").mutating().json(200, boolean, "status"),
  http.protected.get("/api/plugins", "v2.plugins.list").json(200, (body) => {
    object(body)
    array(body.sources)
    array(body.items)
  }),
  http.protected
    .get("/api/plugins/detail", "v2.plugins.detail.missing")
    .at((ctx) => ({ path: "/api/plugins/detail?id=missing", headers: ctx.headers() }))
    .status(400),
  http.protected
    .post("/api/plugins/manage", "v2.plugins.manage.trust")
    .at((ctx) => ({
      path: "/api/plugins/manage",
      headers: ctx.headers(),
      body: { action: "install", source: "/does-not-exist" },
    }))
    .status(400),
  http.protected.get("/api/plugins/runtime", "v2.plugins.runtime").json(200, (body) => {
    object(body)
    check(Number.isFinite(body.generation), "runtime generation must be finite")
    array(body.active)
  }),
  http.protected.post("/api/plugins/reload", "v2.plugins.reload").json(200, boolean, "status"),
  http.protected.get("/api/mcp", "v2.mcp.status").json(200, (body) => {
    object(body)
    check(Object.keys(body).length === 0, "isolated project has no configured MCP servers")
  }),
  http.protected.get("/api/lsp", "v2.lsp.status").json(200, (body) => {
    array(body)
    check(body.length === 0, "isolated project has no configured language servers")
  }),
  http.protected
    .get("/api/project", "v2.project.list")
    .global()
    .json(200, (body) => {
      array(body)
      for (const project of body) {
        object(project)
        check(typeof project.id === "string", "persisted project must have an identity")
        check(typeof project.worktree === "string", "persisted project must have a worktree")
      }
    }),
  http.protected.get("/api/project/current", "v2.project.current").json(200, (body) => {
    object(body)
    check(typeof body.id === "string", "current project must have an identity")
    check(typeof body.directory === "string", "current project must have a directory")
  }),
  http.protected
    .post("/api/mcp/{server}/connect", "v2.mcp.connect.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/connect", headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/mcp/{server}/disconnect", "v2.mcp.disconnect.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/disconnect", headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/mcp/{server}/retry", "v2.mcp.retry.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/retry", headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/mcp/{server}/resetPreference", "v2.mcp.resetPreference.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/resetPreference", headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/mcp/{server}/auth/start", "v2.mcp.authStart.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/auth/start", headers: ctx.headers() }))
    .status(404),
  http.protected
    .delete("/api/mcp/{server}/auth/{flowID}", "v2.mcp.authCancel.missing")
    .at((ctx) => ({ path: "/api/mcp/missing/auth/missing", headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/session/{sessionID}/goal", "goal.get")
    .seeded((ctx) => ctx.session({ title: "Goal owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/goal`, headers: ctx.headers() }))
    .json(200, (body) => check(body === null, "new session has no goal")),
  http.protected
    .get("/session/{sessionID}/side-question", "sideQuestion.list")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/side-question`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/session/{sessionID}/side-question", "sideQuestion.ask.invalid")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/side-question`, headers: ctx.headers(), body: { question: "" } }))
    .status(400),
  http.protected
    .post("/session/{sessionID}/side-question/{questionID}/cancel", "sideQuestion.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/side-question/btw_missing/cancel`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/session/{sessionID}/hooks", "hooks.get")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/hooks`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.captured === false && body.generation === 0, "inspection must not capture hooks")
    }),
  http.protected
    .post("/session/{sessionID}/hooks/reload", "hooks.reload.uncaptured")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/hooks/reload`, headers: ctx.headers() }))
    .status(409),
  http.protected
    .post("/session/{sessionID}/hooks/trust", "hooks.trust.stale")
    .seeded((ctx) => ctx.session({ title: "Hooks repository owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/hooks/trust`,
      headers: ctx.headers(),
      body: { root: "/", token: "0".repeat(64), trusted: true },
    }))
    .status(409),
  http.protected
    .post("/session/{sessionID}/hooks/preference", "hooks.preference.uncaptured")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/hooks/preference`,
      headers: ctx.headers(),
      body: { hookID: `hook_${"a".repeat(64)}`, enabled: false },
    }))
    .status(409),
  http.protected
    .get("/api/session/{sessionID}/hooks", "v2.hooks.get")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/hooks`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.captured === false && body.generation === 0, "inspection must not capture hooks")
    }),
  http.protected
    .post("/api/session/{sessionID}/hooks/reload", "v2.hooks.reload.uncaptured")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/hooks/reload`, headers: ctx.headers() }))
    .status(409),
  http.protected
    .post("/api/session/{sessionID}/hooks/trust", "v2.hooks.trust.stale")
    .seeded((ctx) => ctx.session({ title: "Hooks repository owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/hooks/trust`,
      headers: ctx.headers(),
      body: { root: "/", token: "0".repeat(64), trusted: true },
    }))
    .status(409),
  http.protected
    .post("/api/session/{sessionID}/hooks/preference", "v2.hooks.preference.uncaptured")
    .seeded((ctx) => ctx.session({ title: "Hooks owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/hooks/preference`,
      headers: ctx.headers(),
      body: { hookID: `hook_${"a".repeat(64)}`, enabled: false },
    }))
    .status(409),
  http.protected
    .get("/session/{sessionID}/feedback", "feedback.list")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/feedback`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/session/{sessionID}/feedback", "feedback.save")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/feedback`,
      headers: ctx.headers(),
      body: { title: "Local draft", details: "Saved without sending", type: "bug" },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.revision === 1 && body.type === "bug", "local feedback draft must persist")
      },
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/feedback/{draftID}/image/{imageID}", "feedback.image.missing")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/feedback/feedback_missing/image/feedback_image_missing`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .status(404),
  http.protected
    .post("/session/{sessionID}/feedback/{draftID}/review", "feedback.review.missing")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/feedback/feedback_missing/review`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .status(404),
  http.protected
    .delete("/session/{sessionID}/feedback/{draftID}", "feedback.remove.missing")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/feedback/feedback_missing`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .json(200, (body) => check(body === false, "missing feedback removal is idempotent"), "status"),
  http.protected
    .get("/api/session/{sessionID}/feedback", "v2.feedback.list")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/feedback`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/api/session/{sessionID}/feedback", "v2.feedback.save")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/feedback`,
      headers: ctx.headers(),
      body: { title: "Local draft", details: "Saved without sending", type: "bug" },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.revision === 1 && body.type === "bug", "local feedback draft must persist")
      },
      "status",
    ),
  http.protected
    .post("/api/session/{sessionID}/feedback/{draftID}/image/{imageID}", "v2.feedback.image.missing")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/feedback/feedback_missing/image/feedback_image_missing`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/feedback/{draftID}/review", "v2.feedback.review.missing")
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/feedback/feedback_missing/review`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .status(404),
  http.protected
    .delete("/api/session/{sessionID}/feedback/{draftID}", "v2.feedback.remove.missing")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Feedback owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/feedback/feedback_missing`,
      headers: ctx.headers(),
      body: { revision: 1 },
    }))
    .json(200, (body) => check(body === false, "missing feedback removal is idempotent"), "status"),
  http.protected
    .post("/session/{sessionID}/goal", "goal.create")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Goal owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/goal`,
      headers: ctx.headers(),
      body: { id: "goal_httpapi", objective: "Persist without running a model", tokenBudget: 1000 },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(
          body.status === "active" && body.phase === "idle" && body.tokensUsed === 0,
          "goal must be admitted without model work",
        )
      },
      "status",
    ),
  ...(["run", "pause", "resume"] as const).map((action) =>
    http.protected
      .post(`/session/{sessionID}/goal/{goalID}/${action}`, `goal.${action}.missing`)
      .seeded((ctx) => ctx.session({ title: "Goal owner" }))
      .at((ctx) => ({ path: `/session/${ctx.state.id}/goal/goal_missing/${action}`, headers: ctx.headers() }))
      .status(404),
  ),
  http.protected
    .post("/session/{sessionID}/goal/{goalID}/start", "goal.start.missing")
    .seeded((ctx) => ctx.session({ title: "Goal owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/goal/goal_missing/start`,
      headers: ctx.headers(),
      body: { agent: "build", model: { providerID: "xai", id: "grok-4.7" } },
    }))
    .status(404),
  http.protected
    .delete("/session/{sessionID}/goal/{goalID}", "goal.clear.missing")
    .seeded((ctx) => ctx.session({ title: "Goal owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/goal/goal_missing`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/session/{sessionID}/goal/{goalID}/reports", "goal.reports.empty")
    .seeded((ctx) => ctx.session({ title: "Goal reports owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/goal/goal_missing/reports`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/session/{sessionID}/goal/{goalID}/reports/{reportID}/{file}", "goal.report.missing")
    .seeded((ctx) => ctx.session({ title: "Goal reports owner" }))
    .at((ctx) => ({
      path: `/session/${ctx.state.id}/goal/goal_missing/reports/review-missing/plan`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .delete("/session/{sessionID}/goal/{goalID}/reports", "goal.cleanupReports.empty")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Goal reports owner" }))
    .at((ctx) => ({ path: `/session/${ctx.state.id}/goal/goal_missing/reports`, headers: ctx.headers() }))
    .json(
      200,
      (body) => {
        object(body)
        check(
          body.removed === 0 && Array.isArray(body.failed) && body.failed.length === 0,
          "empty cleanup is idempotent",
        )
      },
      "status",
    ),
  http.protected.get("/project", "project.list").json(200, array, "status"),
  http.protected.get("/project/current", "project.current").json(
    200,
    (body, ctx) => {
      object(body)
      check(body.worktree === ctx.directory, "current project should resolve from scenario directory")
    },
    "status",
  ),
  http.protected
    .patch("/project/{projectID}", "project.update")
    .mutating()
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/project/{projectID}", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: { name: "HTTP API Project", commands: { start: "bun --version" } },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.name === "HTTP API Project", "project update should return patched name")
        check(
          isRecord(body.commands) && body.commands.start === "bun --version",
          "project update should return patched command",
        )
      },
      "status",
    ),
  http.protected
    .patch("/project/{projectID}", "project.update.missing")
    .mutating()
    .at((ctx) => ({
      path: route("/project/{projectID}", { projectID: "project_httpapi_missing" }),
      headers: ctx.headers(),
      body: { name: "Missing Project" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/project/git/init", "project.initGit")
    .mutating()
    .inProject({ git: false })
    .json(
      200,
      (body, ctx) => {
        object(body)
        check(body.worktree === ctx.directory, "git init should return current project")
        check(body.vcs === "git", "git init should mark the project as git-backed")
      },
      "status",
    ),
  http.protected
    .get("/project/{projectID}/directories", "project.directories")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/project/{projectID}/directories", { projectID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, array, "status"),
  http.protected
    .post("/experimental/project/{projectID}/copy/generate-name", "experimental.projectCopy.generateName")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/experimental/project/{projectID}/copy/generate-name", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .json(200, (body) => {
      object(body)
      check(typeof body.name === "string" && body.name.length > 0, "generated copy name should be non-empty")
    }),
  http.protected
    .post("/experimental/project/{projectID}/copy", "experimental.projectCopy.create")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/experimental/project/{projectID}/copy", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .status(400),
  http.protected
    .delete("/experimental/project/{projectID}/copy", "experimental.projectCopy.remove")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/experimental/project/{projectID}/copy", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .status(400),
  http.protected
    .post("/experimental/project/{projectID}/copy/refresh", "experimental.projectCopy.refresh")
    .mutating()
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/experimental/project/{projectID}/copy/refresh", { projectID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "status"),
  http.protected.get("/provider", "provider.list").json(),
  http.protected.get("/provider/auth", "provider.auth").json(),
  http.protected
    .post("/provider/{providerID}/external", "provider.external")
    .at((ctx) => ({
      path: route("/provider/{providerID}/external", { providerID: "httpapi" }),
      headers: ctx.headers(),
      body: { method: 0 },
    }))
    .status(400),
  http.protected
    .post("/provider/{providerID}/oauth/authorize", "provider.oauth.authorize")
    .at((ctx) => ({
      path: route("/provider/{providerID}/oauth/authorize", { providerID: "httpapi" }),
      headers: ctx.headers(),
      body: { method: "bad" },
    }))
    .status(400),
  http.protected
    .post("/provider/{providerID}/oauth/callback", "provider.oauth.callback")
    .at((ctx) => ({
      path: route("/provider/{providerID}/oauth/callback", { providerID: "httpapi" }),
      headers: ctx.headers(),
      body: { method: "bad" },
    }))
    .status(400),
  http.protected
    .delete("/provider/{providerID}", "provider.remove")
    .at((ctx) => ({
      path: route("/provider/{providerID}", { providerID: "missing-provider" }),
      headers: ctx.headers(),
    }))
    .json(200, (body) => check(body === true, "provider remove should return true")),
  http.protected.get("/permission", "permission.list").json(200, array),
  http.protected
    .post("/permission/{requestID}/reply", "permission.reply.invalid")
    .at((ctx) => ({
      path: route("/permission/{requestID}/reply", { requestID: "per_httpapi" }),
      headers: ctx.headers(),
      body: { reply: "bad" },
    }))
    .status(400),
  http.protected
    .post("/permission/{requestID}/reply", "permission.reply")
    .at((ctx) => ({
      path: route("/permission/{requestID}/reply", { requestID: "per_httpapi" }),
      headers: ctx.headers(),
      body: { reply: "once" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/permission/{requestID}/review", "permission.review")
    .at((ctx) => ({
      path: route("/permission/{requestID}/review", { requestID: "per_httpapi" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected.get("/question", "question.list").json(200, array),
  http.protected
    .post("/question/{requestID}/reply", "question.reply.invalid")
    .at((ctx) => ({
      path: route("/question/{requestID}/reply", { requestID: "que_httpapi_reply" }),
      headers: ctx.headers(),
      body: { answers: "Yes" },
    }))
    .status(400),
  http.protected
    .post("/question/{requestID}/reply", "question.reply")
    .at((ctx) => ({
      path: route("/question/{requestID}/reply", { requestID: "que_httpapi_reply" }),
      headers: ctx.headers(),
      body: { answers: [["Yes"]] },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/question/{requestID}/reject", "question.reject")
    .at((ctx) => ({
      path: route("/question/{requestID}/reject", { requestID: "que_httpapi_reject" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/file", "file.list")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({ path: `/file?${new URLSearchParams({ path: "." })}`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/file/content", "file.read")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({ path: `/file/content?${new URLSearchParams({ path: "hello.txt" })}`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.content === "hello", `content should match seeded file: ${JSON.stringify(body)}`)
    }),
  http.protected
    .get("/file/content", "file.read.missing")
    .at((ctx) => ({ path: `/file/content?${new URLSearchParams({ path: "missing.txt" })}`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.type === "text" && body.content === "", "missing file content should return an empty text result")
    }),
  http.protected.get("/file/status", "file.status").json(200, array),
  http.protected
    .get("/find", "find.text")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({ path: `/find?${new URLSearchParams({ pattern: "hello" })}`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/find/file", "find.files")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({
      path: `/find/file?${new URLSearchParams({ query: "hello", dirs: "false" })}`,
      headers: ctx.headers(),
    }))
    .json(200, array),
  http.protected
    .get("/find/symbol", "find.symbols")
    .seeded((ctx) => ctx.file("hello.ts", "export const hello = 1\n"))
    .at((ctx) => ({ path: `/find/symbol?${new URLSearchParams({ query: "hello" })}`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/event", "event.stream")
    .stream()
    .status(
      200,
      (_ctx, result) =>
        Effect.sync(() => {
          check(result.contentType.includes("text/event-stream"), "event should be an SSE stream")
          check(result.text.includes("server.connected"), "event should emit initial connection event")
        }),
      "status",
    ),
  http.protected
    .post("/api/session/{sessionID}/mcp/operations", "v2.sessionMcpAttachment.reserve")
    .seeded((ctx) => ctx.session({ title: "MCP reservation owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/mcp/operations`,
      headers: ctx.headers(),
      body: { request: { kind: "catalog", input: {} } },
    }))
    .json(200, (body) => {
      object(body)
      check(body.status === "reserved" && typeof body.id === "string", "reserve must create only a zero-work handle")
    }),
  http.protected
    .get("/api/session/{sessionID}/mcp/operations/{operationID}", "v2.sessionMcpAttachment.status")
    .seeded(reserveAttachment)
    .at((ctx) => ({
      path: `/api/session/${ctx.state.sessionID}/mcp/operations/${ctx.state.operationID}`,
      headers: ctx.headers(),
    }))
    .json(200, (body) => {
      object(body)
      check(body.status === "reserved", "status must not execute a reserved operation")
    }),
  http.protected
    .post("/api/session/{sessionID}/mcp/operations/{operationID}/cancel", "v2.sessionMcpAttachment.cancel")
    .seeded(reserveAttachment)
    .at((ctx) => ({
      path: `/api/session/${ctx.state.sessionID}/mcp/operations/${ctx.state.operationID}/cancel`,
      headers: ctx.headers(),
    }))
    .json(200, (body) => {
      object(body)
      check(body.status === "cancelled", "cancel must join and retain a cancelled handle")
    }),
  http.protected
    .post("/api/session/{sessionID}/mcp/operations/{operationID}/execute", "v2.sessionMcpAttachment.execute")
    .inProject({
      config: {
        permission: { "*": "allow" },
        mcp: {
          local: {
            type: "local",
            command: [process.execPath, path.resolve(import.meta.dir, "../../fixture/mcp-attachment-stdio.ts")],
          },
        },
      },
    })
    .seeded(reserveAttachment)
    .at((ctx) => ({
      path: `/api/session/${ctx.state.sessionID}/mcp/operations/${ctx.state.operationID}/execute`,
      headers: ctx.headers(),
      body: { request: attachmentRead },
    }))
    .json(200, (body) => {
      object(body)
      check(body.status === "completed", "execute must complete the resource read")
      object(body.prepared)
      array(body.prepared.files)
      object(body.prepared.files[0])
      check(
        Buffer.from(String(body.prepared.files[0].uri).split(",")[1], "base64")
          .toString()
          .includes("UNICODE:雪:fixture://http"),
        "execute must return canonical resource bytes",
      )
    }),

  http.protected.get("/mcp", "mcp.status").json(),
  http.protected
    .post("/mcp", "mcp.add")
    .mutating()
    .at((ctx) => ({
      path: "/mcp",
      headers: ctx.headers(),
      body: { name: "httpapi-disabled", config: { type: "local", command: ["bun", "--version"], enabled: false } },
    }))
    .json(
      200,
      (body) => {
        object(body)
        object(body["httpapi-disabled"])
        check(body["httpapi-disabled"].status === "disabled", "disabled MCP server should be added without spawning")
      },
      "status",
    ),
  http.protected
    .post("/mcp", "mcp.add.invalid")
    .at((ctx) => ({
      path: "/mcp",
      headers: ctx.headers(),
      body: { name: "httpapi-invalid", config: { type: "invalid" } },
    }))
    .status(400),
  http.protected
    .post("/mcp/{name}/auth", "mcp.auth.start")
    .at((ctx) => ({ path: route("/mcp/{name}/auth", { name: "httpapi-missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .delete("/mcp/{name}/auth", "mcp.auth.remove")
    .mutating()
    .at((ctx) => ({ path: route("/mcp/{name}/auth", { name: "httpapi-missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .post("/mcp/{name}/auth/authenticate", "mcp.auth.authenticate")
    .at((ctx) => ({
      path: route("/mcp/{name}/auth/authenticate", { name: "httpapi-missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .post("/mcp/{name}/auth/callback", "mcp.auth.callback")
    .at((ctx) => ({
      path: route("/mcp/{name}/auth/callback", { name: "httpapi-missing" }),
      headers: ctx.headers(),
      body: { code: "code" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/mcp/{name}/connect", "mcp.connect")
    .mutating()
    .at((ctx) => ({ path: route("/mcp/{name}/connect", { name: "httpapi-missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .post("/mcp/{name}/disconnect", "mcp.disconnect")
    .mutating()
    .at((ctx) => ({ path: route("/mcp/{name}/disconnect", { name: "httpapi-missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected.get("/pty/shells", "pty.shells").json(200, array),
  http.protected.get("/pty", "pty.list").json(200, array),
  http.protected
    .post("/pty", "pty.create")
    .mutating()
    .at((ctx) => ({ path: "/pty", headers: ctx.headers(), body: controlledPtyInput("HTTP API PTY") }))
    .json(
      200,
      (body, ctx) => {
        object(body)
        check(body.title === "HTTP API PTY", "PTY create should return requested title")
        check(body.command === "/bin/sh", "PTY create should use controlled shell command")
        check(body.cwd === ctx.directory, "PTY create should default cwd to scenario directory")
      },
      "status",
    ),
  http.protected
    .post("/pty", "pty.create.invalid")
    .at((ctx) => ({ path: "/pty", headers: ctx.headers(), body: { command: 1 } }))
    .status(400),
  http.protected
    .post("/pty/{ptyID}/connect-token", "pty.connectToken.invalid")
    .at((ctx) => ({
      path: route("/pty/{ptyID}/connect-token", { ptyID: "pty_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(403, undefined, "status"),
  http.protected
    .get("/pty/{ptyID}", "pty.get")
    .at((ctx) => ({ path: route("/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }), headers: ctx.headers() }))
    .status(404),
  http.protected
    .put("/pty/{ptyID}", "pty.update")
    .mutating()
    .at((ctx) => ({
      path: route("/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }),
      headers: ctx.headers(),
      body: { size: { rows: 0, cols: 0 } },
    }))
    .status(400),
  http.protected
    .delete("/pty/{ptyID}", "pty.remove")
    .mutating()
    .at((ctx) => ({ path: route("/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .get("/pty/{ptyID}/connect", "pty.connect")
    .at((ctx) => ({ path: route("/pty/{ptyID}/connect", { ptyID: "pty_httpapi_missing" }), headers: ctx.headers() }))
    .status(404, undefined, "none"),
  http.protected.get("/experimental/workspace/adapter", "experimental.workspace.adapter.list").json(200, array),
  http.protected.get("/experimental/workspace", "experimental.workspace.list").json(200, array),
  http.protected.get("/experimental/workspace/status", "experimental.workspace.status").json(200, array),
  http.protected
    .post("/experimental/workspace", "experimental.workspace.create")
    .at((ctx) => ({ path: "/experimental/workspace", headers: ctx.headers(), body: {} }))
    .status(400),
  http.protected
    .post("/experimental/workspace/sync-list", "experimental.workspace.syncList")
    .status(204, undefined, "status"),
  http.protected
    .delete("/experimental/workspace/{id}", "experimental.workspace.remove")
    .mutating()
    .at((ctx) => ({
      path: route("/experimental/workspace/{id}", { id: "wrk_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(200),
  http.protected
    .post("/experimental/workspace/warp", "experimental.workspace.warp")
    .at((ctx) => ({
      path: "/experimental/workspace/warp",
      headers: ctx.headers(),
      body: {},
    }))
    .status(400),
  http.protected
    .post("/experimental/control-plane/move-session", "experimental.controlPlane.moveSession")
    .global()
    .at(() => ({
      path: "/experimental/control-plane/move-session",
      body: {},
    }))
    .status(400),
  http.protected
    .get("/experimental/tool", "tool.list")
    .at((ctx) => ({
      path: `/experimental/tool?${new URLSearchParams({ provider: "apexo", model: "test" })}`,
      headers: ctx.headers(),
    }))
    .json(200, array, "status"),
  http.protected.get("/experimental/tool/ids", "tool.ids").json(200, array),
  http.protected.get("/experimental/worktree", "worktree.list").json(200, array),
  http.protected
    .post("/experimental/worktree", "worktree.create")
    .mutating()
    .at((ctx) => ({ path: "/experimental/worktree", headers: ctx.headers(), body: { name: "api-dsl" } }))
    .jsonEffect(
      200,
      (body, ctx) =>
        Effect.gen(function* () {
          object(body)
          check(typeof body.directory === "string", "created worktree should include directory")
          yield* ctx.worktreeRemove(body.directory)
        }),
      "status",
    ),
  http.protected
    .post("/experimental/worktree", "worktree.create.invalid")
    .at((ctx) => ({ path: "/experimental/worktree", headers: ctx.headers(), body: { name: 1 } }))
    .status(400),
  http.protected
    .delete("/experimental/worktree", "worktree.remove")
    .mutating()
    .seeded((ctx) => ctx.worktree({ name: "api-remove" }))
    .at((ctx) => ({ path: "/experimental/worktree", headers: ctx.headers(), body: { directory: ctx.state.directory } }))
    .json(200, (body) => {
      check(body === true, "worktree remove should return true")
    }),
  http.protected
    .post("/experimental/worktree/reset", "worktree.reset")
    .mutating()
    .seeded((ctx) => ctx.worktree({ name: "api-reset" }))
    .at((ctx) => ({
      path: "/experimental/worktree/reset",
      headers: ctx.headers(),
      body: { directory: ctx.state.directory },
    }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        check(body === true, "worktree reset should return true")
        yield* ctx.worktreeRemove(ctx.state.directory)
      }),
    ),
  http.protected
    .get("/experimental/session", "experimental.session.list")
    .at((ctx) => ({ path: "/experimental/session?roots=false&archived=false", headers: ctx.headers() }))
    .json(200, array),
  http.protected.get("/experimental/capabilities", "experimental.capabilities.get").json(200, (body) => {
    check(typeof body === "object" && body !== null, "capabilities should be an object")
    check("backgroundSubagents" in body, "capabilities should report background subagents")
  }),
  http.protected
    .post("/experimental/session/{sessionID}/background", "experimental.session.background")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Background route owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/background", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, (body) => {
      check(body === false, "background route should be a no-op without running subagents")
    }),
  http.protected
    .get("/experimental/session/{sessionID}/memory", "experimental.memory.list")
    .seeded((ctx) => ctx.session({ title: "Memory list owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/remember", "experimental.memory.remember")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory review owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/remember", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { content: "A reviewed note", scope: "global" },
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/rewrite", "experimental.memory.rewrite")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory review owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/rewrite", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { content: "A draft to rewrite" },
    }))
    .json(403),
  http.protected
    .get("/experimental/session/{sessionID}/memory/operation", "experimental.memory.operation")
    .seeded((ctx) => ctx.session({ title: "Memory work owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/operation", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/operation", "experimental.memory.start")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory work owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/operation", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { kind: "flush" },
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/operation/cancel", "experimental.memory.cancel")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory work owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/operation/cancel", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { id: "not-running" },
    }))
    .json(403),
  http.protected
    .get("/experimental/session/{sessionID}/memory/note", "experimental.memory.get")
    .seeded((ctx) => ctx.session({ title: "Memory preview owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/note", { sessionID: ctx.state.id }) + "?path=missing.md",
      headers: ctx.headers(),
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/forget", "experimental.memory.forget")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory deletion owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/forget", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { path: "missing.md", hash: "a".repeat(64) },
    }))
    .json(403),
  http.protected.get("/experimental/resource", "experimental.resource.list").json(),
  http.protected
    .get("/experimental/session/{sessionID}/memory/health", "experimental.memory.health")
    .seeded((ctx) => ctx.session({ title: "Memory health owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/health", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(403),
  http.protected
    .get("/experimental/session/{sessionID}/memory/status", "experimental.memory.status")
    .seeded((ctx) => ctx.session({ title: "Memory status owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/status", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(403),
  http.protected
    .post("/experimental/session/{sessionID}/memory/toggle", "experimental.memory.toggle")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Memory toggle owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/memory/toggle", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { enabled: true },
    }))
    .json(403),
  http.protected
    .get("/experimental/session/{sessionID}/task", "experimental.task.list")
    .seeded((ctx) => ctx.session({ title: "Task list owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/task", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, array),
  http.protected
    .get("/experimental/session/{sessionID}/task/{taskID}", "experimental.task.get")
    .seeded((ctx) => ctx.session({ title: "Task detail owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/task/{taskID}", { sessionID: ctx.state.id, taskID: "missing" }),
      headers: ctx.headers(),
    }))
    .json(404),
  http.protected
    .post("/experimental/session/{sessionID}/task/{taskID}/cancel", "experimental.task.cancel")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Task cancel owner" }))
    .at((ctx) => ({
      path: route("/experimental/session/{sessionID}/task/{taskID}/cancel", {
        sessionID: ctx.state.id,
        taskID: "missing",
      }),
      headers: ctx.headers(),
    }))
    .json(404),
  http.protected
    .post("/sync/history", "sync.history.list")
    .at((ctx) => ({ path: "/sync/history", headers: ctx.headers(), body: {} }))
    .json(200, array),
  http.protected
    .post("/sync/replay", "sync.replay")
    .at((ctx) => ({ path: "/sync/replay", headers: ctx.headers(), body: { directory: ctx.directory, events: [] } }))
    .status(400),
  http.protected
    .post("/sync/steal", "sync.steal.invalid")
    .at((ctx) => ({ path: "/sync/steal", headers: ctx.headers(), body: {} }))
    .status(400, undefined, "status"),
  http.protected
    .post("/sync/start", "sync.start")
    .mutating()
    .preserveDatabase()
    .json(200, (body) => {
      check(body === true, "sync start should return true when no workspace sessions exist")
    }),
  http.protected
    .post("/instance/dispose", "instance.dispose")
    .mutating()
    .json(200, (body) => {
      check(body === true, "instance dispose should return true")
    }),
  http.protected
    .post("/log", "app.log")
    .global()
    .at(() => ({ path: "/log", body: { service: "httpapi-exercise", level: "info", message: "route coverage" } }))
    .json(200, (body) => {
      check(body === true, "log route should return true")
    }),
  http.protected
    .put("/auth/{providerID}", "auth.set")
    .global()
    .at(() => ({ path: route("/auth/{providerID}", { providerID: "test" }), body: { type: "api", key: "test-key" } }))
    .jsonEffect(200, (body) =>
      Effect.gen(function* () {
        check(body === true, "auth set should return true")
        const auth = yield* Effect.promise(() => Bun.file(path.join(exerciseDataDirectory, "auth.json")).json())
        object(auth)
        check(isRecord(auth.test) && auth.test.key === "test-key", "auth set should write isolated auth file")
      }),
    ),
  http.protected
    .delete("/auth/{providerID}", "auth.remove")
    .global()
    .seeded(() =>
      Effect.promise(() =>
        Bun.write(
          path.join(exerciseDataDirectory, "auth.json"),
          JSON.stringify({ test: { type: "api", key: "remove-me" } }),
        ),
      ),
    )
    .at(() => ({ path: route("/auth/{providerID}", { providerID: "test" }) }))
    .jsonEffect(200, (body) =>
      Effect.gen(function* () {
        check(body === true, "auth remove should return true")
        const auth = yield* Effect.promise(() => Bun.file(path.join(exerciseDataDirectory, "auth.json")).json())
        object(auth)
        check(auth.test === undefined, "auth remove should delete provider from isolated auth file")
      }),
    ),
  http.protected.get("/api/health", "v2.health.get").json(200, (body) => {
    object(body)
    check(body.healthy === true, "v2 server should report healthy")
  }),
  http.protected.get("/api/review/capabilities", "v2.codeReview.capabilities").json(200, (body) => {
    object(body)
    const fields = body.inputFields
    array(fields)
    check(
      ["target", "model", "variant", "agent", "limits"].every((field) => fields.includes(field)),
      "review fields",
    )
  }),
  http.protected.get("/api/status-line/config", "v2.statusLine.getConfig").json(200, (body) => {
    object(body)
    object(body.config)
    check(body.source === "user" || body.source === "default", "status line config source")
  }),
  http.protected
    .patch("/api/status-line/config", "v2.statusLine.updateConfig")
    .mutating()
    .at((ctx) => ({
      path: "/api/status-line/config",
      headers: ctx.headers(),
      body: { type: "builtin", items: ["cwd", "model"] },
    }))
    .json(200, (body) => {
      object(body)
      check(body.source === "user", "status line config should persist to user scope")
      object(body.config)
      check(body.config.type === "builtin", "status line config type should be builtin")
    }),
  http.protected
    .post("/api/status-line/render", "v2.statusLine.render")
    .at((ctx) => ({
      path: "/api/status-line/render",
      headers: ctx.headers(),
      body: {
        items: ["cwd", "model"],
        context: {
          schema_version: 1,
          cwd: ctx.directory,
          model: { display_name: "Grok" },
          workspace: { current_dir: ctx.directory },
          version: "test",
          cost: {},
          context_window: {},
        },
      },
    }))
    .json(200, (body) => {
      object(body)
      check(body.mode === "builtin", "status line render mode should be builtin")
      array(body.segments)
      check(body.segments.length >= 2, "status line render should emit cwd and model segments")
    }),
  http.protected.get("/api/location", "v2.location.get").json(200, object),
  http.protected.get("/api/path", "v2.location.path").json(200, (body) => {
    object(body)
    check(typeof body.directory === "string", "path should include directory")
    check(typeof body.config === "string", "path should include config")
  }),
  http.protected.post("/api/location/dispose", "v2.location.dispose").mutating().json(200, boolean),
  http.protected.post("/api/global/dispose", "v2.location.disposeAll").global().mutating().json(200, boolean),
  http.protected
    .post("/api/worktree", "v2.worktree.create")
    .mutating()
    .at((ctx) => ({ path: "/api/worktree", headers: ctx.headers(), body: {} }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        object(body)
        check(typeof body.directory === "string" && body.directory.length > 0, "worktree create should return directory")
        yield* ctx.worktreeRemove(String(body.directory))
      }),
    ),
  http.protected
    .delete("/api/worktree", "v2.worktree.remove")
    .mutating()
    .seeded((ctx) => ctx.worktree())
    .at((ctx) => ({ path: "/api/worktree", headers: ctx.headers(), body: { directory: ctx.state.directory } }))
    .json(200, boolean),
  http.protected
    .post("/api/worktree/reset", "v2.worktree.reset")
    .mutating()
    .seeded((ctx) => ctx.worktree())
    .at((ctx) => ({ path: "/api/worktree/reset", headers: ctx.headers(), body: { directory: ctx.state.directory } }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        boolean(body)
        yield* ctx.worktreeRemove(ctx.state.directory)
      }),
    ),
  http.protected.get("/api/pty/shells", "v2.pty.shells").json(200, locationData(array)),
  http.protected
    .post("/api/project/git/init", "v2.project.initGit")
    .mutating()
    .json(200, (body) => {
      object(body)
      check(typeof body.id === "string", "initGit should return project ID")
    }),
  http.protected
    .get("/api/project/{projectID}/directories", "v2.project.directories")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/api/project/{projectID}/directories", { projectID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, array),
  http.protected
    .patch("/api/project/{projectID}", "v2.project.update")
    .mutating()
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/api/project/{projectID}", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: { name: "Updated V2 Project" },
    }))
    .json(200, (body) => {
      object(body)
      check(body.name === "Updated V2 Project", "project update should persist name")
    }),
  http.protected
    .post("/api/project/{projectID}/copy/generate-name", "v2.projectCopy.generateName")
    .seeded((ctx) => ctx.project())
    .at((ctx) => ({
      path: route("/api/project/{projectID}/copy/generate-name", { projectID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .json(200, (body) => {
      object(body)
      check(typeof body.name === "string" && body.name.length > 0, "generateName should return a name")
      check(typeof body.directory === "string" && body.directory.length > 0, "generateName should return a directory")
    }),
  http.protected.get("/api/mcp/resources", "v2.mcp.resources").json(200, locationData(object)),
  http.protected
    .post("/api/mcp", "v2.mcp.add")
    .mutating()
    .at((ctx) => ({
      path: "/api/mcp",
      headers: ctx.headers(),
      body: {
        name: "httpapi-disabled-mcp",
        config: { type: "local", command: ["echo", "hi"], enabled: false },
      },
    }))
    .json(200, object),
  http.protected
    .get("/api/fs/grep", "v2.fs.grep")
    .seeded((ctx) => ctx.file("grep-target.txt", "find-this-token\n"))
    .at((ctx) => ({ path: "/api/fs/grep?pattern=find-this-token", headers: ctx.headers() }))
    .json(200, locationData(array)),
  http.protected
    .get("/api/fs/symbols", "v2.fs.symbols")
    .at((ctx) => ({ path: "/api/fs/symbols?query=test", headers: ctx.headers() }))
    .json(200, locationData(array)),
  http.protected
    .post("/api/session/import", "v2.session.import")
    .mutating()
    .at((ctx) => ({
      path: "/api/session/import",
      headers: ctx.headers(),
      body: {
        ...(ctx.directory ? { location: { directory: ctx.directory } } : {}),
        title: "Imported V2 Session",
        messages: [
          {
            info: { role: "user", time: { created: 1000 } },
            parts: [{ type: "text", text: "Hello imported" }],
          },
        ],
      },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      if (body.data.title !== "Imported V2 Session") throw new Error(`unexpected title: ${String(body.data.title)}`)
    }),
  http.protected
    .patch("/api/session/{sessionID}", "v2.session.update")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Original V2 title" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { title: "Renamed V2 title" },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(body.data.title === "Renamed V2 title", "session update should persist title")
    }),
  http.protected
    .get("/api/session/{sessionID}/todo", "v2.session.todo")
    .seeded((ctx) => ctx.session({ title: "Todo owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/todo", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(array)),
  http.protected
    .get("/api/session/{sessionID}/children", "v2.session.children")
    .seeded((ctx) => ctx.session({ title: "Children owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/children", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(array)),
  http.protected
    .get("/api/session/{sessionID}/diff", "v2.session.diff")
    .seeded((ctx) => ctx.session({ title: "Diff owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/diff", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(array)),
  http.protected
    .post("/api/session/{sessionID}/move", "v2.session.move")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Move owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/move", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { directory: ctx.directory ?? "/" },
    }))
    .status(204),
  http.protected
    .post("/api/session/{sessionID}/shell", "v2.session.shell")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Shell owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/shell", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { command: "echo v2-shell-ok" },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(body.data.type === "shell", "shell should return shell message")
      check(String(body.data.output).includes("v2-shell-ok"), "shell should capture stdout")
    }),
  http.protected.get("/api/vcs", "v2.vcs.get").json(200, locationData(object)),
  http.protected.get("/api/vcs/status", "v2.vcs.status").json(200, locationData(array)),
  http.protected
    .get("/api/vcs/diff", "v2.vcs.diff")
    .at((ctx) => ({ path: "/api/vcs/diff?mode=git", headers: ctx.headers() }))
    .json(200, locationData(array)),
  http.protected.get("/api/vcs/diff/raw", "v2.vcs.diffRaw").json(200, (body) => {
    object(body)
    check(typeof body.data === "string", "vcs diffRaw should return string")
  }),
  http.protected
    .post("/api/vcs/apply", "v2.vcs.apply.invalid")
    .at((ctx) => ({
      path: "/api/vcs/apply",
      headers: ctx.headers(),
      body: { patch: "not-a-valid-patch" },
    }))
    .status(400),
  http.protected.get("/api/global/config", "v2.config.getGlobal").global().json(200, object),
  http.protected
    .patch("/api/global/config", "v2.config.updateGlobal")
    .global()
    .mutating()
    .at(() => ({ path: "/api/global/config", body: { config: { username: "httpapi-v2-global" } } }))
    .json(200, (body) => {
      object(body)
      check(body.username === "httpapi-v2-global", "global config update should return updated field")
    }),
  http.protected.get("/api/config", "v2.config.get").json(200, locationData(object)),
  http.protected
    .patch("/api/config", "v2.config.update")
    .mutating()
    .at((ctx) => ({
      path: "/api/config",
      headers: ctx.headers(),
      body: { config: { username: "httpapi-v2-local" } },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(body.data.username === "httpapi-v2-local", "local config update should return updated field")
    }),
  http.protected.get("/api/config/import-claude", "v2.config.claudeImportPreview").json(200, object),
  http.protected
    .post("/api/config/import-claude", "v2.config.claudeImportApply")
    .mutating()
    .at((ctx) => ({
      path: "/api/config/import-claude",
      headers: ctx.headers(),
      body: { sections: [] },
    }))
    .json(200, object),
  http.protected.get("/api/local-qwen", "v2.localQwen.status").global().json(200, object),
  http.protected
    .post("/api/local-qwen", "v2.localQwen.run")
    .global()
    .at(() => ({ path: "/api/local-qwen", body: { action: "status" } }))
    .json(200, (body) => {
      object(body)
      check(body.ok === true, "local-qwen status action should succeed")
    }),
  http.protected.get("/api/agent", "v2.agent.list").json(200, locationData(array)),
  http.protected.get("/api/model", "v2.model.list").json(200, locationData(array)),
  http.protected.get("/api/provider", "v2.provider.list").json(200, locationData(array)),
  http.protected.get("/api/provider/custom", "v2.provider.listCustom").json(200, locationData(array)),
  http.protected
    .put("/api/provider/{providerID}/custom", "v2.provider.importCustom")
    .at((ctx) => ({
      path: route("/api/provider/{providerID}/custom", { providerID: "httpapi-import" }),
      headers: ctx.headers(),
      body: {
        definition: {
          name: "Import",
          baseURL: "https://provider.example.invalid/v1",
          api: "auto",
          models: [{ id: "fixture", name: "Fixture" }],
        },
      },
    }))
    .status(204, undefined, "status"),
  http.protected
    .post("/api/provider/{providerID}/custom/disconnect", "v2.provider.disconnectCustom")
    .at((ctx) => ({
      path: route("/api/provider/{providerID}/custom/disconnect", { providerID: "missing-import" }),
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .delete("/api/provider/{providerID}/custom", "v2.provider.removeCustom")
    .at((ctx) => ({
      path: route("/api/provider/{providerID}/custom", { providerID: "missing-import" }),
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected.get("/api/integration", "v2.integration.list").json(200, locationData(array)),
  http.protected
    .get("/api/integration/{integrationID}", "v2.integration.get")
    .at((ctx) => ({
      path: route("/api/integration/{integrationID}", { integrationID: "missing" }),
      headers: ctx.headers(),
    }))
    .json(200, object),
  http.protected
    .post("/api/integration/{integrationID}/connect/external", "v2.integration.connect.external")
    .at((ctx) => ({
      path: route("/api/integration/{integrationID}/connect/external", { integrationID: "missing" }),
      headers: ctx.headers(),
      body: { methodID: "agy" },
    }))
    .status(400),
  http.protected
    .post("/api/integration/{integrationID}/connect/key", "v2.integration.connect.key")
    .at((ctx) => ({
      path: route("/api/integration/{integrationID}/connect/key", { integrationID: "missing" }),
      headers: ctx.headers(),
      body: { key: "test" },
    }))
    .status(500, undefined, "status"),
  http.protected
    .post("/api/integration/{integrationID}/connect/oauth", "v2.integration.connect.oauth")
    .at((ctx) => ({
      path: route("/api/integration/{integrationID}/connect/oauth", { integrationID: "missing" }),
      headers: ctx.headers(),
      body: { methodID: "missing", inputs: {} },
    }))
    .status(500, undefined, "status"),
  http.protected
    .get("/api/integration/attempt/{attemptID}", "v2.integration.attempt.status")
    .at((ctx) => ({
      path: route("/api/integration/attempt/{attemptID}", { attemptID: "con_missing" }),
      headers: ctx.headers(),
    }))
    .status(500, undefined, "status"),
  http.protected
    .post("/api/integration/attempt/{attemptID}/complete", "v2.integration.attempt.complete")
    .at((ctx) => ({
      path: route("/api/integration/attempt/{attemptID}/complete", { attemptID: "con_missing" }),
      headers: ctx.headers(),
      body: {},
    }))
    .status(500, undefined, "status"),
  http.protected
    .delete("/api/integration/attempt/{attemptID}", "v2.integration.attempt.cancel")
    .at((ctx) => ({
      path: route("/api/integration/attempt/{attemptID}", { attemptID: "con_missing" }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "status"),
  http.protected
    .delete("/api/credential/{credentialID}", "v2.credential.remove")
    .at((ctx) => ({
      path: route("/api/credential/{credentialID}", { credentialID: "cred_missing" }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "status"),
  http.protected
    .patch("/api/credential/{credentialID}", "v2.credential.update")
    .at((ctx) => ({
      path: route("/api/credential/{credentialID}", { credentialID: "cred_missing" }),
      headers: ctx.headers(),
      body: { label: "Work" },
    }))
    .status(204, undefined, "status"),
  http.protected.get("/api/command", "v2.command.list").json(200, locationData(array)),
  http.protected.get("/api/skill", "v2.skill.list").json(200, locationData(array)),
  http.protected.post("/api/skill/reload", "v2.skill.reload").status(204, undefined, "status"),
  http.protected
    .get("/api/event", "v2.event.subscribe")
    .stream()
    .status(
      200,
      (_ctx, result) =>
        Effect.sync(() => {
          check(result.contentType.includes("text/event-stream"), "v2 event should be an SSE stream")
          check(result.text.includes("server.connected"), "v2 event should emit initial connection event")
          check(!result.text.includes('"location"'), "v2 connection event should not be scoped to a location")
        }),
      "status",
    ),
  http.protected
    .get("/api/fs/read/*", "v2.fs.read")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({ path: "/api/fs/read/hello.txt", headers: ctx.headers() }))
    .status(
      200,
      (_ctx, result) =>
        Effect.sync(() => {
          check(result.text === "hello\n", "v2 fs read should return the file body")
          check(result.contentType.includes("text/plain"), "v2 fs read should return the file content type")
        }),
      "status",
    ),
  http.protected.get("/api/fs/list", "v2.fs.list").json(200, locationData(array)),
  http.protected
    .get("/api/fs/find", "v2.fs.find")
    .seeded((ctx) => ctx.file("hello.txt", "hello\n"))
    .at((ctx) => ({ path: "/api/fs/find?query=hello&type=file", headers: ctx.headers() }))
    .json(200, locationData(array)),
  http.protected.get("/api/pty", "v2.pty.list").json(200, locationData(array)),
  http.protected
    .post("/api/pty", "v2.pty.create")
    .mutating()
    .at((ctx) => ({ path: "/api/pty", headers: ctx.headers(), body: controlledPtyInput("HTTP API V2 PTY") }))
    .json(200, locationData(object)),
  http.protected
    .get("/api/pty/{ptyID}", "v2.pty.get")
    .at((ctx) => ({ path: route("/api/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .put("/api/pty/{ptyID}", "v2.pty.update")
    .mutating()
    .at((ctx) => ({
      path: route("/api/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }),
      headers: ctx.headers(),
      body: { title: "missing" },
    }))
    .json(404, object, "status"),
  http.protected
    .delete("/api/pty/{ptyID}", "v2.pty.remove")
    .mutating()
    .at((ctx) => ({ path: route("/api/pty/{ptyID}", { ptyID: "pty_httpapi_missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected
    .post("/api/pty/{ptyID}/connect-token", "v2.pty.connectToken")
    .at((ctx) => ({
      path: route("/api/pty/{ptyID}/connect-token", { ptyID: "pty_httpapi_missing" }),
      headers: { ...ctx.headers(), "x-apexo-ticket": "1" },
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/pty/{ptyID}/connect", "v2.pty.connect")
    .at((ctx) => ({
      path: route("/api/pty/{ptyID}/connect", { ptyID: "pty_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(404, undefined, "none"),
  http.protected.get("/api/reference", "v2.reference.list").json(200, object),
  http.protected
    .get("/api/provider/{providerID}", "v2.provider.get")
    .at((ctx) => ({ path: route("/api/provider/{providerID}", { providerID: "missing" }), headers: ctx.headers() }))
    .json(404, object, "status"),
  http.protected.get("/api/permission/request", "v2.permission.request.list").json(200, (body) => {
    object(body)
    object(body.location)
    array(body.data)
  }),
  http.protected.get("/api/question/request", "v2.question.request.list").json(200, (body) => {
    object(body)
    object(body.location)
    array(body.data)
  }),
  http.protected
    .get("/api/session/{sessionID}/permission-review", "v2.session.permissionReview.get")
    .seeded((ctx) => ctx.session({ title: "Permission review mode owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/permission-review`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(body.data.mode === "manual", "native review defaults to manual")
      check(body.data.revision === 0, "initial review revision should be zero")
    }),
  http.protected
    .put("/api/session/{sessionID}/permission-review", "v2.session.permissionReview.set")
    .seeded((ctx) => ctx.session({ title: "Permission review toggle owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/permission-review`,
      headers: ctx.headers(),
      body: { mode: "review" },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(body.data.mode === "review", "native review should enable immediately")
      check(body.data.revision === 1, "mode change should advance the revision")
    }),
  http.protected
    .post("/api/session/{sessionID}/permission", "v2.session.permission.create")
    .seeded((ctx) => ctx.session({ title: "Permission create owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/permission", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { action: "read", resources: [".env"] },
    }))
    .json(200, (body) => {
      object(body)
      object(body.data)
      check(typeof body.data.id === "string", "permission create should return an ID")
      check(body.data.effect === "ask", "permission create should create a pending request")
    }),
  http.protected
    .get("/api/session/{sessionID}/permission", "v2.session.permission.list")
    .seeded((ctx) => ctx.session({ title: "Permission list owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/permission", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(array)),
  http.protected
    .get("/api/session/{sessionID}/permission/{requestID}", "v2.session.permission.get")
    .seeded((ctx) => ctx.session({ title: "Permission get owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/permission/{requestID}", {
        sessionID: ctx.state.id,
        requestID: "per_httpapi_missing",
      }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/question", "v2.session.question.list")
    .seeded((ctx) => ctx.session({ title: "Question list owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/question", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(array)),
  http.protected
    .post("/api/session/{sessionID}/permission/{requestID}/reply", "v2.session.permission.reply")
    .seeded((ctx) => ctx.session({ title: "Permission owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/permission/{requestID}/reply", {
        sessionID: ctx.state.id,
        requestID: "per_httpapi_missing",
      }),
      headers: ctx.headers(),
      body: { reply: "once" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/question/{requestID}/reply", "v2.session.question.reply")
    .seeded((ctx) => ctx.session({ title: "Question reply owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/question/{requestID}/reply", {
        sessionID: ctx.state.id,
        requestID: "que_httpapi_missing",
      }),
      headers: ctx.headers(),
      body: { answers: [] },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/question/{requestID}/reject", "v2.session.question.reject")
    .seeded((ctx) => ctx.session({ title: "Question reject owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/question/{requestID}/reject", {
        sessionID: ctx.state.id,
        requestID: "que_httpapi_missing",
      }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected.get("/api/permission/saved", "v2.permission.saved.list").json(200, (body) => {
    object(body)
    array(body.data)
  }),
  http.protected
    .delete("/api/permission/saved/{id}", "v2.permission.saved.remove")
    .at((ctx) => ({ path: route("/api/permission/saved/{id}", { id: "psv_httpapi_missing" }), headers: ctx.headers() }))
    .status(204, undefined, "status"),
  http.protected
    .get("/api/session", "v2.session.list")
    .at((ctx) => ({ path: "/api/session?roots=true", headers: ctx.headers() }))
    .json(
      200,
      (body) => {
        object(body)
        array(body.data)
        object(body.cursor)
      },
      "none",
    ),
  http.protected
    .get("/api/session", "v2.session.list.filters")
    .at((ctx) => ({
      path: `/api/session?${new URLSearchParams({
        limit: "2",
        order: "asc",
        path: ".",
        roots: "false",
        start: "0",
        search: "missing",
        directory: ctx.directory ?? "",
      })}`,
      headers: ctx.headers(),
    }))
    .json(
      200,
      (body) => {
        object(body)
        array(body.data)
        object(body.cursor)
      },
      "none",
    ),
  http.protected
    .get("/api/session", "v2.session.list.cursor")
    .at((ctx) => ({
      path: `/api/session?${new URLSearchParams({
        limit: "2",
        cursor: cursor({
          order: "desc",
          directory: ctx.directory,
          anchor: { id: "ses_httpapi_missing", time: 0, direction: "next" },
        }),
      })}`,
      headers: ctx.headers(),
    }))
    .json(
      200,
      (body) => {
        object(body)
        array(body.data)
        object(body.cursor)
      },
      "none",
    ),
  http.protected
    .get("/api/session", "v2.session.list.cursor.invalid")
    .at((ctx) => ({
      path: `/api/session?${new URLSearchParams({
        cursor: "invalid",
      })}`,
      headers: ctx.headers(),
    }))
    .status(400, undefined, "none"),
  http.protected.get("/api/session/active", "v2.session.active").json(200, data(object), "none"),
  http.protected
    .post("/api/session/{sessionID}/restore", "v2.session.restore.empty")
    .seeded((ctx) => ctx.session({ title: "Explicit native restoration owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/restore`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(typeof body.sessionID === "string", "restoration identifies its existing Session")
      array(body.schedules)
      check(body.schedules.length === 0, "restoration without saved schedules is an empty control")
    }),
  http.protected
    .get("/api/session/{sessionID}/input/{inputID}/execution", "v2.session.input.execution.missing")
    .seeded((ctx) => ctx.session({ title: "Native input receipt owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/input/msg_00000000000000000000000000/execution`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/input/{inputID}/execution/wait", "v2.session.input.wait.missing")
    .seeded((ctx) => ctx.session({ title: "Native input receipt owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/input/msg_00000000000000000000000000/execution/wait`,
      headers: ctx.headers(),
      body: { timeoutMs: 0 },
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/input/{inputID}/execution/wait", "v2.session.input.wait.invalidTimeout")
    .seeded((ctx) => ctx.session({ title: "Native input receipt owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/input/msg_00000000000000000000000000/execution/wait`,
      headers: ctx.headers(),
      body: { timeoutMs: 30001 },
    }))
    .status(400),
  http.protected
    .post("/api/session/{sessionID}/input/{inputID}/execution/interrupt", "v2.session.input.interrupt.missing")
    .seeded((ctx) => ctx.session({ title: "Native input receipt owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/input/msg_00000000000000000000000000/execution/interrupt`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/side-question", "v2.sideQuestion.list")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/side-question`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/api/session/{sessionID}/mcp/elicitation", "v2.mcpElicitation.list")
    .seeded((ctx) => ctx.session({ title: "MCP form owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/mcp/elicitation`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/api/session/{sessionID}/mcp/elicitation", "v2.mcpElicitation.list.descendants")
    .seeded((ctx) => ctx.session({ title: "MCP form ancestor" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/mcp/elicitation?includeDescendants=true`,
      headers: ctx.headers(),
    }))
    .json(200, array),
  http.protected
    .post("/api/session/{sessionID}/mcp/elicitation/{requestID}/reply", "v2.mcpElicitation.reply.missing")
    .seeded((ctx) => ctx.session({ title: "MCP form owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/mcp/elicitation/elc_missing/reply`,
      headers: ctx.headers(),
      body: { action: "cancel" },
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/mcp/elicitation/{requestID}/reply", "v2.mcpElicitation.reply.unknown")
    .seeded((ctx) => ctx.session({ title: "MCP form owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/mcp/elicitation/elc_missing/reply`,
      headers: ctx.headers(),
      body: { action: "decline", unexpected: true },
    }))
    .status(400),
  http.protected
    .get("/api/session/{sessionID}/review", "v2.codeReview.list")
    .seeded((ctx) => ctx.session({ title: "Code review owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/review`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      array(body.data)
      check(body.hasMore === false, "new Session has no review history")
    }),
  http.protected
    .post("/api/session/{sessionID}/review", "v2.codeReview.start.invalid")
    .seeded((ctx) => ctx.session({ title: "Code review owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/review`,
      headers: ctx.headers(),
      body: { target: { type: "base", ref: "" } },
    }))
    .status(400),
  http.protected
    .get("/api/session/{sessionID}/review/{reviewID}", "v2.codeReview.get.missing")
    .seeded((ctx) => ctx.session({ title: "Code review owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/review/rev_missing`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/review/{reviewID}/diff", "v2.codeReview.diff.missing")
    .seeded((ctx) => ctx.session({ title: "Code review owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/review/rev_missing/diff`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/review/{reviewID}/cancel", "v2.codeReview.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Code review owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/review/rev_missing/cancel`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/side-question", "v2.sideQuestion.ask.invalid")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/side-question`,
      headers: ctx.headers(),
      body: { question: "" },
    }))
    .status(400),
  http.protected
    .post("/api/session/{sessionID}/side-question/{questionID}/cancel", "v2.sideQuestion.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Side question owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/side-question/btw_missing/cancel`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/workflow/related", "v2.workflow.related")
    .seeded((ctx) => ctx.session({ title: "Workflow parent" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow/related`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/api/session/{sessionID}/workflow/launch", "v2.workflow.launch.invalid")
    .seeded((ctx) => ctx.session({ title: "Workflow parent" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow/launch`, headers: ctx.headers(), body: {} }))
    .status(400),
  http.protected
    .get("/api/session/{sessionID}/workflow/sources", "v2.workflow.sources")
    .seeded((ctx) => ctx.session({ title: "Workflow source discovery" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow/sources`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/api/session/{sessionID}/workflow/validate", "v2.workflow.validate")
    .seeded((ctx) => ctx.session({ title: "Workflow validation" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/workflow/validate`,
      headers: ctx.headers(),
      body: { source: { type: "builtin", name: "deep-research" } },
    }))
    .json(200, (body) => {
      object(body)
      check(body.name === "deep-research" && body.valid === true, "builtin workflow validation must succeed")
    }),
  http.protected
    .get("/api/session/{sessionID}/workflow", "v2.workflow.list")
    .seeded((ctx) => ctx.session({ title: "Native Workflow owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .post("/api/session/{sessionID}/workflow", "v2.workflow.start.invalid")
    .seeded((ctx) => ctx.session({ title: "Native Workflow owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow`, headers: ctx.headers(), body: {} }))
    .status(400),
  http.protected
    .get("/api/session/{sessionID}/workflow/{workflowID}", "v2.workflow.get.missing")
    .seeded((ctx) => ctx.session({ title: "Native Workflow owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/workflow/workflow_missing`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/workflow/{workflowID}/resume", "v2.workflow.resume.missing")
    .seeded((ctx) => ctx.session({ title: "Native Workflow owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/workflow/workflow_missing/resume`,
      headers: ctx.headers(),
      body: {},
    }))
    .status(404),
  ...(["pause", "stop"] as const).map((action) =>
    http.protected
      .post(`/api/session/{sessionID}/workflow/{workflowID}/${action}`, `v2.workflow.${action}.missing`)
      .seeded((ctx) => ctx.session({ title: "Native Workflow owner" }))
      .at((ctx) => ({
        path: `/api/session/${ctx.state.id}/workflow/workflow_missing/${action}`,
        headers: ctx.headers(),
      }))
      .status(404),
  ),
  http.protected
    .get("/api/session/{sessionID}/goal", "v2.goal.get")
    .seeded((ctx) => ctx.session({ title: "Native Goal owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/goal`, headers: ctx.headers() }))
    .json(200, (body) => check(body === null, "new native session has no goal")),
  http.protected
    .post("/api/session/{sessionID}/goal", "v2.goal.create")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native Goal owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/goal`,
      headers: ctx.headers(),
      body: { id: "goal_nativehttpapi", objective: "Admit a native Goal without model execution", tokenBudget: 1000 },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(
          body.status === "active" && body.phase === "idle" && body.tokensUsed === 0,
          "native goal must be admitted without execution",
        )
      },
      "status",
    ),
  ...(["run", "pause", "resume"] as const).map((action) =>
    http.protected
      .post(`/api/session/{sessionID}/goal/{goalID}/${action}`, `v2.goal.${action}.missing`)
      .seeded((ctx) => ctx.session({ title: "Native Goal owner" }))
      .at((ctx) => ({ path: `/api/session/${ctx.state.id}/goal/goal_missing/${action}`, headers: ctx.headers() }))
      .status(409),
  ),
  http.protected
    .post("/api/session/{sessionID}/goal/{goalID}/start", "v2.goal.start.missing")
    .seeded((ctx) => ctx.session({ title: "Native Goal owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/goal/goal_missing/start`,
      headers: ctx.headers(),
      body: { agent: "build", model: { providerID: "xai", id: "grok-4.7" } },
    }))
    .status(409),
  http.protected
    .delete("/api/session/{sessionID}/goal/{goalID}", "v2.goal.clear.missing")
    .seeded((ctx) => ctx.session({ title: "Native Goal owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/goal/goal_missing`, headers: ctx.headers() }))
    .status(409),
  http.protected
    .get("/api/session/{sessionID}/goal/{goalID}/reports", "v2.goal.reports.empty")
    .seeded((ctx) => ctx.session({ title: "Native Goal reports owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/goal/goal_missing/reports`, headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/api/session/{sessionID}/goal/{goalID}/reports/{reportID}/{file}", "v2.goal.report.missingSession")
    .at((ctx) => ({
      path: "/api/session/ses_httpapi_missing/goal/goal_missing/reports/review-missing/plan",
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .delete("/api/session/{sessionID}/goal/{goalID}/reports", "v2.goal.cleanupReports.empty")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native Goal reports owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/goal/goal_missing/reports`, headers: ctx.headers() }))
    .json(
      200,
      (body) => {
        object(body)
        check(
          body.removed === 0 && Array.isArray(body.failed) && body.failed.length === 0,
          "native empty cleanup is idempotent",
        )
      },
      "status",
    ),
  http.protected
    .post("/api/session/{sessionID}/task/{taskID}/message", "v2.task.message.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Task message owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing/message`,
      headers: ctx.headers(),
      body: { inputID: "msg_httpapi_taskmessage", text: "Update the task" },
    }))
    .status(403),
  http.protected
    .post("/api/session/{sessionID}/task/{taskID}/message", "v2.task.message.blank")
    .seeded((ctx) => ctx.session({ title: "Native Task message owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing/message`,
      headers: ctx.headers(),
      body: { inputID: "msg_httpapi_taskmessage", text: " " },
    }))
    .status(400),
  http.protected
    .get("/api/session/{sessionID}/task/{taskID}/message/{inputID}", "v2.task.message.missing")
    .seeded((ctx) => ctx.session({ title: "Native Task message owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing/message/msg_httpapi_taskmessage`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/task", "v2.task.list.empty")
    .seeded((ctx) => ctx.session({ title: "Native Task owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/task?limit=100`, headers: ctx.headers() }))
    .json(200, (body) => {
      array(body)
      check(body.length === 0, "new parent has no native Tasks")
    }),
  http.protected
    .get("/api/session/{sessionID}/task", "v2.task.list.invalidLimit")
    .seeded((ctx) => ctx.session({ title: "Native Task owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/task?limit=101`, headers: ctx.headers() }))
    .status(400, undefined, "none"),
  http.protected
    .get("/api/session/{sessionID}/task/{taskID}", "v2.task.output.missing")
    .seeded((ctx) => ctx.session({ title: "Native Task owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing`, headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/task/{taskID}/wait", "v2.task.wait.missing")
    .seeded((ctx) => ctx.session({ title: "Native Task owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing/wait`,
      headers: ctx.headers(),
      body: { timeoutMs: 0 },
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/task/{taskID}/cancel", "v2.task.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Native Task owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/task/ses_httpapi_task_missing/cancel`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/process", "v2.process.list.empty")
    .seeded((ctx) => ctx.session({ title: "Native process owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/process?limit=100`, headers: ctx.headers() }))
    .json(200, (body) => {
      array(body)
      check(body.length === 0, "new Session has no native processes")
    }),
  http.protected
    .get("/api/session/{sessionID}/process", "v2.process.list.invalidLimit")
    .seeded((ctx) => ctx.session({ title: "Native process owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/process?limit=101`, headers: ctx.headers() }))
    .status(400, undefined, "none"),
  http.protected
    .get("/api/session/{sessionID}/process/{processID}", "v2.process.output.missing")
    .seeded((ctx) => ctx.session({ title: "Native process owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/process/proc_00000000000000000000000000`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/process/{processID}/wait", "v2.process.wait.missing")
    .seeded((ctx) => ctx.session({ title: "Native process owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/process/proc_00000000000000000000000000/wait`,
      headers: ctx.headers(),
      body: { timeoutMs: 0 },
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/process/{processID}/cancel", "v2.process.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Native process owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/process/proc_00000000000000000000000000/cancel`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/schedule", "v2.schedule.list.empty")
    .seeded((ctx) => ctx.session({ title: "Native schedule owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/schedule`, headers: ctx.headers() }))
    .json(200, (body) => {
      array(body)
      check(body.length === 0, "new Session has no native schedules")
    }),
  http.protected
    .get("/api/session/{sessionID}/schedule", "v2.schedule.list.missing")
    .at((ctx) => ({ path: "/api/session/ses_httpapi_schedule_missing/schedule", headers: ctx.headers() }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/schedule/{scheduleID}", "v2.schedule.get.missing")
    .seeded((ctx) => ctx.session({ title: "Native schedule owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/schedule/sched_00000000000000000000000000`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .delete("/api/session/{sessionID}/schedule/{scheduleID}", "v2.schedule.delete.missing")
    .seeded((ctx) => ctx.session({ title: "Native schedule owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/schedule/sched_00000000000000000000000000`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/schedule/{scheduleID}/pause", "v2.schedule.pause.missing")
    .seeded((ctx) => ctx.session({ title: "Native schedule owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/schedule/sched_00000000000000000000000000/pause`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/schedule/{scheduleID}/resume", "v2.schedule.resume.missing")
    .seeded((ctx) => ctx.session({ title: "Native schedule owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/schedule/sched_00000000000000000000000000/resume`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/memory", "v2.memory.status.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/memory`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.enabled === false && body.canToggle === false && body.busy === false, "profile disables Memory")
      check(body.backend === "legacy" || body.backend === "v2", "status exposes the selected Memory backend")
    }),
  http.protected
    .post("/api/session/{sessionID}/memory/flush", "v2.memory.flush.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory operation owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/flush`,
      headers: ctx.headers(),
      body: { id: "mop_00000000000000000000000000" },
    }))
    .status(409),
  http.protected
    .post("/api/session/{sessionID}/memory/dream", "v2.memory.dream.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory Dream owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/dream`,
      headers: ctx.headers(),
      body: { id: "mop_00000000000000000000000000" },
    }))
    .status(409),
  http.protected
    .get("/api/session/{sessionID}/memory/migration", "v2.memory.migration.preview.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory migration owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/migration?kind=carryover&scope=workspace`,
      headers: ctx.headers(),
    }))
    .status(409),
  http.protected
    .post("/api/session/{sessionID}/memory/migration", "v2.memory.migration.apply.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory migration owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/migration`,
      headers: ctx.headers(),
      body: {
        id: "mop_00000000000000000000000000",
        preview: {
          kind: "carryover",
          scope: "workspace",
          sourceHash: "",
          targetHash: "",
          generation: "initial",
          available: false,
        },
      },
    }))
    .status(409),
  http.protected
    .get("/api/session/{sessionID}/memory/recovery", "v2.memory.recovery.preview.unsupported")
    .seeded((ctx) => ctx.session({ title: "Native Memory recovery owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/recovery?action=clear&scope=workspace`,
      headers: ctx.headers(),
    }))
    .status(403),
  http.protected
    .post("/api/session/{sessionID}/memory/recovery", "v2.memory.recovery.apply.unsupported")
    .seeded((ctx) => ctx.session({ title: "Native Memory recovery owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/recovery`,
      headers: ctx.headers(),
      body: {
        id: "mop_00000000000000000000000000",
        preview: {
          action: "clear",
          scope: "workspace",
          generation: "initial",
          digest: "",
          files: 0,
          plans: 0,
          available: false,
        },
      },
    }))
    .status(403),
  http.protected
    .post("/api/session/{sessionID}/memory/retry", "v2.memory.retry.missing")
    .seeded((ctx) => ctx.session({ title: "Native Memory retry owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/retry`,
      headers: ctx.headers(),
      body: { id: "mop_00000000000000000000000001", retryOf: "mop_00000000000000000000000000" },
    }))
    .status(404),
  http.protected
    .get("/api/session/{sessionID}/memory/operation", "v2.memory.operations.empty")
    .seeded((ctx) => ctx.session({ title: "Native Memory operation owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/memory/operation`, headers: ctx.headers() }))
    .json(200, (body) => {
      array(body)
      check(body.length === 0, "new Session has no Memory operation receipts")
    }),
  http.protected
    .get("/api/session/{sessionID}/memory/operation/{operationID}", "v2.memory.operation.missing")
    .seeded((ctx) => ctx.session({ title: "Native Memory operation owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/operation/mop_00000000000000000000000000`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/memory/operation/{operationID}/cancel", "v2.memory.cancel.missing")
    .seeded((ctx) => ctx.session({ title: "Native Memory operation owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/operation/mop_00000000000000000000000000/cancel`,
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .patch("/api/session/{sessionID}/memory", "v2.memory.toggle.disabled")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native Memory owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory`,
      headers: ctx.headers(),
      body: { enabled: true },
    }))
    .status(403),
  http.protected
    .get("/api/session/{sessionID}/memory/notes", "v2.memory.list.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/memory/notes`, headers: ctx.headers() }))
    .status(403),
  http.protected
    .get("/api/session/{sessionID}/memory/note", "v2.memory.preview.disabled")
    .seeded((ctx) => ctx.session({ title: "Native Memory owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/memory/note?path=missing.md`, headers: ctx.headers() }))
    .status(403),
  http.protected
    .delete("/api/session/{sessionID}/memory/note", "v2.memory.forget.disabled")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native Memory owner" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/memory/note`,
      headers: ctx.headers(),
      body: { path: "missing.md", hash: "0".repeat(64) },
    }))
    .status(403),
  http.protected
    .get("/api/sandbox", "v2.sandbox.catalog")
    .at((ctx) => ({ path: "/api/sandbox", headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(body.scope === "native_commands", "sandbox catalog exposes native_commands scope")
      array(body.profiles)
      check(body.profiles.length >= 5, "sandbox catalog includes built-in profiles")
    }),
  http.protected
    .get("/api/session/{sessionID}/sandbox", "v2.session.sandbox.off")
    .seeded((ctx) => ctx.session({ title: "Native command sandbox owner" }))
    .at((ctx) => ({ path: `/api/session/${ctx.state.id}/sandbox`, headers: ctx.headers() }))
    .json(200, (body) => {
      object(body)
      check(
        body.scope === "native_commands" && body.stored === true && body.profile === "off",
        "new root stores explicit off",
      )
      check(
        body.network === "unrestricted" && body.latestExecution === undefined,
        "passive status has no execution receipt",
      )
    }),
  http.protected
    .get("/api/session/{sessionID}/sandbox", "v2.session.sandbox.missing")
    .at((ctx) => ({ path: "/api/session/ses_httpapi_sandbox_missing/sandbox", headers: ctx.headers() }))
    .status(404),
  http.protected
    .post("/api/session/{sessionID}/fork", "v2.session.fork")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native fork source" }))
    .at((ctx) => ({
      path: `/api/session/${ctx.state.id}/fork`,
      headers: ctx.headers(),
      body: {},
    }))
    .json(200, (body, ctx) => {
      object(body)
      object(body.data)
      check(typeof body.data.id === "string" && body.data.id !== ctx.state.id, "fork returns a new Session ID")
      check(body.data.title === "Native fork source (fork #1)", "fork derives default fork title")
    }),
  http.protected
    .post("/api/session/{sessionID}/fork", "v2.session.fork.missing")
    .at((ctx) => ({
      path: "/api/session/ses_httpapi_fork_missing/fork",
      headers: ctx.headers(),
      body: {},
    }))
    .status(404),
  http.protected
    .post("/api/session", "v2.session.create.invalidSandbox")
    .at((ctx) => ({ path: "/api/session", headers: ctx.headers(), body: { commandSandbox: "unsupported" } }))
    .status(400, undefined, "none"),
  http.protected
    .post("/api/session", "v2.session.create.sandboxConflict")
    .seeded((ctx) => ctx.session({ title: "Immutable native command sandbox owner" }))
    .at((ctx) => ({
      path: "/api/session",
      headers: ctx.headers(),
      body: { id: ctx.state.id, commandSandbox: "workspace" },
    }))
    .status(409),
  http.protected
    .post("/api/session", "v2.session.create")
    .at((ctx) => ({
      path: "/api/session",
      headers: { ...ctx.headers(), "content-type": "application/json" },
      body: {},
    }))
    .json(200, data(object)),
  http.protected
    .get("/api/session/{sessionID}", "v2.session.get")
    .seeded((ctx) => ctx.session({ title: "Session get" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(200, data(object)),
  http.protected
    .delete("/api/session/{sessionID}", "v2.session.remove")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Native Session deletion" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "none"),
  http.protected
    .delete("/api/session/{sessionID}", "v2.session.remove.missing")
    .mutating()
    .at((ctx) => ({
      path: route("/api/session/{sessionID}", { sessionID: "ses_httpapi_delete_missing" }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "none"),
  http.protected
    .post("/api/session/{sessionID}/agent", "v2.session.switchAgent")
    .seeded((ctx) => ctx.session({ title: "Switch agent" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/agent", { sessionID: ctx.state.id }),
      headers: { ...ctx.headers(), "content-type": "application/json" },
      body: { agent: "plan" },
    }))
    .status(204, undefined, "none"),
  http.protected
    .post("/api/session/{sessionID}/model", "v2.session.switchModel")
    .seeded((ctx) => ctx.session({ title: "Switch model" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/model", { sessionID: ctx.state.id }),
      headers: { ...ctx.headers(), "content-type": "application/json" },
      body: { model: { providerID: "apexo", id: "big-pickle" } },
    }))
    .status(204, undefined, "none"),
  http.protected
    .get("/api/session/{sessionID}/context", "v2.session.context")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/context", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/revert/stage", "v2.session.revert.stage")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/revert/stage", { sessionID: "ses_httpapi_missing" }),
      headers: { ...ctx.headers(), "content-type": "application/json" },
      body: { messageID: "msg_httpapi_missing" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/revert/clear", "v2.session.revert.clear")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/revert/clear", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/revert/commit", "v2.session.revert.commit")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/revert/commit", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/message", "v2.session.messages")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/message", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/message", "v2.session.messages.params")
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/message", { sessionID: "ses_httpapi_missing" })}?${new URLSearchParams({
        limit: "2",
        order: "asc",
      })}`,
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/message", "v2.session.messages.cursor")
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/message", { sessionID: "ses_httpapi_missing" })}?${new URLSearchParams({
        limit: "2",
        directory: ctx.directory ?? "",
        cursor: cursor({ id: "msg_httpapi_missing", time: 0, order: "desc", direction: "next" }),
      })}`,
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/message", "v2.session.messages.cursor.invalid")
    .seeded((ctx) => ctx.session({ title: "Invalid message cursor owner" }))
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/message", { sessionID: ctx.state.id })}?${new URLSearchParams({
        cursor: cursor({ id: "msg_httpapi_missing", time: 0, order: "desc", direction: "next" }),
        order: "asc",
      })}`,
      headers: ctx.headers(),
    }))
    .status(400, undefined, "none"),
  http.protected
    .get("/api/session/{sessionID}/history", "v2.session.history")
    .seeded((ctx) => ctx.session({ title: "Session history" }))
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/history", { sessionID: ctx.state.id })}?${new URLSearchParams({
        after: "0",
        limit: "2",
      })}`,
      headers: ctx.headers(),
    }))
    .json(
      200,
      (body) => {
        object(body)
        array(body.data)
        check(typeof body.hasMore === "boolean", "Expected a history exhaustion signal")
      },
      "none",
    ),
  http.protected
    .get("/api/session/{sessionID}/history", "v2.session.history.missing")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/history", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/history", "v2.session.history.invalid")
    .seeded((ctx) => ctx.session({ title: "Invalid history sequence" }))
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/history", { sessionID: ctx.state.id })}?after=-1`,
      headers: ctx.headers(),
    }))
    .json(400, object, "status"),
  http.protected
    .get("/api/session/{sessionID}/event", "v2.session.events.missing")
    .at((ctx) => ({
      path: `${route("/api/session/{sessionID}/event", { sessionID: "ses_httpapi_missing" })}?after=0`,
      headers: ctx.headers(),
    }))
    .status(404, undefined, "status"),
  http.protected
    .post("/api/session/{sessionID}/interrupt", "v2.session.interrupt")
    .seeded((ctx) => ctx.session({ title: "Interrupt session" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/interrupt", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .status(204, undefined, "none"),
  http.protected
    .get("/api/session/{sessionID}/message/{messageID}", "v2.session.message.missing")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/message/{messageID}", {
        sessionID: "ses_httpapi_missing",
        messageID: "msg_httpapi_missing",
      }),
      headers: ctx.headers(),
    }))
    .json(404, object, "status"),
  http.protected
    .post("/api/session/{sessionID}/prompt", "v2.session.prompt.invalid")
    .seeded((ctx) => ctx.session({ title: "Invalid prompt owner" }))
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/prompt", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .status(400, undefined, "none"),
  http.protected
    .post("/api/session/{sessionID}/compact", "v2.session.compact")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/compact", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(404, undefined, "status"),
  http.protected
    .post("/api/session/{sessionID}/wait", "v2.session.wait")
    .at((ctx) => ({
      path: route("/api/session/{sessionID}/wait", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(404, undefined, "status"),
  http.protected
    .get("/session", "session.list")
    .seeded((ctx) => ctx.session({ title: "List me" }))
    .at((ctx) => ({ path: "/session?roots=true", headers: ctx.headers() }))
    .json(200, (body, ctx) => {
      array(body)
      check(
        body.some((item) => isRecord(item) && item.id === ctx.state.id && item.title === "List me"),
        "seeded session should be listed",
      )
    }),
  http.protected
    .get("/session/status", "session.status")
    .seeded((ctx) => ctx.session({ title: "Status session" }))
    .json(200, object),
  http.protected
    .post("/session", "session.create")
    .mutating()
    .at((ctx) => ({ path: "/session", headers: ctx.headers(), body: { title: "Created session" } }))
    .json(
      200,
      (body, ctx) => {
        object(body)
        check(body.title === "Created session", "created session should use requested title")
        check(body.directory === ctx.directory, "created session should use scenario directory")
      },
      "status",
    ),
  http.protected
    .get("/session/{sessionID}", "session.get")
    .seeded((ctx) => ctx.session({ title: "Get me" }))
    .at((ctx) => ({ path: route("/session/{sessionID}", { sessionID: ctx.state.id }), headers: ctx.headers() }))
    .json(200, (body, ctx) => {
      object(body)
      check(body.id === ctx.state.id, "should return requested session")
      check(body.title === "Get me", "should preserve seeded title")
    }),
  http.protected
    .get("/session/{sessionID}", "session.get.missing")
    .at((ctx) => ({
      path: route("/session/{sessionID}", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .status(404),
  http.protected
    .patch("/session/{sessionID}", "session.update")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Before rename" }))
    .at((ctx) => ({
      path: route("/session/{sessionID}", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { title: "After rename" },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.title === "After rename", "updated session should use new title")
      },
      "status",
    ),
  http.protected
    .patch("/session/{sessionID}", "session.update.invalid")
    .mutating()
    .at((ctx) => ({
      path: route("/session/{sessionID}", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
      body: { title: 1 },
    }))
    .status(400),
  http.protected
    .delete("/session/{sessionID}", "session.delete")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Delete me" }))
    .at((ctx) => ({ path: route("/session/{sessionID}", { sessionID: ctx.state.id }), headers: ctx.headers() }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        check(body === true, "delete should return true")
        check((yield* ctx.sessionGet(ctx.state.id)) === undefined, "deleted session should not remain in storage")
      }),
    ),
  http.protected
    .get("/session/{sessionID}/children", "session.children")
    .seeded((ctx) =>
      Effect.gen(function* () {
        const parent = yield* ctx.session({ title: "Parent" })
        const child = yield* ctx.session({ title: "Child", parentID: parent.id })
        return { parent, child }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/children", { sessionID: ctx.state.parent.id }),
      headers: ctx.headers(),
    }))
    .json(200, (body, ctx) => {
      array(body)
      check(
        body.some((item) => isRecord(item) && item.id === ctx.state.child.id && item.parentID === ctx.state.parent.id),
        "children should include seeded child",
      )
    }),
  http.protected
    .get("/session/{sessionID}/todo", "session.todo")
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Todo session" })
        const todos = [{ content: "cover session todo", status: "pending" as const, priority: "high" as const }]
        yield* ctx.todos(session.id, todos)
        return { session, todos }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/todo", { sessionID: ctx.state.session.id }),
      headers: ctx.headers(),
    }))
    .json(200, (body, ctx) => {
      check(stable(body) === stable(ctx.state.todos), "todos should match seeded state")
    }),
  http.protected
    .get("/session/{sessionID}/diff", "session.diff")
    .seeded((ctx) => ctx.session({ title: "Diff session" }))
    .at((ctx) => ({ path: route("/session/{sessionID}/diff", { sessionID: ctx.state.id }), headers: ctx.headers() }))
    .json(200, array),
  http.protected
    .get("/session/{sessionID}/message", "session.messages")
    .seeded((ctx) => ctx.session({ title: "Messages session" }))
    .at((ctx) => ({ path: route("/session/{sessionID}/message", { sessionID: ctx.state.id }), headers: ctx.headers() }))
    .json(200, (body) => {
      array(body)
      check(body.length === 0, "new session should have no messages")
    }),
  http.protected
    .get("/session/{sessionID}/message/{messageID}", "session.message")
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Message get session" })
        const message = yield* ctx.message(session.id, { text: "read me" })
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/message/{messageID}", {
        sessionID: ctx.state.session.id,
        messageID: ctx.state.message.info.id,
      }),
      headers: ctx.headers(),
    }))
    .json(200, (body, ctx) => {
      object(body)
      check(isRecord(body.info) && body.info.id === ctx.state.message.info.id, "should return requested message")
      check(
        Array.isArray(body.parts) && body.parts.some((part) => isRecord(part) && part.id === ctx.state.message.part.id),
        "message should include seeded part",
      )
    }),
  http.protected
    .patch("/session/{sessionID}/message/{messageID}/part/{partID}", "part.update")
    .mutating()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Part update session" })
        const message = yield* ctx.message(session.id, { text: "before" })
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/message/{messageID}/part/{partID}", {
        sessionID: ctx.state.session.id,
        messageID: ctx.state.message.info.id,
        partID: ctx.state.message.part.id,
      }),
      headers: ctx.headers(),
      body: { ...ctx.state.message.part, text: "after" },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.type === "text" && body.text === "after", "updated part should be returned")
      },
      "status",
    ),
  http.protected
    .delete("/session/{sessionID}/message/{messageID}/part/{partID}", "part.delete")
    .mutating()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Part delete session" })
        const message = yield* ctx.message(session.id, { text: "delete part" })
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/message/{messageID}/part/{partID}", {
        sessionID: ctx.state.session.id,
        messageID: ctx.state.message.info.id,
        partID: ctx.state.message.part.id,
      }),
      headers: ctx.headers(),
    }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        check(body === true, "delete part should return true")
        const messages = yield* ctx.messages(ctx.state.session.id)
        check(messages[0]?.parts.length === 0, "deleted part should not remain on message")
      }),
    ),
  http.protected
    .delete("/session/{sessionID}/message/{messageID}", "session.deleteMessage")
    .mutating()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Message delete session" })
        const message = yield* ctx.message(session.id, { text: "delete message" })
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/message/{messageID}", {
        sessionID: ctx.state.session.id,
        messageID: ctx.state.message.info.id,
      }),
      headers: ctx.headers(),
    }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        check(body === true, "delete message should return true")
        check((yield* ctx.messages(ctx.state.session.id)).length === 0, "deleted message should not remain")
      }),
    ),
  http.protected
    .post("/session/{sessionID}/fork", "session.fork")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Fork source" }))
    .at((ctx) => ({
      path: route("/session/{sessionID}/fork", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: {},
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(typeof body.id === "string", "fork should return a session")
      },
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/abort", "session.abort")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Abort session" }))
    .at((ctx) => ({ path: route("/session/{sessionID}/abort", { sessionID: ctx.state.id }), headers: ctx.headers() }))
    .json(200, (body) => {
      check(body === true, "abort should return true")
    }),
  http.protected
    .post("/session/{sessionID}/abort", "session.abort.missing")
    .at((ctx) => ({
      path: route("/session/{sessionID}/abort", { sessionID: "ses_httpapi_missing" }),
      headers: ctx.headers(),
    }))
    .json(200, (body) => {
      check(body === true, "missing session abort should remain a no-op success")
    }),
  http.protected
    .post("/session/{sessionID}/init", "session.init")
    .preserveDatabase()
    .withLlm()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Init session" })
        const message = yield* ctx.message(session.id, { text: "initialize" })
        yield* ctx.llmText("initialized")
        yield* ctx.llmText("initialized")
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/init", { sessionID: ctx.state.session.id }),
      headers: ctx.headers(),
      body: { providerID: "test", modelID: "test-model", messageID: ctx.state.message.info.id },
    }))
    .jsonEffect(200, (body, ctx) =>
      Effect.gen(function* () {
        check(body === true, "init should return true")
        yield* ctx.llmWait(1)
      }),
    ),
  http.protected
    .post("/session/{sessionID}/message", "session.prompt")
    .preserveDatabase()
    .withLlm()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "LLM prompt session" })
        yield* ctx.llmText("fake assistant")
        yield* ctx.llmText("fake assistant")
        return session
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/message", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: {
        agent: "build",
        model: { providerID: "test", modelID: "test-model" },
        parts: [{ type: "text", text: "hello llm" }],
      },
    }))
    .jsonEffect(
      200,
      (body, ctx) =>
        Effect.gen(function* () {
          object(body)
          check(isRecord(body.info) && body.info.role === "assistant", "prompt should return assistant message")
          check(
            Array.isArray(body.parts) && body.parts.some((part) => isRecord(part) && part.text === "fake assistant"),
            "assistant message should use fake LLM text",
          )
          yield* ctx.llmWait(1)
        }),
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/prompt_async", "session.prompt_async")
    .preserveDatabase()
    .withLlm()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Async prompt session" })
        yield* ctx.llmText("fake async assistant")
        yield* ctx.llmText("fake async assistant")
        return session
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/prompt_async", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: {
        agent: "build",
        model: { providerID: "test", modelID: "test-model" },
        parts: [{ type: "text", text: "hello async" }],
      },
    }))
    .status(204, (ctx) =>
      Effect.gen(function* () {
        yield* ctx.llmWait(1)
      }),
    ),
  http.protected
    .post("/session/{sessionID}/command", "session.command")
    .preserveDatabase()
    .withLlm()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Command session" })
        yield* ctx.llmText("command done")
        yield* ctx.llmText("command done")
        return session
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/command", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { command: "init", arguments: "", model: "test/test-model" },
    }))
    .jsonEffect(
      200,
      (body, ctx) =>
        Effect.gen(function* () {
          object(body)
          check(isRecord(body.info) && body.info.role === "assistant", "command should return assistant message")
          yield* ctx.llmWait(1)
        }),
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/shell", "session.shell")
    .preserveDatabase()
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Shell session" }))
    .at((ctx) => ({
      path: route("/session/{sessionID}/shell", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { agent: "build", model: { providerID: "test", modelID: "test-model" }, command: "printf shell-ok" },
    }))
    .json(
      200,
      (body) => {
        object(body)
        check(isRecord(body.info) && body.info.role === "assistant", "shell should return assistant message")
        check(
          Array.isArray(body.parts) && body.parts.some((part) => isRecord(part) && part.type === "tool"),
          "shell should return a tool part",
        )
      },
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/summarize", "session.summarize")
    .preserveDatabase()
    .withLlm()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Summarize session" })
        yield* ctx.message(session.id, { text: "summarize this work" })
        const summary = [
          "## Objective",
          "- Exercise session summarize.",
          "",
          "## Important Details",
          "- Use fake LLM.",
          "- Keep route local.",
          "- Test fixture: test/server/httpapi-exercise/index.ts.",
          "",
          "## Work State",
          "- Completed: Summary generated.",
          "- Active: (none)",
          "- Blocked: (none)",
          "",
          "## Next Move",
          "1. (none)",
        ].join("\n")
        yield* ctx.llmText(summary)
        yield* ctx.llmText(summary)
        return session
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/summarize", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
      body: { providerID: "test", modelID: "test-model", auto: false },
    }))
    .jsonEffect(
      200,
      (body, ctx) =>
        Effect.gen(function* () {
          check(body === true, "summarize should return true")
          const messages = yield* ctx.messages(ctx.state.id)
          check(
            messages.some((message) => message.info.role === "assistant" && message.info.summary === true),
            "summarize should create a summary assistant message",
          )
          yield* ctx.llmWait(1)
        }),
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/revert", "session.revert")
    .mutating()
    .seeded((ctx) =>
      Effect.gen(function* () {
        const session = yield* ctx.session({ title: "Revert session" })
        const message = yield* ctx.message(session.id, { text: "revert me" })
        return { session, message }
      }),
    )
    .at((ctx) => ({
      path: route("/session/{sessionID}/revert", { sessionID: ctx.state.session.id }),
      headers: ctx.headers(),
      body: { messageID: ctx.state.message.info.id },
    }))
    .json(
      200,
      (body, ctx) => {
        object(body)
        check(body.id === ctx.state.session.id, "revert should return the session")
        check(
          isRecord(body.revert) && body.revert.messageID === ctx.state.message.info.id,
          "revert should record reverted message",
        )
      },
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/unrevert", "session.unrevert")
    .mutating()
    .seeded((ctx) => ctx.session({ title: "Unrevert session" }))
    .at((ctx) => ({
      path: route("/session/{sessionID}/unrevert", { sessionID: ctx.state.id }),
      headers: ctx.headers(),
    }))
    .json(
      200,
      (body, ctx) => {
        object(body)
        check(body.id === ctx.state.id, "unrevert should return the session")
      },
      "status",
    ),
  http.protected
    .post("/session/{sessionID}/permissions/{permissionID}", "permission.respond")
    .seeded((ctx) => ctx.session({ title: "Deprecated permission session" }))
    .at((ctx) => ({
      path: route("/session/{sessionID}/permissions/{permissionID}", {
        sessionID: ctx.state.id,
        permissionID: "per_httpapi_deprecated",
      }),
      headers: ctx.headers(),
      body: { response: "once" },
    }))
    .json(404, object, "status"),
  http.protected
    .post("/tui/append-prompt", "tui.appendPrompt")
    .at((ctx) => ({ path: "/tui/append-prompt", headers: ctx.headers(), body: { text: "hello" } }))
    .json(200, boolean, "status"),
  http.protected
    .post("/tui/select-session", "tui.selectSession.invalid")
    .at((ctx) => ({ path: "/tui/select-session", headers: ctx.headers(), body: { sessionID: "invalid" } }))
    .status(400),
  http.protected.post("/tui/open-help", "tui.openHelp").json(200, boolean, "status"),
  http.protected.post("/tui/open-sessions", "tui.openSessions").json(200, boolean, "status"),
  http.protected.post("/tui/open-themes", "tui.openThemes").json(200, boolean, "status"),
  http.protected.post("/tui/open-models", "tui.openModels").json(200, boolean, "status"),
  http.protected.post("/tui/submit-prompt", "tui.submitPrompt").json(200, boolean, "status"),
  http.protected.post("/tui/clear-prompt", "tui.clearPrompt").json(200, boolean, "status"),
  http.protected
    .post("/tui/execute-command", "tui.executeCommand")
    .at((ctx) => ({ path: "/tui/execute-command", headers: ctx.headers(), body: { command: "agent_cycle" } }))
    .json(200, boolean, "status"),
  http.protected
    .post("/tui/show-toast", "tui.showToast")
    .at((ctx) => ({
      path: "/tui/show-toast",
      headers: ctx.headers(),
      body: { title: "Exercise", message: "covered", variant: "info", duration: 1000 },
    }))
    .json(200, boolean, "status"),
  http.protected
    .post("/tui/publish", "tui.publish")
    .at((ctx) => ({
      path: "/tui/publish",
      headers: ctx.headers(),
      body: { type: "tui.prompt.append", properties: { text: "published" } },
    }))
    .json(200, boolean, "status"),
  http.protected
    .post("/tui/select-session", "tui.selectSession")
    .seeded((ctx) => ctx.session({ title: "TUI select" }))
    .at((ctx) => ({ path: "/tui/select-session", headers: ctx.headers(), body: { sessionID: ctx.state.id } }))
    .json(200, boolean, "status"),
  http.protected
    .post("/tui/control/response", "tui.control.response")
    .at((ctx) => ({ path: "/tui/control/response", headers: ctx.headers(), body: { ok: true } }))
    .json(200, boolean, "status"),
  http.protected
    .get("/tui/control/next", "tui.control.next")
    .mutating()
    .seeded((ctx) => ctx.tuiRequest({ path: "/tui/exercise", body: { text: "queued" } }))
    .json(
      200,
      (body) => {
        object(body)
        check(body.path === "/tui/exercise", "control next should return queued path")
        object(body.body)
        check(body.body.text === "queued", "control next should return queued body")
      },
      "status",
    ),
]

const llmScenarios = new Set([
  "session.init",
  "session.prompt",
  "session.prompt_async",
  "session.command",
  "session.summarize",
])

const main = Effect.gen(function* () {
  yield* Effect.addFinalizer(() => Effect.promise(() => disposeApps()).pipe(Effect.andThen(cleanupExercisePaths)))
  const options = parseOptions(Bun.argv.slice(2))
  const modules = yield* Effect.promise(() => runtime())
  const effectRoutes = routeKeys(OpenApi.fromApi(modules.PublicApi))
  const selected = selectedScenarios(options, scenarios)
  const missing = effectRoutes.filter((route) => !scenarios.some((scenario) => route === routeKey(scenario)))
  const extra = scenarios.filter((scenario) => !effectRoutes.includes(routeKey(scenario)))

  for (const scenario of scenarios) {
    if (scenario.kind === "active" && llmScenarios.has(scenario.name) && !scenario.project?.llm) {
      return yield* Effect.fail(new Error(`${scenario.name} must use TestLLMServer via .withLlm()`))
    }
  }

  printHeader(options, effectRoutes, selected, missing, extra, {
    database: exerciseDatabasePath,
    global: exerciseGlobalRoot,
  })

  const results =
    options.mode === "coverage"
      ? selected.map(coverageResult)
      : yield* Effect.forEach(
          selected,
          (scenario) =>
            Effect.gen(function* () {
              if (options.progress) console.log(`${color.dim}RUN ${routeKey(scenario)} ${scenario.name}${color.reset}`)
              return yield* runScenario(options)(scenario)
            }),
          { concurrency: 1 },
        )
  printResults(results, missing, extra)

  if (results.some((result) => result.status === "fail"))
    return yield* Effect.fail(new Error("one or more scenarios failed"))
  if (options.failOnSkip && results.some((result) => result.status === "skip"))
    return yield* Effect.fail(new Error("one or more scenarios are skipped"))
  if (options.failOnMissing && missing.length > 0)
    return yield* Effect.fail(new Error("one or more routes have no scenario"))
  return undefined
})

Effect.runPromise(main.pipe(Effect.provide(TestLLMServer.layer), Effect.scoped)).then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(`${color.red}${message(error)}${color.reset}`)
    process.exit(1)
  },
)
