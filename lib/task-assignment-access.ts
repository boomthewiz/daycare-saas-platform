/** Narrow, request-bound contract for the advisory task assignment review. */
export type AssignmentReviewAction = "attendance" | "meals"
export type AssignmentReviewRequest = {
  organizationId: string; userId: string; taskId: string; assigneeId: string
  action: AssignmentReviewAction; classId: string | null
}
export type AssignmentReview = AssignmentReviewRequest & {
  classes: {id:string;name:string;branchName:string}[]
  moreClasses: boolean
  recordingAllowed: boolean | null
  classroomAssigned: boolean | null
  reportingReady: boolean | null
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value)
const record = (value:unknown): Record<string,unknown>|null => value!==null && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : null
export function assignmentReview(value: unknown, request: AssignmentReviewRequest): AssignmentReview | null {
  const item=record(value)
  if(!item || !isUuid(request.organizationId) || !isUuid(request.userId) || !isUuid(request.taskId) || !isUuid(request.assigneeId)
    || (request.action!=="attendance" && request.action!=="meals") || (request.classId!==null && !isUuid(request.classId))
    || item.organizationId!==request.organizationId || item.userId!==request.userId || item.taskId!==request.taskId
    || item.assigneeId!==request.assigneeId || item.action!==request.action || item.classId!==request.classId
    || !Array.isArray(item.classes) || item.classes.length>100 || typeof item.moreClasses!=="boolean")return null
  const classes:AssignmentReview["classes"]=[]
  for(const choice of item.classes){
    const c=record(choice)
    if(!c || !isUuid(c.id) || typeof c.name!=="string" || !c.name.trim() || typeof c.branchName!=="string" || !c.branchName.trim() || classes.some(saved=>saved.id===c.id))return null
    classes.push({id:c.id,name:c.name,branchName:c.branchName})
  }
  if(request.classId===null) {
    if(item.recordingAllowed!==null || item.classroomAssigned!==null || item.reportingReady!==null)return null
    return {...request,classes,moreClasses:item.moreClasses,recordingAllowed:null,classroomAssigned:null,reportingReady:null}
  }
  if(!classes.some(c=>c.id===request.classId) || typeof item.recordingAllowed!=="boolean" || typeof item.classroomAssigned!=="boolean" || typeof item.reportingReady!=="boolean")return null
  return {...request,classes,moreClasses:item.moreClasses,recordingAllowed:item.recordingAllowed,classroomAssigned:item.classroomAssigned,reportingReady:item.reportingReady}
}
