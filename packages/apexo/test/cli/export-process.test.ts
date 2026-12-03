// Subprocess tests for `apexo export`: Markdown transcripts and Grok Build's never-overwrite output rule.
import { describe, expect } from "bun:test"
import { Effect } from "effect"
import path from "path"
import { cliIt } from "../lib/cli-process"

describe("apexo export (subprocess)", () => {
  cliIt.live(
    "exports a Markdown transcript to stdout or a new file and never overwrites one",
    ({ llm, apexo, home }) =>
      Effect.gen(function* () {
        yield* llm.text("the answer is four")
        // The test preload uses an in-memory database per process; export reads what `run` wrote, so share a file.
        const env = { PWD: home, APEXO_DB: path.join(home, "apexo.db") }
        const run = yield* apexo.run("what is two plus two", { format: "json", env })
        apexo.expectExit(run, 0)
        const sessionID = apexo
          .parseJsonEvents(run.stdout)
          .map((event) => event.sessionID)
          .find((id): id is string => typeof id === "string")
        expect(sessionID).toStartWith("ses_")

        yield* llm.text("resumed in the original project")
        const resumed = yield* apexo.run("carry on", {
          format: "json",
          extraArgs: ["--session", sessionID!],
          env: { ...env, PWD: path.dirname(home) },
        })
        apexo.expectExit(resumed, 0)
        expect(resumed.stdout).toContain("resumed in the original project")

        const markdown = yield* apexo.spawn(["export", sessionID!, "--format", "markdown"], { env })
        apexo.expectExit(markdown, 0)
        expect(markdown.stdout).toContain("## User")
        expect(markdown.stdout).toContain("what is two plus two")
        expect(markdown.stdout).toContain("the answer is four")

        const output = path.join(home, "transcript.md")
        const written = yield* apexo.spawn(["export", sessionID!, output, "--format", "markdown"], { env })
        apexo.expectExit(written, 0)
        const first = yield* Effect.promise(() => Bun.file(output).text())
        expect(first).toContain("the answer is four")

        const refused = yield* apexo.spawn(["export", sessionID!, output], { env })
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain("already exists")
        expect(yield* Effect.promise(() => Bun.file(output).text())).toBe(first)
      }),
    90_000,
  )
  cliIt.live(
    "exports native user and assistant messages as an importable conversation",
    ({ llm, apexo, home }) =>
      Effect.gen(function* () {
        const env = {
          PWD: home,
          APEXO_DB: path.join(home, "native.db"),
          APEXO_CONFIG_CONTENT: "",
          APEXO_DISABLE_PROJECT_CONFIG: "",
        }
        yield* Effect.promise(() =>
          Bun.write(
            path.join(home, "apexo.json"),
            JSON.stringify({
              providers: {
                test: {
                  api: {
                    type: "aisdk",
                    package: "@ai-sdk/openai-compatible",
                    url: llm.url,
                    settings: { apiKey: "fixture" },
                  },
                  models: {
                    "test-model": {
                      name: "Fixture",
                      capabilities: { tools: true, input: ["text"], output: ["text"] },
                      limit: { context: 100000, output: 4096 },
                    },
                  },
                },
              },
            }),
          ),
        )
        yield* llm.text("native archive reply")
        const run = yield* apexo.run("native archive prompt", {
          format: "json",
          env,
          extraArgs: ["--session-protocol", "native"],
        })
        apexo.expectExit(run, 0)
        const sessionID = apexo
          .parseJsonEvents(run.stdout)
          .find((event) => typeof event.sessionID === "string")?.sessionID
        if (!sessionID || typeof sessionID !== "string") throw new Error("Missing native session ID")
        const file = path.join(home, "native-session.json")
        const saved = yield* apexo.spawn(["export", sessionID, file], { env })
        apexo.expectExit(saved, 0)
        const archive = yield* Effect.promise(() => Bun.file(file).json())
        expect(archive.messages).toMatchObject([
          { info: { role: "user" }, parts: [{ type: "text", text: "native archive prompt" }] },
          { info: { role: "assistant" }, parts: [{ type: "text", text: "native archive reply" }] },
        ])
        const target = { ...env, APEXO_DB: path.join(home, "restored.db") }
        apexo.expectExit(yield* apexo.spawn(["import", file], { env: target }), 0)
        const markdown = yield* apexo.spawn(["export", sessionID, "--format", "markdown"], { env: target })
        apexo.expectExit(markdown, 0)
        expect(markdown.stdout).toContain("native archive reply")
      }),
    60000,
  )
})
