import type { MetadataRoute } from "next"
import { publicSearchOrigin } from "@/lib/public-search"

export default function robots(): MetadataRoute.Robots {
  return {
    // Let crawlers read response-level noindex on non-marketing routes.
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${publicSearchOrigin}/sitemap.xml`,
  }
}
