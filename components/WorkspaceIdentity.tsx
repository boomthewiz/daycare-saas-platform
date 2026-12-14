"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"

type WorkspaceProfile = { id: string; name: string; photo: string | null; photoAvailable: boolean }
type WorkspaceIdentity = {
  profile: WorkspaceProfile | null
  refresh: () => Promise<void>
  updatePhoto: (id: string, photo: string | null) => void
}
const Identity = createContext<WorkspaceIdentity>({ profile: null, refresh: async () => {}, updatePhoto: () => {} })

async function loadProfile(id: string): Promise<WorkspaceProfile> {
  const result = await supabase.from("users").select("full_name,profile_photos(image_data)").eq("id", id).abortSignal(AbortSignal.timeout(10000)).single()
  if (result.error) {
    const fallback = await supabase.from("users").select("full_name").eq("id", id).abortSignal(AbortSignal.timeout(10000)).single()
    return { id, name: fallback.data?.full_name?.trim() || "", photo: null, photoAvailable: false }
  }
  const row = result.data?.profile_photos
  const image = (Array.isArray(row) ? row[0] : row)?.image_data
  let photo: string | null = null
  if (typeof image === "string" && image.startsWith("data:image/jpeg;base64,")) {
    const avatar = new Image()
    avatar.src = image
    try {
      await avatar.decode()
      photo = image
    } catch { /* The header can fall back to initials for a corrupt image. */ }
  }
  return {
    id,
    name: result.data?.full_name?.trim() || "",
    photo,
    photoAvailable: true,
  }
}

export function WorkspaceIdentityProvider({ children }: { children: ReactNode }) {
  const userId = useEffectiveCapabilities().data?.userId
  const [profile, setProfile] = useState<WorkspaceProfile | null>(null)
  const version = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++version.current
    if (!userId) return
    await loadProfile(userId).then(next => {
      if (request === version.current) setProfile(next)
    }).catch(() => {
      if (request === version.current) setProfile({ id: userId, name: "", photo: null, photoAvailable: false })
    })
  }, [userId])

  useEffect(() => {
    const current = version
    void refresh()
    return () => { current.current++ }
  }, [refresh])

  const updatePhoto = useCallback((id: string, photo: string | null) => {
    setProfile(current => current?.id === id ? { ...current, photo } : current)
  }, [])

  return <Identity.Provider value={{ profile: profile?.id === userId ? profile : null, refresh, updatePhoto }}>{children}</Identity.Provider>
}

export function useWorkspaceIdentity() { return useContext(Identity) }
export function useWorkspaceName() { return useWorkspaceIdentity().profile?.name ?? "" }
