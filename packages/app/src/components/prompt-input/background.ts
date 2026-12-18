// Native V2 bash tools manage background execution via owned process receipts rather than V1 foreground promotion.
export function createForegroundShellBackground(_sessionID: () => string | undefined) {
  return {
    available: () => false,
    pending: () => false,
    run: async () => undefined,
    onKeyDown: (_event: KeyboardEvent) => false,
  }
}
