import { expect, test } from "bun:test"
import { DESKTOP_NATIVE_ENGLISH, DESKTOP_NATIVE_KEYS, DESKTOP_NATIVE_LOCALES } from "./desktop-native"

test("desktop translations preserve the placeholders of their own keys", async () => {
  const placeholders = (text: string) => text.match(/{{[^}]+}}/g)?.sort() ?? []
  for (const locale of DESKTOP_NATIVE_LOCALES) {
    const { dict }: { dict: Record<string, string> } = await import(`./${locale}.ts`)
    for (const key of DESKTOP_NATIVE_KEYS) {
      if (!Object.hasOwn(dict, key)) continue
      expect(placeholders(dict[key]), `${locale} ${key}`).toEqual(placeholders(DESKTOP_NATIVE_ENGLISH[key]))
    }
  }
})
