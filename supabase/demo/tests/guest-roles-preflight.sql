-- Rollback-only hosted check. Run with guest-roles.sql in the same transaction.
DO $test$
DECLARE chosen text; lease uuid; uid uuid; sid uuid; org uuid; branch uuid; child uuid;
        snap jsonb; task uuid; roles_orgs uuid[]:=ARRAY[]::uuid[]; guests uuid[]:=ARRAY[]::uuid[];
        owner_id uuid; verified boolean; pin text:='$2b$10$'||repeat('a',53);
BEGIN
  IF EXISTS(SELECT FROM rejoyce_security.demo_guest_workspaces) THEN RAISE EXCEPTION 'Expected empty guest ledger for preflight'; END IF;
  UPDATE rejoyce_security.demo_guest_config SET enabled=true WHERE singleton;
  FOREACH chosen IN ARRAY ARRAY['owner','admin','teacher'] LOOP
    uid:=gen_random_uuid();sid:=gen_random_uuid();lease:=public.reserve_demo_guest_workspace();
    INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data,aud,role)
      VALUES(uid,'guest-'||lease||'@rejoyce-demo.invalid',now(),jsonb_build_object('rejoyce_demo_guest',true,'rejoyce_demo_role',chosen),'authenticated','authenticated');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(sid,uid,now(),now());
    PERFORM public.provision_demo_guest_workspace(lease,uid,sid,pin);
    SELECT organization_id INTO org FROM public.users WHERE id=uid AND role::text=chosen;
    IF org IS NULL OR org=ANY(roles_orgs) THEN RAISE EXCEPTION 'Role or tenant mismatch: %',chosen; END IF;
    roles_orgs:=array_append(roles_orgs,org); guests:=array_append(guests,lease);
    SELECT id INTO owner_id FROM public.users WHERE organization_id=org AND role='owner';
    IF owner_id IS NULL OR ((owner_id=uid) IS DISTINCT FROM (chosen='owner')) THEN RAISE EXCEPTION 'Owner is not correctly configured'; END IF;
    SELECT id INTO branch FROM public.organization_locations WHERE organization_id=org;
    SELECT id INTO child FROM public.clients WHERE organization_id=org AND first_name='Avery';
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'session_id',sid,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',uid::text,true);
    SET LOCAL ROLE authenticated;
    IF public.current_organization_id() IS DISTINCT FROM org
      OR public.can_manage_users() IS DISTINCT FROM (chosen<>'teacher')
      OR public.has_org_permission('manage_billing') IS DISTINCT FROM (chosen='owner')
      OR NOT public.can_access_client(child)
      OR EXISTS (SELECT FROM public.clients WHERE organization_id<>org)
      THEN RAISE EXCEPTION 'Wrong role grants: %',chosen; END IF;
    snap:=public.task_workspace();
    IF jsonb_array_length(snap->'rows')<>2 THEN RAISE EXCEPTION 'Sample tasks missing: %',chosen; END IF;
    task:=(snap->'rows'->0->>'id')::uuid;
    PERFORM public.set_task_completed(task,false,true);
    PERFORM public.attendance_mutate('check_in',child,branch,p_operation:=gen_random_uuid());
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','{}',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    IF NOT EXISTS (SELECT FROM public.tasks WHERE id=task AND completed)
      OR NOT EXISTS (SELECT FROM rejoyce_security.attendance_visits WHERE organization_id=org)
      THEN RAISE EXCEPTION 'Sample writes missing: %',chosen; END IF;
  END LOOP;
  FOREACH lease IN ARRAY guests LOOP
    UPDATE rejoyce_security.demo_guest_workspaces SET expires_at=clock_timestamp()-interval '2 hours' WHERE id=lease;
    verified:=rejoyce_security.cleanup_demo_guest_workspace(lease);
    IF NOT verified THEN RAISE EXCEPTION 'Role workspace could not be reaped'; END IF;
  END LOOP;
  IF EXISTS (SELECT FROM public.organizations WHERE id=ANY(roles_orgs))
    THEN RAISE EXCEPTION 'Expired practice tenant retained'; END IF;
END
$test$;
