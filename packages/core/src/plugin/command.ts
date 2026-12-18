export * as CommandPlugin from "./command"

import { define } from "./internal"
import { Effect } from "effect"
import { Location } from "../location"
import { MemoryPolicy } from "../memory-policy"
import PROMPT_INITIALIZE from "./command/initialize.txt"
import PROMPT_REVIEW from "./command/review.txt"
import PROMPT_LOOP from "./command/loop.txt"

const IMAGINE_COMMANDS = {
  imagine: {
    description: "Generate an image from a description",
    template:
      "Generate an image with image_gen for this description: $ARGUMENTS. If the description is empty, show usage: /imagine <description>. For an edit to an existing image, use image_edit instead. Return the saved image and preview.",
  },
  "imagine-video": {
    description: "Generate a video from a description",
    template:
      "Generate a video for this description: $ARGUMENTS. If the description is empty, show usage: /imagine-video <description>. Use reference_to_video when references or pinned frames are supplied. Otherwise generate a starting image with image_gen, then animate it with image_to_video. Return the saved video and preview.",
  },
} as const

const MEMORY_COMMANDS = {
  memory: {
    description: "Global and repository memory: read",
    template:
      "Use the memory tool with operation=read for both scope=global and scope=workspace and show the saved notes grouped by scope. Optional search: $ARGUMENTS",
  },
  remember: {
    description: "Global and repository memory: remember",
    template:
      "Use the memory tool with operation=remember. Choose scope=global for cross-project preferences or scope=workspace for repository knowledge. Save the following user-provided note as content: $ARGUMENTS",
  },
  flush: {
    description: "Global and repository memory: flush",
    template:
      "Use the memory tool with operation=flush. Choose scope=global for cross-project preferences or scope=workspace for repository knowledge. Summarize durable facts and decisions from this conversation into content; omit secrets and temporary progress. $ARGUMENTS",
  },
  dream: {
    description: "Global and repository memory: dream",
    template: "Use the memory tool with operation=dream to consolidate this workspace's notes. Report the result.",
  },
} as const

export const Plugin = define({
  id: "command",
  effect: Effect.fn(function* (ctx) {
    const location = yield* Location.Service
    const flags = yield* MemoryPolicy.flags.pipe(Effect.orDie)
    yield* ctx.command.transform((draft) => {
      draft.update("loop", (command) => {
        command.template = PROMPT_LOOP
        command.description = "Run a prompt on a recurring interval"
      })
      draft.update("init", (command) => {
        command.template = PROMPT_INITIALIZE.replace("${path}", location.project.directory)
        command.description = "guided AGENTS.md setup"
      })
      draft.update("review", (command) => {
        command.template = PROMPT_REVIEW.replace("${path}", location.project.directory)
        command.description = "review changes [commit|branch|pr], defaults to uncommitted"
        command.subtask = true
      })
      if (!flags.profile) return
      for (const [name, item] of Object.entries(IMAGINE_COMMANDS)) {
        draft.update(name, (command) => {
          command.template = item.template
          command.description = item.description
        })
      }
      if (flags.enabled === false) return
      for (const [name, item] of Object.entries(MEMORY_COMMANDS)) {
        draft.update(name, (command) => {
          command.template = item.template
          command.description = item.description
        })
      }
    })
  }),
})
