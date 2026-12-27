-- TEST FIXTURE ONLY. Synthetic schema projection of the customer task workflow
-- catalog observed Dec 27, 2026; exact function bodies from read-only
-- pg_get_functiondef, no hosted records, credentials, or installation history.
-- Apply only in disposable PGlite after the checked-in legacy baseline.
DROP TRIGGER IF EXISTS record_task_completion_provenance ON public.tasks;
CREATE TABLE rejoyce_security.task_batches (
 id uuid DEFAULT gen_random_uuid() NOT NULL,
 organization_id uuid NOT NULL,
 created_by uuid NOT NULL,
 operation uuid NOT NULL,
 payload jsonb NOT NULL,
 frequency text NOT NULL,
 start_date date NOT NULL,
 end_date date NOT NULL,
 created_at timestamp with time zone DEFAULT now() NOT NULL,
 CHECK ((frequency = ANY (ARRAY['once'::text, 'daily'::text, 'weekly'::text, 'monthly'::text]))),
 UNIQUE (organization_id, created_by, operation),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (id)
);
ALTER TABLE rejoyce_security.task_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_batches FROM PUBLIC,anon,authenticated;
ALTER TABLE public.tasks ADD COLUMN batch_id uuid REFERENCES rejoyce_security.task_batches(id), ADD COLUMN requires_verification boolean NOT NULL DEFAULT false, ADD COLUMN verified_by uuid, ADD COLUMN verified_at timestamptz, ADD COLUMN task_version integer NOT NULL DEFAULT 1, ADD COLUMN task_group_id uuid, ADD FOREIGN KEY(task_group_id,organization_id) REFERENCES rejoyce_security.activity_classes(id,organization_id);
CREATE TABLE rejoyce_security.task_controls (
 task_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 required boolean DEFAULT false NOT NULL,
 assignment_kind text NOT NULL,
 closed_outcome text,
 CHECK ((assignment_kind = ANY (ARRAY['individual'::text, 'group'::text]))),
 CHECK ((closed_outcome = ANY (ARRAY['excused'::text, 'closed_without_completion'::text]))),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (task_id),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id)
);
ALTER TABLE rejoyce_security.task_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_controls FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_attempts (
 task_id uuid NOT NULL,
 user_id uuid NOT NULL,
 attempt integer DEFAULT 1 NOT NULL,
 CHECK ((attempt > 0)),
 PRIMARY KEY (task_id, user_id),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id),
 FOREIGN KEY (user_id) REFERENCES public.users(id)
);
ALTER TABLE rejoyce_security.task_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_attempts FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_responses (
 id uuid DEFAULT gen_random_uuid() NOT NULL,
 task_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 user_id uuid NOT NULL,
 attempt integer NOT NULL,
 reason text NOT NULL,
 requires_review boolean NOT NULL,
 decision text NOT NULL,
 version integer DEFAULT 1 NOT NULL,
 recorded_at timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
 CHECK ((decision = ANY (ARRAY['not_required'::text, 'pending'::text, 'approved'::text, 'declined'::text]))),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (id),
 CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 1000))),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id),
 UNIQUE (task_id, user_id, attempt),
 FOREIGN KEY (user_id) REFERENCES public.users(id)
);
ALTER TABLE rejoyce_security.task_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_responses FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_record_subjects (
 task_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 user_id uuid NOT NULL,
 origin text NOT NULL,
 recorded_at timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 CHECK ((origin = ANY (ARRAY['original'::text, 'assigned'::text, 'legacy_assignment'::text, 'response'::text, 'completion'::text]))),
 PRIMARY KEY (task_id, user_id),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id),
 FOREIGN KEY (user_id) REFERENCES public.users(id)
);
ALTER TABLE rejoyce_security.task_record_subjects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_record_subjects FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_events (
 task_id uuid NOT NULL,
 version integer NOT NULL,
 actor_id uuid NOT NULL,
 action text NOT NULL,
 recorded_at timestamp with time zone DEFAULT now() NOT NULL,
 CHECK ((action = ANY (ARRAY['created'::text, 'completed'::text, 'reopened'::text, 'verified'::text, 'assigned'::text]))),
 PRIMARY KEY (task_id, version),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id)
);
ALTER TABLE rejoyce_security.task_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_events FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_command_operations (
 organization_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 operation uuid NOT NULL,
 payload jsonb NOT NULL,
 receipt jsonb NOT NULL,
 FOREIGN KEY (actor_id) REFERENCES public.users(id),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (organization_id, actor_id, operation)
);
ALTER TABLE rejoyce_security.task_command_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_command_operations FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_reference_marks (
 task_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 starred boolean NOT NULL,
 version integer NOT NULL,
 actor_id uuid NOT NULL,
 recorded_at timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
 FOREIGN KEY (actor_id) REFERENCES public.users(id),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (task_id),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id),
 CHECK ((version > 0))
);
ALTER TABLE rejoyce_security.task_reference_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_reference_marks FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.task_accountability_history (
 id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
 task_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 subject_id uuid,
 response_id uuid,
 action text NOT NULL,
 recorded_at timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
 FOREIGN KEY (actor_id) REFERENCES public.users(id),
 FOREIGN KEY (organization_id) REFERENCES public.organizations(id),
 PRIMARY KEY (id),
 FOREIGN KEY (response_id) REFERENCES rejoyce_security.task_responses(id),
 FOREIGN KEY (subject_id) REFERENCES public.users(id),
 FOREIGN KEY (task_id) REFERENCES public.tasks(id)
);
ALTER TABLE rejoyce_security.task_accountability_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.task_accountability_history FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.task_staff_eligible(p_task uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.tasks t JOIN public.users u ON u.id=p_user AND u.organization_id=t.organization_id AND u.status='active'
 LEFT JOIN rejoyce_security.task_controls c ON c.task_id=t.id AND c.organization_id=t.organization_id
 WHERE t.id=p_task AND t.organization_id=public.current_organization_id() AND
 (CASE WHEN c.assignment_kind='group' THEN EXISTS(SELECT 1 FROM rejoyce_security.activity_classes g
 JOIN rejoyce_security.activity_class_staff s ON s.class_id=g.id AND s.organization_id=g.organization_id
 WHERE g.id=t.task_group_id AND g.organization_id=t.organization_id AND g.active AND s.user_id=p_user)
 ELSE t.teacher_id=p_user END))
$function$;
REVOKE ALL ON FUNCTION rejoyce_security.task_staff_eligible(p_task uuid, p_user uuid) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.task_accountability_snapshot(p_task uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; manager boolean; t public.tasks%rowtype; c rejoyce_security.task_controls%rowtype; result jsonb;
BEGIN
 org:=public.current_organization_id();manager:=public.can_manage_clients() OR public.can_manage_sessions();
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org;
 IF NOT FOUND OR NOT(manager OR rejoyce_security.task_staff_eligible(p_task,auth.uid())) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM rejoyce_security.task_controls WHERE task_id=p_task AND organization_id=org;
 result:=jsonb_build_object('required',coalesce(c.required,false),'assignment',coalesce(c.assignment_kind,'individual'),'closedOutcome',c.closed_outcome,
 'myAttempt',coalesce((SELECT attempt FROM rejoyce_security.task_attempts WHERE task_id=p_task AND user_id=auth.uid()),1),
 'canRespond',rejoyce_security.task_staff_eligible(p_task,auth.uid()),
 'responses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'userId',r.user_id,'name',u.full_name,'attempt',r.attempt,'reason',r.reason,'recordedAt',r.recorded_at,'decision',r.decision,'version',r.version,'requiresReview',r.requires_review,
 'currentAttempt',r.attempt=coalesce(a.attempt,1),'currentMember',rejoyce_security.task_staff_eligible(p_task,r.user_id)) ORDER BY r.recorded_at,r.id)
 FROM rejoyce_security.task_responses r JOIN public.users u ON u.id=r.user_id AND u.organization_id=org
 LEFT JOIN rejoyce_security.task_attempts a ON a.task_id=r.task_id AND a.user_id=r.user_id
 WHERE r.task_id=p_task AND r.organization_id=org AND (manager OR r.user_id=auth.uid())),'[]'),
 'history',coalesce((SELECT jsonb_agg(jsonb_build_object('action',h.action,'actor',u.full_name,'subjectId',h.subject_id,'responseId',h.response_id,'recordedAt',h.recorded_at) ORDER BY h.id)
 FROM rejoyce_security.task_accountability_history h JOIN public.users u ON u.id=h.actor_id AND u.organization_id=org
 WHERE h.task_id=p_task AND h.organization_id=org AND (manager OR h.subject_id=auth.uid() OR h.actor_id=auth.uid() OR h.action IN ('complete','verify','reopen','close','reassign'))),'[]'),
 'allUnable',c.assignment_kind='group' AND NOT t.completed AND c.closed_outcome IS NULL
 AND EXISTS(SELECT 1 FROM rejoyce_security.activity_class_staff s WHERE s.class_id=t.task_group_id AND s.organization_id=org AND rejoyce_security.task_staff_eligible(p_task,s.user_id))
 AND NOT EXISTS(SELECT 1 FROM rejoyce_security.activity_class_staff s WHERE s.class_id=t.task_group_id AND s.organization_id=org AND rejoyce_security.task_staff_eligible(p_task,s.user_id)
 AND NOT EXISTS(SELECT 1 FROM rejoyce_security.task_responses r WHERE r.task_id=p_task AND r.user_id=s.user_id AND r.attempt=coalesce((SELECT a.attempt FROM rejoyce_security.task_attempts a WHERE a.task_id=p_task AND a.user_id=s.user_id),1))));
 RETURN result;
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.task_accountability_snapshot(p_task uuid) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; manager boolean; t public.tasks%rowtype; c rejoyce_security.task_controls%rowtype; r rejoyce_security.task_responses%rowtype;
 saved rejoyce_security.task_command_operations%rowtype; request jsonb; receipt jsonb; subject uuid; next_attempt integer; changed boolean:=false; item jsonb; expected jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();manager:=public.can_manage_clients() OR public.can_manage_sessions();
 IF auth.uid() IS NULL OR org IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Editing access required' USING ERRCODE='42501'; END IF;
 IF p_operation IS NULL OR p_version IS NULL OR p_details IS NULL OR p_action IS NULL THEN RAISE EXCEPTION 'Task command, version and operation required' USING ERRCODE='22023'; END IF;
 request:=jsonb_build_object('command',p_action,'task',p_task,'version',p_version,'details',p_details);
 PERFORM pg_advisory_xact_lock(hashtextextended(org::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO saved FROM rejoyce_security.task_command_operations WHERE organization_id=org AND actor_id=auth.uid() AND operation=p_operation;
 IF FOUND THEN
  IF saved.payload IS DISTINCT FROM request THEN RAISE EXCEPTION 'Task request already used for different details' USING ERRCODE='40001'; END IF;
  RETURN saved.receipt;
 END IF;
 -- Roster writers lock the class first. Match that order before locking the task.
 PERFORM 1 FROM rejoyce_security.activity_classes g JOIN public.tasks x ON x.task_group_id=g.id AND x.organization_id=g.organization_id WHERE x.id=p_task AND x.organization_id=org FOR SHARE OF g;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT(manager OR rejoyce_security.task_staff_eligible(p_task,auth.uid())) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM rejoyce_security.task_controls WHERE task_id=p_task AND organization_id=org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reload this task using its original workflow' USING ERRCODE='40001'; END IF;
 IF t.task_version<>p_version THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 IF p_action IN ('complete','verify','reopen') THEN
  IF p_action='reopen' AND NOT manager THEN RAISE EXCEPTION 'Manager action required' USING ERRCODE='42501'; END IF;
  IF p_action='verify' THEN
   IF NOT manager OR NOT t.completed OR NOT t.requires_verification OR t.verified_at IS NOT NULL THEN RAISE EXCEPTION 'Task is not awaiting manager verification' USING ERRCODE='42501'; END IF;
   UPDATE public.tasks SET verified_by=auth.uid(),verified_at=statement_timestamp() WHERE id=p_task;
  ELSIF p_action='complete' THEN
   IF t.completed OR c.closed_outcome IS NOT NULL THEN RAISE EXCEPTION 'Task is already resolved' USING ERRCODE='40001'; END IF;
   UPDATE public.tasks SET completed=true,completed_by=auth.uid(),completed_at=statement_timestamp(),verified_by=NULL,verified_at=NULL WHERE id=p_task;
   INSERT INTO rejoyce_security.task_record_subjects(task_id,organization_id,user_id,origin) VALUES(p_task,org,auth.uid(),'completion') ON CONFLICT DO NOTHING;
   subject:=auth.uid();
  ELSE
   IF NOT t.completed AND c.closed_outcome IS NULL THEN RAISE EXCEPTION 'Task is already open' USING ERRCODE='40001'; END IF;
   UPDATE public.tasks SET completed=false,completed_by=NULL,completed_at=NULL,verified_by=NULL,verified_at=NULL WHERE id=p_task;
   UPDATE rejoyce_security.task_controls SET closed_outcome=NULL WHERE task_id=p_task;
  END IF;
 ELSIF p_action='unable' THEN
  IF t.completed OR c.closed_outcome IS NOT NULL OR NOT rejoyce_security.task_staff_eligible(p_task,auth.uid()) THEN RAISE EXCEPTION 'Open assigned task required' USING ERRCODE='42501'; END IF;
  IF coalesce(length(btrim(p_details->>'reason')),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Enter a short reason, up to 1000 characters' USING ERRCODE='22023'; END IF;
  next_attempt:=coalesce((SELECT attempt FROM rejoyce_security.task_attempts WHERE task_id=p_task AND user_id=auth.uid()),1);
  IF EXISTS(SELECT 1 FROM rejoyce_security.task_responses WHERE task_id=p_task AND user_id=auth.uid() AND attempt=next_attempt) THEN RAISE EXCEPTION 'Response already recorded for this attempt' USING ERRCODE='40001'; END IF;
  INSERT INTO rejoyce_security.task_responses(task_id,organization_id,user_id,attempt,reason,requires_review,decision)
  VALUES(p_task,org,auth.uid(),next_attempt,btrim(p_details->>'reason'),c.required,CASE WHEN c.required THEN 'pending' ELSE 'not_required' END) RETURNING * INTO r;
  INSERT INTO rejoyce_security.task_record_subjects(task_id,organization_id,user_id,origin) VALUES(p_task,org,auth.uid(),'response') ON CONFLICT DO NOTHING;
  subject:=auth.uid();
 ELSIF p_action IN ('approve','decline','approve_all') THEN
  IF NOT manager THEN RAISE EXCEPTION 'Manager action required' USING ERRCODE='42501'; END IF;
  IF p_action='approve_all' THEN
   IF c.assignment_kind<>'group' THEN RAISE EXCEPTION 'Group task required' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'version',x.version) ORDER BY x.id),'[]') INTO expected
   FROM rejoyce_security.task_responses x WHERE x.task_id=p_task AND x.organization_id=org AND x.requires_review AND x.decision IN ('pending','declined');
   SELECT coalesce(jsonb_agg(v ORDER BY v->>'id'),'[]') INTO item FROM jsonb_array_elements(p_details->'responses') v;
   IF jsonb_array_length(expected)<2 OR item IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Review responses changed; reload before approving all' USING ERRCODE='40001'; END IF;
  ELSE expected:=jsonb_build_array(jsonb_build_object('id',p_details->>'responseId','version',(p_details->>'responseVersion')::integer)); END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(expected) LOOP
   SELECT * INTO r FROM rejoyce_security.task_responses WHERE id=(item->>'id')::uuid AND task_id=p_task AND organization_id=org FOR UPDATE;
   IF NOT FOUND OR NOT r.requires_review OR r.version IS DISTINCT FROM (item->>'version')::integer OR r.decision NOT IN ('pending','declined') OR (p_action='decline' AND r.decision='declined') THEN RAISE EXCEPTION 'Review changed; reload before deciding' USING ERRCODE='40001'; END IF;
   UPDATE rejoyce_security.task_responses SET decision=CASE WHEN p_action='decline' THEN 'declined' ELSE 'approved' END,version=version+1 WHERE id=r.id;
   INSERT INTO rejoyce_security.task_accountability_history(task_id,organization_id,actor_id,subject_id,response_id,action) VALUES(p_task,org,auth.uid(),r.user_id,r.id,CASE WHEN p_action='decline' THEN 'declined' ELSE 'approved' END);
   -- Approval of historical attempts or an already completed task must never overwrite current work.
   IF p_action='approve' AND c.assignment_kind='individual' AND t.teacher_id=r.user_id AND r.attempt=coalesce((SELECT attempt FROM rejoyce_security.task_attempts WHERE task_id=p_task AND user_id=r.user_id),1) AND NOT t.completed AND c.closed_outcome IS NULL THEN
    UPDATE rejoyce_security.task_controls SET closed_outcome='excused' WHERE task_id=p_task;
   END IF;
  END LOOP;
  changed:=true;
 ELSIF p_action IN ('retry','reassign','close') THEN
  IF NOT manager THEN RAISE EXCEPTION 'Manager action required' USING ERRCODE='42501'; END IF;
  IF p_action='close' THEN
   IF t.completed OR c.closed_outcome IS NOT NULL THEN RAISE EXCEPTION 'Task is already resolved' USING ERRCODE='40001'; END IF;
   UPDATE rejoyce_security.task_controls SET closed_outcome='closed_without_completion' WHERE task_id=p_task;
  ELSE
   subject:=(p_details->>'staffId')::uuid;
   PERFORM 1 FROM public.users WHERE id=subject AND organization_id=org AND status='active' FOR SHARE;
   IF NOT FOUND OR subject IS NULL THEN RAISE EXCEPTION 'Active organization staff required' USING ERRCODE='42501'; END IF;
   IF p_action='retry' AND (t.completed OR NOT rejoyce_security.task_staff_eligible(p_task,subject)) THEN RAISE EXCEPTION 'Current task member required for retry' USING ERRCODE='42501'; END IF;
   IF p_action='retry' AND NOT EXISTS(SELECT 1 FROM rejoyce_security.task_responses WHERE task_id=p_task AND user_id=subject AND attempt=coalesce((SELECT attempt FROM rejoyce_security.task_attempts WHERE task_id=p_task AND user_id=subject),1)) THEN RAISE EXCEPTION 'A recorded response is required before retry' USING ERRCODE='22023'; END IF;
   INSERT INTO rejoyce_security.task_attempts VALUES(p_task,subject,2) ON CONFLICT(task_id,user_id) DO UPDATE SET attempt=rejoyce_security.task_attempts.attempt+1;
   UPDATE rejoyce_security.task_controls SET closed_outcome=NULL,assignment_kind=CASE WHEN p_action='reassign' THEN 'individual' ELSE assignment_kind END WHERE task_id=p_task;
   IF p_action='reassign' THEN UPDATE public.tasks SET teacher_id=subject,completed=false,completed_by=NULL,completed_at=NULL,verified_by=NULL,verified_at=NULL WHERE id=p_task; END IF;
  END IF;
 ELSE RAISE EXCEPTION 'Unknown task command' USING ERRCODE='22023'; END IF;
 IF NOT changed THEN
  INSERT INTO rejoyce_security.task_accountability_history(task_id,organization_id,actor_id,subject_id,response_id,action) VALUES(p_task,org,auth.uid(),subject,r.id,p_action);
 END IF;
 UPDATE public.tasks SET task_version=task_version+1 WHERE id=p_task;
 receipt:=jsonb_build_object('id',p_task,'version',p_version+1);
 INSERT INTO rejoyce_security.task_command_operations VALUES(org,auth.uid(),p_operation,request,receipt);
 RETURN receipt;
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid) TO authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.change_task_before_accountability(p_task uuid, p_version integer, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; t public.tasks%rowtype; manager boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();manager:=public.can_manage_clients() OR public.can_manage_sessions();
 IF org IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Editing access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org AND batch_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR NOT (manager OR coalesce(t.teacher_id=auth.uid(),false)) THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 IF p_version IS NULL OR t.task_version<>p_version THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('completed','reopened','verified') THEN RAISE EXCEPTION 'Invalid task action' USING ERRCODE='22023'; END IF;
 IF p_action='verified' AND (NOT manager OR NOT t.requires_verification OR NOT t.completed OR t.verified_at IS NOT NULL) THEN
  RAISE EXCEPTION 'Only a task manager can verify a task awaiting verification' USING ERRCODE='42501'; END IF;
 IF (p_action='completed' AND t.completed) OR (p_action='reopened' AND NOT t.completed) THEN RAISE EXCEPTION 'Task changed; reload before updating' USING ERRCODE='40001'; END IF;
 UPDATE public.tasks SET completed=CASE WHEN p_action='verified' THEN completed ELSE p_action='completed' END,
  completed_by=CASE WHEN p_action='completed' THEN auth.uid() WHEN p_action='reopened' THEN NULL ELSE completed_by END,
  completed_at=CASE WHEN p_action='completed' THEN statement_timestamp() WHEN p_action='reopened' THEN NULL ELSE completed_at END,
  verified_by=CASE WHEN p_action='verified' THEN auth.uid() ELSE NULL END,
  verified_at=CASE WHEN p_action='verified' THEN statement_timestamp() ELSE NULL END,task_version=task_version+1 WHERE id=t.id;
 INSERT INTO rejoyce_security.task_events VALUES(t.id,t.task_version+1,auth.uid(),p_action,statement_timestamp());
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.change_task_before_accountability(p_task uuid, p_version integer, p_action text) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.change_task_occurrence(p_task uuid, p_version integer, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF EXISTS(SELECT 1 FROM rejoyce_security.task_controls WHERE task_id=p_task AND organization_id=public.current_organization_id()) THEN RAISE EXCEPTION 'Reload the current task workflow before changing this task' USING ERRCODE='40001'; END IF;
 PERFORM rejoyce_security.change_task_before_accountability(p_task,p_version,p_action);
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.change_task_occurrence(p_task uuid, p_version integer, p_action text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.change_task_occurrence(p_task uuid, p_version integer, p_action text) TO authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.set_legacy_task_completed(p_task uuid, p_expected boolean, p_completed boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.set_legacy_task_completed(p_task uuid, p_expected boolean, p_completed boolean) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF EXISTS(SELECT 1 FROM public.tasks WHERE id=p_task AND batch_id IS NOT NULL) THEN RAISE EXCEPTION 'Reload the task workspace before updating this task' USING ERRCODE='40001'; END IF;
 PERFORM rejoyce_security.set_legacy_task_completed(p_task,p_expected,p_completed);
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean) TO authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.set_task_owner_before_accountability(p_task uuid, p_user uuid, p_expected uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; t public.tasks%rowtype;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL OR NOT (public.can_manage_clients() OR public.can_manage_sessions()) OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Task management and editing access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 IF t.teacher_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Task assignment changed; reload' USING ERRCODE='40001'; END IF;
 IF p_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND organization_id=org AND status='active') THEN RAISE EXCEPTION 'Active organization assignee required' USING ERRCODE='42501'; END IF;
 IF t.teacher_id IS NOT DISTINCT FROM p_user THEN RETURN; END IF;
 UPDATE public.tasks SET teacher_id=p_user,completed=CASE WHEN batch_id IS NOT NULL THEN false ELSE completed END,
 completed_by=NULL,completed_at=NULL,verified_by=NULL,verified_at=NULL,task_version=task_version+1 WHERE id=t.id;
 IF t.batch_id IS NOT NULL THEN INSERT INTO rejoyce_security.task_events VALUES(t.id,t.task_version+1,auth.uid(),'assigned',statement_timestamp()); END IF;
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.set_task_owner_before_accountability(p_task uuid, p_user uuid, p_expected uuid) FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.set_task_owner(p_task uuid, p_user uuid, p_expected uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF EXISTS(SELECT 1 FROM rejoyce_security.task_controls WHERE task_id=p_task AND organization_id=public.current_organization_id()) THEN RAISE EXCEPTION 'Reload the current task workflow before reassigning' USING ERRCODE='40001'; END IF;
 PERFORM rejoyce_security.set_task_owner_before_accountability(p_task,p_user,p_expected);
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.set_task_owner(p_task uuid, p_user uuid, p_expected uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.set_task_owner(p_task uuid, p_user uuid, p_expected uuid) TO authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.task_workspace(p_date date, p_page integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; tz text; day date; rows jsonb; manager boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();
 IF org IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE='42501'; END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 IF tz IS NULL THEN RAISE EXCEPTION 'Configure the organization reporting timezone before loading tasks' USING ERRCODE='22023'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 OR (p_date IS NOT NULL AND NOT isfinite(p_date)) THEN RAISE EXCEPTION 'Invalid task page or date' USING ERRCODE='22023'; END IF;
 day:=coalesce(p_date,(statement_timestamp() AT TIME ZONE tz)::date);manager:=public.can_manage_clients() OR public.can_manage_sessions();
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO rows FROM (
  SELECT rejoyce_security.task_accountability_snapshot(t.id) accountability,EXISTS(SELECT 1 FROM rejoyce_security.task_controls c WHERE c.task_id=t.id) accountable,coalesce((SELECT m.starred FROM rejoyce_security.task_reference_marks m WHERE m.task_id=t.id AND m.organization_id=org),false) starred,coalesce((SELECT m.version FROM rejoyce_security.task_reference_marks m WHERE m.task_id=t.id AND m.organization_id=org),0) star_version,t.id,t.title,t.description,t.teacher_id,(SELECT u.full_name FROM public.users u WHERE u.id=t.teacher_id AND u.organization_id=org) assignee_name,
   coalesce(t.completed,false) completed,t.due_at,t.generated_date,t.created_at,t.batch_id,t.requires_verification,t.task_version,t.completed_at,t.verified_at,t.task_group_id,(NOT coalesce(t.completed,false) AND t.due_at<statement_timestamp() AND NOT EXISTS(SELECT 1 FROM rejoyce_security.task_controls c WHERE c.task_id=t.id AND c.closed_outcome IS NOT NULL)) overdue,
   (SELECT u.full_name FROM public.users u WHERE u.id=t.completed_by AND u.organization_id=org) completed_by_name,
   (SELECT u.full_name FROM public.users u WHERE u.id=t.verified_by AND u.organization_id=org) verified_by_name,
   (SELECT b.frequency FROM rejoyce_security.task_batches b WHERE b.id=t.batch_id AND b.organization_id=org) frequency,
   CASE WHEN t.client_id IS NOT NULL AND public.can_access_client(t.client_id) THEN (SELECT coalesce(nullif(c.preferred_name,''),c.first_name) FROM public.clients c WHERE c.id=t.client_id AND c.organization_id=org) END client_name,
   t.child_id IS NOT NULL OR t.classroom_id IS NOT NULL legacy_reference,t.due_at IS NULL AND t.batch_id IS NULL legacy_date_only
  FROM public.tasks t WHERE t.organization_id=org AND (manager OR rejoyce_security.task_staff_eligible(t.id,auth.uid()))
   AND ((t.batch_id IS NOT NULL AND t.generated_date=day) OR (t.batch_id IS NULL AND ((t.due_at IS NOT NULL AND t.due_at>=day::timestamp AT TIME ZONE tz AND t.due_at<(day+1)::timestamp AT TIME ZONE tz) OR (t.due_at IS NULL AND t.generated_date=day))))
  ORDER BY t.created_at DESC,t.id LIMIT 51 OFFSET p_page*50
 ) q;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'date',day,'timezone',tz,'manager',manager,'canWrite',rejoyce_security.organization_can_write(org),
 'accountabilityAvailable',true,'recurrenceAvailable',true,'rows',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'hasMore',jsonb_array_length(rows)>50,
 'awaitingVerification',CASE WHEN manager THEN (SELECT count(*) FROM public.tasks WHERE organization_id=org AND batch_id IS NOT NULL AND requires_verification AND completed AND verified_at IS NULL) ELSE 0 END,
 'verificationDates',CASE WHEN manager THEN coalesce((SELECT jsonb_agg(d ORDER BY d) FROM (SELECT DISTINCT generated_date d FROM public.tasks WHERE organization_id=org AND batch_id IS NOT NULL AND requires_verification AND completed AND verified_at IS NULL ORDER BY generated_date LIMIT 31) pending),'[]') ELSE '[]'::jsonb END,
 'staff',CASE WHEN manager THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.full_name) ORDER BY u.full_name,u.id) FROM public.users u WHERE u.organization_id=org AND u.status='active'),'[]') ELSE '[]'::jsonb END);
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.task_workspace(p_date date, p_page integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.task_workspace(p_date date, p_page integer) TO authenticated;

CREATE OR REPLACE FUNCTION rejoyce_security.guard_task_occurrence()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF current_user IN ('anon','authenticated') AND (NEW.batch_id IS NOT NULL OR (TG_OP='UPDATE' AND OLD.batch_id IS NOT NULL)
 OR NEW.requires_verification OR NEW.completed_by IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.verified_by IS NOT NULL OR NEW.verified_at IS NOT NULL OR NEW.task_version<>1) THEN
  RAISE EXCEPTION 'Use the task workspace to change scheduled tasks' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END; $function$;
REVOKE ALL ON FUNCTION rejoyce_security.guard_task_occurrence() FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION rejoyce_security.retain_task_record_subject()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND OLD.organization_id IS DISTINCT FROM NEW.organization_id THEN
  RAISE EXCEPTION 'Task organization cannot change' USING ERRCODE='42501';
 END IF;
 IF NEW.teacher_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.teacher_id IS DISTINCT FROM OLD.teacher_id) THEN
  IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=NEW.teacher_id AND organization_id=NEW.organization_id) THEN
   RAISE EXCEPTION 'Organization assignee required' USING ERRCODE='42501';
  END IF;
  INSERT INTO rejoyce_security.task_record_subjects(task_id,organization_id,user_id,origin)
  VALUES(NEW.id,NEW.organization_id,NEW.teacher_id,CASE WHEN TG_OP='INSERT' THEN 'original' ELSE 'assigned' END)
  ON CONFLICT(task_id,user_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.retain_task_record_subject() FROM PUBLIC,anon,authenticated;


CREATE OR REPLACE FUNCTION public.change_task_occurrence(p_task uuid, p_version integer, p_action text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ SELECT rejoyce_security.change_task_occurrence(p_task,p_version,p_action) $function$;
REVOKE ALL ON FUNCTION public.change_task_occurrence(p_task uuid, p_version integer, p_action text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.change_task_occurrence(p_task uuid, p_version integer, p_action text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ SELECT rejoyce_security.set_task_completed(p_task,p_expected,p_completed) $function$;
REVOKE ALL ON FUNCTION public.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_task_completed(p_task uuid, p_expected boolean, p_completed boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_task_owner(p_task uuid, p_user uuid, p_expected uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$ SELECT rejoyce_security.set_task_owner(p_task,p_user,p_expected) $function$;
REVOKE ALL ON FUNCTION public.set_task_owner(p_task uuid, p_user uuid, p_expected uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_task_owner(p_task uuid, p_user uuid, p_expected uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$ SELECT rejoyce_security.task_accountability_command(p_task,p_version,p_action,p_details,p_operation) $function$;
REVOKE ALL ON FUNCTION public.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.task_accountability_command(p_task uuid, p_version integer, p_action text, p_details jsonb, p_operation uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.task_workspace(p_date date DEFAULT NULL::date, p_page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT rejoyce_security.task_workspace(p_date,p_page) $function$;
REVOKE ALL ON FUNCTION public.task_workspace(p_date date, p_page integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.task_workspace(p_date date, p_page integer) TO authenticated;

CREATE TRIGGER guard_task_occurrence BEFORE INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_task_occurrence();
CREATE TRIGGER retain_task_record_subject AFTER INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION rejoyce_security.retain_task_record_subject();


-- Exact read-only production source-link target contract; test fixture only.
CREATE OR REPLACE FUNCTION rejoyce_security.task_notification_target(p_task uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE org uuid; t public.tasks%rowtype; manager boolean; offset_count integer; target_day date;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();manager:=public.can_manage_clients() OR public.can_manage_sessions();
 SELECT * INTO t FROM public.tasks WHERE id=p_task AND organization_id=org AND (manager OR rejoyce_security.task_staff_eligible(id,auth.uid()));
 IF NOT FOUND THEN RAISE EXCEPTION 'Task unavailable' USING ERRCODE='42501'; END IF;
 target_day:=CASE WHEN t.batch_id IS NULL AND t.due_at IS NOT NULL THEN (t.due_at AT TIME ZONE (SELECT timezone FROM rejoyce_security.reporting_settings WHERE organization_id=org))::date ELSE t.generated_date END;
 SELECT count(*) INTO offset_count FROM public.tasks x WHERE x.organization_id=org AND (manager OR rejoyce_security.task_staff_eligible(x.id,auth.uid()))
 AND ((x.batch_id IS NOT NULL AND x.generated_date=target_day) OR (x.batch_id IS NULL AND ((x.due_at IS NULL AND x.generated_date=target_day) OR (x.due_at AT TIME ZONE (SELECT timezone FROM rejoyce_security.reporting_settings WHERE organization_id=org))::date=target_day)))
 AND (x.created_at>t.created_at OR (x.created_at=t.created_at AND x.id<t.id));
 RETURN jsonb_build_object('date',target_day,'page',offset_count/50);
END $function$;
REVOKE ALL ON FUNCTION rejoyce_security.task_notification_target(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION rejoyce_security.task_notification_target(uuid) TO authenticated;
