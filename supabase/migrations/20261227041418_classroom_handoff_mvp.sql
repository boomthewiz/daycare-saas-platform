BEGIN;
-- Operational handoffs are separate receipts. No task, attendance, meal, clinical,
-- or external reporting records are updated by publishing or acknowledging one.
CREATE TABLE rejoyce_security.classroom_handoffs (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL,
 class_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 sender_id uuid NOT NULL,
 recipient_id uuid NOT NULL,
 class_name text NOT NULL, branch_name text NOT NULL, sender_name text NOT NULL, recipient_name text NOT NULL,
 cues text[] NOT NULL CHECK(cardinality(cues) BETWEEN 1 AND 3 AND cues <@ ARRAY['tasks','attendance','meals']::text[] AND array_position(cues,NULL) IS NULL),
 local_date date NOT NULL CHECK(isfinite(local_date)),
 timezone text NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 acknowledged_at timestamptz,
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(class_id,organization_id) REFERENCES rejoyce_security.activity_classes(id,organization_id),
 FOREIGN KEY(branch_id,organization_id) REFERENCES public.organization_locations(id,organization_id),
 CHECK(sender_id<>recipient_id AND (acknowledged_at IS NULL OR acknowledged_at>=published_at))
);
CREATE INDEX classroom_handoff_inbox ON rejoyce_security.classroom_handoffs(organization_id,recipient_id,published_at DESC,id) WHERE acknowledged_at IS NULL;
CREATE INDEX classroom_handoff_history ON rejoyce_security.classroom_handoffs(organization_id,published_at DESC,id);
ALTER TABLE rejoyce_security.classroom_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.classroom_handoffs FROM PUBLIC,anon,authenticated;
COMMENT ON TABLE rejoyce_security.classroom_handoffs IS 'Fixed operational review cues, not source record details or regulatory submission. Only exact-receipt acknowledgment changes published rows; publication and acknowledgement times are server-generated. No child names or free text. Actor IDs and publication labels are retained for receipt history.';

-- Managers have the existing organization-wide class management grant. Other
-- staff must be explicitly on this active class roster, and independent
-- attendance and meal grants are required for their respective review cues.
CREATE FUNCTION rejoyce_security.handoff_class_access(p_org uuid,p_actor uuid,p_class uuid,p_branch uuid,p_cues text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.users u
  JOIN rejoyce_security.activity_classes c ON c.id=p_class AND c.organization_id=u.organization_id AND c.branch_id=p_branch
  JOIN public.organization_locations b ON b.id=p_branch AND b.organization_id=u.organization_id
  LEFT JOIN public.user_permissions p ON p.user_id=u.id AND p.organization_id=u.organization_id
  WHERE u.id=p_actor AND u.organization_id=p_org AND u.status='active'
   AND (u.role='owner' OR (
      c.active AND b.active AND
      ((u.role='admin' AND (coalesce(p.can_manage_clients,false) OR coalesce(p.can_manage_sessions,false))) OR
       (u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff') AND EXISTS(
        SELECT 1 FROM rejoyce_security.activity_class_staff s WHERE s.organization_id=p_org AND s.class_id=p_class AND s.user_id=p_actor)))
      AND (NOT ('attendance'=ANY(p_cues)) OR (coalesce(p.can_view_attendance,false) AND EXISTS(
       SELECT 1 FROM rejoyce_security.attendance_scopes s WHERE s.organization_id=p_org AND s.branch_id=p_branch AND s.user_id=p_actor)))
      AND (NOT ('meals'=ANY(p_cues)) OR EXISTS(
       SELECT 1 FROM rejoyce_security.meal_scopes m WHERE m.organization_id=p_org AND m.branch_id=p_branch AND m.user_id=p_actor AND (m.plan_meals OR m.record_meals OR m.review_meals)))
   ))
 )
$$;
REVOKE ALL ON FUNCTION rejoyce_security.handoff_class_access(uuid,uuid,uuid,uuid,text[]) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION rejoyce_security.handoff_recipient_allowed(p_org uuid,p_actor uuid,p_class uuid,p_branch uuid,p_cues text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT rejoyce_security.handoff_class_access(p_org,p_actor,p_class,p_branch,p_cues) AND EXISTS(
   SELECT 1 FROM rejoyce_security.activity_class_staff a JOIN public.users u ON u.id=a.user_id AND u.organization_id=a.organization_id
    WHERE a.organization_id=p_org AND a.class_id=p_class AND a.user_id=p_actor AND u.status='active'
     AND u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff'))
$$;
REVOKE ALL ON FUNCTION rejoyce_security.handoff_recipient_allowed(uuid,uuid,uuid,uuid,text[]) FROM PUBLIC,anon,authenticated;


CREATE FUNCTION rejoyce_security.classroom_handoff_workspace(p_org uuid,p_user uuid,p_options boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; actor uuid:=auth.uid(); tz text; manager boolean; pending bigint; rows jsonb; choices jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked(); org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR org IS DISTINCT FROM p_org OR actor IS DISTINCT FROM p_user OR p_options IS NULL THEN
  RAISE EXCEPTION 'Handoff account changed' USING ERRCODE='42501';
 END IF;
 manager:=coalesce(public.current_user_role() IN ('owner','admin'),false) AND (public.can_manage_clients() OR public.can_manage_sessions() OR public.is_organization_owner());
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 -- Recheck current scope for every item. An owner may retain the old receipt
 -- after the classroom is moved/inactivated, but all other users fail closed.
 WITH visible AS (
  SELECT h.* FROM rejoyce_security.classroom_handoffs h
  WHERE h.organization_id=org AND (h.sender_id=actor OR (h.recipient_id=actor AND rejoyce_security.handoff_recipient_allowed(org,actor,h.class_id,h.branch_id,h.cues)) OR manager)
   AND (public.is_organization_owner() OR rejoyce_security.handoff_class_access(org,actor,h.class_id,h.branch_id,h.cues))
 )
 SELECT count(*) FILTER(WHERE v.recipient_id=actor AND v.acknowledged_at IS NULL AND rejoyce_security.handoff_recipient_allowed(org,actor,v.class_id,v.branch_id,v.cues)),
   coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.incoming_pending DESC,q.published_at DESC,q.id)
    FROM (SELECT h.id,h.class_id,h.branch_id,h.class_name,h.branch_name,h.sender_name,h.recipient_name,
      h.cues,h.published_at,h.acknowledged_at,h.local_date,h.timezone,
      h.recipient_id=actor AND rejoyce_security.handoff_recipient_allowed(org,actor,h.class_id,h.branch_id,h.cues) incoming,h.sender_id=actor outgoing,
      h.recipient_id=actor AND h.acknowledged_at IS NULL AND rejoyce_security.handoff_recipient_allowed(org,actor,h.class_id,h.branch_id,h.cues) incoming_pending
      FROM visible h
      ORDER BY incoming_pending DESC,h.published_at DESC,h.id LIMIT 100) q),'[]'::jsonb)
 INTO pending,rows FROM visible v;
 IF p_options THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') INTO choices
  FROM (
    SELECT c.id,c.name,b.name branch_name,
      coalesce((SELECT jsonb_agg(to_jsonb(staff) ORDER BY staff.name,staff.id)
       FROM (SELECT u.id,coalesce(nullif(trim(u.full_name),''),'Unnamed staff') name,
        ARRAY(SELECT cue FROM unnest(ARRAY['tasks','attendance','meals']::text[]) AS selected(cue)
         WHERE rejoyce_security.handoff_class_access(org,actor,c.id,c.branch_id,ARRAY[cue])
          AND rejoyce_security.handoff_class_access(org,u.id,c.id,c.branch_id,ARRAY[cue])) cues
        FROM rejoyce_security.activity_class_staff a JOIN public.users u ON u.id=a.user_id AND u.organization_id=org
        WHERE a.organization_id=org AND a.class_id=c.id AND u.id<>actor AND u.status='active'
         AND u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff')
        ORDER BY u.full_name,u.id LIMIT 30) staff WHERE cardinality(staff.cues)>0),'[]'::jsonb) recipients
    FROM rejoyce_security.activity_classes c JOIN public.organization_locations b ON b.id=c.branch_id AND b.organization_id=org
    WHERE c.organization_id=org AND c.active AND b.active AND rejoyce_security.handoff_class_access(org,actor,c.id,c.branch_id,ARRAY['tasks'])
    ORDER BY c.name,c.id LIMIT 100
  ) q WHERE jsonb_array_length(q.recipients)>0;
 END IF;
 RETURN jsonb_build_object('organizationId',org,'userId',actor,'timezone',tz,'canWrite',rejoyce_security.organization_can_write(org),'pending',pending,'rows',rows,'choices',coalesce(choices,'[]'::jsonb));
END;
$$;

CREATE FUNCTION rejoyce_security.publish_classroom_handoff(p_org uuid,p_user uuid,p_id uuid,p_class uuid,p_recipient uuid,p_cues text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; actor uuid:=auth.uid(); c rejoyce_security.activity_classes%rowtype; saved rejoyce_security.classroom_handoffs%rowtype; chosen text[]; tz text; instant timestamptz;
BEGIN
 PERFORM rejoyce_security.require_unlocked(); org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR org IS DISTINCT FROM p_org OR actor IS DISTINCT FROM p_user OR NOT rejoyce_security.organization_can_write(org) THEN
  RAISE EXCEPTION 'Handoff editing access required' USING ERRCODE='42501';
 END IF;
 IF p_id IS NULL OR p_class IS NULL OR p_recipient IS NULL OR p_recipient=actor OR p_cues IS NULL OR cardinality(p_cues) NOT BETWEEN 1 AND 3 OR array_position(p_cues,NULL) IS NOT NULL OR NOT (p_cues <@ ARRAY['tasks','attendance','meals']::text[]) THEN
  RAISE EXCEPTION 'Select a classroom, different staff recipient and review cue' USING ERRCODE='22023';
 END IF;
 SELECT array_agg(DISTINCT cue ORDER BY cue) INTO chosen FROM unnest(p_cues) cue;
 -- Same lock ordering as class roster/attendance/meal mutations.
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM rejoyce_security.require_unlocked();
 IF public.current_organization_id() IS DISTINCT FROM org OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Handoff authority changed' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.users WHERE organization_id=org AND id IN (actor,p_recipient) ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.user_permissions WHERE organization_id=org AND user_id IN (actor,p_recipient) ORDER BY user_id FOR SHARE;
 SELECT * INTO c FROM rejoyce_security.activity_classes WHERE id=p_class AND organization_id=org AND active FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_locations b WHERE b.id=c.branch_id AND b.organization_id=org AND b.active)
  OR NOT rejoyce_security.handoff_class_access(org,actor,c.id,c.branch_id,chosen)
  OR NOT rejoyce_security.handoff_class_access(org,p_recipient,c.id,c.branch_id,chosen)
  OR NOT EXISTS(SELECT 1 FROM rejoyce_security.activity_class_staff r WHERE r.organization_id=org AND r.class_id=c.id AND r.user_id=p_recipient)
  OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_recipient AND u.organization_id=org AND u.status='active' AND u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff')) THEN
  RAISE EXCEPTION 'Classroom or recipient unavailable for selected cues' USING ERRCODE='42501';
 END IF;
 SELECT * INTO saved FROM rejoyce_security.classroom_handoffs WHERE organization_id=org AND id=p_id;
 IF FOUND THEN
  IF saved.sender_id IS DISTINCT FROM actor OR saved.recipient_id IS DISTINCT FROM p_recipient OR saved.class_id IS DISTINCT FROM c.id OR saved.branch_id IS DISTINCT FROM c.branch_id OR saved.cues IS DISTINCT FROM chosen THEN
    RAISE EXCEPTION 'Handoff operation changed; refresh before retrying' USING ERRCODE='40001';
  END IF;
 ELSE
  SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
  IF tz IS NULL THEN RAISE EXCEPTION 'Configure the reporting timezone before sending handoffs' USING ERRCODE='22023'; END IF;
  instant:=clock_timestamp();
  INSERT INTO rejoyce_security.classroom_handoffs(organization_id,id,class_id,branch_id,sender_id,recipient_id,class_name,branch_name,sender_name,recipient_name,cues,local_date,timezone,published_at)
   VALUES(org,p_id,c.id,c.branch_id,actor,p_recipient,c.name,
      (SELECT name FROM public.organization_locations WHERE id=c.branch_id AND organization_id=org),
      (SELECT coalesce(nullif(trim(full_name),''),'Unnamed staff') FROM public.users WHERE id=actor AND organization_id=org),
      (SELECT coalesce(nullif(trim(full_name),''),'Unnamed staff') FROM public.users WHERE id=p_recipient AND organization_id=org),
      chosen,(instant AT TIME ZONE tz)::date,tz,instant) RETURNING * INTO saved;
 END IF;
 RETURN jsonb_build_object('id',saved.id,'published_at',saved.published_at);
END;
$$;

CREATE FUNCTION rejoyce_security.acknowledge_classroom_handoff(p_org uuid,p_user uuid,p_id uuid,p_published_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; actor uuid:=auth.uid(); saved rejoyce_security.classroom_handoffs%rowtype;
BEGIN
 PERFORM rejoyce_security.require_unlocked(); org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR org IS DISTINCT FROM p_org OR actor IS DISTINCT FROM p_user OR NOT rejoyce_security.organization_can_write(org) THEN
  RAISE EXCEPTION 'Handoff editing access required' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM rejoyce_security.require_unlocked();
 IF public.current_organization_id() IS DISTINCT FROM org OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Handoff authority changed' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.users WHERE organization_id=org AND id=actor FOR SHARE;
 PERFORM 1 FROM public.user_permissions WHERE organization_id=org AND user_id=actor FOR SHARE;
 SELECT * INTO saved FROM rejoyce_security.classroom_handoffs WHERE organization_id=org AND id=p_id AND recipient_id=actor FOR UPDATE;
 IF NOT FOUND OR NOT rejoyce_security.handoff_recipient_allowed(org,actor,saved.class_id,saved.branch_id,saved.cues) THEN
  RAISE EXCEPTION 'Handoff unavailable' USING ERRCODE='42501';
 END IF;
 IF p_published_at IS DISTINCT FROM saved.published_at THEN RAISE EXCEPTION 'Handoff receipt changed; reopen before acknowledging' USING ERRCODE='40001'; END IF;
 IF saved.acknowledged_at IS NULL THEN
  UPDATE rejoyce_security.classroom_handoffs SET acknowledged_at=greatest(clock_timestamp(),published_at) WHERE organization_id=org AND id=p_id RETURNING * INTO saved;
 END IF;
 RETURN jsonb_build_object('id',saved.id,'published_at',saved.published_at,'acknowledged_at',saved.acknowledged_at);
END;
$$;

CREATE FUNCTION public.classroom_handoff_workspace(p_org uuid,p_user uuid,p_options boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT rejoyce_security.classroom_handoff_workspace(p_org,p_user,p_options) $$;
CREATE FUNCTION public.publish_classroom_handoff(p_org uuid,p_user uuid,p_id uuid,p_class uuid,p_recipient uuid,p_cues text[])
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT rejoyce_security.publish_classroom_handoff(p_org,p_user,p_id,p_class,p_recipient,p_cues) $$;
CREATE FUNCTION public.acknowledge_classroom_handoff(p_org uuid,p_user uuid,p_id uuid,p_published_at timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT rejoyce_security.acknowledge_classroom_handoff(p_org,p_user,p_id,p_published_at) $$;
REVOKE ALL ON FUNCTION rejoyce_security.classroom_handoff_workspace(uuid,uuid,boolean),public.classroom_handoff_workspace(uuid,uuid,boolean),
 rejoyce_security.publish_classroom_handoff(uuid,uuid,uuid,uuid,uuid,text[]),public.publish_classroom_handoff(uuid,uuid,uuid,uuid,uuid,text[]),
 rejoyce_security.acknowledge_classroom_handoff(uuid,uuid,uuid,timestamptz),public.acknowledge_classroom_handoff(uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rejoyce_security.classroom_handoff_workspace(uuid,uuid,boolean),public.classroom_handoff_workspace(uuid,uuid,boolean),
 rejoyce_security.publish_classroom_handoff(uuid,uuid,uuid,uuid,uuid,text[]),public.publish_classroom_handoff(uuid,uuid,uuid,uuid,uuid,text[]),
 rejoyce_security.acknowledge_classroom_handoff(uuid,uuid,uuid,timestamptz),public.acknowledge_classroom_handoff(uuid,uuid,uuid,timestamptz) TO authenticated;

-- Preserve both deployed capability contracts: read-only preflight verified
-- the identical public wrapper in customer and demo schemas. The underlying
-- private implementation (including hosted additions) is not replaced.
DO $cap$
DECLARE existing text;
BEGIN
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('public.effective_capabilities()');
 IF btrim(replace(existing,E'\r\n',E'\n'),E' \n\r\t') IS DISTINCT FROM btrim($expected$
  SELECT rejoyce_security.effective_capabilities() || jsonb_build_object(
    'meals',rejoyce_security.meals_available(),
    'adminDailySummary',coalesce(public.current_user_role() IN ('owner','admin'),false))
$expected$,E' \n\r\t') THEN RAISE EXCEPTION 'Capability wrapper differs; reconcile before applying handoffs'; END IF;
END;
$cap$;
CREATE OR REPLACE FUNCTION public.effective_capabilities() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT rejoyce_security.effective_capabilities() || jsonb_build_object(
    'meals',rejoyce_security.meals_available(),
    'adminDailySummary',coalesce(public.current_user_role() IN ('owner','admin'),false),
    'handoffs',true)
$$;

-- Existing isolated demo retention is explicit-allowlist based. Extend only
-- the known exact marker if that function is installed; never run its cleanup.
DO $demo$
DECLARE definition text; source text; marker text:=$marker$    'rejoyce_security.admin_daily_checklist'::regclass,$marker$;
BEGIN
 IF to_regprocedure('rejoyce_security.cleanup_demo_guest_workspace(uuid)') IS NOT NULL THEN
  SELECT pg_get_functiondef(oid),prosrc INTO definition,source FROM pg_proc WHERE oid=to_regprocedure('rejoyce_security.cleanup_demo_guest_workspace(uuid)');
  IF md5(replace(source,E'\r\n',E'\n')) IS DISTINCT FROM 'b4ddae36ac8df7784de254ec0bbe198b' THEN RAISE EXCEPTION 'Demo cleanup fingerprint differs; reconcile before applying handoffs'; END IF;
  IF (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 OR definition LIKE '%''rejoyce_security.classroom_handoffs''::regclass%' THEN
   RAISE EXCEPTION 'Unknown demo cleanup definition; reconcile handoff retention before applying';
  END IF;
  EXECUTE replace(definition,marker,marker||E'\n    ''rejoyce_security.classroom_handoffs''::regclass,');
 END IF;
END;
$demo$;
NOTIFY pgrst,'reload schema';
COMMIT;
