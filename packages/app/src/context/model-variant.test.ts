import { describe, expect, test } from "bun:test"
import { resolveModelVariant, selectVariantOnModelChange } from "./model-variant"

describe("model variant selection", () => {
  test("switching to a different model resets transient selected variant instead of leaking", () => {
    const modelA = { providerID: "deepseek", modelID: "deepseek-v4-pro" }
    const modelB = { providerID: "deepseek", modelID: "deepseek-flash" }

    expect(
      selectVariantOnModelChange({
        previous: modelA,
        next: modelB,
        variant: "max",
      }),
    ).toBeUndefined()

    expect(
      selectVariantOnModelChange({
        previous: modelA,
        next: modelB,
        variant: "high",
      }),
    ).toBeUndefined()

    expect(
      selectVariantOnModelChange({
        previous: modelA,
        next: modelA,
        variant: "max",
      }),
    ).toBe("max")

    expect(
      selectVariantOnModelChange({
        previous: modelA,
        next: modelA,
        variant: null,
      }),
    ).toBeNull()
  })

  test("resolving after model switch falls back to model-specific variants only", () => {
    const selectedAfterSwitch = selectVariantOnModelChange({
      previous: { providerID: "deepseek", modelID: "deepseek-v4-pro" },
      next: { providerID: "deepseek", modelID: "deepseek-chat" },
      variant: "max",
    })
    expect(
      resolveModelVariant({
        variants: ["none", "low", "high"],
        selected: selectedAfterSwitch,
        configured: undefined,
      }),
    ).toBeUndefined()
  })
})
