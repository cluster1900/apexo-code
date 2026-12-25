import { expect, test } from "bun:test"
import { ConfigMarkdown } from "@apexo/core/config/markdown"

test("front matter preserves nested YAML, line endings and Markdown dividers", () => {
  const body = "\r\n# Instructions\r\n---\r\nMore\r\n"
  expect(ConfigMarkdown.parse("\uFEFF---yaml\r\nname: example\r\ntools: [read, edit]\r\n---\r\n" + body)).toEqual({
    data: { name: "example", tools: ["read", "edit"] },
    content: body,
  })
  expect(ConfigMarkdown.parse("----\nplain")).toEqual({ data: {}, content: "----\nplain" })
  expect(ConfigMarkdown.parse("---\n# empty\n---\nplain")).toEqual({ data: {}, content: "plain" })
  expect(ConfigMarkdown.parse('---json\n{"slash":false}\n---\ntext').data).toEqual({ slash: false })
})

test("agent and skill descriptions allow unquoted colons and explicit block scalars", () => {
  expect(ConfigMarkdown.sanitize("---\ndescription: Run: $1\n---\nRun: $1")).toBe(
    "---\ndescription: |-\n  Run: $1\n---\nRun: $1",
  )
  expect(ConfigMarkdown.parse("---\ndescription: Run: $1\n---\nbody").data).toEqual({ description: "Run: $1" })
  expect(ConfigMarkdown.parse("---\ndescription: |-\n  Use: this\n  and that\n---").data).toEqual({
    description: "Use: this\nand that",
  })
})

test("agent serialization round-trips punctuation, multiline values and permissions", () => {
  const data = { description: "Run: 'one'\n# two", mode: "all", permission: { bash: "deny" } }
  const content = "---\nPrompt with a divider\n---\n"
  expect(ConfigMarkdown.parse(ConfigMarkdown.format(content, data))).toEqual({ data, content })
})

test("malformed and executable headers are never treated as configuration", () => {
  for (const header of ["---\nname: [broken", "---\n- unexpected", "---js\n({ name: 'example' })"]) {
    const input = header + "\n---\ntext"
    expect(() => ConfigMarkdown.parse(input)).toThrow()
    expect(ConfigMarkdown.parseOption(input)).toBeUndefined()
  }
})
