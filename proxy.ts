import { NextResponse, type NextRequest } from "next/server"
import { demoBlockedPaths, demoDatabaseUrl, isDemoEnvironment } from "@/lib/demo-environment"

export function proxy(request: NextRequest) {
  if (!isDemoEnvironment) return NextResponse.next()
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== demoDatabaseUrl) {
    return new NextResponse("Demo database configuration must be isolated before this environment can run.", { status: 503, headers: { "X-Robots-Tag": "noindex, nofollow, noarchive" } })
  }
  const path = request.nextUrl.pathname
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
