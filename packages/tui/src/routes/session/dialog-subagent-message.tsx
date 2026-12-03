/** @jsxImportSource @opentui/solid */
import { taskMessageDraft } from "@apexo/sdk/v2/task-message"
import { createMemo, createResource, Show } from "solid-js"
import { TaskMessage } from "../../component/task-message"
import { useSDK } from "../../context/sdk"
import { useTheme } from "../../context/theme"
import { useDialog } from "../../ui/dialog"

/**
 * Direct steer/queue/interject dialog opened from a subagent session view.
 * Keeps a stable outer `<box>` root (RULE-20261014-001) so reactive content
 * never remounts the dialog container.
 */
export function DialogSubagentMessage(props: { parentID: string; sessionID: string; label?: string }) {
  const sdk = useSDK()
  const { theme } = useTheme()
  const dialog = useDialog()

  const [task] = createResource(
    () => [props.parentID, props.sessionID] as const,
    async ([parentID, taskID]) => {
      const response = await sdk.client.v2.task
        .output({ sessionID: parentID, taskID })
        .catch(() => undefined)
      return response?.data
    },
  )

  const draft = createMemo(() => {
    const current = task()
    if (!current) return undefined
    return taskMessageDraft(sdk.client, props.parentID, current.id, current.startedAt)
  })

  const available = () => {
    const status = task()?.status
    return status === "running" || status === "completed"
  }

  return (
    <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} gap={1}>
      <Show
        when={!task.loading}
        fallback={<text fg={theme.textMuted}>Loading subagent task status…</text>}
      >
        <Show
          when={task() && draft()}
          fallback={
            <box flexDirection="column" gap={1}>
              <text fg={theme.text}>
                <b>{props.label ?? "Subagent"}</b>
              </text>
              <text fg={theme.textMuted}>
                Direct steering is only available for owned native Tasks that are running or completed.
              </text>
              <text fg={theme.textMuted}>Press Esc to close.</text>
            </box>
          }
        >
          <TaskMessage
            target={() => `${task()?.description || props.label || props.sessionID} · ${props.sessionID}`}
            draft={draft()!}
            available={available}
            theme={() => ({ text: theme.text, muted: theme.textMuted, error: theme.error })}
            onClose={() => dialog.clear()}
          />
        </Show>
      </Show>
    </box>
  )
}
