import { docsGuides, docsURL, releaseNotesURL, tutorialTopics } from "@apexo/sdk/v2/grok-commands"
import { useDialog } from "@apexo/ui/context/dialog"
import { ButtonV2 } from "@apexo/ui/v2/button-v2"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@apexo/ui/v2/dialog-v2"
import { DividerV2 } from "@apexo/ui/v2/divider-v2"
import { For, Show } from "solid-js"
import { useSettingsDialog } from "./settings-dialog"
import { useLanguage } from "@/context/language"
import { useCommand } from "@/context/command"
import { usePlatform } from "@/context/platform"
import { runUpdateCheck } from "@/utils/check-updates"

const ISSUES_URL = "https://github.com/cluster1900/apexo-code/issues"

const GUIDE_TITLE_KEYS: Record<string, string> = {
  "Getting Started": "grok.docs.guide.gettingStarted",
  Goals: "grok.docs.guide.goals",
  Plugins: "grok.docs.guide.plugins",
  Memory: "grok.docs.guide.memory",
  Workflows: "grok.docs.guide.workflows",
}

export function DialogHelpV2(props: { feedback?: () => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const platform = usePlatform()
  const openShortcuts = useSettingsDialog("shortcuts")

  const guides = () => [
    ...docsGuides.map((guide) => ({
      title: GUIDE_TITLE_KEYS[guide.title] ? language.t(GUIDE_TITLE_KEYS[guide.title] as never) : guide.title,
      url: guide.url,
    })),
    { title: language.t("grok.docs.web"), url: docsURL },
    { title: language.t("grok.releaseNotes"), url: releaseNotesURL(platform.version ?? "") },
    { title: language.t("grok.docs.issues"), url: ISSUES_URL },
  ]

  return (
    <Dialog size="large" fit>
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitle>{language.t("sidebar.help")}</DialogTitle>
      </DialogHeader>
      <DividerV2 />
      <DialogBody class="flex max-h-[min(560px,calc(100vh-160px))] min-h-0 w-full flex-col gap-5 overflow-y-auto overscroll-contain px-4 pt-4 pb-2">
        <div class="flex shrink-0 flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <div class="text-[13px] font-[530] text-v2-text-text-base">{language.t("grok.docs")}</div>
            <ButtonV2
              type="button"
              variant="outline"
              size="small"
              data-action="help-open-shortcuts"
              onClick={openShortcuts}
            >
              {language.t("settings.tab.shortcuts")}
            </ButtonV2>
          </div>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <For each={guides()}>
              {(guide) => (
                <button
                  type="button"
                  data-action="help-open-guide"
                  class="flex items-center justify-between gap-2 rounded-[6px] border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 py-2 text-left text-[12px] font-[480] text-v2-text-text-base transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:outline focus-visible:outline-1 focus-visible:outline-v2-border-border-focus"
                  onClick={() => platform.openExternal(guide.url)}
                >
                  <span class="truncate">{guide.title}</span>
                  <span class="shrink-0 text-v2-text-text-muted" aria-hidden="true">
                    ↗
                  </span>
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="flex shrink-0 flex-col gap-2">
          <div class="text-[13px] font-[530] text-v2-text-text-base">{language.t("grok.tutorial")}</div>
          <div class="flex flex-col gap-2">
            <For each={tutorialTopics}>
              {(topic, index) => (
                <div
                  data-slot="help-tutorial-topic"
                  class="flex flex-col gap-1 rounded-[6px] border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 py-2.5"
                >
                  <div class="text-[12px] font-[530] text-v2-text-text-base">
                    {index() + 1}. {language.t(`grok.tutorial.${index() + 1}.title` as never) || topic.title}
                  </div>
                  <div class="text-[12px] leading-relaxed text-v2-text-text-muted">
                    {language.t(`grok.tutorial.${index() + 1}.body` as never) || topic.body}
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Show when={props.feedback}>
          <ButtonV2
            type="button"
            variant="outline"
            data-action="help-feedback"
            onClick={() => {
              const open = props.feedback
              dialog.close()
              open?.()
            }}
          >
            {language.t("feedback.title")}
          </ButtonV2>
        </Show>
        <ButtonV2
          type="button"
          variant="outline"
          data-action="help-check-updates"
          onClick={() => {
            void runUpdateCheck({ platform, t: language.t })
          }}
        >
          {language.t("desktop.menu.checkForUpdates")}
        </ButtonV2>
      </DialogFooter>
    </Dialog>
  )
}

export function useHelpDialog() {
  const dialog = useDialog()
  const command = useCommand()
  return () => {
    const feedback = command.options.some((option) => option.id === "session.feedback" && !option.disabled)
    void dialog.show(() => <DialogHelpV2 feedback={feedback ? () => command.trigger("session.feedback") : undefined} />)
  }
}
