import { DirectorResourceKit, resourceMetadata } from "../ResourceKit"
import { directorResources } from "@/lib/director-resources"

const resource = directorResources.inspection
export const metadata = resourceMetadata(resource.path, resource.title, resource.description)
export default function Page() { return <DirectorResourceKit kit="inspection" /> }
