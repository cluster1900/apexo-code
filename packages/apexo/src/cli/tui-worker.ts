export function createTuiWorker(file: string | URL, _mode: "native" = "native") {
  return new Worker(file, {
    env: Object.fromEntries(
      Object.entries({ ...process.env, APEXO_NATIVE_TUI_HOST: "1" }).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
  })
}

export function tuiWorkerMode(): "native" {
  return "native"
}
