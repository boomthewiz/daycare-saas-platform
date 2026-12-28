import { directorResourcePaths } from "./director-resources"

// Indexable marketing pages only. New public resources must be added explicitly.
export const publicSearchOrigin = "https://www.rejoyceapp.com"
export const publicSearchPaths = ["/", "/product", "/demo", "/demo/aba", "/resources/daycare-shift-handoff-checklist", ...directorResourcePaths] as const

const primaryHost = "www.rejoyceapp.com"
const alternateMarketingHosts = new Set(["m.rejoyceapp.com", "rejoyceapp.com"])
const publicMarketingPaths = new Set<string>(publicSearchPaths)
// A single public brand image is also indexable so search engines can use the
// logo referenced by Organization metadata. It is not an HTML sitemap entry.
const publicSearchAssets = new Set(["/icon-512.png"])
const legacyMarketingPaths: Record<string, string> = {
  "/marketing/index.html": "/",
  "/marketing/product.html": "/product",
}

export function getPublicSearchPolicy(host: string, path: string) {
  const hostname = host.toLowerCase()
  const marketing = publicMarketingPaths.has(path)
  const legacy = Object.hasOwn(legacyMarketingPaths, path) ? legacyMarketingPaths[path] : undefined
  const official = hostname === primaryHost || alternateMarketingHosts.has(hostname)
  const redirectPath = official && legacy ? legacy : alternateMarketingHosts.has(hostname) && marketing ? path : undefined
  return {
    redirectPath,
    allowIndex: hostname === primaryHost && (marketing || publicSearchAssets.has(path)),
    serveSitemap: hostname === primaryHost,
  }
}
