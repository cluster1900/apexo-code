import { expect, test } from "bun:test"
import type { Prompt } from "@/context/prompt"
import { removeMcpPickerQuery } from "./mcp-attachments"

test("the Add context menu appends a bare @ directly to an existing draft", () => {
  const content = "Compare mail@example.com"
  const cursor = content.length + 1
  expect(removeMcpPickerQuery([{ type: "text", content: content + "@", start: 0, end: cursor }], cursor)).toEqual({
    prompt: [{ type: "text", content, start: 0, end: content.length }],
    cursor: content.length,
  })
})

test("opening the MCP picker removes only the current @ query and retains earlier mentions and subsequent draft text", () => {
  const prompt: Prompt = [
    { type: "file", path: "/file.ts", content: "@file.ts", start: 0, end: 8 },
    { type: "text", content: " compare @resource then ", start: 8, end: 32 },
    { type: "agent", name: "build", content: "@build", start: 32, end: 38 },
  ]
  const result = removeMcpPickerQuery(prompt, 26)
  expect(result).toEqual({
    prompt: [
      prompt[0],
      { type: "text", content: " compare  then ", start: 8, end: 23 },
      { type: "agent", name: "build", content: "@build", start: 23, end: 29 },
    ],
    cursor: 17,
  })
})

test("opening the picker from a control with no @ query leaves the draft and cursor intact", () => {
  const prompt: Prompt = [{ type: "text", content: "keep this", start: 0, end: 9 }]
  expect(removeMcpPickerQuery(prompt, 4)).toEqual({ prompt, cursor: 4 })
  const email: Prompt = [{ type: "text", content: "mail@example.com", start: 0, end: 16 }]
  expect(removeMcpPickerQuery(email, 16)).toEqual({ prompt: email, cursor: 16 })
  expect(removeMcpPickerQuery([{ type: "text", content: "@", start: 0, end: 1 }], 1)).toEqual({
    prompt: [{ type: "text", content: "", start: 0, end: 0 }],
    cursor: 0,
  })
})
