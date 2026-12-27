"use client"
import { ContextTooltip } from "@/components/ContextHelp"

import { useState, type ChangeEvent } from "react"
import { useWorkspaceIdentity } from "@/components/WorkspaceIdentity"
import WorkspaceAvatar from "@/components/WorkspaceAvatar"
import { supabase } from "@/lib/supabase"

const photoTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/heic", "image/heif"])
const maxSourceSize = 10 * 1024 * 1024
const thumbnailSize = 192

async function createThumbnail(file: File): Promise<string> {
  if (file.size > maxSourceSize) throw new Error("Choose a photo smaller than 10 MB.")
  if (file.type && !photoTypes.has(file.type)) throw new Error("Choose a photo such as a JPG, PNG, or WebP file.")

  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new Error("This photo could not be opened. Try a JPG or PNG.")
    }
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = thumbnailSize
    const context = canvas.getContext("2d")
    if (!context) throw new Error("This browser could not prepare your photo.")
    const size = Math.min(image.naturalWidth, image.naturalHeight)
    if (!size) throw new Error("This photo has no readable image.")
    context.fillStyle = "#fff"
    context.fillRect(0, 0, thumbnailSize, thumbnailSize)
    context.drawImage(
      image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size,
      0, 0, thumbnailSize, thumbnailSize,
    )
    const thumbnail = canvas.toDataURL("image/jpeg", 0.86)
    if (thumbnail.length > 70000 || !thumbnail.startsWith("data:image/jpeg;base64,/9j/")) {
      throw new Error("This photo could not be resized. Try a different photo.")
    }
    return thumbnail
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function ProfilePhotoSettings() {
  const { profile, refresh } = useWorkspaceIdentity()
  return <section className="rj-card space-y-4 p-4 sm:p-6" aria-labelledby="profile-photo-heading">
    <h2 id="profile-photo-heading" className="rj-heading-2">Profile photo</h2>
    {!profile ? <p role="status">Loading your profile photo…</p> : !profile.photoAvailable ? (
      <div className="space-y-3">
        <p>Profile photo settings are temporarily unavailable.</p>
        <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => void refresh()}>Retry photo settings</button>
      </div>
    ) : <PhotoEditor key={profile.id} userId={profile.id} name={profile.name} photo={profile.photo} />}
  </section>
}

function PhotoEditor({ userId, name, photo }: { userId: string; name: string; photo: string | null }) {
  const { updatePhoto } = useWorkspaceIdentity()
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState<"prepare" | "save" | "remove" | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setDraft("")
    setBusy("prepare")
    setError("")
    setNotice("")
    try {
      setDraft(await createThumbnail(file))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to prepare this photo.")
    } finally {
      setBusy(null)
    }
  }

  async function commit(image: string | null) {
    setBusy(image ? "save" : "remove")
    setError("")
    setNotice("")
    try {
      const photos = supabase.from("profile_photos")
      const result = image
        ? await photos.upsert({ user_id: userId, image_data: image }, { onConflict: "user_id" }).select("user_id").maybeSingle()
        : await photos.delete().eq("user_id", userId).select("user_id").maybeSingle()
      if (result.error || result.data?.user_id !== userId) throw new Error("Photo change could not be confirmed.")
      updatePhoto(userId, image)
      setDraft("")
      setNotice(image ? "Profile photo saved." : "Profile photo removed.")
    } catch {
      setError("We couldn't confirm the photo change. Refresh your profile and try again.")
    } finally {
      setBusy(null)
    }
  }

  return <>
    <div className="flex items-center gap-4">
      <div className="grid size-20 shrink-0 place-items-center rounded-full bg-[var(--rj-teal-100)] text-xl font-bold" aria-label={draft ? "Photo preview" : undefined}>
        <WorkspaceAvatar fullName={name} photo={draft || photo} />
      </div>
      <div className="flex items-center gap-1 rj-caption"><span>{draft ? "Unsaved preview" : "Current photo"}</span><ContextTooltip label="About your profile photo">Appears on the profile button.</ContextTooltip></div>
    </div>
    <label className="block space-y-1 font-semibold">
      <span>{photo ? "Choose a replacement photo" : "Choose a photo"}</span>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif" className="rj-input block file:me-2 file:cursor-pointer file:rounded-lg file:border-0 file:bg-[var(--rj-teal-100)] file:px-2.5 file:py-1.5 file:text-sm file:font-semibold" aria-describedby="profile-photo-help" onChange={event => void choose(event)} disabled={busy !== null} />
    </label>
    <div className="flex items-center gap-1"><p id="profile-photo-help" className="rj-caption">Up to 10 MB.</p><ContextTooltip label="About cropping">Square crop for the profile circle.</ContextTooltip></div>
    <div className="flex flex-wrap gap-2">
      {draft && <button type="button" className="rj-button rj-button-primary rj-button-action" onClick={() => void commit(draft)} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save photo"}</button>}
      {draft && <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => { setDraft(""); setError("") }} disabled={busy !== null}>Cancel</button>}
      {photo && !draft && <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => void commit(null)} disabled={busy !== null}>{busy === "remove" ? "Removing…" : "Remove photo"}</button>}
    </div>
    {busy === "prepare" && <p role="status">Preparing photo…</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </>
}
