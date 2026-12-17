import { EOL } from "os"
import { basename } from "path"
import { Effect } from "effect"
import { AgentV2 } from "@apexo/core/agent"
import { Location } from "@apexo/core/location"
import { SessionV2 } from "@apexo/core/session"
import { ToolRegistry } from "@apexo/core/tool/registry"
import { SessionMessage } from "@apexo/schema/session-message"
import { iife } from "../../../util/iife"
import { CliError, fail } from "../../effect-cmd"

export const debugAgent = Effect.fn("Cli.debug.agent")(function* (args: {
  name: string
  tool?: string
  params?: string
}) {
  const agents = yield* AgentV2.Service
  const registry = yield* ToolRegistry.Service
  const sessions = yield* SessionV2.Service
  const location = yield* Location.Service

  const agent = yield* agents.get(AgentV2.ID.make(args.name))
  if (!agent) {
    process.stderr.write(
      `Agent ${args.name} not found, run '${basename(process.execPath)} agent list' to get an agent list` + EOL,
    )
    return yield* fail("", 1)
  }

  const materialized = yield* registry.materialize(agent.permissions)
  const resolvedTools = Object.fromEntries(materialized.definitions.map((tool) => [tool.name, true]))

  if (args.tool) {
    const toolID = args.tool
    if (!materialized.definitions.some((tool) => tool.name === toolID)) {
      process.stderr.write(`Tool ${toolID} not found or disabled for agent ${args.name}` + EOL)
      return yield* fail("", 1)
    }
    const params = parseToolParams(args.params)
    const session = yield* sessions
      .create({
        location: { directory: location.directory, workspaceID: location.workspaceID },
        agent: agent.id,
      })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    const result = yield* materialized
      .settle({
        sessionID: session.id,
        agent: agent.id,
        assistantMessageID: SessionMessage.ID.create(),
        call: {
          type: "tool-call",
          id: `call_${crypto.randomUUID().replaceAll("-", "")}`,
          name: toolID,
          input: params,
        },
      })
      .pipe(Effect.mapError((error) => new CliError({ message: error.message })))
    process.stdout.write(JSON.stringify({ tool: toolID, input: params, result }, null, 2) + EOL)
    return
  }

  const output = {
    ...agent,
    tools: resolvedTools,
  }
  process.stdout.write(JSON.stringify(output, null, 2) + EOL)
})

function parseToolParams(input?: string) {
  if (!input) return {}
  const trimmed = input.trim()
  if (trimmed.length === 0) return {}

  const parsed = iife(() => {
    try {
      return JSON.parse(trimmed)
    } catch (jsonError) {
      try {
        return new Function(`return (${trimmed})`)()
      } catch (evalError) {
        throw new Error(
          `Failed to parse --params. Use JSON or a JS object literal. JSON error: ${jsonError}. Eval error: ${evalError}.`,
          { cause: evalError },
        )
      }
    }
  })

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Tool params must be an object.")
  }
  return parsed as Record<string, unknown>
}
