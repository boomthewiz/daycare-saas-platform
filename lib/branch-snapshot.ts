import type { Branch } from "./branches"
import { retainVerifiedSnapshot, transientReadFailure } from "./verified-snapshot"

export type BranchStatus = "loading" | "verified" | "stale" | "selection_required" | "denied"
export type BranchSnapshot = {
  key: string; branches: Branch[]; selected: string; label: string | null
  status: Exclude<BranchStatus,"loading">; error: string | null
}

export const branchUnavailable = "Unable to verify branch access. Retry before using branch filters."
export const branchSelectionRequired = "Your selected branch is no longer available. Choose a verified branch or explicitly select All branches."
export const branchStale = "Last verified branch selection shown. Refresh before using branch filters or saving branch changes."

/** The authenticated RLS read supplies the entire available branch list. Never
 * turn malformed data into a valid empty list or infer access from storage. */
export function normalizeBranchRows(value: unknown): Branch[] | null {
  if (!Array.isArray(value)) return null
  const ids=new Set<string>()
  const rows:Branch[]=[]
  for(const item of value){
    if(!item||typeof item!=="object"||typeof item.id!=="string"||!item.id.trim()||typeof item.name!=="string"||!item.name.trim()||typeof item.active!=="boolean"||ids.has(item.id))return null
    ids.add(item.id)
    rows.push({id:item.id,name:item.name,active:item.active})
  }
  return rows
}

export function verifiedBranchSnapshot(key:string,previous:BranchSnapshot|null,saved:string|null,rows:Branch[]):BranchSnapshot {
  const before=previous?.key===key?previous:null
  // A user-selected or previously saved branch must be revalidated. If it no
  // longer exists or is inactive, hold the opaque ID, discard its private label,
  // and require a deliberate choice rather than broadening to all branches.
  const selected=before&&before.status!=="denied"?before.selected:(saved??"")
  const branch=selected?rows.find(item=>item.id===selected&&item.active):null
  const mustChoose=before?.status==="selection_required"||(before?.status==="stale"&&before.label===null&&!!before.selected)
  const next:BranchSnapshot=mustChoose||(selected&&!branch)
    ? {key,branches:rows,selected,label:null,status:"selection_required",error:branchSelectionRequired}
    : {key,branches:rows,selected,label:branch?.name??"All branches",status:"verified",error:null}
  return before?retainVerifiedSnapshot(before,next):next
}

export function failedBranchSnapshot(key:string,previous:BranchSnapshot|null,status?:number,code?:string|null):BranchSnapshot {
  if(previous?.key===key&&previous.status!=="denied"&&transientReadFailure(status,code)){
    return retainVerifiedSnapshot(previous,{...previous,status:"stale",error:branchStale})
  }
  return {key,branches:[],selected:"",label:null,status:"denied",error:branchUnavailable}
}

export function chooseVerifiedBranch(snapshot:BranchSnapshot,id:string):BranchSnapshot|null{
  if(snapshot.status!=="verified"&&snapshot.status!=="selection_required")return null
  const branch=id?snapshot.branches.find(item=>item.id===id&&item.active):null
  if(id&&!branch)return null
  return retainVerifiedSnapshot(snapshot,{...snapshot,selected:id,label:branch?.name??"All branches",status:"verified",error:null})
}

/** A stable scope key for reads that depend on the complete authorized list.
 * Name-only changes do not change the branch access scope. */
export function branchListKey(snapshot:BranchSnapshot|null):string {
  return snapshot&&snapshot.status!=="denied"?JSON.stringify([snapshot.key,snapshot.branches.map(item=>[item.id,item.active]).sort()]):""
}
/** Display of a last-confirmed selection is not authorization to use it.
 * Every consumer must check this again immediately before branch-scoped I/O. */
export function branchInputsVerified(snapshot:BranchSnapshot|null,key:string,ids:readonly string[]=[],activeOnly=true,expectedList?:string):boolean {
  return !!snapshot&&snapshot.key===key&&snapshot.status==="verified"&&(expectedList===undefined||branchListKey(snapshot)===expectedList)&&ids.every(id=>
    snapshot.branches.some(item=>item.id===id&&(!activeOnly||item.active)))
}
