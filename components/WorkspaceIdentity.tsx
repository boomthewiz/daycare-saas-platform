"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"

const Identity = createContext("")

export function WorkspaceIdentityProvider({ children }: { children: ReactNode }) {
  const userId = useEffectiveCapabilities().data?.userId
  const [profile, setProfile] = useState<{ id: string; name: string } | null>(null)

  useEffect(() => {
    if (!userId) return
    let current = true
    void supabase.from("users").select("full_name").eq("id", userId).single().then(({ data }) => {
      if (current && data) setProfile({ id: userId, name: data.full_name?.trim() || "" })
    })
    return () => { current = false }
  }, [userId])

  return <Identity.Provider value={profile?.id === userId ? profile?.name ?? "" : ""}>{children}</Identity.Provider>
}

export function useWorkspaceName() { return useContext(Identity) }
