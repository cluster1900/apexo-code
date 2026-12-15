import { expect, test } from "bun:test"
import { Dialog } from "@kobalte/core/dialog"
import { I18nProvider } from "@apexo/ui/context/i18n"
import { DialogBody, DialogFooter, DialogHeader, DialogTitle, DialogV2 } from "@apexo/ui/v2/dialog-v2"
import path from "node:path"
import { render } from "solid-js/web"

const dialogCssPath = path.resolve(import.meta.dir, "../../../ui/src/v2/components/dialog-v2.css")
const helpDialogPath = path.resolve(import.meta.dir, "./dialog-help-v2.tsx")

test("dialog-v2 CSS lets DialogBody utilities enable vertical scrolling and lets fit override fixed size heights", async () => {
  const css = await Bun.file(dialogCssPath).text()

  expect(css).toMatch(/@layer\s+theme,\s*base,\s*components,\s*utilities;/)

  const componentsLayer = css.match(/@layer\s+components\s*\{([\s\S]*?)\n\}/)?.[1]
  expect(componentsLayer).toBeDefined()
  expect(componentsLayer).toMatch(/\[data-component="dialog-v2"\]\s+\[data-slot="dialog-body"\]\s*\{[^}]*overflow:\s*hidden;/)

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

test("DialogV2 renders fit and size attributes and preserves scrollable DialogBody classes", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = render(
    () => (
      <I18nProvider value={{ locale: () => "en", t: (key) => key, plural: (key) => key }}>
        <Dialog open modal={false}>
          <DialogV2 size="large" fit>
            <DialogHeader closeLabel="Close">
              <DialogTitle>Help</DialogTitle>
            </DialogHeader>
            <DialogBody class="flex max-h-[min(560px,calc(100vh-160px))] min-h-0 w-full flex-col gap-5 overflow-y-auto overscroll-contain px-4 pt-4 pb-2">
              <div class="flex shrink-0 flex-col gap-2">Guides</div>
              <div class="flex shrink-0 flex-col gap-2">Tutorial</div>
            </DialogBody>
            <DialogFooter>Footer</DialogFooter>
          </DialogV2>
        </Dialog>
      </I18nProvider>
    ),
    host,
  )

  const root = host.querySelector<HTMLElement>('[data-component="dialog-v2"]')
  const body = host.querySelector<HTMLElement>('[data-slot="dialog-body"]')
  expect(root?.getAttribute("data-size")).toBe("large")
  expect(root?.hasAttribute("data-fit")).toBe(true)
  expect(body?.classList.contains("overflow-y-auto")).toBe(true)
  expect(body?.classList.contains("min-h-0")).toBe(true)

  dispose()
  host.remove()

  const helpSource = await Bun.file(helpDialogPath).text()
  expect(helpSource).toContain("overflow-y-auto")
  expect(helpSource).toContain("min-h-0")
  expect(helpSource).toContain("shrink-0")
})
