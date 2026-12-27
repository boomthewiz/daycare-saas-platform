-- ReJoyce Demo only. Run after guest-workspaces.sql, while launch switches are OFF.
-- Deletes only a registered synthetic guest tenant after expiry and a grace period.
-- Never run this as a shared migration, against production, or with a different guard version.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE rejoyce_security.demo_guest_workspaces
  ADD COLUMN cleanup_retry_after timestamptz,
  ADD COLUMN cleanup_error_code text;

DO $verify$
BEGIN
  IF md5(pg_get_functiondef('rejoyce_security.guard_saved_group_roster()'::regprocedure)) IS DISTINCT FROM '4592c8eaa021b347535e10d53347487d' THEN
    RAISE EXCEPTION 'Demo retention halted: guard_saved_group_roster changed; review before installing';
  END IF;
  IF md5(pg_get_functiondef('rejoyce_security.guard_schedule_write()'::regprocedure)) IS DISTINCT FROM 'c2a9e579156fb22413afa91eaa5e7a53' THEN
    RAISE EXCEPTION 'Demo retention halted: guard_schedule_write changed; review before installing';
  END IF;
  IF md5(pg_get_functiondef('rejoyce_security.immutable_attendance_history()'::regprocedure)) IS DISTINCT FROM '62eba3f59891caf3a4612f634a4b2b59' THEN
    RAISE EXCEPTION 'Demo retention halted: immutable_attendance_history changed; review before installing';
  END IF;
  IF md5(pg_get_functiondef('rejoyce_security.lock_group_schedule_write()'::regprocedure)) IS DISTINCT FROM 'fa0e3a626c15a8378a6f143a2b14d5dc' THEN
    RAISE EXCEPTION 'Demo retention halted: lock_group_schedule_write changed; review before installing';
  END IF;
END;
$verify$;

CREATE TABLE rejoyce_security.demo_guest_cleanup_permits (
  transaction_id bigint PRIMARY KEY,
  organization_id uuid NOT NULL
);
ALTER TABLE rejoyce_security.demo_guest_cleanup_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.demo_guest_cleanup_permits FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE FUNCTION rejoyce_security.demo_guest_cleanup_permitted(p_org uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $permit$
  SELECT session_user='postgres'
     AND EXISTS (SELECT 1 FROM rejoyce_security.demo_guest_cleanup_permits
                 WHERE transaction_id=txid_current() AND organization_id=p_org);
$permit$;
REVOKE ALL ON FUNCTION rejoyce_security.demo_guest_cleanup_permitted(uuid) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE OR REPLACE FUNCTION rejoyce_security.guard_saved_group_roster()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- Only a verified, expired demo tenant may be purged by maintenance.
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE' AND TG_TABLE_SCHEMA = 'rejoyce_security'
     AND TG_TABLE_NAME IN ('group_activity_children', 'group_activity_staff') THEN
    IF rejoyce_security.demo_guest_cleanup_permitted(OLD.organization_id) THEN RETURN OLD; END IF;
  END IF;

 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Saved participant snapshots are immutable' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM rejoyce_security.schedule_group_creations c WHERE c.record_id=NEW.activity_id AND c.organization_id=NEW.organization_id AND c.transaction_id=txid_current() AND c.actor_id=auth.uid()) THEN RAISE EXCEPTION 'Saved participant snapshots are immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION rejoyce_security.guard_schedule_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE p jsonb; old_occupied boolean; new_occupied boolean;
BEGIN
  -- Only a verified, expired demo tenant may be purged by maintenance.
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE' AND TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME IN ('sessions') THEN
    IF rejoyce_security.demo_guest_cleanup_permitted(OLD.organization_id) THEN RETURN OLD; END IF;
  END IF;

 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Cancel scheduled records through the scheduling workspace; deletion is not a supported scheduling action' USING ERRCODE='42501'; END IF;
 new_occupied:=NEW.status IN ('scheduled','confirmed','in_progress','paused','completed');
 IF TG_OP='UPDATE' THEN
  IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Scheduled record identity cannot change' USING ERRCODE='42501'; END IF;
  old_occupied:=OLD.status IN ('scheduled','confirmed','in_progress','paused','completed');
  IF NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id AND NEW.provider_id IS NOT DISTINCT FROM OLD.provider_id AND new_occupied=old_occupied THEN RETURN NEW; END IF;
  IF OLD.status IN ('completed','canceled','client_absent','provider_absent','no_show') THEN RAISE EXCEPTION 'Historical sessions are read-only' USING ERRCODE='42501'; END IF;
  IF OLD.started_at IS NOT NULL AND (NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.scheduled_end IS DISTINCT FROM OLD.scheduled_end OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.provider_id IS DISTINCT FROM OLD.provider_id) THEN RAISE EXCEPTION 'Assignment and schedule are locked after service starts' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM rejoyce_security.require_schedule_writer(NEW.organization_id);
 IF new_occupied AND (NEW.scheduled_start IS NULL OR NEW.scheduled_end IS NULL OR NOT isfinite(NEW.scheduled_start) OR NOT isfinite(NEW.scheduled_end) OR NEW.scheduled_end<=NEW.scheduled_start OR NEW.scheduled_end-NEW.scheduled_start>interval '24 hours') THEN RAISE EXCEPTION 'Scheduled writes require finite start and end times within 24 hours' USING ERRCODE='22023'; END IF;
 p:=jsonb_build_object('organization',NEW.organization_id,'children',ARRAY[NEW.client_id],'staff',CASE WHEN NEW.provider_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[NEW.provider_id] END,'start',NEW.scheduled_start,'end',NEW.scheduled_end,'exclude',NEW.id,'kind',NEW.workflow_intent,'skip',NOT new_occupied);
 PERFORM rejoyce_security.check_schedule_write(p,NEW.id,TG_OP,true,CASE WHEN TG_OP='UPDATE' THEN jsonb_build_object('start',OLD.scheduled_start,'end',OLD.scheduled_end,'child',OLD.client_id,'provider',OLD.provider_id,'status',OLD.status,'version',OLD.updated_at) ELSE NULL END);
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION rejoyce_security.immutable_attendance_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ BEGIN
  -- Only a verified, expired demo tenant may be purged by maintenance.
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE' AND TG_TABLE_SCHEMA = 'rejoyce_security'
     AND TG_TABLE_NAME IN ('attendance_events', 'attendance_scope_history') THEN
    IF rejoyce_security.demo_guest_cleanup_permitted(OLD.organization_id) THEN RETURN OLD; END IF;
  END IF;
 RAISE EXCEPTION 'Attendance history is append-only'; END; $function$;

CREATE OR REPLACE FUNCTION rejoyce_security.lock_group_schedule_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- Only a verified, expired demo tenant may be purged by maintenance.
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE' AND TG_TABLE_SCHEMA = 'rejoyce_security'
     AND TG_TABLE_NAME IN ('group_activities') THEN
    IF rejoyce_security.demo_guest_cleanup_permitted(OLD.organization_id) THEN RETURN OLD; END IF;
  END IF;

 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Cancel group activities through the scheduling workspace' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Scheduled record identity cannot change' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end AND NEW.status=OLD.status THEN RETURN NEW; END IF;
 PERFORM rejoyce_security.require_schedule_writer(NEW.organization_id);
 IF TG_OP='INSERT' THEN INSERT INTO rejoyce_security.schedule_group_creations VALUES(txid_current(),NEW.id,NEW.organization_id,auth.uid()); END IF;
 RETURN NEW;
END $function$;

CREATE FUNCTION rejoyce_security.cleanup_demo_guest_workspace(p_reservation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='1s' AS $cleanup$
DECLARE
  lease rejoyce_security.demo_guest_workspaces%rowtype;
  uid uuid;
  synthetic_email text;
  synthetic_marker boolean;
  found_unsafe boolean;
  link record;
  target regclass;
  org_scope regclass[] := ARRAY[
    'public.behavior_events'::regclass,
    'public.care_group_members'::regclass,
    'public.care_groups'::regclass,
    'public.client_behaviors'::regclass,
    'public.client_care_members'::regclass,
    'public.client_locations'::regclass,
    'public.daily_tasks'::regclass,
    'public.generated_tasks'::regclass,
    'public.organization_terminology'::regclass,
    'public.owner_requests'::regclass,
    'public.session_note_history'::regclass,
    'public.session_note_remarks'::regclass,
    'public.session_notes'::regclass,
    'public.session_types'::regclass,
    'public.staff_locations'::regclass,
    'public.target_categories'::regclass,
    'public.target_responses'::regclass,
    'public.session_targets'::regclass,
    'public.client_targets'::regclass,
    'public.task_completions'::regclass,
    'public.tasks'::regclass,
    'public.task_templates'::regclass,
    'public.children'::regclass,
    'public.classrooms'::regclass,
    'public.user_permissions'::regclass,
    'rejoyce_security.activity_class_children'::regclass,
    'rejoyce_security.activity_class_staff'::regclass,
    'rejoyce_security.activity_roster_history'::regclass,
    'rejoyce_security.admin_daily_checklist'::regclass,
    'rejoyce_security.classroom_handoffs'::regclass,
    'rejoyce_security.attendance_events'::regclass,
    'rejoyce_security.attendance_operations'::regclass,
    'rejoyce_security.attendance_scope_history'::regclass,
    'rejoyce_security.attendance_scopes'::regclass,
    'rejoyce_security.attendance_visits'::regclass,
    'rejoyce_security.canceled_session_operations'::regclass,
    'rejoyce_security.daily_summary_preferences'::regclass,
    'rejoyce_security.group_activity_children'::regclass,
    'rejoyce_security.group_activity_staff'::regclass,
    'rejoyce_security.group_activities'::regclass,
    'rejoyce_security.meal_history'::regclass,
    'rejoyce_security.meal_operations'::regclass,
    'rejoyce_security.meal_participation'::regclass,
    'rejoyce_security.meal_scopes'::regclass,
    'rejoyce_security.meal_service_details'::regclass,
    'rejoyce_security.meal_records'::regclass,
    'rejoyce_security.meal_plan_revisions'::regclass,
    'rejoyce_security.meal_plans'::regclass,
    'rejoyce_security.activity_classes'::regclass,
    'public.organization_locations'::regclass,
    'rejoyce_security.reporting_settings'::regclass,
    'rejoyce_security.reporting_timezone_history'::regclass,
    'rejoyce_security.schedule_conflict_acknowledgements'::regclass,
    'rejoyce_security.schedule_group_creations'::regclass,
    'rejoyce_security.schedule_write_audit'::regclass,
    'rejoyce_security.schedule_write_permits'::regclass,
    'rejoyce_security.schedule_conflict_reviews'::regclass,
    'rejoyce_security.scheduling_timezone_history'::regclass,
    'rejoyce_security.scheduling_timezone_settings'::regclass,
    'rejoyce_security.service_model_history'::regclass,
    'rejoyce_security.service_model_settings'::regclass,
    'rejoyce_security.session_creation_operations'::regclass,
    'rejoyce_security.session_recent_choices'::regclass,
    'rejoyce_security.session_tags'::regclass,
    'public.sessions'::regclass,
    'public.clients'::regclass,
    'rejoyce_security.session_choices'::regclass,
    'public.users'::regclass
  ];
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Demo cleanup requires project maintenance authorization' USING ERRCODE='42501';
  END IF;
  SELECT * INTO lease FROM rejoyce_security.demo_guest_workspaces
    WHERE id=p_reservation FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  synthetic_email := 'guest-'||lease.id||'@rejoyce-demo.invalid';

  -- Abandoned reservations can safely age out only when they never made a workspace.
  IF lease.organization_id IS NULL THEN
    IF lease.requested_at > clock_timestamp()-interval '2 hours' THEN RETURN false; END IF;
    SELECT id,raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb
      INTO uid,synthetic_marker FROM auth.users WHERE email=synthetic_email;
    IF uid IS NOT NULL AND (synthetic_marker IS DISTINCT FROM true
       OR EXISTS (SELECT 1 FROM public.users WHERE id=uid)
       OR EXISTS (SELECT 1 FROM public.system_admins WHERE user_id=uid)
       OR EXISTS (SELECT 1 FROM rejoyce_security.support_workforce WHERE user_id=uid)) THEN
      RAISE EXCEPTION 'Abandoned demo identity is not isolated' USING ERRCODE='42501';
    END IF;
    IF uid IS NOT NULL THEN DELETE FROM auth.users WHERE id=uid AND email=synthetic_email; END IF;
    DELETE FROM rejoyce_security.demo_guest_workspaces WHERE id=lease.id;
    RETURN true;
  END IF;

  IF lease.expires_at > clock_timestamp()-interval '1 hour' THEN RETURN false; END IF;
  uid := lease.guest_user_id;
  -- The ledger is server-only; verify the Auth identity and sole account match it.
  PERFORM 1 FROM auth.users WHERE id=uid AND email=synthetic_email
    AND raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.users WHERE id=uid AND organization_id=lease.organization_id)
    OR lease.sample_staff_id IS NULL
    OR EXISTS (SELECT 1 FROM auth.users WHERE id=lease.sample_staff_id)
    OR EXISTS (SELECT 1 FROM public.users WHERE id=lease.sample_staff_id AND organization_id IS DISTINCT FROM lease.organization_id)
    OR EXISTS (SELECT 1 FROM public.users WHERE organization_id=lease.organization_id AND id NOT IN (uid,lease.sample_staff_id))
    OR EXISTS (SELECT 1 FROM public.system_admins WHERE user_id=uid)
    OR EXISTS (SELECT 1 FROM rejoyce_security.support_workforce WHERE user_id=uid) THEN
    RAISE EXCEPTION 'Demo organization is not isolated' USING ERRCODE='42501';
  END IF;

  -- Row locks prevent fresh FK references to the expired records. The normal
  -- write lock also prevents concurrent foreign-key or trigger changes.
  LOCK TABLE public.organizations IN ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.organizations WHERE id=lease.organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing registered demo organization'; END IF;
  FOREACH target IN ARRAY org_scope LOOP
    EXECUTE format('LOCK TABLE %s IN ROW EXCLUSIVE MODE',target);
    EXECUTE format('SELECT 1 FROM %s WHERE organization_id=$1 FOR UPDATE',target) USING lease.organization_id;
  END LOOP;

  -- Empty or differently scoped tables must not be erased by a foreign-key cascade.
  -- Inspect any inbound FK, including newly added links. If there is a referencing
  -- row outside the explicit scoped deletion set, abort the entire transaction.
  FOR link IN
    SELECT fk.conrelid::regclass AS child_table, fk.confrelid::regclass AS parent_table,
      fk.conrelid = ANY(org_scope) AS child_is_scoped,
      fk.confrelid='public.organizations'::regclass AS parent_is_root,
      (SELECT string_agg(format('c.%I=p.%I',ca.attname,pa.attname),' AND ' ORDER BY k.ord)
       FROM unnest(fk.conkey,fk.confkey) WITH ORDINALITY k(ci,pi,ord)
       JOIN pg_attribute ca ON ca.attrelid=fk.conrelid AND ca.attnum=k.ci
       JOIN pg_attribute pa ON pa.attrelid=fk.confrelid AND pa.attnum=k.pi) AS matching_keys
    FROM pg_constraint fk
    WHERE fk.contype='f' AND (fk.confrelid=ANY(org_scope) OR fk.confrelid='public.organizations'::regclass)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s c JOIN %s p ON %s WHERE p.%I=$1 %s)',
       link.child_table,link.parent_table,link.matching_keys,
       CASE WHEN link.parent_is_root THEN 'id' ELSE 'organization_id' END,
       CASE WHEN link.child_is_scoped THEN 'AND c.organization_id IS DISTINCT FROM $1' ELSE '' END)
      INTO found_unsafe USING lease.organization_id;
    IF found_unsafe THEN RAISE EXCEPTION 'Demo cleanup found an unscoped relationship' USING ERRCODE='42501'; END IF;
  END LOOP;
  -- Also fail closed if a new or intentionally excluded app table uses this
  -- tenant ID without an FK. This check never deletes from discovered tables.
  FOR target IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='organization_id'
      AND a.atttypid='uuid'::regtype AND a.attnum>0 AND NOT a.attisdropped
    WHERE n.nspname IN ('public','rejoyce_security') AND c.relkind IN ('r','p')
      AND NOT c.oid=ANY(org_scope)
      AND c.oid NOT IN ('rejoyce_security.demo_guest_workspaces'::regclass,
                        'rejoyce_security.demo_guest_cleanup_permits'::regclass)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE organization_id=$1)',target)
      INTO found_unsafe USING lease.organization_id;
    IF found_unsafe THEN RAISE EXCEPTION 'Demo cleanup found an out-of-scope record' USING ERRCODE='42501'; END IF;
  END LOOP;

  INSERT INTO rejoyce_security.demo_guest_cleanup_permits(transaction_id,organization_id)
    VALUES(txid_current(),lease.organization_id);
  FOREACH target IN ARRAY org_scope LOOP
    EXECUTE format('DELETE FROM %s WHERE organization_id=$1',target) USING lease.organization_id;
  END LOOP;
  DELETE FROM public.organizations WHERE id=lease.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing registered demo organization'; END IF;
  -- Native Auth cascades remove sessions/identities for precisely this synthetic user.
  DELETE FROM auth.users WHERE id=uid AND email=synthetic_email
    AND raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing registered demo Auth identity'; END IF;
  DELETE FROM rejoyce_security.demo_guest_cleanup_permits
    WHERE transaction_id=txid_current() AND organization_id=lease.organization_id;
  DELETE FROM rejoyce_security.demo_guest_workspaces WHERE id=lease.id;
  RETURN true;
END;
$cleanup$;
REVOKE ALL ON FUNCTION rejoyce_security.cleanup_demo_guest_workspace(uuid) FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
-- Scheduler entry point: one organization per run. Invocation needs the
-- project maintenance role; it is not registered with PostgREST.
CREATE FUNCTION rejoyce_security.cleanup_next_demo_guest() RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='1s' AS $next$
DECLARE candidate uuid; failure text;
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Demo cleanup requires project maintenance authorization' USING ERRCODE='42501';
  END IF;
  SELECT id INTO candidate FROM rejoyce_security.demo_guest_workspaces
    WHERE (cleanup_retry_after IS NULL OR cleanup_retry_after < clock_timestamp())
      AND ((expires_at < clock_timestamp()-interval '1 hour')
       OR (organization_id IS NULL AND requested_at < clock_timestamp()-interval '2 hours'))
    ORDER BY requested_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF candidate IS NULL THEN RETURN 'nothing_due'; END IF;
  BEGIN
    IF rejoyce_security.cleanup_demo_guest_workspace(candidate) THEN RETURN 'removed_one'; END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS failure = RETURNED_SQLSTATE;
    UPDATE rejoyce_security.demo_guest_workspaces SET cleanup_retry_after=clock_timestamp()+interval '1 hour',
      cleanup_error_code=failure WHERE id=candidate;
    RAISE WARNING 'Demo cleanup skipped a workspace (SQLSTATE %); operator review needed',failure;
    RETURN 'needs_review';
  END;
  RETURN 'nothing_due';
END;
$next$;
REVOKE ALL ON FUNCTION rejoyce_security.cleanup_next_demo_guest() FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
COMMIT;
