import { createStore } from "solid-js/store"
import { Show, createEffect } from "solid-js"
import { nativeMemoryActions } from "../util/session-memory"
import { useSDK } from "../context/sdk"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { MemoryOperations } from "./memory-operations"
import { MemoryBrowser } from "./memory-browser"

export function DialogMemory(props: { sessionID: string; operations?: boolean }) {
  const sdk = useSDK()
  const theme = useTheme()
  const dialog = useDialog()
  createEffect(() => dialog.setSize("large"))
  const actions = nativeMemoryActions(sdk.client, async () => props.sessionID)
  const [state, setState] = createStore({ operations: props.operations ?? false })
  return (
    <box flexDirection="column">
      <Show
        when={state.operations && actions.operations}
        fallback={
          <MemoryBrowser
            theme={() => ({
              text: theme.theme.text,
              muted: theme.theme.textMuted,
              error: theme.theme.error,
              highlight: theme.theme.primary,
            })}
            onClose={() => dialog.clear()}
            onWork={() => setState("operations", true)}
            actions={actions}
          />
        }
      >
        <MemoryOperations
          actions={actions.operations!}
          onClose={() => setState("operations", false)}
          theme={() => ({
            text: theme.theme.text,
            muted: theme.theme.textMuted,
            error: theme.theme.error,
            highlight: theme.theme.primary,
          })}
        />
      </Show>
    </box>
  )
}
