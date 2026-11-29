CREATE TABLE rejoyce_security.admin_daily_checklist (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  shown_at timestamptz,
  attendance_reviewed_at timestamptz,
  PRIMARY KEY (organization_id, user_id, local_date)
);

ALTER TABLE rejoyce_security.admin_daily_checklist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE rejoyce_security.admin_daily_checklist FROM PUBLIC, anon, authenticated;

CREATE FUNCTION rejoyce_security.admin_daily_checklist(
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
  task_counts jsonb;
  reviewed_at timestamptz;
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
  IF NOT attendance AND NOT manage_tasks THEN RETURN NULL; END IF;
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
  ELSIF p_action='claim' THEN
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
  RETURN jsonb_build_object('date',today,'timezone',tz,'claimed',claimed,
    'validForMs',(extract(epoch FROM (((today+1)::timestamp AT TIME ZONE tz)-instant))*1000)::bigint,
    'attendance',CASE WHEN attendance THEN jsonb_build_object('reviewedAt',reviewed_at) END,'tasks',task_counts);
END;
$$;

CREATE FUNCTION public.admin_daily_checklist(
  p_organization uuid, p_user uuid, p_action text, p_date date DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.admin_daily_checklist(p_organization,p_user,p_action,p_date)
$$;

REVOKE ALL ON FUNCTION rejoyce_security.admin_daily_checklist(uuid,uuid,text,date),
  public.admin_daily_checklist(uuid,uuid,text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rejoyce_security.admin_daily_checklist(uuid,uuid,text,date),
  public.admin_daily_checklist(uuid,uuid,text,date) TO authenticated;
