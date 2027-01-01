-- Rollback-only full-schema preflight. Run guest-roles.sql in the same
-- transaction with the database admission switch disabled and a verified empty ledger.
-- Do not run standalone, commit fixtures, or target the production project.
DO $test$
DECLARE chosen text; lease uuid; uid uuid; sid uuid; org uuid; branch uuid; cls uuid; child uuid;
        staff uuid; plan uuid; day date; served_stamp timestamptz; owner_cls uuid; owner_org uuid;
        handoff jsonb; row_data jsonb; meals jsonb; meal_open jsonb; roster_ids jsonb;
        receipt_id uuid; published timestamptz; denied boolean; pin text:='$2b$10$'||repeat('a',53);
        all_orgs uuid[]:=ARRAY[]::uuid[]; all_leases uuid[]:=ARRAY[]::uuid[];
BEGIN
  -- Serialize against reservations and prevent concurrent ledger writes while
  -- the synthetic test is running. Other transactions still see admission off.
  PERFORM pg_advisory_xact_lock(41802,90);
  LOCK TABLE rejoyce_security.demo_guest_workspaces IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_workspaces) THEN
    RAISE EXCEPTION 'Expected empty guest ledger for preflight';
  END IF;
  UPDATE rejoyce_security.demo_guest_config SET enabled=true WHERE singleton;
  FOREACH chosen IN ARRAY ARRAY['owner','admin','teacher'] LOOP
    uid:=gen_random_uuid(); sid:=gen_random_uuid(); lease:=public.reserve_demo_guest_workspace();
    INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data,aud,role)
      VALUES(uid,'guest-'||lease||'@rejoyce-demo.invalid',now(),
        jsonb_build_object('rejoyce_demo_guest',true,'rejoyce_demo_role',chosen),'authenticated','authenticated');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(sid,uid,now(),now());
    PERFORM public.provision_demo_guest_workspace(lease,uid,sid,pin);
    SELECT organization_id,sample_staff_id INTO org,staff FROM rejoyce_security.demo_guest_workspaces WHERE id=lease;
    IF org IS NULL OR org=ANY(all_orgs) OR EXISTS(SELECT 1 FROM auth.users WHERE id=staff)
      OR EXISTS(SELECT 1 FROM public.users WHERE id=staff AND (email IS NOT NULL OR pin_hash IS NOT NULL))
      THEN RAISE EXCEPTION 'Practice isolation or non-login profile changed'; END IF;
    all_orgs:=array_append(all_orgs,org); all_leases:=array_append(all_leases,lease);
    SELECT id INTO branch FROM public.organization_locations WHERE organization_id=org;
    SELECT id INTO cls FROM rejoyce_security.activity_classes WHERE organization_id=org;
    SELECT id INTO child FROM public.clients WHERE organization_id=org AND first_name='Avery';
    SELECT id,m.day,created_at INTO plan,day,served_stamp FROM rejoyce_security.meal_plans m WHERE organization_id=org;
    IF plan IS NULL OR EXISTS(SELECT 1 FROM rejoyce_security.meal_records WHERE organization_id=org)
      OR EXISTS(SELECT 1 FROM rejoyce_security.meal_participation WHERE organization_id=org)
      THEN RAISE EXCEPTION 'Practice plan should start unserved and without participation'; END IF;
    IF NOT EXISTS(SELECT 1 FROM rejoyce_security.meal_history WHERE organization_id=org AND record_id=plan
      AND record_type='plan' AND version=1 AND actor_id=CASE WHEN chosen='owner' THEN uid ELSE staff END)
      THEN RAISE EXCEPTION 'Practice plan history missing'; END IF;

    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'session_id',sid,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',uid::text,true);
    SET LOCAL ROLE authenticated;
    IF (public.effective_capabilities()->>'meals') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Meal navigation unavailable'; END IF;
    meals:=public.meal_workspace(cls,day,0);
    IF meals->>'organizationId' IS DISTINCT FROM org::text OR meals->>'canRecord' IS DISTINCT FROM 'true'
       OR meals->>'canPlan' IS DISTINCT FROM (chosen<>'teacher')::text
       OR meals->>'canReview' IS DISTINCT FROM (chosen<>'teacher')::text
       OR jsonb_array_length(meals->'plans')<>1 OR meals->'plans'->0->>'id' IS DISTINCT FROM plan::text
       OR meals->'plans'->0->>'meal_id' IS NOT NULL THEN
      RAISE EXCEPTION 'Incorrect plan or role authority: %',chosen;
    END IF;
    handoff:=public.classroom_handoff_workspace(org,uid,true);
    IF chosen='owner' THEN
      owner_cls:=cls; owner_org:=org;
      IF handoff->>'pending' IS DISTINCT FROM '0' OR handoff->'choices'->0->'recipients'->0->>'id' IS DISTINCT FROM staff::text
        OR NOT (handoff->'choices'->0->'recipients'->0->'cues' @> '["attendance","meals","tasks"]'::jsonb) THEN
        RAISE EXCEPTION 'Owner cannot practice sending a properly scoped receipt';
      END IF;
      PERFORM public.publish_classroom_handoff_with_sources(org,uid,gen_random_uuid(),cls,staff,
        ARRAY['attendance','meals','tasks'],public.preview_classroom_handoff_sources(org,uid,cls,staff,ARRAY['attendance','meals','tasks'])->>'token');
    ELSIF chosen='admin' THEN
      IF handoff->>'pending' IS DISTINCT FROM '0' OR jsonb_array_length(handoff->'rows')<>0 THEN
        RAISE EXCEPTION 'Admin incorrectly received another guest receipt';
      END IF;
    ELSE
      IF handoff->>'pending' IS DISTINCT FROM '1' OR jsonb_array_length(handoff->'rows')<>1 THEN
        RAISE EXCEPTION 'Missing incoming fictional receipt';
      END IF;
      row_data:=handoff->'rows'->0;
      receipt_id:=(row_data->>'id')::uuid; published:=(row_data->>'published_at')::timestamptz;
      IF row_data->>'incoming_pending' IS DISTINCT FROM 'true'
        OR row_data->>'sender_name' IS DISTINCT FROM 'Taylor Sample'
        OR row_data->>'class_id' IS DISTINCT FROM cls::text
        OR row_data->>'sourceSnapshot' IS DISTINCT FROM 'true'
        OR jsonb_array_length(row_data->'sources')<>1
        OR row_data->'sources'->0->>'id' IS DISTINCT FROM plan::text
        OR row_data->'sources'->0->>'kind' IS DISTINCT FROM 'meal'
        OR row_data->'sources'->0->>'state' IS DISTINCT FROM 'plan_due'
        OR row_data->'sources'->0->'target'->>'date' IS DISTINCT FROM day::text
        OR row_data->'sources'->0->'target'->>'page' IS DISTINCT FROM '0' THEN
        RAISE EXCEPTION 'Expected exact authorized fictional meal source';
      END IF;
      -- Tenant and grant boundaries are exercised through exposed RPCs.
      denied:=false;
      BEGIN PERFORM public.meal_workspace(owner_cls,day,0); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
      IF NOT denied THEN RAISE EXCEPTION 'Another guest plan leaked'; END IF;
      denied:=false;
      BEGIN PERFORM public.classroom_handoff_workspace(owner_org,uid,true); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
      IF NOT denied THEN RAISE EXCEPTION 'Another guest handoff leaked'; END IF;
      denied:=false;
      BEGIN PERFORM public.meal_command('plan',NULL,0,'create',jsonb_build_object('classId',cls,'day',day,
        'kind','lunch','title','Unauthorized','menu','Sample'),gen_random_uuid());
      EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
      IF NOT denied THEN RAISE EXCEPTION 'Teacher exceeded meal recording authority'; END IF;
      RESET ROLE;
      UPDATE rejoyce_security.meal_scopes SET record_meals=false WHERE organization_id=org AND user_id=uid;
      SET LOCAL ROLE authenticated;
      IF public.classroom_handoff_workspace(org,uid,true)->>'pending' IS DISTINCT FROM '0'
        OR jsonb_array_length(public.classroom_handoff_workspace(org,uid,true)->'rows')<>0 THEN
        RAISE EXCEPTION 'Revoked handoff still visible';
      END IF;
      denied:=false;
      BEGIN PERFORM public.acknowledge_classroom_handoff(org,uid,receipt_id,published);
        EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
      IF NOT denied THEN RAISE EXCEPTION 'Revoked receipt could be acknowledged'; END IF;
      RESET ROLE;
      UPDATE rejoyce_security.meal_scopes SET record_meals=true WHERE organization_id=org AND user_id=uid;
      SET LOCAL ROLE authenticated;
      PERFORM public.acknowledge_classroom_handoff(org,uid,receipt_id,published);
      handoff:=public.classroom_handoff_workspace(org,uid,true);
      IF handoff->>'pending' IS DISTINCT FROM '0' OR handoff->'rows'->0->>'acknowledged_at' IS NULL THEN
        RAISE EXCEPTION 'Exact acknowledgement not saved';
      END IF;
      RESET ROLE;
      IF EXISTS(SELECT 1 FROM public.tasks WHERE organization_id=org AND completed)
        OR EXISTS(SELECT 1 FROM rejoyce_security.attendance_events WHERE organization_id=org)
        OR EXISTS(SELECT 1 FROM rejoyce_security.meal_records WHERE organization_id=org)
        OR EXISTS(SELECT 1 FROM rejoyce_security.meal_participation WHERE organization_id=org) THEN
        RAISE EXCEPTION 'Acknowledgment changed underlying care records';
      END IF;
      SET LOCAL ROLE authenticated;
      SELECT jsonb_agg(r->'id') INTO roster_ids FROM jsonb_array_elements(meals->'currentRoster') r;
      meal_open:=public.start_meal_service(cls,day,'lunch',served_stamp,'Fictional practice lunch',
        (meals->>'classVersion')::integer,roster_ids,gen_random_uuid(),plan,1);
      PERFORM public.meal_command('participation',NULL,0,'record',
        jsonb_build_object('mealId',(meal_open->>'id')::uuid,'childId',child,'mealVersion',1,'outcome','participated'),
        gen_random_uuid());
      RESET ROLE;
      IF NOT EXISTS(SELECT 1 FROM rejoyce_security.meal_participation WHERE organization_id=org AND child_id=child
        AND outcome='participated' AND recorded_by=uid)
        OR EXISTS(SELECT 1 FROM public.tasks WHERE organization_id=org AND completed) THEN
        RAISE EXCEPTION 'Separate participation operation not recorded correctly';
      END IF;
    END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','{}',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
  END LOOP;
  -- Reap only our synthetic leases; source links and food records are covered
  -- by the reviewed explicit cleanup allowlist. No scheduler manipulation.
  FOREACH lease IN ARRAY all_leases LOOP
    UPDATE rejoyce_security.demo_guest_workspaces SET expires_at=clock_timestamp()-interval '2 hours' WHERE id=lease;
    IF NOT rejoyce_security.cleanup_demo_guest_workspace(lease) THEN
      RAISE EXCEPTION 'Expired practice lease was not reaped';
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.organizations WHERE id=ANY(all_orgs))
    OR EXISTS(SELECT 1 FROM rejoyce_security.classroom_handoffs WHERE organization_id=ANY(all_orgs))
    OR EXISTS(SELECT 1 FROM rejoyce_security.meal_plans WHERE organization_id=ANY(all_orgs))
    OR EXISTS(SELECT 1 FROM rejoyce_security.meal_participation WHERE organization_id=ANY(all_orgs))
    OR EXISTS(SELECT 1 FROM rejoyce_security.meal_history WHERE organization_id=ANY(all_orgs))
    OR EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_workspaces WHERE id=ANY(all_leases))
    THEN RAISE EXCEPTION 'Expired practice fixture retained data'; END IF;
END
$test$;
