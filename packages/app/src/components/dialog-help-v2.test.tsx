import { expect, test } from "bun:test"
import { Dialog } from "@kobalte/core/dialog"
import { I18nProvider } from "@apexo/ui/context/i18n"
import { DialogProvider } from "@apexo/ui/context/dialog"
import path from "node:path"
import { render } from "solid-js/web"
import { LanguageProvider } from "@/context/language"
import { PlatformProvider } from "@/context/platform"
import { DialogHelpV2 } from "./dialog-help-v2"

const dialogCssPath = path.resolve(import.meta.dir, "../../../ui/src/v2/components/dialog-v2.css")

test("dialog-v2 CSS lets DialogBody utilities enable vertical scrolling and lets fit override fixed size heights", async () => {
  const css = await Bun.file(dialogCssPath).text()

  expect(css).toMatch(/@layer\s+theme,\s*base,\s*components,\s*utilities;/)

  const componentsLayer = css.match(/@layer\s+components\s*\{([\s\S]*?)\n\}/)?.[1]
  expect(componentsLayer).toBeDefined()
  expect(componentsLayer).toMatch(
    /\[data-component="dialog-v2"\]\s+\[data-slot="dialog-body"\]\s*\{[^}]*overflow:\s*hidden;/,
  )

  const bodyBlocks = [...css.matchAll(/\[data-slot="dialog-body"\]\s*\{([^}]*)\}/g)].map((match) => match[1] ?? "")
  const unlayeredBody = bodyBlocks.find((block) => block.includes("min-height: 0;"))
  expect(unlayeredBody).toBeDefined()
  expect(unlayeredBody).not.toMatch(/overflow\s*:/)

  const largeIndex = css.indexOf('&[data-size="large"]')
  const xLargeIndex = css.indexOf('&[data-size="x-large"]')
  const fitIndex = css.indexOf("&[data-fit]")
  expect(largeIndex).toBeGreaterThan(-1)
  expect(xLargeIndex).toBeGreaterThan(-1)
  expect(fitIndex).toBeGreaterThan(largeIndex)
  expect(fitIndex).toBeGreaterThan(xLargeIndex)
  expect(css.slice(fitIndex)).toMatch(/height:\s*auto;/)
  expect(css.slice(fitIndex)).toMatch(/max-height:\s*calc\(100vh - 32px\);/)
})

test("Help keeps every tutorial topic in its scrollable body and the update action in its footer", () => {
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = render(
    () => (
      <PlatformProvider
        value={{ platform: "web", openExternal: () => {}, restart: async () => {}, notify: async () => {} }}
      >
        <LanguageProvider locale="en">
          <I18nProvider value={{ locale: () => "en", t: (key) => key, plural: (key) => key }}>
            <DialogProvider>
              <Dialog open modal={false}>
                <DialogHelpV2 />
              </Dialog>
            </DialogProvider>
          </I18nProvider>
        </LanguageProvider>
      </PlatformProvider>
    ),
    host,
  )

  try {
    const root = host.querySelector('[data-component="dialog-v2"][data-size="large"][data-fit]')
    const body = root?.querySelector('[data-slot="dialog-body"]')
    expect(body?.classList.contains("overflow-y-auto")).toBe(true)
    expect(body?.classList.contains("min-h-0")).toBe(true)
    expect(body?.querySelectorAll('[data-slot="help-tutorial-topic"]')).toHaveLength(8)
    expect(root?.querySelector('[data-slot="dialog-footer"] [data-action="help-check-updates"]')).toBeTruthy()
  } finally {
    dispose()
    host.remove()
  }
})
