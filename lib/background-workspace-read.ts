/** Distinguish temporary transport/server outages from denied or malformed
 * responses. A stale view is never usable as a new write/export authority. */
export function workspaceReadError(error:{message?:string;code?:string}|null,status?:number):Error{
 return Object.assign(new Error(error?.message||"Unable to verify workspace data."),{status,code:error?.code})
}
export function isTransientWorkspaceRead(cause:unknown):boolean{
 if(!cause||typeof cause!=="object")return false
 const error=cause as {status?:number;code?:string}
 return error.status!==401&&error.status!==403&&error.code!=="42501"&&!error.code?.startsWith("28")&&!/^PGRST30[123]$/.test(error.code||"")
  &&(error.status===0||(typeof error.status==="number"&&error.status>=500&&error.status<600))
}
