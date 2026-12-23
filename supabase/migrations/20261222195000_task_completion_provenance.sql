BEGIN;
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

NOTIFY pgrst,'reload schema';
COMMIT;
