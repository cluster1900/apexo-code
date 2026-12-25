import { useDialog } from "@apexo/ui/context/dialog"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"

export function createSessionFeedback(sessionID: () => string | undefined) {
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const open = async (initialMessage?: string) => {
    const id = sessionID()
    if (!id) return
    const { FeedbackDialog } = await import("./feedback-dialog")
    dialog.show(() => <FeedbackDialog sessionID={id} initialMessage={initialMessage} />)
  }
  command.register("session-feedback", () => [
    {
      id: "session.feedback",
      title: language.t("feedback.title"),
      description: language.t("feedback.description"),
      slash: "feedback",
      disabled: !sessionID(),
      onSelect: () => void open(),
      onSlash: (args) => void open(args),
    },
  ])
  return { available: () => !!sessionID(), open }
}
