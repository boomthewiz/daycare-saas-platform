const pilotPaths = ["/dashboard", "/attendance", "/tasks"]

export function isWorkspaceMotionPilot(pathname: string) {
  return pilotPaths.includes(pathname)
}

export function watchWorkspaceReady(shell: HTMLElement, href: string, complete: (ready: boolean) => void) {
  const matches = () => window.location.pathname === href && Boolean(shell.querySelector(`[data-workspace-ready="${href}"]`))
  const observer = new MutationObserver(() => {
    if (matches()) finish(true)
  })
  const timeout = window.setTimeout(() => finish(false), 2500)
  const disconnect = () => {
    observer.disconnect()
    window.clearTimeout(timeout)
  }
  function finish(ready: boolean) {
    disconnect()
    complete(ready)
  }
  if (matches()) finish(true)
  else observer.observe(shell, { childList: true, attributes: true, subtree: true, attributeFilter: ["data-workspace-ready"] })
  return disconnect
}
