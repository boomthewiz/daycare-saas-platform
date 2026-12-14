import Image from "next/image"

export default function WorkspaceAvatar({ fullName, photo }: { fullName: string; photo: string | null }) {
  if (photo) {
    return <Image src={photo} alt="" width={192} height={192} unoptimized className="size-full rounded-full object-cover" />
  }
  return <span aria-hidden="true">{fullName.trim().charAt(0).toUpperCase() || "U"}</span>
}
