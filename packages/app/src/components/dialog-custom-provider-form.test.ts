import { expect, test } from "bun:test"
import { ConfigMigrateV1 } from "@apexo/core/v1/config/migrate"
import { type FormState, validateCustomProvider } from "./dialog-custom-provider-form"

const form: FormState = {
  providerID: "deepseek",
  name: "DeepSeek",
  baseURL: "https://api.deepseek.com",
  apiKey: "",
  models: [
    {
      row: "flash",
      id: "deepseek-flash",
      name: "DeepSeek Flash",
      efforts: ["low", "high", "max"],
      err: {},
    },
    {
      row: "pro",
      id: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      efforts: ["high", "max"],
      err: {},
    },
    {
      row: "chat",
      id: "deepseek-chat",
      name: "DeepSeek Chat",
      efforts: [],
      err: {},
    },
  ],
  headers: [],
  err: {},
}

test("custom provider saves multiple models with independent reasoning effort variants", () => {
  const output = validateCustomProvider({
    form,
    disabledProviders: [],
    existingProviderIDs: new Set(),
    t: (key) => key,
  })

  expect(output.result?.config.models).toEqual({
    "deepseek-flash": {
      name: "DeepSeek Flash",
      reasoning: true,
      variants: {
        low: { reasoningEffort: "low" },
        high: { reasoningEffort: "high" },
        max: { reasoningEffort: "max" },
      },
    },
    "deepseek-v4-pro": {
      name: "DeepSeek V4 Pro",
      reasoning: true,
      variants: {
        high: { reasoningEffort: "high" },
        max: { reasoningEffort: "max" },
      },
    },
    "deepseek-chat": { name: "DeepSeek Chat" },
  })

  const result = output.result
  if (!result) throw new Error("Expected valid custom provider config")
  const migrated = ConfigMigrateV1.migrate({ provider: { [result.providerID]: result.config } })
  expect(migrated.providers?.deepseek.models?.["deepseek-flash"].variants).toEqual([
    { id: "low", body: { reasoning_effort: "low" } },
    { id: "high", body: { reasoning_effort: "high" } },
    { id: "max", body: { reasoning_effort: "max" } },
  ])
  expect(migrated.providers?.deepseek.models?.["deepseek-v4-pro"].variants).toEqual([
    { id: "high", body: { reasoning_effort: "high" } },
    { id: "max", body: { reasoning_effort: "max" } },
  ])
  expect(migrated.providers?.deepseek.models?.["deepseek-chat"].variants).toBeUndefined()
})
