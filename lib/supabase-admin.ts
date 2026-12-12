import { createClient } from "@supabase/supabase-js"
import { demoDatabaseUrl, isDemoEnvironment } from "@/lib/demo-environment"

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (typeof window !== "undefined") {
  throw new Error("The privileged database client is server-only")
}

// The isolated preview uses a revocable opaque key, not a legacy JWT. This
// SDK version also mirrors its key into Authorization; the hosted Data API
// must receive the opaque key solely in apikey. Leave legacy clients alone.
const useOpaqueDemoKey = isDemoEnvironment && supabaseUrl === demoDatabaseUrl && serviceRoleKey?.startsWith("sb_secret_")
const demoSecretFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin !== demoDatabaseUrl) throw new Error("Unexpected demo service destination")
  const headers = new Headers(init?.headers)
  if (headers.get("authorization") === `Bearer ${serviceRoleKey}`) headers.delete("authorization")
  return fetch(input, { ...init, headers, redirect: "error" })
}

export const supabaseAdmin = createClient(
  supabaseUrl,
  serviceRoleKey,
  {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(useOpaqueDemoKey ? { global: { fetch: demoSecretFetch } } : {}),
  }
)
