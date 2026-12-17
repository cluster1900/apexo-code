export * as ProjectCopyName from "./copy-name"

import path from "path"
import { LLM, LLMClient, LLMEvent, Message } from "@apexo/llm"
import { Context, Effect, Layer, Stream } from "effect"
import { Catalog } from "../catalog"
import { makeLocationNode } from "../effect/app-node"
import { llmClient } from "../effect/app-node-platform"
import { Global } from "../global"
import { Integration } from "../integration"
import { ProjectV2 } from "../project"
import { SessionRunnerModel } from "../session/runner/model"
import { Slug } from "../util/slug"

export interface GenerateResult {
  readonly name: string
  readonly directory: string
}

export interface Interface {
  readonly generate: (input: {
    readonly projectID: ProjectV2.ID
    readonly context?: string
  }) => Effect.Effect<GenerateResult>
}

export class Service extends Context.Service<Service, Interface>()("@apexo/v2/ProjectCopyName") {}

function slugify(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const catalog = yield* Catalog.Service
    const integrations = yield* Integration.Service
    const llm = yield* LLMClient.Service

    const nameFromContext = Effect.fn("ProjectCopyName.nameFromContext")(function* (context: string | undefined) {
      const text = context?.trim()
      if (!text) return Slug.create()
      const defaultModel = yield* catalog.model.default()
      const selected =
        defaultModel && SessionRunnerModel.supported(defaultModel)
          ? defaultModel
          : (yield* catalog.model.available()).find(SessionRunnerModel.supported)
      if (!selected) return Slug.create()
      const provider = yield* catalog.provider.get(selected.providerID)
      const connection = yield* integrations.connection.active(
        provider?.integrationID ?? Integration.ID.make(selected.providerID),
      )
      const credential = connection ? yield* integrations.connection.resolve(connection) : undefined
      const model = yield* SessionRunnerModel.fromCatalogModel(selected, credential)
      const output = yield* llm
        .stream(
          LLM.request({
            model,
            messages: [Message.user(`Generate a short 2-3 word name that describes this task:\n${text}`)],
            tools: [],
            generation: { maxTokens: 32 },
          }),
        )
        .pipe(
          Stream.filter(LLMEvent.is.textDelta),
          Stream.map((event) => event.text),
          Stream.mkString,
        )
      const cleaned = output.trim()
      const candidate = cleaned ? slugify(cleaned.split(/\s+/).slice(0, 3).join(" ")) : ""
      return candidate || Slug.create()
    })

    return Service.of({
      generate: Effect.fn("ProjectCopyName.generate")(function* (input) {
        const name = yield* nameFromContext(input.context).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("project copy name generation failed", {
              projectID: input.projectID,
              cause,
            }).pipe(Effect.as(Slug.create())),
          ),
        )
        return {
          name,
          directory: path.join(global.data, "worktree", String(input.projectID).slice(0, 6)),
        }
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Global.node, Catalog.node, Integration.node, llmClient],
})
