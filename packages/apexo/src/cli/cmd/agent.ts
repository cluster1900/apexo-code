import { cmd } from "./cmd"
import * as prompts from "@clack/prompts"
import { UI } from "../ui"
import { Global } from "@apexo/core/global"
import { AgentV2 } from "@apexo/core/agent"
import { AISDK } from "@apexo/core/aisdk"
import { Catalog } from "@apexo/core/catalog"
import { Location } from "@apexo/core/location"
import { ModelV2 } from "@apexo/core/model"
import { ProviderV2 } from "@apexo/core/provider"
import path from "path"
import fs from "fs/promises"
import { Filesystem } from "@/util/filesystem"
import { ConfigMarkdown } from "@apexo/core/config/markdown"
import { EOL } from "os"
import type { Argv } from "yargs"
import { Effect, Schema } from "effect"
import { generateObject } from "ai"
import { effectCmd, fail } from "../effect-cmd"
import PROMPT_GENERATE from "./agent-generate.txt"

type AgentMode = "all" | "primary" | "subagent"

const GeneratedAgent = Schema.Struct({
  identifier: Schema.String,
  whenToUse: Schema.String,
  systemPrompt: Schema.String,
})

const AVAILABLE_PERMISSIONS = [
  "bash",
  "read",
  "edit",
  "glob",
  "grep",
  "webfetch",
  "task",
  "todowrite",
  "websearch",
  "lsp",
  "skill",
]

function parseModel(value: string) {
  const index = value.indexOf("/")
  if (index <= 0 || index === value.length - 1) {
    throw new Error(`Invalid model "${value}". Expected provider/model`)
  }
  return {
    providerID: ProviderV2.ID.make(value.slice(0, index)),
    modelID: ModelV2.ID.make(value.slice(index + 1)),
  }
}

const AgentCreateCommand = effectCmd({
  command: "create",
  describe: "create a new agent",
  builder: (yargs: Argv) =>
    yargs
      .option("path", {
        type: "string",
        describe: "directory path to generate the agent file",
      })
      .option("description", {
        type: "string",
        describe: "what the agent should do",
      })
      .option("mode", {
        type: "string",
        describe: "agent mode",
        choices: ["all", "primary", "subagent"] as const,
      })
      .option("permissions", {
        type: "string",
        alias: ["tools"],
        describe: `comma-separated list of permissions to allow (default: all). Available: "${AVAILABLE_PERMISSIONS.join(", ")}"`,
      })
      .option("model", {
        type: "string",
        alias: ["m"],
        describe: "model to use in the format of provider/model",
      }),
  handler: Effect.fn("Cli.agent.create")(function* (args) {
    const cliPath = args.path
    const cliDescription = args.description
    const cliMode = args.mode as AgentMode | undefined
    const perms = args.permissions
    const isFullyNonInteractive = Boolean(cliPath && cliDescription && cliMode && perms !== undefined)
    if (!isFullyNonInteractive && (!process.stdin.isTTY || !process.stdout.isTTY)) {
      const missing = [
        !cliPath ? "--path" : undefined,
        !cliDescription ? "--description" : undefined,
        !cliMode ? "--mode" : undefined,
        perms === undefined ? "--permissions" : undefined,
      ].filter((item): item is string => item !== undefined)
      return yield* fail(
        `Interactive agent creation requires a TTY. Provide ${missing.join(", ")} for non-interactive execution.`,
      )
    }

    const location = yield* Location.Service
    const agentsSvc = yield* AgentV2.Service
    const catalog = yield* Catalog.Service
    const aisdk = yield* AISDK.Service
    const existing = yield* agentsSvc.all()

    const resolveLanguage = Effect.fn("Cli.agent.create.resolveLanguage")(function* () {
      const requested = args.model ? parseModel(args.model) : undefined
      const model = requested
        ? yield* catalog.model.get(requested.providerID, requested.modelID)
        : yield* catalog.model.default()
      if (!model) {
        return yield* Effect.fail(
          new Error(args.model ? `Model not found: ${args.model}` : "No default model available"),
        )
      }
      return yield* aisdk.language(model)
    })

    const language = yield* resolveLanguage().pipe(
      Effect.catch((error) => Effect.succeed(error instanceof Error ? error : new Error(String(error)))),
    )

    yield* Effect.promise(async () => {
      if (!isFullyNonInteractive) {
        UI.empty()
        prompts.intro("Create agent")
      }

      let targetPath: string
      if (cliPath) {
        targetPath = path.join(cliPath, "agents")
      } else {
        let scope: "global" | "project" = "global"
        if (location.vcs?.type === "git") {
          const scopeResult = await prompts.select({
            message: "Location",
            options: [
              {
                label: "Current project",
                value: "project" as const,
                hint: location.project.directory,
              },
              {
                label: "Global",
                value: "global" as const,
                hint: Global.Path.config,
              },
            ],
          })
          if (prompts.isCancel(scopeResult)) throw new UI.CancelledError()
          scope = scopeResult
        }
        targetPath = path.join(
          scope === "global" ? Global.Path.config : path.join(location.project.directory, ".apexo"),
          "agents",
        )
      }

      let description: string
      if (cliDescription) {
        description = cliDescription
      } else {
        const query = await prompts.text({
          message: "Description",
          placeholder: "What should this agent do?",
          validate: (x) => (x && x.length > 0 ? undefined : "Required"),
        })
        if (prompts.isCancel(query)) throw new UI.CancelledError()
        description = query
      }

      const showSpinner = Boolean(process.stdout.isTTY && !isFullyNonInteractive)
      const spinner = showSpinner ? prompts.spinner() : undefined
      spinner?.start("Generating agent configuration...")
      const generated = await (async () => {
        if (language instanceof Error) throw language
        const result = await generateObject({
          temperature: 0.3,
          messages: [
            { role: "system", content: PROMPT_GENERATE },
            {
              role: "user",
              content: `Create an agent configuration based on this request: "${description}".\n\nIMPORTANT: The following identifiers already exist and must NOT be used: ${existing.map((i) => i.id).join(", ")}\n  Return ONLY the JSON object, no other text, do not wrap in backticks`,
            },
          ],
          model: language,
          schema: Object.assign(
            Schema.toStandardSchemaV1(GeneratedAgent),
            Schema.toStandardJSONSchemaV1(GeneratedAgent),
          ),
        })
        return result.object
      })().catch((error: unknown) => {
        const msg = error instanceof Error ? error.message : String(error)
        if (spinner) {
          spinner.stop(`LLM failed to generate agent: ${msg}`, 1)
        } else {
          process.stderr.write(`Error: LLM failed to generate agent: ${msg}\n`)
        }
        if (isFullyNonInteractive) process.exit(1)
        throw new UI.CancelledError()
      })
      spinner?.stop(`Agent ${generated.identifier} generated`)

      let selected: string[]
      if (perms !== undefined) {
        selected = perms ? perms.split(",").map((t) => t.trim()) : AVAILABLE_PERMISSIONS
      } else {
        const result = await prompts.multiselect({
          message: "Select permissions to allow (Space to toggle)",
          options: AVAILABLE_PERMISSIONS.map((permission) => ({
            label: permission,
            value: permission,
          })),
          initialValues: AVAILABLE_PERMISSIONS,
        })
        if (prompts.isCancel(result)) throw new UI.CancelledError()
        selected = result
      }

      let mode: AgentMode
      if (cliMode) {
        mode = cliMode
      } else {
        const modeResult = await prompts.select({
          message: "Agent mode",
          options: [
            {
              label: "All",
              value: "all" as const,
              hint: "Can function in both primary and subagent roles",
            },
            {
              label: "Primary",
              value: "primary" as const,
              hint: "Acts as a primary/main agent",
            },
            {
              label: "Subagent",
              value: "subagent" as const,
              hint: "Can be used as a subagent by other agents",
            },
          ],
          initialValue: "all" as const,
        })
        if (prompts.isCancel(modeResult)) throw new UI.CancelledError()
        mode = modeResult
      }

      const permissions: Record<string, "deny"> = {}
      for (const permission of AVAILABLE_PERMISSIONS) {
        if (!selected.includes(permission)) {
          permissions[permission] = "deny"
        }
      }

      const frontmatter: {
        description: string
        mode: AgentMode
        permission?: Record<string, "deny">
      } = {
        description: generated.whenToUse,
        mode,
      }
      if (Object.keys(permissions).length > 0) {
        frontmatter.permission = permissions
      }

      const content = ConfigMarkdown.format(generated.systemPrompt, frontmatter)
      const filePath = path.join(targetPath, `${generated.identifier}.md`)

      await fs.mkdir(targetPath, { recursive: true })

      if (await Filesystem.exists(filePath)) {
        if (isFullyNonInteractive) {
          console.error(`Error: Agent file already exists: ${filePath}`)
          process.exit(1)
        }
        prompts.log.error(`Agent file already exists: ${filePath}`)
        throw new UI.CancelledError()
      }

      await Filesystem.write(filePath, content)

      if (isFullyNonInteractive) {
        console.log(filePath)
      } else {
        prompts.log.success(`Agent created: ${filePath}`)
        prompts.outro("Done")
      }
    })
  }),
})

const AgentListCommand = effectCmd({
  command: "list",
  describe: "list all available agents",
  handler: Effect.fn("Cli.agent.list")(function* () {
    const agentsSvc = yield* AgentV2.Service
    const agents = yield* agentsSvc.all()
    const sortedAgents = [...agents].sort((a, b) => a.id.localeCompare(b.id))

    for (const agent of sortedAgents) {
      process.stdout.write(`${agent.id} (${agent.mode})` + EOL)
      process.stdout.write(`  ${JSON.stringify(agent.permissions, null, 2)}` + EOL)
    }
  }),
})

export const AgentCommand = cmd({
  command: "agent",
  describe: "manage agents",
  builder: (yargs) => yargs.command(AgentCreateCommand).command(AgentListCommand).demandCommand(),
  async handler() {},
})
