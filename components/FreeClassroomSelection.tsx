"use client"
import { useState } from "react"
import { supabase } from "@/lib/supabase"
type Choice = { id: string; name: string; branchId?: string }
type Selection = { branches: Choice[]; classes: Choice[]; children: Choice[]; staff: Choice[] }
export default function FreeClassroomSelection({ refresh, legacyBranchLimit }: { refresh: () => Promise<void>; legacyBranchLimit: boolean }) {
 const [data,setData]=useState<Selection|null>(null),[branch,setBranch]=useState(""),[group,setGroup]=useState("")
 const [children,setChildren]=useState<string[]>([]),[staff,setStaff]=useState<string[]>([])
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false)
 const toggle=(values:string[],id:string)=>values.includes(id)?values.filter(x=>x!==id):[...values,id]
 async function load(){setBusy(true);setError("");const r=await supabase.rpc("classroom_selection_context");if(r.error)setError(r.error.message);else{setData(r.data);setBranch(r.data.branches[0]?.id||"")}setBusy(false)}
 async function save(){if(!confirmed)return;setBusy(true);setError("");const r=await supabase.rpc("select_free_classroom",{p_branch:legacyBranchLimit?branch:null,p_class:group||null,p_children:children,p_staff:staff});if(r.error)setError(r.error.message);else{setData(null);await refresh()}setBusy(false)}
 return <section className="space-y-3 rounded-xl border p-4"><h2 className="font-semibold">Choose what stays active on Free</h2>
 <p>Editing is paused while usage exceeds Free. The owner can choose {legacyBranchLimit ? "one location, " : ""}one classroom, up to 10 children and one teammate. Unselected records become inactive; their history is retained.{!legacyBranchLimit && " Branches are unchanged."} Staff made inactive lose workspace access.</p>
 {!data?<button className="rj-button rj-button-secondary" disabled={busy} onClick={()=>void load()}>Review active records</button>:<form className="space-y-3" onSubmit={e=>{e.preventDefault();void save()}}>
 {legacyBranchLimit && <label className="block">Location<select className="rj-input" value={branch} onChange={e=>{setBranch(e.target.value);setGroup("")}}>{data.branches.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
 <label className="block">Classroom<select className="rj-input" value={group} onChange={e=>setGroup(e.target.value)}><option value="">No active classroom yet</option>{data.classes.filter(x=>legacyBranchLimit?x.branchId===branch:data.branches.some(b=>b.id===x.branchId)).map(x=><option key={x.id} value={x.id}>{x.name}{!legacyBranchLimit && x.branchId ? ` · ${data.branches.find(b=>b.id===x.branchId)?.name ?? ""}` : ""}</option>)}</select></label>
 <fieldset><legend>Children ({children.length}/10)</legend>{data.children.map(x=><label key={x.id} className="flex min-h-11 gap-2"><input type="checkbox" checked={children.includes(x.id)} onChange={()=>setChildren(toggle(children,x.id))}/>{x.name}</label>)}</fieldset>
 <fieldset><legend>Teammate ({staff.length}/1, plus the owner)</legend>{data.staff.map(x=><label key={x.id} className="flex min-h-11 gap-2"><input type="checkbox" checked={staff.includes(x.id)} onChange={()=>setStaff(toggle(staff,x.id))}/>{x.name}</label>)}</fieldset>
 <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I understand that unselected records become inactive and unselected staff lose access.</label>
 <button className="rj-button rj-button-primary" disabled={busy||!confirmed||(legacyBranchLimit&&!branch)||children.length>10||staff.length>1}>Keep this selection active</button>
 </form>}{error&&<p role="alert">{error}</p>}</section>
}
