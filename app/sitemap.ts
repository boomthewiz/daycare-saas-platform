import type { MetadataRoute } from "next"
import { publicSearchOrigin, publicSearchPaths } from "@/lib/public-search"

export default function sitemap(): MetadataRoute.Sitemap {
  return publicSearchPaths.map(path => ({ url: `${publicSearchOrigin}${path}` }))
}
