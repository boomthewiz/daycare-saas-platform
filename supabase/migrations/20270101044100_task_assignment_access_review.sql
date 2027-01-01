BEGIN;
-- Read-only operational eligibility hint for the manager's proposed individual
-- task assignment. Never infer the intended work from a task title and never
-- grant permissions or attach a task to a child/classroom/source record here.
CREATE FUNCTION rejoyce_security.task_assignment_access_review(
 p_org uuid,p_user uuid,p_task uuid,p_assignee uuid,p_action text,p_class uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $review$
DECLARE org uuid; actor uuid:=auth.uid(); task_shape jsonb; target_role text;
 selected_branch uuid; listed jsonb; modern_allowed boolean;
 recording boolean; assigned boolean; ready boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF rejoyce_security.session_is_unlocked() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501';
 END IF;
 org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR p_org IS DISTINCT FROM org OR p_user IS DISTINCT FROM actor
    OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=actor AND u.organization_id=org AND u.status='active' AND u.role IN ('owner','admin'))
    OR (public.can_manage_clients() OR public.can_manage_sessions()) IS DISTINCT FROM true
    OR rejoyce_security.organization_can_write(org) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501';
 END IF;
 IF p_task IS NULL OR p_assignee IS NULL OR p_action IS NULL OR p_action NOT IN ('attendance','meals') THEN
  RAISE EXCEPTION 'Choose a staff recipient and recording action' USING ERRCODE='22023';
 END IF;
 -- Existing task_workspace manager scope; no source IDs or task contents
 -- are ever returned. Closed/completed or class/group-linked customer work
 -- is not eligible for this narrow general-task review.
 SELECT to_jsonb(t) INTO task_shape FROM public.tasks t
 WHERE t.id=p_task AND t.organization_id=org AND NOT coalesce(t.completed,false)
   AND t.teacher_id IS DISTINCT FROM p_assignee;
 IF NOT FOUND THEN RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501'; END IF;
 IF task_shape ? 'task_version' OR task_shape ? 'batch_id' OR to_regclass('rejoyce_security.task_controls') IS NOT NULL THEN
  IF to_regclass('rejoyce_security.task_controls') IS NULL OR to_regclass('rejoyce_security.task_responses') IS NULL
     OR task_shape->>'batch_id' IS NULL OR task_shape->>'teacher_id' IS NULL
     OR task_shape->>'verified_at' IS NOT NULL OR task_shape->>'task_group_id' IS NOT NULL
     OR task_shape->>'child_id' IS NOT NULL OR task_shape->>'classroom_id' IS NOT NULL OR task_shape->>'client_id' IS NOT NULL THEN
   RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501';
  END IF;
  -- The dedicated demo deliberately retains the old task contract; references
  -- to customer-only accountability tables must not bind on the old schema.
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM rejoyce_security.task_controls c WHERE c.task_id=$1 AND c.organization_id=$2 AND c.assignment_kind=''individual'' AND c.closed_outcome IS NULL) AND NOT EXISTS(SELECT 1 FROM rejoyce_security.task_responses r WHERE r.task_id=$1 AND r.organization_id=$2)'
   INTO modern_allowed USING p_task,org;
  IF modern_allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT u.role INTO target_role FROM public.users u WHERE u.id=p_assignee AND u.organization_id=org AND u.status='active' AND u.role IN ('owner','admin','teacher','educator','therapist','assistant','aide','caregiver','staff');
 IF NOT FOUND OR target_role IS NULL THEN RAISE EXCEPTION 'Task assignment review unavailable' USING ERRCODE='42501'; END IF;

 -- Managers already have organization-wide class management visibility.
 -- Return only active classroom and branch labels, bounded to 100.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'branchName',q.branch_name)
    ORDER BY q.name,q.id),'[]'::jsonb) INTO listed
 FROM (SELECT c.id,c.name,b.name branch_name
       FROM rejoyce_security.activity_classes c JOIN public.organization_locations b ON b.id=c.branch_id AND b.organization_id=org AND b.active
       WHERE c.organization_id=org AND c.active
       ORDER BY c.name,c.id LIMIT 101) q;
 IF p_class IS NOT NULL THEN
  SELECT c.branch_id INTO selected_branch
  FROM rejoyce_security.activity_classes c JOIN public.organization_locations b ON b.id=c.branch_id AND b.organization_id=org AND b.active
  WHERE c.id=p_class AND c.organization_id=org AND c.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Classroom unavailable for review' USING ERRCODE='42501'; END IF;
  -- Classroom membership is a separate fact from actual presence and from
  -- branch recording rights. Show both; never infer one from the other.
  SELECT EXISTS(SELECT 1 FROM rejoyce_security.activity_class_staff s
   WHERE s.organization_id=org AND s.class_id=p_class AND s.user_id=p_assignee) INTO assigned;
  IF p_action='attendance' THEN
   SELECT target_role='owner' OR (
    EXISTS(SELECT 1 FROM public.user_permissions p WHERE p.organization_id=org AND p.user_id=p_assignee AND p.can_view_attendance AND p.can_record_attendance)
    AND EXISTS(SELECT 1 FROM rejoyce_security.attendance_scopes s WHERE s.organization_id=org AND s.user_id=p_assignee AND s.branch_id=selected_branch)
   ) INTO recording;
  ELSE
   SELECT target_role='owner' OR EXISTS(
    SELECT 1 FROM rejoyce_security.meal_scopes s WHERE s.organization_id=org AND s.user_id=p_assignee AND s.branch_id=selected_branch AND s.record_meals
   ) INTO recording;
  END IF;
  SELECT EXISTS(SELECT 1 FROM rejoyce_security.reporting_settings r WHERE r.organization_id=org AND r.timezone IS NOT NULL) INTO ready;
 END IF;
 RETURN jsonb_build_object('organizationId',org,'userId',actor,'taskId',p_task,
  'assigneeId',p_assignee,'action',p_action,'classId',p_class,
  'classes',CASE WHEN jsonb_array_length(listed)>100 THEN listed-100 ELSE listed END,
  'moreClasses',jsonb_array_length(listed)>100,'recordingAllowed',recording,'classroomAssigned',assigned,'reportingReady',ready);
END $review$;
CREATE FUNCTION public.task_assignment_access_review(p_org uuid,p_user uuid,p_task uuid,p_assignee uuid,p_action text,p_class uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.task_assignment_access_review(p_org,p_user,p_task,p_assignee,p_action,p_class)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid),
 public.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rejoyce_security.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid),
 public.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid) TO authenticated;
COMMENT ON FUNCTION public.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid) IS
 'Read-only, optional manager check of explicit attendance/meal recording permissions and classroom membership for a proposed personal assignment. No authorization or assignment mutation; task completion is not a care record.';
NOTIFY pgrst,'reload schema';
COMMIT;
