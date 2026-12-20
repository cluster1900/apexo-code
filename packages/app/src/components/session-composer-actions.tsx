import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@apexo/ui/button"
import { DropdownMenu } from "@apexo/ui/dropdown-menu"
import { Icon } from "@apexo/ui/icon"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { createMenuDismissController } from "@/utils/menu-dismiss-controller"
import { BackgroundTasksButton, type createSessionTasks } from "./background-tasks"
import { CommandSandboxButton, type createSessionCommandSandbox } from "./session-command-sandbox"

const moreCommands = ["session.tasks", "session.goal", "session.memory", "session.workflow", "session.hooks"]

export function SessionComposerActions(props: {
  tasks: ReturnType<typeof createSessionTasks>
  sandbox: ReturnType<typeof createSessionCommandSandbox>
}) {
  const command = useCommand()
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  let content: HTMLDivElement | undefined
  let active = true
  onCleanup(() => {
    active = false
  })
  const dismiss = createMenuDismissController(() => content)
  const options = () =>
    moreCommands.flatMap((id) => command.options.find((option) => option.id === id && !option.disabled) ?? [])

  return (
    <>
      <CommandSandboxButton sandbox={props.sandbox} />
      <BackgroundTasksButton tasks={props.tasks} />
      <Show when={props.tasks.available()}>
        <DropdownMenu placement="top-end" gutter={4} open={open()} onOpenChange={setOpen}>
          <DropdownMenu.Trigger
            as={Button}
            type="button"
            data-action="composer-more"
            variant="ghost"
            size="small"
            aria-label={language.t("common.moreOptions")}
          >
            <Icon name="dot-grid" size="small" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content ref={(el: HTMLDivElement) => (content = el)}>
              <For each={options()}>
                {(option) => (
                  <DropdownMenu.Item
                    data-action={option.id}
                    onSelect={() => {
                      const id = props.tasks.sessionID()
                      setOpen(false)
                      dismiss.afterClose(() => {
                        if (active && id && id === props.tasks.sessionID()) command.trigger(option.id)
                      })
                    }}
                  >
                    <DropdownMenu.ItemLabel>{option.title}</DropdownMenu.ItemLabel>
                  </DropdownMenu.Item>
                )}
              </For>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>
      </Show>
    </>
  )
}
