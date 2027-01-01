"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { type Branch, branchStorageKey } from "@/lib/branches"
import { type BranchSnapshot, type BranchStatus, branchInputsVerified, branchListKey, chooseVerifiedBranch, failedBranchSnapshot, normalizeBranchRows, verifiedBranchSnapshot, branchUnavailable } from "@/lib/branch-snapshot"

type BranchContextValue = {
  branches: Branch[]
  selectedBranchId: string
  selectedBranchName: string | null
  listKey: string
  status: BranchStatus
  selectBranch: (id: string) => void
  /** Callable guard checks the latest in-memory verification even if an async
   * action captured an older render. Empty list means verified global selection. */
  canUseBranches: (ids?: readonly string[], activeOnly?:boolean, expectedList?:string) => boolean
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}
const BranchContext = createContext<BranchContextValue | null>(null)
const noBranches:Branch[]=[]

export function BranchProvider({ children }: { children: React.ReactNode }) {
  const { data: access, loading:checkingAccess, error:accessError } = useEffectiveCapabilities()
  const organizationId=access?.organizationId,userId=access?.userId
  const storageKey=organizationId&&userId?branchStorageKey(userId,organizationId):""
  const [snapshot,setSnapshot]=useState<BranchSnapshot|null>(null)
  const [renderedScope,setRenderedScope]=useState(storageKey)
  if(renderedScope!==storageKey){setRenderedScope(storageKey);setSnapshot(null)}
  const latest=useRef<BranchSnapshot|null>(null)
  const generation=useRef(0),pending=useRef<number|null>(null)
  const unlocked=useRef(true)
  const publish=useCallback((next:BranchSnapshot|null)=>{
    latest.current=next;setSnapshot(next)
  },[])
  // Commit the identity boundary before a delayed action can issue branch I/O
  // from an old render. A mismatched snapshot is never rendered.
  useLayoutEffect(()=>{
    generation.current++;pending.current=null;latest.current=null
  },[storageKey])
  const visible=storageKey&&snapshot?.key===storageKey?snapshot:null
  const status:BranchStatus=visible?.status??(storageKey||checkingAccess?"loading":"denied")

  const reload=useCallback(async()=>{
    if(!organizationId||!storageKey||!unlocked.current||pending.current!==null)return
    const request=++generation.current;pending.current=request
    try{
      const result=await supabase.from("organization_locations").select("id,name,active").eq("organization_id",organizationId).order("sort_order").order("name").order("id")
      if(request!==generation.current||!unlocked.current)return
      if(result.error||result.status<200||result.status>=300){
        publish(failedBranchSnapshot(storageKey,latest.current,result.status,result.error?.code));return
      }
      const rows=normalizeBranchRows(result.data)
      if(!rows){publish(failedBranchSnapshot(storageKey,null));return}
      let saved:string|null=null
      try{saved=localStorage.getItem(storageKey)}catch{/* no persistent selection */}
      publish(verifiedBranchSnapshot(storageKey,latest.current,saved,rows))
    }catch{
      if(request===generation.current&&unlocked.current)publish(failedBranchSnapshot(storageKey,null))
    }finally{if(pending.current===request)pending.current=null}
  },[organizationId,storageKey,publish])

  useEffect(()=>{
    let live=true
    const refresh=()=>{if(live&&!document.hidden)void reload()}
    const clear=()=>{
      generation.current++;pending.current=null
      publish(storageKey?failedBranchSnapshot(storageKey,null):null)
    }
    const device=(event:Event)=>{
      unlocked.current=(event as CustomEvent<string>).detail==="unlocked"
      if(unlocked.current)refresh();else clear()
    }
    const accessChanged=()=>{clear();refresh()}
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==="INITIAL_SESSION")return
      if(!session||session.user.id!==userId){unlocked.current=false;clear()}
      else window.setTimeout(refresh,0)
    })
    // EffectiveCapabilities has already verified this current account. Do not
    // unlock an empty/unknown scope merely because the effect is re-running.
    if(storageKey){unlocked.current=true;void reload()}
    window.addEventListener("rejoyce:branches-changed",refresh)
    window.addEventListener("rejoyce:capabilities-changed",accessChanged)
    window.addEventListener("rejoyce:device-state",device)
    window.addEventListener("focus",refresh)
    document.addEventListener("visibilitychange",refresh)
    const timer=window.setInterval(refresh,60_000)
    return()=>{
      live=false;generation.current++;pending.current=null;window.clearInterval(timer);subscription.unsubscribe()
      window.removeEventListener("rejoyce:branches-changed",refresh)
      window.removeEventListener("rejoyce:capabilities-changed",accessChanged)
      window.removeEventListener("rejoyce:device-state",device)
      window.removeEventListener("focus",refresh)
      document.removeEventListener("visibilitychange",refresh)
    }
  },[reload,storageKey,userId,publish])

  const canUseBranches=useCallback((ids:readonly string[]=[],activeOnly=true,expectedList?:string)=>
    unlocked.current&&branchInputsVerified(latest.current,storageKey,ids,activeOnly,expectedList),[storageKey])

  function selectBranch(id:string){
    const current=latest.current
    if(!unlocked.current||!current||current.key!==storageKey)return
    const chosen=chooseVerifiedBranch(current,id)
    if(!chosen)return
    publish(chosen)
    try{if(storageKey)localStorage.setItem(storageKey,id)}catch{/* in-memory choice remains */}
  }

  return <BranchContext.Provider value={{
    branches:visible?.branches??noBranches,selectedBranchId:visible?.selected??"",selectedBranchName:visible?.label??null,listKey:branchListKey(visible),status,
    selectBranch,canUseBranches,loading:status==="loading",error:visible?.error??(status==="denied"?(accessError||branchUnavailable):null),reload
  }}>{children}</BranchContext.Provider>
}
export function useBranches(){
  const value=useContext(BranchContext)
  if(!value)throw new Error("BranchProvider is required")
  return value
}
