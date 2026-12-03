import { createMemo } from "solid-js"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useRoute } from "../../context/route"
import { useSync } from "../../context/sync"
import { DialogSubagentMessage } from "./dialog-subagent-message"

export function DialogSubagent(props: { sessionID: string }) {
  const route = useRoute()
  const sync = useSync()
  const session = createMemo(() => sync.session.get(props.sessionID))
  const options = createMemo<DialogSelectOption<string>[]>(() => {
    const items: DialogSelectOption<string>[] = [
      {
        title: "Open",
        value: "subagent.view",
        description: "the subagent's session",
        onSelect: (dialog) => {
          route.navigate({
            type: "session",
            sessionID: props.sessionID,
          })
          dialog.clear()
        },
      },
    ]
    const parentID = session()?.parentID
    if (parentID) {
      items.push({
        title: "Send message",
        value: "subagent.message",
        description: "steer, queue, or interject this subagent",
        onSelect: (dialog) => {
          dialog.replace(() => (
            <DialogSubagentMessage
              parentID={parentID}
              sessionID={props.sessionID}
              label={session()?.title}
            />
          ))
        },
      })
    }
    return items
  })

  return <DialogSelect title="Subagent Actions" options={options()} />
}
