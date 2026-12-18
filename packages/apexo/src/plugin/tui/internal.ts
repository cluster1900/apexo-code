import { createBuiltinPlugins, type BuiltinTuiPlugin } from "@apexo/tui/builtins"

export type InternalTuiPlugin = BuiltinTuiPlugin

export function internalTuiPlugins(flags: { readonly experimentalEventSystem: boolean }): InternalTuiPlugin[] {
  return createBuiltinPlugins({
    experimentalEventSystem: flags.experimentalEventSystem,
  })
}
