export const destroyedWindowURL = "<destroyed>"

type WebContentsURLState = {
  isDestroyed(): boolean
  getURL(): string
}

type WindowURLState = {
  isDestroyed(): boolean
  readonly webContents: WebContentsURLState
}

export function safeWebContentsURL(webContents: WebContentsURLState) {
  try {
    if (webContents.isDestroyed()) return destroyedWindowURL
    return webContents.getURL()
  } catch {
    return destroyedWindowURL
  }
}

export function safeWindowURL(win: WindowURLState) {
  try {
    if (win.isDestroyed()) return destroyedWindowURL
    return safeWebContentsURL(win.webContents)
  } catch {
    return destroyedWindowURL
  }
}

type Bounds = { x: number; y: number; width: number; height: number }

export function restoreWindowState(file: { readonly store: Record<string, unknown> }, displays: Bounds[]) {
  const fallback = { x: undefined, y: undefined, width: 1280, height: 800, isMaximized: false, isFullScreen: false }
  try {
    const state = file.store
    const { x, y, width, height } = state
    const flags = { isMaximized: state.isMaximized === true, isFullScreen: state.isFullScreen === true }
    if (!integer(x) || !integer(y) || !integer(width) || !integer(height) || width <= 0 || height <= 0)
      return { ...fallback, ...flags }

    const visible = displays.some(
      (d) => x >= d.x && y >= d.y && x + width <= d.x + d.width && y + height <= d.y + d.height,
    )
    return visible ? { x, y, width, height, ...flags } : fallback
  } catch {
    // A damaged window-state file must not prevent the app from opening.
    return fallback
  }
}

function integer(value: unknown): value is number {
  return Number.isSafeInteger(value)
}
