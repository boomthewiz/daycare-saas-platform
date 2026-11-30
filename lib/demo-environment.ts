// Derive isolation from deployment configuration, never from a caller-supplied Host header.
export const isDemoEnvironment = process.env.NEXT_PUBLIC_SITE_URL === "https://demo.rejoyceapp.com"
export const demoDatabaseUrl = "https://edpzfikqquwnfyuqyhxe.supabase.co"
export const demoBlockedPaths = ["/api/email-login", "/api/invite-user", "/api/organization-signup", "/api/create-subscription", "/api/webhook", "/api/approve-owner", "/api/account-password", "/onboarding", "/onboarding-owner", "/request-access"]
