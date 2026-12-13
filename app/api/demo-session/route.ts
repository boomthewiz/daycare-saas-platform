import { NextResponse } from "next/server"
import { randomBytes } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import bcrypt from "bcryptjs"
import { demoDatabaseUrl, isDemoEnvironment } from "@/lib/demo-environment"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const demoOrigin = "https://demo.rejoyceapp.com"
const headers = { "Cache-Control": "no-store, private", "X-Robots-Tag": "noindex, nofollow, noarchive" }
const failure = (error: string, status: number) => NextResponse.json({ error }, { status, headers })
const unavailable = () => failure("Guest access is temporarily unavailable. You can still watch a guided demo.", 503)
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function expectedDemoOrigin() {
  if (process.env.VERCEL_ENV !== "preview") return demoOrigin
  // Only an explicitly enabled, access-protected preview can run the hosted
  // preflight. Do not trust request headers or an alias supplied by a caller.
  const deployment = process.env.VERCEL_URL
  if (process.env.DEMO_GUEST_PREVIEW_ENABLED !== "true" ||
      !deployment || !/^[a-z0-9][a-z0-9-]*\.vercel\.app$/.test(deployment)) return null
  return `https://${deployment}`
}

export async function POST(request: Request) {
  // Never use Host/Forwarded as authority. Require the isolated project, explicit
  // opt-in, and a browser POST initiated by the demo login page.
  if (!isDemoEnvironment || process.env.NEXT_PUBLIC_SUPABASE_URL !== demoDatabaseUrl
    || process.env.DEMO_GUEST_SESSIONS_ENABLED !== "true") return unavailable()
  const expectedOrigin = expectedDemoOrigin()
  if (!expectedOrigin) return unavailable()
  if (request.headers.get("origin") !== expectedOrigin
    || (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
    return failure("Open the ReJoyce demo login page to continue.", 403)
  }
  const requested = new URL(request.url).searchParams.getAll("role")
  const role = requested[0]
  if (requested.length !== 1 || (role !== "owner" && role !== "admin" && role !== "teacher")) {
    return failure("Choose Owner, Admin, or Teacher to start your demo.", 400)
  }

  // Keep privileged imports and service calls behind the environment checks.
  try {
    const [{ supabaseAdmin }, { verifiedIdentity }] = await Promise.all([
      import("@/lib/supabase-admin"), import("@/lib/device-session-server"),
    ])
    const { data: reservation, error: reserveError } = await supabaseAdmin.rpc("reserve_demo_guest_workspace")
    if (reserveError) return unavailable()
    if (reservation === null) return failure("The demo has reached its current capacity. Please try again later or watch a guided demo.", 429)
    if (typeof reservation !== "string" || !uuid.test(reservation)) return unavailable()

    // Synthetic identities cannot deliver mail. The random password and dummy
    // PIN hash input never leave this request; the browser gets only its own tokens.
    const email = `guest-${reservation}@rejoyce-demo.invalid`
    const password = randomBytes(32).toString("base64url")
    const pinHash = await bcrypt.hash(randomBytes(32).toString("base64url"), 10)
    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email, password, email_confirm: true, app_metadata: { rejoyce_demo_guest: true, rejoyce_demo_role: role },
    })
    if (createError || !created.user) return unavailable()
    let ready = false
    try {
      const auth = createClient(demoDatabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
      const { data: signed, error: signError } = await auth.auth.signInWithPassword({ email, password })
      if (signError || !signed.session) return unavailable()
      const { access_token, refresh_token } = signed.session
      if (!access_token || !refresh_token) return unavailable()
      const identity = await verifiedIdentity(new Request(demoOrigin, {
        headers: { Authorization: `Bearer ${access_token}` },
      }))
      if (!identity || identity.user.id !== created.user.id) return unavailable()
      const { data: expiresAt, error: seedError } = await supabaseAdmin.rpc("provision_demo_guest_workspace", {
        p_reservation: reservation, p_user: identity.user.id, p_session: identity.sessionId, p_pin_hash: pinHash,
      })
      if (seedError || typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))
        || Date.parse(expiresAt) <= Date.now()) return unavailable()
      ready = true
      return NextResponse.json({ session: { access_token, refresh_token }, expiresAt }, { headers })
    } finally {
      // Only ever clean up the new, synthetic Auth identity this request created.
      // The quota entry persists even if Auth fails or the SQL response is ambiguous.
      if (!ready) await supabaseAdmin.auth.admin.deleteUser(created.user.id).catch(() => undefined)
    }
  } catch {
    return unavailable()
  }
}
