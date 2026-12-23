BEGIN;
-- Hosted production has already shipped accountability/recurrence columns and
-- newer task RPCs. The isolated demo and historical local fixture have not.
-- Never replace a newer workspace, task wrapper, occurrence guard or batch behavior.
DO $migration$
DECLARE
 has_at boolean; has_by boolean;
 at_type oid; by_type oid;
 workspace_source text; completion_source text; legacy_source text;
BEGIN
 SELECT atttypid INTO at_type FROM pg_catalog.pg_attribute WHERE attrelid='public.tasks'::regclass AND attname='completed_at' AND attnum>0 AND NOT attisdropped;
 SELECT atttypid INTO by_type FROM pg_catalog.pg_attribute WHERE attrelid='public.tasks'::regclass AND attname='completed_by' AND attnum>0 AND NOT attisdropped;
 has_at:=at_type IS NOT NULL; has_by:=by_type IS NOT NULL;
 IF has_at<>has_by THEN RAISE EXCEPTION 'Partial task completion schema; reconcile before release'; END IF;
 SELECT prosrc INTO workspace_source FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('rejoyce_security.task_workspace(date,integer)');
 SELECT prosrc INTO completion_source FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('rejoyce_security.set_task_completed(uuid,boolean,boolean)');
 IF has_at THEN
   IF at_type<>'timestamptz'::regtype OR by_type<>'uuid'::regtype OR
      workspace_source IS NULL OR position('completed_at' in workspace_source)=0 OR position('completed_by_name' in workspace_source)=0 OR
      completion_source IS NULL OR position('set_legacy_task_completed' in completion_source)=0
   THEN RAISE EXCEPTION 'Unknown existing task accountability contract; no changes applied'; END IF;
   SELECT prosrc INTO legacy_source FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('rejoyce_security.set_legacy_task_completed(uuid,boolean,boolean)');
   IF btrim(replace(legacy_source, E'\r\n', E'\n'), E' \n\r\t') IS DISTINCT FROM btrim($expected_legacy$DECLARE org uuid; t public.tasks%rowtype;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Editing access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT (coalesce(t.teacher_id=auth.uid(),false) OR public.can_manage_clients() OR public.can_manage_sessions()) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_completed IS NULL OR coalesce(t.completed,false)<>p_expected THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 UPDATE public.tasks SET completed=p_completed WHERE id=t.id AND organization_id=org;
END;$expected_legacy$) THEN
      RAISE EXCEPTION 'Legacy task completion implementation differs; no changes applied';
   END IF;
   -- Patch only the proven unchanged private legacy mutation. Existing public/private
   -- wrapper, workspace, batch rejection and occurrence controls remain untouched.
CREATE OR REPLACE FUNCTION rejoyce_security.set_legacy_task_completed(p_task uuid,p_expected boolean,p_completed boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; t public.tasks%rowtype;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Editing access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT (coalesce(t.teacher_id=auth.uid(),false) OR public.can_manage_clients() OR public.can_manage_sessions()) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_completed IS NULL OR coalesce(t.completed,false)<>p_expected THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 UPDATE public.tasks SET completed=p_completed,
 completed_at=CASE WHEN p_completed AND NOT coalesce(t.completed,false) THEN clock_timestamp() WHEN p_completed THEN t.completed_at ELSE NULL END,
 completed_by=CASE WHEN p_completed AND NOT coalesce(t.completed,false) THEN auth.uid() WHEN p_completed THEN t.completed_by ELSE NULL END
 WHERE id=t.id AND organization_id=org;
END; $$;

   RETURN;
 END IF;
 -- The old workspace is changed only on installations with neither provenance
 -- column and an exact legacy implementation match.
 IF btrim(replace(workspace_source, E'\r\n', E'\n'), E' \n\r\t') IS DISTINCT FROM btrim($expected_workspace$DECLARE org uuid; tz text; day date; rows jsonb; manager boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE='42501'; END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 IF tz IS NULL THEN RAISE EXCEPTION 'Configure the organization reporting timezone before loading tasks' USING ERRCODE='22023'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Invalid task page' USING ERRCODE='22023'; END IF;
 day:=coalesce(p_date,(statement_timestamp() AT TIME ZONE tz)::date);manager:=public.can_manage_clients() OR public.can_manage_sessions();
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO rows FROM (
  SELECT t.id,t.title,t.description,t.teacher_id,(SELECT u.full_name FROM public.users u WHERE u.id=t.teacher_id AND u.organization_id=org) assignee_name,coalesce(t.completed,false) completed,t.due_at,t.generated_date,t.created_at,
   CASE WHEN t.client_id IS NOT NULL AND public.can_access_client(t.client_id) THEN (SELECT coalesce(nullif(c.preferred_name,''),c.first_name) FROM public.clients c WHERE c.id=t.client_id AND c.organization_id=org) END client_name,
   t.child_id IS NOT NULL OR t.classroom_id IS NOT NULL legacy_reference,t.due_at IS NULL legacy_date_only
  FROM public.tasks t WHERE t.organization_id=org AND (manager OR t.teacher_id=auth.uid())
   AND ((t.due_at IS NOT NULL AND t.due_at>=day::timestamp AT TIME ZONE tz AND t.due_at<(day+1)::timestamp AT TIME ZONE tz) OR (t.due_at IS NULL AND t.generated_date=day))
  ORDER BY t.created_at DESC,t.id LIMIT 51 OFFSET p_page*50
 ) q;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'date',day,'timezone',tz,'manager',manager,'canWrite',rejoyce_security.organization_can_write(org),'rows',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'hasMore',jsonb_array_length(rows)>50,'staff',CASE WHEN manager THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.full_name) ORDER BY u.full_name,u.id) FROM public.users u WHERE u.organization_id=org AND u.status='active'),'[]') ELSE '[]'::jsonb END);
END;$expected_workspace$)
 OR btrim(replace(completion_source, E'\r\n', E'\n'), E' \n\r\t') IS DISTINCT FROM btrim($expected_completion$DECLARE org uuid; t public.tasks%rowtype;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Editing access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT (coalesce(t.teacher_id=auth.uid(),false) OR public.can_manage_clients() OR public.can_manage_sessions()) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_completed IS NULL OR coalesce(t.completed,false)<>p_expected THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 UPDATE public.tasks SET completed=p_completed WHERE id=t.id AND organization_id=org;
END;$expected_completion$)
 THEN RAISE EXCEPTION 'Unknown legacy task contract; no changes applied'; END IF;
-- Current-state completion provenance; historical completed rows remain unknown.
ALTER TABLE public.tasks ADD COLUMN completed_at timestamptz, ADD COLUMN completed_by uuid;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_completion_provenance_consistent CHECK (
 (completed_at IS NULL AND completed_by IS NULL) OR
 (completed IS TRUE AND completed_at IS NOT NULL AND completed_by IS NOT NULL)
);
COMMENT ON COLUMN public.tasks.completed_by IS 'Authenticated recording actor, never inferred from assignment. Retained without an FK to avoid blocking account/demo deletion; resolved only within the current organization.';
-- Cover scoped RPC and permitted legacy direct writes without trusting client metadata.
CREATE FUNCTION rejoyce_security.record_task_completion_provenance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
     NEW.completed_at:=NULL; NEW.completed_by:=NULL; RETURN NEW;
   END IF;
   IF coalesce(NEW.completed,false)=coalesce(OLD.completed,false) THEN
     NEW.completed_at:=OLD.completed_at; NEW.completed_by:=OLD.completed_by; RETURN NEW;
   END IF;
 END IF;
 NEW.completed_at:=NULL; NEW.completed_by:=NULL;
 -- Pre-completed imported/inserted tasks have no trustworthy completion time.
 IF TG_OP='UPDATE' AND NEW.completed IS TRUE THEN
   SELECT u.id INTO actor FROM public.users u WHERE u.id=auth.uid() AND u.organization_id=NEW.organization_id;
   IF actor IS NOT NULL THEN
     NEW.completed_at:=clock_timestamp(); NEW.completed_by:=actor;
   END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION rejoyce_security.record_task_completion_provenance() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER record_task_completion_provenance BEFORE INSERT OR UPDATE ON public.tasks
 FOR EACH ROW EXECUTE FUNCTION rejoyce_security.record_task_completion_provenance();
CREATE OR REPLACE FUNCTION rejoyce_security.task_workspace(p_date date,p_page integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; tz text; day date; rows jsonb; manager boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE='42501'; END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 IF tz IS NULL THEN RAISE EXCEPTION 'Configure the organization reporting timezone before loading tasks' USING ERRCODE='22023'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Invalid task page' USING ERRCODE='22023'; END IF;
 day:=coalesce(p_date,(statement_timestamp() AT TIME ZONE tz)::date);manager:=public.can_manage_clients() OR public.can_manage_sessions();
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO rows FROM (
  SELECT t.id,t.title,t.description,t.teacher_id,(SELECT u.full_name FROM public.users u WHERE u.id=t.teacher_id AND u.organization_id=org) assignee_name,coalesce(t.completed,false) completed,t.due_at,t.generated_date,t.created_at,t.completed_at,
   (SELECT nullif(trim(u.full_name),'') FROM public.users u WHERE u.id=t.completed_by AND u.organization_id=org) completed_by_name,
   CASE WHEN t.client_id IS NOT NULL AND public.can_access_client(t.client_id) THEN (SELECT coalesce(nullif(c.preferred_name,''),c.first_name) FROM public.clients c WHERE c.id=t.client_id AND c.organization_id=org) END client_name,
   t.child_id IS NOT NULL OR t.classroom_id IS NOT NULL legacy_reference,t.due_at IS NULL legacy_date_only
  FROM public.tasks t WHERE t.organization_id=org AND (manager OR t.teacher_id=auth.uid())
   AND ((t.due_at IS NOT NULL AND t.due_at>=day::timestamp AT TIME ZONE tz AND t.due_at<(day+1)::timestamp AT TIME ZONE tz) OR (t.due_at IS NULL AND t.generated_date=day))
  ORDER BY t.created_at DESC,t.id LIMIT 51 OFFSET p_page*50
 ) q;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'date',day,'timezone',tz,'manager',manager,'canWrite',rejoyce_security.organization_can_write(org),'rows',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'hasMore',jsonb_array_length(rows)>50,'staff',CASE WHEN manager THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.full_name) ORDER BY u.full_name,u.id) FROM public.users u WHERE u.organization_id=org AND u.status='active'),'[]') ELSE '[]'::jsonb END);
END; $$;

END;
$migration$;
NOTIFY pgrst,'reload schema';
COMMIT;
