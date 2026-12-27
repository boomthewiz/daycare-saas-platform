-- Synthetic full-schema test fragment. Apply all three demo scripts inside a disposable transaction.
-- DO NOT run standalone or commit the fixtures. See docs/demo-guest-launch.md.
CREATE TABLE rejoyce_security.demo_cleanup_test_external (id uuid primary key default gen_random_uuid(), visit_id uuid NOT NULL REFERENCES rejoyce_security.attendance_visits(id) ON DELETE CASCADE);
DO $test$
DECLARE rid uuid; uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
        rid_b uuid; uid_b uuid:=gen_random_uuid(); sid_b uuid:=gen_random_uuid();
        org uuid; org_b uuid; branch uuid; child uuid; cls uuid; visit uuid; staff uuid; handoff uuid:=gen_random_uuid();
        pin text:='$2b$10$'||repeat('a',53);
        observed boolean; outcome text;
BEGIN
  UPDATE rejoyce_security.demo_guest_config SET enabled=true WHERE singleton;
  rid:=public.reserve_demo_guest_workspace(); rid_b:=public.reserve_demo_guest_workspace();
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data,aud,role) VALUES
    (uid,'guest-'||rid||'@rejoyce-demo.invalid',now(),'{"rejoyce_demo_guest":true,"rejoyce_demo_role":"owner"}','authenticated','authenticated'),
    (uid_b,'guest-'||rid_b||'@rejoyce-demo.invalid',now(),'{"rejoyce_demo_guest":true,"rejoyce_demo_role":"teacher"}','authenticated','authenticated');
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES (sid,uid,now(),now()),(sid_b,uid_b,now(),now());
  PERFORM public.provision_demo_guest_workspace(rid,uid,sid,pin);
  PERFORM public.provision_demo_guest_workspace(rid_b,uid_b,sid_b,pin);
  SELECT organization_id INTO org FROM public.users WHERE id=uid;
  SELECT organization_id INTO org_b FROM public.users WHERE id=uid_b;
  SELECT id INTO child FROM public.clients WHERE organization_id=org ORDER BY first_name LIMIT 1;
  SELECT id INTO branch FROM public.organization_locations WHERE organization_id=org;
  SELECT id INTO cls FROM rejoyce_security.activity_classes WHERE organization_id=org;
  SELECT sample_staff_id INTO staff FROM rejoyce_security.demo_guest_workspaces WHERE id=rid;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'session_id',sid,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.attendance_mutate('check_in',child,branch,p_operation:=gen_random_uuid());
  PERFORM public.create_group_activity(cls,1,'Demo retention test',ARRAY[child],ARRAY[staff],now()+interval '1 day',now()+interval '1 day 1 hour','play',NULL,gen_random_uuid());
  IF to_regprocedure('public.publish_classroom_handoff_with_sources(uuid,uuid,uuid,uuid,uuid,text[],text)') IS NOT NULL THEN
   EXECUTE 'SELECT public.publish_classroom_handoff_with_sources($1,$2,$3,$4,$5,$6,public.preview_classroom_handoff_sources($1,$2,$4,$5,$6)->>''token'')'
    USING org,uid,handoff,cls,staff,ARRAY['tasks'];
  ELSE PERFORM public.publish_classroom_handoff(org,uid,handoff,cls,staff,ARRAY['tasks']); END IF;
  IF has_function_privilege(current_user,'rejoyce_security.cleanup_demo_guest_workspace(uuid)','execute') THEN RAISE EXCEPTION 'Browser may invoke cleanup'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims','{}',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  SELECT id INTO visit FROM rejoyce_security.attendance_visits WHERE organization_id=org;
  IF visit IS NULL OR NOT EXISTS(SELECT 1 FROM rejoyce_security.group_activities WHERE organization_id=org)
     OR NOT EXISTS(SELECT 1 FROM rejoyce_security.attendance_events WHERE organization_id=org)
     OR NOT EXISTS(SELECT 1 FROM rejoyce_security.classroom_handoffs WHERE organization_id=org AND id=handoff) THEN RAISE EXCEPTION 'Missing fixture history'; END IF;
  IF rejoyce_security.cleanup_demo_guest_workspace(rid) THEN RAISE EXCEPTION 'Active guest was purged'; END IF;
  observed:=false;
  BEGIN
    DELETE FROM rejoyce_security.attendance_events WHERE organization_id=org;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='Attendance history is append-only' THEN observed:=true; ELSE RAISE; END IF;
  END;
  IF NOT observed THEN RAISE EXCEPTION 'Attendance history protection changed'; END IF;
  UPDATE auth.sessions SET not_after=clock_timestamp()-interval '2 hours' WHERE id=sid;
  UPDATE rejoyce_security.demo_guest_workspaces SET expires_at=clock_timestamp()-interval '2 hours' WHERE id=rid;
  INSERT INTO rejoyce_security.demo_cleanup_test_external(visit_id) VALUES(visit);
  observed:=false;
  BEGIN
    PERFORM rejoyce_security.cleanup_demo_guest_workspace(rid);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM='Demo cleanup found an unscoped relationship' THEN observed:=true; ELSE RAISE; END IF;
  END;
  IF NOT observed OR NOT EXISTS(SELECT 1 FROM rejoyce_security.demo_cleanup_test_external WHERE visit_id=visit)
    OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=org) THEN RAISE EXCEPTION 'Guard did not preserve unrelated references'; END IF;
  outcome:=rejoyce_security.cleanup_next_demo_guest();
  IF outcome<>'needs_review'
     OR NOT EXISTS (SELECT 1 FROM rejoyce_security.demo_guest_workspaces WHERE id=rid AND cleanup_error_code='42501' AND cleanup_retry_after>now())
     OR EXISTS (SELECT 1 FROM rejoyce_security.demo_guest_cleanup_permits) THEN RAISE EXCEPTION 'Blocked cleanup was not deferred'; END IF;
  DELETE FROM rejoyce_security.demo_cleanup_test_external WHERE visit_id=visit;
  UPDATE rejoyce_security.demo_guest_workspaces SET cleanup_retry_after=NULL WHERE id=rid;
  IF rejoyce_security.cleanup_next_demo_guest()<>'removed_one' THEN RAISE EXCEPTION 'Expired tenant was not purged'; END IF;
  IF EXISTS(SELECT 1 FROM public.organizations WHERE id=org) OR EXISTS(SELECT 1 FROM auth.users WHERE id=uid)
     OR EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid)
     OR EXISTS(SELECT 1 FROM rejoyce_security.attendance_events WHERE organization_id=org)
     OR EXISTS(SELECT 1 FROM rejoyce_security.group_activities WHERE organization_id=org)
     OR EXISTS(SELECT 1 FROM rejoyce_security.classroom_handoffs WHERE organization_id=org)
     OR EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_cleanup_permits)
     OR EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_workspaces WHERE id=rid)
     THEN RAISE EXCEPTION 'Expired fixture retained records or a permit'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=org_b) OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=sid_b)
     OR NOT EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_workspaces WHERE id=rid_b)
     OR EXISTS(SELECT 1 FROM rejoyce_security.demo_cleanup_test_external)
     THEN RAISE EXCEPTION 'Other workspace was modified'; END IF;
  rid:=public.reserve_demo_guest_workspace();
  UPDATE rejoyce_security.demo_guest_workspaces SET requested_at=clock_timestamp()-interval '3 hours' WHERE id=rid;
  outcome:=rejoyce_security.cleanup_next_demo_guest();
  IF outcome<>'removed_one'
     OR EXISTS(SELECT 1 FROM rejoyce_security.demo_guest_workspaces WHERE id=rid) THEN RAISE EXCEPTION 'Abandoned reservation was not reaped'; END IF;
END;
$test$;
