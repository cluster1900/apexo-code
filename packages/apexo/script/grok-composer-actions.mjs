// Navigate the real, shared composer controls in browser and Desktop acceptance runs.
export async function openComposerAction(command, action) {
  if (action === "feedback") {
    await command("press", "F1")
    await command("wait", '[data-action="help-feedback"]')
    await command("click", '[data-action="help-feedback"]')
    return
  }
  if (action === "review") {
    if (Number(await command("get", "count", '[data-action="session-code-review"]')) === 0)
      await command("press", `${process.platform === "darwin" ? "Meta" : "Control"}+Shift+r`)
    await command("wait", '[data-action="session-code-review"]')
    await command("click", '[data-action="session-code-review"]')
    return
  }
  if (action === "btw") {
    await command("fill", '[contenteditable="true"]', "/btw")
    await command("press", "Enter")
    return
  }
  if (action === "mcpResources") {
    await command("fill", '[contenteditable="true"]', "@")
    await command("wait", '[data-suggestion-id="mcp:picker"]')
    await command("click", '[data-suggestion-id="mcp:picker"]')
    return
  }
  await command("wait", '[data-action="composer-more"]')
  await command("click", '[data-action="composer-more"]')
  const item = `[data-action="session.${action}"]`
  await command("wait", item)
  await command("click", item)
  if (action === "tasks") await command("wait", '[data-component="background-tasks"]')
}

// Acceptance text assertions are English regardless of the host's preferred language.
export async function setComposerFixtureLocale(command, kind, locale = "en") {
  if (kind === "native")
    await command(
      "eval",
      `window.api.storeSet("apexo.global.dat","language",JSON.stringify({locale:${JSON.stringify(locale)}}))`,
    )
  await command(
    "eval",
    `localStorage.setItem("apexo.global.dat:language",JSON.stringify({locale:${JSON.stringify(locale)}}))`,
  )
  await command("reload")
}
