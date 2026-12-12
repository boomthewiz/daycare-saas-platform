import { navigationItems } from "@/config/navigation"

export function workspaceContentReady(shell: HTMLElement, href: string) {
  const waiting = navigationItems.some(item => item.href === href && item.waitForContent)
  return shell.dataset.workspaceRoute === href &&
    (!waiting || [...shell.querySelectorAll<HTMLElement>("[data-workspace-ready]")].some(node => node.dataset.workspaceReady === href))
}

export function watchWorkspaceReady(shell: HTMLElement, href: string, complete: (ready: boolean) => void) {
  const matches = () => workspaceContentReady(shell, href)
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
  else observer.observe(shell, { childList: true, attributes: true, subtree: true, attributeFilter: ["data-workspace-route", "data-workspace-ready"] })
  return disconnect
}
