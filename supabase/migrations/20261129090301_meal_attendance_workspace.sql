CREATE TABLE rejoyce_security.daily_summary_preferences (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  enabled boolean NOT NULL,
  PRIMARY KEY (organization_id,user_id),
  FOREIGN KEY (user_id,organization_id) REFERENCES public.users(id,organization_id) ON DELETE CASCADE
);

CREATE TABLE rejoyce_security.meal_service_details (
  meal_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  slot text NOT NULL CHECK (slot IN ('breakfast','am_snack','lunch','pm_snack','supper','evening_snack','other')),
  program_staff_meals integer CHECK (program_staff_meals BETWEEN 0 AND 10000),
  non_program_meals integer CHECK (non_program_meals BETWEEN 0 AND 10000),
  FOREIGN KEY (meal_id,organization_id) REFERENCES rejoyce_security.meal_records(id,organization_id)
);

CREATE INDEX meal_plans_site_reporting_day
  ON rejoyce_security.meal_plans(organization_id,branch_id,day);

ALTER TABLE rejoyce_security.daily_summary_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE rejoyce_security.meal_service_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.daily_summary_preferences,rejoyce_security.meal_service_details FROM PUBLIC,anon,authenticated;

CREATE FUNCTION rejoyce_security.require_recorded_meal_roster() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.reviewed_at IS NOT NULL AND NEW.version IS DISTINCT FROM OLD.version AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.roster) child
    WHERE NOT EXISTS (
      SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.meal_id=NEW.id
        AND p.organization_id=NEW.organization_id AND p.child_id=(child->>'id')::uuid
    )
  ) THEN
    RAISE EXCEPTION 'Record an outcome for every child on the serving roster before review' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.require_recorded_meal_roster() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER require_recorded_meal_roster BEFORE UPDATE ON rejoyce_security.meal_records
FOR EACH ROW EXECUTE FUNCTION rejoyce_security.require_recorded_meal_roster();

-- A class can move branches. Its old meal records stay with the serving site.
DO $scope$
DECLARE
  signature regprocedure;
  before_text text;
  after_text text;
  definition text;
BEGIN
  FOR signature,before_text,after_text IN VALUES
    ('rejoyce_security.meal_workspace(uuid,date,integer)'::regprocedure,
      'm.class_id=g.id AND m.day=p_day',
      'm.class_id=g.id AND m.branch_id=g.branch_id AND m.day=p_day'),
    ('rejoyce_security.meal_record(uuid)'::regprocedure,
      'r.id IS NULL OR NOT(record OR review)',
      'r.id IS NULL OR m.branch_id IS DISTINCT FROM g.branch_id OR NOT(record OR review)'),
    ('rejoyce_security.meal_command(text,uuid,integer,text,jsonb,uuid)'::regprocedure,
      'g.id IS NULL OR NOT rejoyce_security.meal_allowed(g.branch_id,permission)',
      'g.id IS NULL OR (m.id IS NOT NULL AND m.branch_id IS DISTINCT FROM g.branch_id) OR NOT rejoyce_security.meal_allowed(g.branch_id,permission)')
  LOOP
    definition := pg_get_functiondef(signature);
    IF strpos(definition,before_text)=0 THEN
      RAISE EXCEPTION 'Unexpected meal scope definition for %',signature;
    END IF;
    EXECUTE replace(definition,before_text,after_text);
  END LOOP;
END $scope$;

CREATE FUNCTION rejoyce_security.meals_available() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT rejoyce_security.session_is_unlocked() AND (rejoyce_security.meal_owner() OR EXISTS (
    SELECT 1 FROM public.organization_locations b WHERE b.organization_id=public.current_organization_id()
      AND rejoyce_security.meal_allowed(b.id,'read')
  ))
$$;

CREATE OR REPLACE FUNCTION public.effective_capabilities() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.effective_capabilities() || jsonb_build_object(
    'meals',rejoyce_security.meals_available(),
    'adminDailySummary',coalesce(public.current_user_role() IN ('owner','admin'),false))
$$;

CREATE FUNCTION rejoyce_security.daily_summary_preference(p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := public.current_organization_id();
BEGIN
  PERFORM rejoyce_security.require_unlocked();
  IF org IS NULL OR auth.uid() IS NULL OR coalesce(public.current_user_role(),'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501';
  END IF;
  IF p_enabled IS NOT NULL THEN
    INSERT INTO rejoyce_security.daily_summary_preferences VALUES(org,auth.uid(),p_enabled)
    ON CONFLICT (organization_id,user_id) DO UPDATE SET enabled=EXCLUDED.enabled;
  END IF;
  RETURN coalesce((SELECT enabled FROM rejoyce_security.daily_summary_preferences
    WHERE organization_id=org AND user_id=auth.uid()),true);
END $$;

CREATE FUNCTION public.daily_summary_preference(p_enabled boolean DEFAULT NULL) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.daily_summary_preference(p_enabled)
$$;

CREATE OR REPLACE FUNCTION rejoyce_security.admin_daily_checklist(
  p_organization uuid, p_user uuid, p_action text, p_date date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  org uuid;
  actor uuid := auth.uid();
  tz text;
  today date;
  instant timestamptz := statement_timestamp();
  attendance boolean;
  manage_tasks boolean;
  manage_meals boolean;
  task_counts jsonb;
  reviewed_at timestamptz;
  meal_counts jsonb;
  claimed boolean := false;
BEGIN
  PERFORM rejoyce_security.require_unlocked();
  org := public.current_organization_id();
  IF actor IS NULL OR org IS NULL OR org IS DISTINCT FROM p_organization OR actor IS DISTINCT FROM p_user THEN
    RAISE EXCEPTION 'Checklist account changed' USING ERRCODE='42501';
  END IF;
  IF public.current_user_role() IS NULL OR public.current_user_role() NOT IN ('owner', 'admin') THEN
    RETURN NULL;
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('read', 'claim', 'acknowledge_attendance') THEN
    RAISE EXCEPTION 'Invalid checklist action' USING ERRCODE='22023';
  END IF;

  SELECT settings.timezone INTO tz FROM rejoyce_security.reporting_settings settings WHERE settings.organization_id=org;
  attendance := EXISTS (
    SELECT 1 FROM public.organization_locations location
    WHERE location.organization_id=org AND rejoyce_security.attendance_branch_allowed(location.id)
  );
  manage_tasks := public.can_manage_clients() OR public.can_manage_sessions();
  manage_meals := EXISTS (SELECT 1 FROM public.organization_locations b WHERE b.organization_id=org
    AND (rejoyce_security.meal_allowed(b.id,'record') OR rejoyce_security.meal_allowed(b.id,'review')));
  IF NOT attendance AND NOT manage_tasks AND NOT manage_meals THEN RETURN NULL; END IF;
  IF tz IS NULL THEN
    RETURN jsonb_build_object('date', NULL, 'timezone', NULL, 'claimed', false, 'validForMs', NULL, 'attendance', NULL, 'tasks', NULL);
  END IF;
  today := (instant AT TIME ZONE tz)::date;

  IF p_action='acknowledge_attendance' THEN
    IF NOT attendance THEN RAISE EXCEPTION 'Attendance access required' USING ERRCODE='42501'; END IF;
    IF p_date IS DISTINCT FROM today THEN
      RAISE EXCEPTION 'Checklist date changed' USING ERRCODE='22023';
    END IF;
    INSERT INTO rejoyce_security.admin_daily_checklist AS daily (organization_id,user_id,local_date,attendance_reviewed_at)
    VALUES (org,actor,today,instant)
    ON CONFLICT (organization_id,user_id,local_date) DO UPDATE
      SET attendance_reviewed_at=coalesce(daily.attendance_reviewed_at,EXCLUDED.attendance_reviewed_at);
  ELSIF p_action='claim' AND coalesce((SELECT enabled FROM rejoyce_security.daily_summary_preferences WHERE organization_id=org AND user_id=actor),true) THEN
    INSERT INTO rejoyce_security.admin_daily_checklist AS daily (organization_id,user_id,local_date,shown_at)
    VALUES (org,actor,today,instant)
    ON CONFLICT (organization_id,user_id,local_date) DO UPDATE SET shown_at=EXCLUDED.shown_at
      WHERE daily.shown_at IS NULL;
    claimed := FOUND;
  END IF;

  IF attendance THEN
    SELECT daily.attendance_reviewed_at INTO reviewed_at FROM rejoyce_security.admin_daily_checklist daily
    WHERE daily.organization_id=org AND daily.user_id=actor AND daily.local_date=today;
  END IF;
  IF manage_tasks THEN
    -- Production recurrence uses generated_date. Older schemas lack batch_id entirely.
    SELECT jsonb_build_object('total',count(*),'pending',count(*) FILTER (WHERE t.completed IS NOT TRUE))
    INTO task_counts
    FROM public.tasks t
    WHERE t.organization_id=org AND (
      CASE WHEN to_jsonb(t)->>'batch_id' IS NOT NULL THEN t.generated_date=today
      ELSE (t.due_at >= (today::timestamp AT TIME ZONE tz) AND t.due_at < ((today+1)::timestamp AT TIME ZONE tz))
        OR (t.due_at IS NULL AND t.generated_date=today) END
    );
  END IF;
  IF manage_meals THEN
    SELECT jsonb_build_object('planned',count(*),'served',count(r.id),
      'childServings',coalesce(sum((SELECT count(*) FROM rejoyce_security.meal_participation p
        WHERE p.meal_id=r.id AND p.outcome='participated')),0),
      'needsAttention',count(*) FILTER (WHERE r.id IS NULL OR r.review_token IS NULL OR
        (d.meal_id IS NOT NULL AND (d.program_staff_meals IS NULL OR d.non_program_meals IS NULL)) OR
        r.review_token IS DISTINCT FROM rejoyce_security.meal_review_token(r.id) OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(r.roster) child
          WHERE NOT EXISTS (SELECT 1 FROM rejoyce_security.meal_participation p
            WHERE p.meal_id=r.id AND p.child_id=(child->>'id')::uuid)
        ) OR EXISTS (
          SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.meal_id=r.id AND p.outcome='unable_to_confirm'
        ))) INTO meal_counts
    FROM rejoyce_security.meal_plans m
    LEFT JOIN rejoyce_security.meal_records r ON r.plan_id=m.id AND r.organization_id=org
    LEFT JOIN rejoyce_security.meal_service_details d ON d.meal_id=r.id AND d.organization_id=org
    WHERE m.organization_id=org AND m.day=today AND (m.cancelled_at IS NULL OR r.id IS NOT NULL)
      AND (rejoyce_security.meal_allowed(m.branch_id,'record') OR rejoyce_security.meal_allowed(m.branch_id,'review'));
  END IF;
  RETURN jsonb_build_object('date',today,'timezone',tz,'claimed',claimed,
    'validForMs',(extract(epoch FROM (((today+1)::timestamp AT TIME ZONE tz)-instant))*1000)::bigint,
    'attendance',CASE WHEN attendance THEN jsonb_build_object('reviewedAt',reviewed_at) END,'tasks',task_counts,'meals',meal_counts);
END;
$$;


CREATE FUNCTION rejoyce_security.start_meal_service(
  p_class uuid,p_day date,p_slot text,p_served timestamptz,p_food text,p_class_version integer,p_roster jsonb,
  p_operation uuid,p_plan uuid DEFAULT NULL,p_plan_version integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := public.current_organization_id(); actor uuid := auth.uid();
  g rejoyce_security.activity_classes%rowtype; m rejoyce_security.meal_plans%rowtype;
  prior rejoyce_security.meal_operations%rowtype; payload jsonb; receipt jsonb;
  internal_operation uuid := gen_random_uuid(); tz text; kind text; actual_kind text;
BEGIN
  PERFORM rejoyce_security.require_unlocked();
  IF org IS NULL OR actor IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN
    RAISE EXCEPTION 'Meal editing access required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  PERFORM rejoyce_security.require_unlocked();
  SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=p_class AND organization_id=org FOR SHARE;
  IF public.current_organization_id() IS DISTINCT FROM org OR NOT rejoyce_security.organization_can_write(org)
    OR g.id IS NULL OR NOT g.active OR NOT rejoyce_security.meal_allowed(g.branch_id,'record') THEN
    RAISE EXCEPTION 'Scoped meal recording required' USING ERRCODE='42501';
  END IF;
  IF p_operation IS NULL OR p_day IS NULL OR NOT isfinite(p_day) OR p_served IS NULL OR NOT isfinite(p_served)
    OR p_slot IS NULL OR p_slot NOT IN ('breakfast','am_snack','lunch','pm_snack','supper','evening_snack','other')
    OR p_food IS NULL OR length(btrim(p_food)) NOT BETWEEN 1 AND 2000 OR p_class_version IS NULL
    OR jsonb_typeof(p_roster) IS DISTINCT FROM 'array' OR octet_length(p_roster::text)>28000 THEN
    RAISE EXCEPTION 'Complete the meal details and confirm the roster' USING ERRCODE='22023';
  END IF;
  payload := jsonb_build_array('start_service',p_class,p_day,p_slot,p_served,p_food,p_class_version,p_roster,p_plan,p_plan_version);
  SELECT * INTO prior FROM rejoyce_security.meal_operations
    WHERE organization_id=org AND actor_id=actor AND operation=p_operation;
  IF FOUND THEN
    IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Meal operation changed' USING ERRCODE='40001'; END IF;
    RETURN prior.receipt;
  END IF;
  kind := CASE WHEN p_slot IN ('am_snack','pm_snack','evening_snack') THEN 'snack' WHEN p_slot='supper' THEN 'dinner' ELSE p_slot END;
  IF p_plan IS NOT NULL THEN
    SELECT * INTO m FROM rejoyce_security.meal_plans
      WHERE id=p_plan AND organization_id=org AND class_id=p_class AND branch_id=g.branch_id AND day=p_day;
    SELECT v.kind INTO actual_kind FROM rejoyce_security.meal_plan_revisions v WHERE v.plan_id=m.id AND v.revision=m.revision;
    IF m.id IS NULL OR m.version IS DISTINCT FROM p_plan_version OR actual_kind IS DISTINCT FROM kind OR m.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Meal plan changed or does not match the service slot' USING ERRCODE='40001';
    END IF;
    tz := m.timezone;
  ELSE
    SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
  END IF;
  IF tz IS NULL OR (p_served AT TIME ZONE tz)::date IS DISTINCT FROM p_day
    OR p_served>statement_timestamp()+interval '5 minutes' THEN
    RAISE EXCEPTION 'Enter the actual serving time on the selected meal date' USING ERRCODE='22023';
  END IF;
  IF p_slot<>'other' AND EXISTS (
    SELECT 1 FROM rejoyce_security.meal_service_details d JOIN rejoyce_security.meal_records r ON r.id=d.meal_id AND r.organization_id=org
    JOIN rejoyce_security.meal_plans plan ON plan.id=r.plan_id AND plan.organization_id=org
    WHERE d.organization_id=org AND plan.class_id=p_class AND plan.branch_id=g.branch_id AND plan.day=p_day AND d.slot=p_slot
  ) THEN
    RAISE EXCEPTION 'This meal slot is already recorded for the class. Open the existing service.' USING ERRCODE='40001';
  END IF;
  IF m.id IS NULL THEN
    INSERT INTO rejoyce_security.meal_plans(id,organization_id,class_id,branch_id,day,timezone,revision,version)
      VALUES(gen_random_uuid(),org,g.id,g.branch_id,p_day,tz,1,1) RETURNING * INTO m;
    INSERT INTO rejoyce_security.meal_plan_revisions(plan_id,organization_id,revision,title,kind,menu,timezone,saved_by)
      VALUES(m.id,org,1,CASE p_slot WHEN 'am_snack' THEN 'Morning snack' WHEN 'pm_snack' THEN 'Afternoon snack'
        WHEN 'evening_snack' THEN 'Evening snack' ELSE initcap(p_slot) END,kind,btrim(p_food),tz,actor);
    INSERT INTO rejoyce_security.meal_history(organization_id,record_type,record_id,version,action,actor_id,snapshot)
      VALUES(org,'plan',m.id,1,'create',actor,to_jsonb(m));
  END IF;
  receipt := rejoyce_security.meal_command('record',NULL,m.version,'open',jsonb_build_object(
    'planId',m.id,'classVersion',p_class_version,'roster',p_roster,'servedAt',p_served,'offeredFood',p_food),internal_operation);
  INSERT INTO rejoyce_security.meal_service_details(meal_id,organization_id,slot)
    VALUES((receipt->>'id')::uuid,org,p_slot);
  INSERT INTO rejoyce_security.meal_operations VALUES(org,actor,p_operation,payload,receipt);
  RETURN receipt;
END $$;

CREATE FUNCTION public.start_meal_service(
  p_class uuid,p_day date,p_slot text,p_served timestamptz,p_food text,p_class_version integer,p_roster jsonb,
  p_operation uuid,p_plan uuid DEFAULT NULL,p_plan_version integer DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.start_meal_service(p_class,p_day,p_slot,p_served,p_food,p_class_version,p_roster,p_operation,p_plan,p_plan_version)
$$;

CREATE FUNCTION rejoyce_security.set_meal_service_counts(p_meal uuid,p_version integer,p_staff integer,p_non_program integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := public.current_organization_id(); r rejoyce_security.meal_records%rowtype; branch uuid; details jsonb;
BEGIN
  PERFORM rejoyce_security.require_unlocked();
  IF org IS NULL OR auth.uid() IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN
    RAISE EXCEPTION 'Meal editing access required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  PERFORM rejoyce_security.require_unlocked();
  SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=p_meal AND organization_id=org FOR UPDATE;
  SELECT branch_id INTO branch FROM rejoyce_security.meal_plans WHERE id=r.plan_id AND organization_id=org;
  IF public.current_organization_id() IS DISTINCT FROM org OR NOT rejoyce_security.organization_can_write(org)
    OR branch IS NULL OR NOT rejoyce_security.meal_allowed(branch,'record') THEN
    RAISE EXCEPTION 'Scoped meal recording required' USING ERRCODE='42501';
  END IF;
  IF r.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Meal details changed; reload the record' USING ERRCODE='40001'; END IF;
  UPDATE rejoyce_security.meal_service_details d SET program_staff_meals=p_staff,non_program_meals=p_non_program
    WHERE d.meal_id=p_meal AND d.organization_id=org RETURNING to_jsonb(d) INTO details;
  IF details IS NULL THEN RAISE EXCEPTION 'No serving details available' USING ERRCODE='22023'; END IF;
  UPDATE rejoyce_security.meal_records SET version=version+1,reviewed_at=NULL,reviewed_by=NULL,review_token=NULL,review_note=NULL
    WHERE id=p_meal AND organization_id=org RETURNING * INTO r;
  INSERT INTO rejoyce_security.meal_history(organization_id,record_type,record_id,version,action,actor_id,snapshot)
    VALUES(org,'record',p_meal,r.version,'edit_counts',auth.uid(),to_jsonb(r)||jsonb_build_object('serviceDetails',details));
  RETURN details;
END $$;

CREATE FUNCTION public.set_meal_service_counts(p_meal uuid,p_version integer,p_staff integer,p_non_program integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.set_meal_service_counts(p_meal,p_version,p_staff,p_non_program)
$$;

CREATE FUNCTION rejoyce_security.read_meal_service_details(p_meal uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT to_jsonb(d) FROM rejoyce_security.meal_service_details d
 JOIN rejoyce_security.meal_records r ON r.id=d.meal_id AND r.organization_id=d.organization_id
 JOIN rejoyce_security.meal_plans m ON m.id=r.plan_id AND m.organization_id=r.organization_id
 WHERE d.meal_id=p_meal AND d.organization_id=public.current_organization_id()
   AND rejoyce_security.session_is_unlocked()
   AND (rejoyce_security.meal_allowed(m.branch_id,'record') OR rejoyce_security.meal_allowed(m.branch_id,'review'))
$$;

CREATE OR REPLACE FUNCTION public.meal_record(p_meal uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.meal_record(p_meal) || jsonb_build_object('serviceDetails',rejoyce_security.read_meal_service_details(p_meal))
$$;

CREATE FUNCTION rejoyce_security.meal_review_branches() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(b.id ORDER BY b.id),'[]'::jsonb) FROM public.organization_locations b
  WHERE b.organization_id=public.current_organization_id() AND rejoyce_security.session_is_unlocked()
    AND rejoyce_security.meal_allowed(b.id,'review')
$$;

CREATE OR REPLACE FUNCTION public.meal_context() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.meal_context() || jsonb_build_object('canReviewBranches',rejoyce_security.meal_review_branches())
$$;
CREATE FUNCTION rejoyce_security.texas_meal_export(p_branch uuid,p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := public.current_organization_id(); attendance_access boolean; rows jsonb;
BEGIN
  PERFORM rejoyce_security.require_unlocked();
  IF org IS NULL OR auth.uid() IS NULL OR NOT rejoyce_security.meal_allowed(p_branch,'review') THEN
    RAISE EXCEPTION 'Meal review access is required for this site' USING ERRCODE='42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<p_from OR p_to-p_from>30 THEN
    RAISE EXCEPTION 'Choose a reporting range of up to 31 days' USING ERRCODE='22023';
  END IF;
  attendance_access := rejoyce_security.attendance_branch_allowed(p_branch);
  WITH services AS (
    SELECT r.id,r.roster,r.served_at,r.offered_food,r.review_token,r.recorded_at,r.reviewed_at,m.day,m.timezone,m.class_id,
      coalesce(d.slot,CASE WHEN v.kind='dinner' THEN 'supper' ELSE v.kind END) slot,
      d.program_staff_meals,d.non_program_meals
    FROM rejoyce_security.meal_plans m
    JOIN rejoyce_security.meal_records r ON r.plan_id=m.id AND r.organization_id=org
    JOIN rejoyce_security.meal_plan_revisions v ON v.plan_id=m.id AND v.revision=r.plan_revision AND v.organization_id=org
    LEFT JOIN rejoyce_security.meal_service_details d ON d.meal_id=r.id AND d.organization_id=org
    WHERE m.organization_id=org AND m.branch_id=p_branch AND m.day BETWEEN p_from AND p_to
  ), export_rows AS (
    SELECT s.day, s.timezone, (s.served_at AT TIME ZONE s.timezone)::timestamp AS served_local, s.recorded_at AS service_recorded_at,
      s.id AS service_id,b.name AS site,o.name AS organization,g.name AS class,s.slot,s.offered_food,
      participant.id AS participant_id,coalesce(part.child_name,participant.name) child_name,
      CASE WHEN c.date_of_birth<=s.day THEN extract(year FROM age(s.day,c.date_of_birth))::integer END age_years,
      CASE WHEN c.date_of_birth<=s.day THEN
        (12*extract(year FROM age(s.day,c.date_of_birth))+extract(month FROM age(s.day,c.date_of_birth)))::integer END age_months,
      CASE WHEN attendance_access AND participant.id IS NOT NULL AND EXISTS (
        SELECT 1 FROM rejoyce_security.attendance_visits a
        WHERE a.organization_id=org AND a.branch_id=p_branch AND a.child_id=participant.id AND NOT a.voided
          AND a.check_in < ((s.day+1)::timestamp AT TIME ZONE s.timezone)
          AND (a.check_out IS NULL OR a.check_out>(s.day::timestamp AT TIME ZONE s.timezone))
      ) THEN 'recorded_present' WHEN attendance_access AND participant.id IS NOT NULL THEN 'no_visit_recorded' END daily_attendance,
      CASE WHEN participant.id IS NOT NULL THEN coalesce(part.outcome,'unrecorded') END outcome,
      part.recorded_at AS participation_recorded_at, part.recorded_by AS participation_recorded_by,
      s.program_staff_meals,s.non_program_meals,s.reviewed_at,
      s.review_token IS NOT NULL AND s.review_token=rejoyce_security.meal_review_token(s.id) AS review_current
    FROM services s
    JOIN public.organizations o ON o.id=org
    JOIN public.organization_locations b ON b.id=p_branch AND b.organization_id=org
    JOIN rejoyce_security.activity_classes g ON g.id=s.class_id AND g.organization_id=org
    LEFT JOIN LATERAL (
      SELECT (child->>'id')::uuid id,child->>'name' name FROM jsonb_array_elements(s.roster) child
      UNION ALL
      SELECT p.child_id,p.child_name FROM rejoyce_security.meal_participation p
      WHERE p.meal_id=s.id AND p.organization_id=org AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(s.roster) child WHERE (child->>'id')::uuid=p.child_id)
    ) participant ON true
    LEFT JOIN public.clients c ON c.id=participant.id AND c.organization_id=org
    LEFT JOIN rejoyce_security.meal_participation part ON part.meal_id=s.id AND part.organization_id=org AND part.child_id=participant.id
    ORDER BY s.day,s.served_at,s.id,participant.name,participant.id
    LIMIT 20001
  )
  SELECT coalesce(jsonb_agg(to_jsonb(export_rows) ORDER BY day,served_local,service_id,child_name),'[]') INTO rows FROM export_rows;
  IF jsonb_array_length(rows)>20000 THEN RAISE EXCEPTION 'Choose a shorter range for the export' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'rows',rows);
END $$;

CREATE FUNCTION public.texas_meal_export(p_branch uuid,p_from date,p_to date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.texas_meal_export(p_branch,p_from,p_to)
$$;

DO $grants$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','rejoyce_security') AND p.proname IN (
      'meals_available','daily_summary_preference','start_meal_service','set_meal_service_counts','read_meal_service_details','meal_review_branches','texas_meal_export')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);
  END LOOP;
END $grants$;
