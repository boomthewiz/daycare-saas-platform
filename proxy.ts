import { NextResponse, type NextRequest } from "next/server"
import { demoBlockedPaths, demoDatabaseUrl, isDemoEnvironment } from "@/lib/demo-environment"
import { getPublicSearchPolicy, publicSearchOrigin } from "@/lib/public-search"

const noindex = { "X-Robots-Tag": "noindex, nofollow, noarchive" }

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  // This request hostname affects only search metadata and public marketing redirects.
  // Use deployment configuration, never this value, for the demo security boundary.
  const searchPolicy = getPublicSearchPolicy(request.headers.get("host") || "", path)
  if (path === "/robots.txt" && (isDemoEnvironment || !searchPolicy.serveSitemap)) {
    return new NextResponse("User-Agent: *\nAllow: /\n", {
      headers: { ...noindex, "Content-Type": "text/plain; charset=utf-8" },
    })
  }
  if (path === "/sitemap.xml" && (isDemoEnvironment || !searchPolicy.serveSitemap)) {
    return new NextResponse(null, { status: 404, headers: noindex })
  }
  if (!isDemoEnvironment) {
    if (searchPolicy.redirectPath) {
      const destination = new URL(searchPolicy.redirectPath, publicSearchOrigin)
      destination.search = request.nextUrl.search
      return NextResponse.redirect(destination, 308)
    }
    const response = NextResponse.next()
    if (!searchPolicy.allowIndex && path !== "/robots.txt" && path !== "/sitemap.xml") {
      response.headers.set("X-Robots-Tag", noindex["X-Robots-Tag"])
    }
    return response
  }
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== demoDatabaseUrl) {
    return new NextResponse("Demo database configuration must be isolated before this environment can run.", { status: 503, headers: { "X-Robots-Tag": "noindex, nofollow, noarchive" } })
  }
  if (path === "/") {
    const destination = request.nextUrl.clone()
    destination.pathname = "/login"
    destination.search = ""
    const response = NextResponse.redirect(destination)
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive")
    response.headers.set("Cache-Control", "no-store")
    return response
  }
  if (demoBlockedPaths.some(blocked => path === blocked || path.startsWith(`${blocked}/`))) {
    return NextResponse.json({ error: "This fictional demo does not send invitations or sign-in emails, create organizations, or process billing. Use the main ReJoyce site for your account." }, { status: 403, headers: { "X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "no-store" } })
  }
  const response = NextResponse.next()
  response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive")
  return response
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] }
