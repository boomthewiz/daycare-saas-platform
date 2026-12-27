BEGIN;
-- The source snapshot belongs to the existing receipt, so existing explicit demo
-- retention removes it together with that receipt. No source facts are changed.
ALTER TABLE rejoyce_security.classroom_handoffs ADD COLUMN source_snapshot jsonb
 CHECK(source_snapshot IS NULL OR (jsonb_typeof(source_snapshot)='object'
 AND jsonb_typeof(source_snapshot->'items')='array'
 AND jsonb_array_length(source_snapshot->'items')<=40
 AND octet_length(source_snapshot::text)<=32000));
CREATE FUNCTION rejoyce_security.keep_handoff_source_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.source_snapshot IS NOT NULL AND OLD.source_snapshot IS DISTINCT FROM NEW.source_snapshot THEN
  RAISE EXCEPTION 'Published source snapshot cannot be changed' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_handoff_source_snapshot BEFORE UPDATE OF source_snapshot ON rejoyce_security.classroom_handoffs
 FOR EACH ROW EXECUTE FUNCTION rejoyce_security.keep_handoff_source_snapshot();
REVOKE ALL ON FUNCTION rejoyce_security.keep_handoff_source_snapshot() FROM PUBLIC,anon,authenticated;

-- Production has an explicit current-class FK and versioned accountability;
-- the legacy demo has a DIFFERENT classroom table. Never equate those IDs.
CREATE FUNCTION rejoyce_security.handoff_class_task_sources_available() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT to_regclass('rejoyce_security.task_controls') IS NOT NULL
 AND to_regprocedure('rejoyce_security.task_staff_eligible(uuid,uuid)') IS NOT NULL
 AND to_regprocedure('rejoyce_security.task_notification_target(uuid)') IS NOT NULL
 AND EXISTS(
  SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.contype='f'
   AND c.conrelid='public.tasks'::regclass AND c.confrelid='rejoyce_security.activity_classes'::regclass
   AND (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.conrelid AND attname='task_group_id' AND NOT attisdropped)=ANY(c.conkey))
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.tasks'::regclass AND attname='task_version' AND NOT attisdropped)
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.tasks'::regclass AND attname='batch_id' AND NOT attisdropped);
$$;
CREATE FUNCTION rejoyce_security.handoff_meal_detail_allowed(p_org uuid,p_branch uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.organization_id=p_org AND u.id=p_user AND u.status='active'
  AND (u.role='owner' OR EXISTS(SELECT 1 FROM rejoyce_security.meal_scopes m WHERE m.organization_id=p_org AND m.branch_id=p_branch
   AND m.user_id=p_user AND (m.record_meals OR m.review_meals))))
$$;

-- Both parties must already have source access. Today's bounded pending items
-- are suggestions, never a complete shift reconciliation. No child data,
-- narratives, attendance visits or inferred participation are copied.
CREATE FUNCTION rejoyce_security.handoff_pending_sources(p_org uuid,p_actor uuid,p_class uuid,p_recipient uuid,p_cues text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE g rejoyce_security.activity_classes%rowtype; tz text; local_day date; chosen text[];
 tasks jsonb:='[]'::jsonb; meals jsonb:='[]'::jsonb; task_available boolean; meal_detail boolean; payload jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF p_org IS DISTINCT FROM public.current_organization_id() OR p_actor IS DISTINCT FROM auth.uid() OR p_org IS NULL OR p_actor IS NULL
  OR p_actor=p_recipient OR p_cues IS NULL OR cardinality(p_cues) NOT BETWEEN 1 AND 3
  OR array_position(p_cues,NULL) IS NOT NULL OR NOT (p_cues <@ ARRAY['tasks','attendance','meals']::text[]) THEN
  RAISE EXCEPTION 'Handoff source access unavailable' USING ERRCODE='42501';
 END IF;
 SELECT array_agg(DISTINCT cue ORDER BY cue) INTO chosen FROM unnest(p_cues) cue;
 SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=p_class AND organization_id=p_org AND active;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organization_locations WHERE id=g.branch_id AND organization_id=p_org AND active)
  OR NOT rejoyce_security.handoff_class_access(p_org,p_actor,p_class,g.branch_id,chosen)
  OR NOT rejoyce_security.handoff_recipient_allowed(p_org,p_recipient,p_class,g.branch_id,chosen) THEN
  RAISE EXCEPTION 'Handoff source access unavailable' USING ERRCODE='42501';
 END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=p_org;
 IF tz IS NULL THEN RAISE EXCEPTION 'Configure the reporting timezone before previewing handoffs' USING ERRCODE='22023'; END IF;
 local_day:=(statement_timestamp() AT TIME ZONE tz)::date;
 task_available:=rejoyce_security.handoff_class_task_sources_available();
 IF 'tasks'=ANY(chosen) AND task_available THEN
  EXECUTE $modern$
   SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.due_at NULLS LAST,q.id),'[]') FROM(
    SELECT 'task'::text kind,t.id,left(t.title,150) title,t.task_version version,$5::date AS day,t.due_at,'pending'::text state
    FROM public.tasks t JOIN rejoyce_security.task_controls c ON c.task_id=t.id AND c.organization_id=t.organization_id
    WHERE t.organization_id=$1 AND t.task_group_id=$2 AND NOT coalesce(t.completed,false) AND c.closed_outcome IS NULL
     AND t.child_id IS NULL AND t.client_id IS NULL AND t.classroom_id IS NULL AND t.task_type IS DISTINCT FROM 'child'
     AND t.title IS NOT NULL AND t.task_version IS NOT NULL
     AND (CASE WHEN t.batch_id IS NOT NULL THEN t.generated_date WHEN t.due_at IS NOT NULL THEN (t.due_at AT TIME ZONE $6)::date ELSE t.generated_date END)=$5
     AND ($7 OR rejoyce_security.task_staff_eligible(t.id,$3))
     AND rejoyce_security.task_staff_eligible(t.id,$4)
    ORDER BY t.due_at NULLS LAST,t.id LIMIT 21
   )q
  $modern$ INTO tasks USING p_org,p_class,p_actor,p_recipient,local_day,tz,(public.can_manage_clients() OR public.can_manage_sessions());
 END IF;
 IF 'meals'=ANY(chosen) THEN
  meal_detail:=rejoyce_security.handoff_meal_detail_allowed(p_org,g.branch_id,p_actor)
   AND rejoyce_security.handoff_meal_detail_allowed(p_org,g.branch_id,p_recipient);
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') INTO meals FROM(
   SELECT 'meal'::text kind,m.id,v.kind AS title,m.version,m.day,r.version AS record_version,
    CASE WHEN r.id IS NOT NULL THEN rejoyce_security.meal_review_token(r.id) END AS record_revision,
    CASE WHEN r.id IS NULL THEN 'plan_due' ELSE 'participation_review' END AS state
   FROM rejoyce_security.meal_plans m JOIN rejoyce_security.meal_plan_revisions v ON v.plan_id=m.id AND v.organization_id=m.organization_id AND v.revision=m.revision
   LEFT JOIN rejoyce_security.meal_records r ON r.plan_id=m.id AND r.organization_id=m.organization_id
   WHERE m.organization_id=p_org AND m.class_id=g.id AND m.branch_id=g.branch_id AND m.day=local_day AND m.cancelled_at IS NULL
    AND ((r.id IS NULL AND v.planned_time IS NOT NULL AND (statement_timestamp() AT TIME ZONE m.timezone)::date=m.day
      AND (statement_timestamp() AT TIME ZONE m.timezone)::time>=v.planned_time)
     OR (r.id IS NOT NULL AND meal_detail AND (EXISTS(
       SELECT 1 FROM jsonb_array_elements(r.roster) x WHERE NOT EXISTS(
        SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.organization_id=p_org AND p.meal_id=r.id AND p.child_id=(x->>'id')::uuid))
      OR EXISTS(SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.organization_id=p_org AND p.meal_id=r.id AND p.outcome='unable_to_confirm'))))
   ORDER BY m.id LIMIT 21
  )q;
 END IF;
 payload:=jsonb_build_object('classId',p_class,'branchId',g.branch_id,'recipientId',p_recipient,'cues',chosen,'day',local_day,'timezone',tz,
  'taskSourcesAvailable',task_available,'moreTasks',jsonb_array_length(tasks)>20,'moreMeals',jsonb_array_length(meals)>20,
  'items',(CASE WHEN jsonb_array_length(tasks)>20 THEN tasks-20 ELSE tasks END)||(CASE WHEN jsonb_array_length(meals)>20 THEN meals-20 ELSE meals END));
 RETURN payload||jsonb_build_object('token',encode(sha256(convert_to(payload::text,'UTF8')),'hex'));
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.handoff_class_task_sources_available(),
 rejoyce_security.handoff_meal_detail_allowed(uuid,uuid,uuid),
 rejoyce_security.handoff_pending_sources(uuid,uuid,uuid,uuid,text[]) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION rejoyce_security.preview_classroom_handoff_sources(p_org uuid,p_user uuid,p_class uuid,p_recipient uuid,p_cues text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb;
BEGIN
 payload:=rejoyce_security.handoff_pending_sources(p_org,p_user,p_class,p_recipient,p_cues);
 RETURN payload||jsonb_build_object('organizationId',p_org,'userId',p_user,'items',
  coalesce((SELECT jsonb_agg(x.value-'record_revision' ORDER BY x.ord) FROM jsonb_array_elements(payload->'items') WITH ORDINALITY x(value,ord)),'[]'::jsonb));
END $$;
CREATE FUNCTION public.preview_classroom_handoff_sources(p_org uuid,p_user uuid,p_class uuid,p_recipient uuid,p_cues text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.preview_classroom_handoff_sources(p_org,p_user,p_class,p_recipient,p_cues)
$$;

-- The unchanged v1 publish performs the session, tenant, recipient and
-- subscription checks. Under its organization lock, only a fresh matching
-- server preview is captured. The token is equality evidence, not authority.
CREATE FUNCTION rejoyce_security.publish_classroom_handoff_with_sources(p_org uuid,p_user uuid,p_id uuid,p_class uuid,p_recipient uuid,p_cues text[],p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved rejoyce_security.classroom_handoffs%rowtype; existed boolean; result jsonb; preview jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF p_org IS DISTINCT FROM public.current_organization_id() OR p_user IS DISTINCT FROM auth.uid()
  OR p_org IS NULL OR p_user IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Handoff source access unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.organizations WHERE id=p_org FOR UPDATE;
 SELECT * INTO saved FROM rejoyce_security.classroom_handoffs WHERE organization_id=p_org AND id=p_id;
 existed:=FOUND;
 result:=rejoyce_security.publish_classroom_handoff(p_org,p_user,p_id,p_class,p_recipient,p_cues);
 IF existed THEN
  IF saved.source_snapshot IS NULL OR saved.source_snapshot->>'token' IS DISTINCT FROM p_token THEN
   RAISE EXCEPTION 'Handoff operation changed; check history before retrying' USING ERRCODE='40001';
  END IF;
  RETURN result;
 END IF;
 preview:=rejoyce_security.handoff_pending_sources(p_org,p_user,p_class,p_recipient,p_cues);
 IF preview->>'token' IS DISTINCT FROM p_token THEN
  RAISE EXCEPTION 'Handoff source preview changed; refresh and review' USING ERRCODE='22023';
 END IF;
 SELECT * INTO saved FROM rejoyce_security.classroom_handoffs WHERE organization_id=p_org AND id=p_id;
 IF saved.local_date::text IS DISTINCT FROM preview->>'day' OR saved.timezone IS DISTINCT FROM preview->>'timezone' OR saved.branch_id::text IS DISTINCT FROM preview->>'branchId' THEN
  RAISE EXCEPTION 'Handoff source preview changed; refresh and review' USING ERRCODE='22023';
 END IF;
 UPDATE rejoyce_security.classroom_handoffs SET source_snapshot=preview||jsonb_build_object('capturedAt',statement_timestamp()) WHERE organization_id=p_org AND id=p_id;
 RETURN result;
END $$;
CREATE FUNCTION public.publish_classroom_handoff_with_sources(p_org uuid,p_user uuid,p_id uuid,p_class uuid,p_recipient uuid,p_cues text[],p_token text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.publish_classroom_handoff_with_sources(p_org,p_user,p_id,p_class,p_recipient,p_cues,p_token)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.preview_classroom_handoff_sources(uuid,uuid,uuid,uuid,text[]),
 public.preview_classroom_handoff_sources(uuid,uuid,uuid,uuid,text[]),
 rejoyce_security.publish_classroom_handoff_with_sources(uuid,uuid,uuid,uuid,uuid,text[],text),
 public.publish_classroom_handoff_with_sources(uuid,uuid,uuid,uuid,uuid,text[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rejoyce_security.preview_classroom_handoff_sources(uuid,uuid,uuid,uuid,text[]),
 public.preview_classroom_handoff_sources(uuid,uuid,uuid,uuid,text[]),
 rejoyce_security.publish_classroom_handoff_with_sources(uuid,uuid,uuid,uuid,uuid,text[],text),
 public.publish_classroom_handoff_with_sources(uuid,uuid,uuid,uuid,uuid,text[],text) TO authenticated;

-- Display only links still independently available in the viewer's current
-- source system. No count or label for withdrawn/deleted/reassigned items.
-- Original title/state/date/version remain stored in the receipt, not refreshed.
CREATE FUNCTION rejoyce_security.handoff_visible_sources(p_org uuid,p_actor uuid,p_class uuid,p_branch uuid,p_snapshot jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; result jsonb:='[]'::jsonb; source_id uuid; target jsonb; allowed boolean;
BEGIN
 IF p_snapshot IS NULL OR p_org IS DISTINCT FROM public.current_organization_id() OR p_actor IS DISTINCT FROM auth.uid() THEN RETURN result; END IF;
 IF NOT EXISTS(SELECT 1 FROM rejoyce_security.activity_classes c JOIN public.organization_locations b ON b.id=c.branch_id AND b.organization_id=c.organization_id
  WHERE c.organization_id=p_org AND c.id=p_class AND c.branch_id=p_branch AND c.active AND b.active) THEN RETURN result; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_snapshot->'items') LOOP
  source_id:=(item->>'id')::uuid; target:=NULL;
  IF item->>'kind'='task' AND rejoyce_security.handoff_class_task_sources_available() AND rejoyce_security.handoff_class_access(p_org,p_actor,p_class,p_branch,ARRAY['tasks']) THEN
   EXECUTE $modern$
    SELECT EXISTS(SELECT 1 FROM public.tasks t WHERE t.organization_id=$1 AND t.id=$2 AND t.task_group_id=$3
     AND t.child_id IS NULL AND t.client_id IS NULL AND t.classroom_id IS NULL AND t.task_type IS DISTINCT FROM 'child'
     AND ($5 OR rejoyce_security.task_staff_eligible(t.id,$4)))
   $modern$ INTO allowed USING p_org,source_id,p_class,p_actor,(public.can_manage_clients() OR public.can_manage_sessions());
   IF allowed THEN
    EXECUTE 'SELECT rejoyce_security.task_notification_target($1)' INTO target USING source_id;
   END IF;
  ELSIF item->>'kind'='meal' AND rejoyce_security.handoff_class_access(p_org,p_actor,p_class,p_branch,ARRAY['meals'])
   AND (item->>'state'='plan_due' OR rejoyce_security.handoff_meal_detail_allowed(p_org,p_branch,p_actor)) THEN
   SELECT jsonb_build_object('date',m.day,'page',(
    SELECT count(*)/20 FROM rejoyce_security.meal_plans x
    WHERE x.organization_id=p_org AND x.class_id=p_class AND x.day=m.day AND (x.created_at>m.created_at OR (x.created_at=m.created_at AND x.id<m.id))))
   INTO target FROM rejoyce_security.meal_plans m WHERE m.organization_id=p_org AND m.id=source_id AND m.class_id=p_class AND m.branch_id=p_branch;
  END IF;
  IF target IS NOT NULL THEN
   result:=result||jsonb_build_array((item-'record_revision')||jsonb_build_object('target',target));
  END IF;
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.handoff_visible_sources(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION rejoyce_security.classroom_handoff_workspace_with_sources(p_org uuid,p_user uuid,p_options boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb; revised jsonb:='[]'::jsonb; row_item jsonb; h rejoyce_security.classroom_handoffs%rowtype;
BEGIN
 -- V1 is the source of truth for permitted receipt rows and choices. Do not
 -- rescan inaccessible history or reveal hidden source counts in the bell.
 payload:=rejoyce_security.classroom_handoff_workspace(p_org,p_user,p_options);
 IF p_options THEN
  FOR row_item IN SELECT value FROM jsonb_array_elements(payload->'rows') LOOP
   SELECT * INTO h FROM rejoyce_security.classroom_handoffs WHERE organization_id=p_org AND id=(row_item->>'id')::uuid;
   IF h.source_snapshot IS NOT NULL THEN
    -- Source systems can drift or be temporarily unavailable. The original
    -- authorized receipt and acknowledgment must remain usable. Fail closed:
    -- do not disclose a partial/unverified source list or the hidden count.
    BEGIN
     row_item:=row_item||jsonb_build_object('sourceSnapshot',true,'sourceCapturedAt',h.source_snapshot->>'capturedAt',
      'sources',rejoyce_security.handoff_visible_sources(p_org,p_user,h.class_id,h.branch_id,h.source_snapshot));
    EXCEPTION WHEN OTHERS THEN
     row_item:=row_item||jsonb_build_object('sourceSnapshot',true,'sourceCapturedAt',h.source_snapshot->>'capturedAt',
      'sourceLinksUnavailable',true,'sources','[]'::jsonb);
    END;
   END IF;
   revised:=revised||jsonb_build_array(row_item);
  END LOOP;
  payload:=payload||jsonb_build_object('rows',revised);
 END IF;
 RETURN payload||jsonb_build_object('sourceSnapshots',true);
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.classroom_handoff_workspace_with_sources(uuid,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rejoyce_security.classroom_handoff_workspace_with_sources(uuid,uuid,boolean) TO authenticated;
DO $guard$
DECLARE existing text;
BEGIN
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('public.classroom_handoff_workspace(uuid,uuid,boolean)');
 IF btrim(replace(existing,E'\r\n',E'\n'),E' \n\r\t') IS DISTINCT FROM 'SELECT rejoyce_security.classroom_handoff_workspace(p_org,p_user,p_options)' THEN
  RAISE EXCEPTION 'Handoff workspace wrapper differs; reconcile before applying source snapshots';
 END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.classroom_handoff_workspace(p_org uuid,p_user uuid,p_options boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.classroom_handoff_workspace_with_sources(p_org,p_user,p_options)
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
