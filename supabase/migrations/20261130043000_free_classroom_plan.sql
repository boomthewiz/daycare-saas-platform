BEGIN;
-- Separate educator packaging from historical clinical/provider agreements.
CREATE TABLE rejoyce_security.classroom_plans (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 paid_until timestamptz,
 classroom_cap integer DEFAULT 5 CHECK(classroom_cap>=1),
 child_cap integer DEFAULT 50 CHECK(child_cap>=10),
 staff_cap integer DEFAULT 10 CHECK(staff_cap>=2),
 CHECK(paid_until IS NULL OR (isfinite(paid_until) AND classroom_cap IS NOT NULL AND child_cap IS NOT NULL AND staff_cap IS NOT NULL))
);
ALTER TABLE rejoyce_security.classroom_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.classroom_plans FROM PUBLIC,anon,authenticated;
GRANT ALL ON rejoyce_security.classroom_plans TO service_role;
CREATE POLICY server_classroom_plan ON rejoyce_security.classroom_plans TO service_role USING(true) WITH CHECK(true);

CREATE TABLE rejoyce_security.classroom_seat_reservations (
 organization_id uuid NOT NULL REFERENCES public.organizations(id), email text NOT NULL,
 expires_at timestamptz NOT NULL, PRIMARY KEY(organization_id,email)
);
ALTER TABLE rejoyce_security.classroom_seat_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.classroom_seat_reservations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION rejoyce_security.classroom_plan_state(p_org uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('tier',CASE WHEN paid_until>statement_timestamp() THEN 'paid' ELSE 'free' END,
 'paidUntil',paid_until,'limits',jsonb_build_object('locations',1,'classrooms',CASE WHEN paid_until>statement_timestamp() THEN classroom_cap ELSE 1 END,
 'children',CASE WHEN paid_until>statement_timestamp() THEN child_cap ELSE 10 END,
 'staff',CASE WHEN paid_until>statement_timestamp() THEN staff_cap ELSE 2 END),
 'usage',jsonb_build_object('locations',(SELECT count(*) FROM public.organization_locations WHERE organization_id=p_org AND active),'classrooms',(SELECT count(*) FROM rejoyce_security.activity_classes WHERE organization_id=p_org AND active),
 'children',(SELECT count(*) FROM public.clients WHERE organization_id=p_org AND status='active'),
 'staff',(SELECT count(*) FROM public.users WHERE organization_id=p_org AND status IN ('active','invited','locked')) +
 (SELECT count(*) FROM rejoyce_security.classroom_seat_reservations r WHERE r.organization_id=p_org AND r.expires_at>clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.organization_id=p_org AND lower(u.email)=r.email AND u.status IN ('active','invited','locked')))))
 FROM rejoyce_security.classroom_plans WHERE organization_id=p_org
$$;
REVOKE ALL ON FUNCTION rejoyce_security.classroom_plan_state(uuid) FROM PUBLIC,anon,authenticated;

-- Only new childcare/school signups select the new packaging. Existing contracts
-- and their saved trial/payment dates are deliberately not rewritten.
CREATE FUNCTION rejoyce_security.bootstrap_classroom_plan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.organizations WHERE id=NEW.organization_id AND organization_type IN ('Childcare Center','School')) THEN
  INSERT INTO rejoyce_security.classroom_plans(organization_id) VALUES(NEW.organization_id);
  NEW.plan_version:='classroom-free-2026-11';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER classroom_plan_bootstrap BEFORE INSERT ON rejoyce_security.organization_subscriptions FOR EACH ROW EXECUTE FUNCTION rejoyce_security.bootstrap_classroom_plan();
REVOKE ALL ON FUNCTION rejoyce_security.bootstrap_classroom_plan() FROM PUBLIC,anon,authenticated;

CREATE TABLE rejoyce_security.classroom_reduction_permits (transaction_id bigint, organization_id uuid, PRIMARY KEY(transaction_id,organization_id));
ALTER TABLE rejoyce_security.classroom_reduction_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.classroom_reduction_permits FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION rejoyce_security.organization_can_write(uuid) RENAME TO organization_can_write_before_classroom;
CREATE FUNCTION rejoyce_security.organization_can_write(p_organization_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM rejoyce_security.classroom_plans WHERE organization_id=p_organization_id) THEN
 EXISTS(SELECT 1 FROM rejoyce_security.classroom_reduction_permits WHERE organization_id=p_organization_id AND transaction_id=txid_current())
 OR NOT EXISTS(SELECT 1 FROM jsonb_each(rejoyce_security.classroom_plan_state(p_organization_id)->'limits') c WHERE (rejoyce_security.classroom_plan_state(p_organization_id)->'usage'->>c.key)::integer>c.value::text::integer)
 ELSE rejoyce_security.organization_can_write_before_classroom(p_organization_id) END
$$;
REVOKE ALL ON FUNCTION rejoyce_security.organization_can_write_before_classroom(uuid),rejoyce_security.organization_can_write(uuid) FROM PUBLIC,anon,authenticated;

-- Serialize capacity changes on the organization row, including service-role
-- invitation callbacks and direct REST writes. Pending/locked staff reserve seats.
CREATE FUNCTION rejoyce_security.guard_classroom_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; state jsonb; resource text; entering boolean; before_row jsonb; after_row jsonb; cap integer; used integer;
BEGIN
 after_row:=to_jsonb(NEW); IF TG_OP='UPDATE' THEN before_row:=to_jsonb(OLD); END IF;
 org:=(after_row->>'organization_id')::uuid;
 IF org IS NULL THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 IF TG_TABLE_NAME='users' AND after_row->>'status' IN ('active','invited','locked') THEN
  DELETE FROM rejoyce_security.classroom_seat_reservations WHERE organization_id=org AND email=lower(after_row->>'email');
 END IF;
 state:=rejoyce_security.classroom_plan_state(org); IF state IS NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME IN ('activity_classes','organization_locations') THEN
  resource:=CASE WHEN TG_TABLE_NAME='activity_classes' THEN 'classrooms' ELSE 'locations' END; entering:=(after_row->>'active')::boolean AND (TG_OP='INSERT' OR NOT (before_row->>'active')::boolean OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 ELSIF TG_TABLE_NAME='clients' THEN
  resource:='children'; entering:=after_row->>'status'='active' AND (TG_OP='INSERT' OR before_row->>'status'<>'active' OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 ELSE
  resource:='staff'; entering:=after_row->>'status' IN ('active','invited','locked') AND (TG_OP='INSERT' OR before_row->>'status' NOT IN ('active','invited','locked') OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 END IF;
 cap:=(state->'limits'->>resource)::integer;used:=(state->'usage'->>resource)::integer;
 IF entering AND used>=cap THEN RAISE EXCEPTION 'Plan limit reached: % of % % seats used. Review your plan before adding more. Your entered work has not been cleared.',used,cap,resource USING ERRCODE='P4021'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.guard_classroom_capacity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER classroom_capacity BEFORE INSERT OR UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_classroom_capacity();
CREATE TRIGGER classroom_capacity BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_classroom_capacity();
CREATE TRIGGER classroom_capacity BEFORE INSERT OR UPDATE ON rejoyce_security.activity_classes FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_classroom_capacity();

CREATE TRIGGER classroom_capacity BEFORE INSERT OR UPDATE ON public.organization_locations FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_classroom_capacity();

ALTER FUNCTION rejoyce_security.subscription_access(uuid) RENAME TO subscription_access_before_classroom;
CREATE FUNCTION rejoyce_security.subscription_access(p_session_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; state jsonb;
BEGIN
 result:=rejoyce_security.subscription_access_before_classroom(p_session_id);
 state:=rejoyce_security.classroom_plan_state(public.current_organization_id());
 RETURN result||jsonb_build_object('classroomPlan',state);
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.subscription_access_before_classroom(uuid),rejoyce_security.subscription_access(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rejoyce_security.subscription_access(uuid) TO authenticated;
-- Reserve a staff seat before invoking the external Auth email service. This
-- closes the concurrent-invite gap; uncertain deliveries retain a short hold.
CREATE FUNCTION public.reserve_classroom_staff_seat(p_user_id uuid,p_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; state jsonb;
BEGIN
 SELECT organization_id INTO org FROM public.users WHERE id=p_user_id AND status='active';
 IF org IS NULL THEN RAISE EXCEPTION 'Organization unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 state:=rejoyce_security.classroom_plan_state(org); IF state IS NULL THEN RETURN; END IF;
 IF p_email IS NULL OR length(p_email)>254 OR p_email<>lower(btrim(p_email)) THEN RAISE EXCEPTION 'Valid email required'; END IF;
 DELETE FROM rejoyce_security.classroom_seat_reservations WHERE organization_id=org AND expires_at<=clock_timestamp();
 IF EXISTS(SELECT 1 FROM rejoyce_security.classroom_seat_reservations WHERE organization_id=org AND email=p_email) THEN RETURN; END IF;
 IF (state->'usage'->>'staff')::integer >= (state->'limits'->>'staff')::integer THEN
  RAISE EXCEPTION 'Staff account limit reached. The owner and pending invitations count toward your plan. Review your plan before inviting more staff.' USING ERRCODE='P4021';
 END IF;
 INSERT INTO rejoyce_security.classroom_seat_reservations VALUES(org,p_email,clock_timestamp()+interval '30 minutes');
END $$;
REVOKE ALL ON FUNCTION public.reserve_classroom_staff_seat(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_classroom_staff_seat(uuid,text) TO service_role;
-- Only implemented operational enhancements are premium. Read/history/export
-- and scope/security management are never blocked by this feature gate.
CREATE FUNCTION rejoyce_security.guard_paid_meal_workflow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE state jsonb;
BEGIN
 state:=rejoyce_security.classroom_plan_state(NEW.organization_id);
 IF state IS NULL OR state->>'tier'='paid' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='meal_service_details' THEN
  IF NEW.program_staff_meals IS NULL AND NEW.non_program_meals IS NULL THEN RETURN NEW; END IF;
 ELSIF NEW.reviewed_at IS NULL OR NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at THEN RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Meal review and service counts require the Center plan ($49 USD/month). Your records remain available to view and export.' USING ERRCODE='P4021';
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.guard_paid_meal_workflow() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER paid_meal_review BEFORE UPDATE ON rejoyce_security.meal_records FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_paid_meal_workflow();
CREATE TRIGGER paid_meal_counts BEFORE INSERT OR UPDATE ON rejoyce_security.meal_service_details FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_paid_meal_workflow();
CREATE FUNCTION public.classroom_selection_context() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 SELECT organization_id INTO org FROM public.users WHERE id=auth.uid() AND status='active' AND role='owner';
 IF org IS NULL THEN RAISE EXCEPTION 'Organization owner required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('ownerId',auth.uid(),'branches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name)),'[]') FROM public.organization_locations WHERE organization_id=org AND active),
 'classes',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'branchId',branch_id)),'[]') FROM rejoyce_security.activity_classes WHERE organization_id=org AND active),
 'children',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',first_name)),'[]') FROM public.clients WHERE organization_id=org AND status='active'),
 'staff',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name)),'[]') FROM public.users WHERE organization_id=org AND status IN ('active','invited','locked') AND id<>auth.uid()));
END $$;
CREATE FUNCTION public.select_free_classroom(p_branch uuid,p_class uuid,p_children uuid[],p_staff uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 SELECT organization_id INTO org FROM public.users WHERE id=auth.uid() AND status='active' AND role='owner';
 IF org IS NULL THEN RAISE EXCEPTION 'Organization owner required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 IF (rejoyce_security.classroom_plan_state(org)->>'tier') IS DISTINCT FROM 'free' THEN RAISE EXCEPTION 'Free classroom selection is unavailable'; END IF;
 IF p_children IS NULL OR p_staff IS NULL OR cardinality(p_children)>10 OR cardinality(p_staff)>1 OR array_position(p_children,NULL) IS NOT NULL OR array_position(p_staff,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Select up to 10 children and one teammate. The owner keeps the second staff seat.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organization_locations WHERE id=p_branch AND organization_id=org AND active) OR
 (p_class IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rejoyce_security.activity_classes WHERE id=p_class AND organization_id=org AND active AND branch_id=p_branch)) OR
 EXISTS(SELECT 1 FROM unnest(p_children) x WHERE NOT EXISTS(SELECT 1 FROM public.clients WHERE id=x AND organization_id=org AND status='active')) OR
 EXISTS(SELECT 1 FROM unnest(p_staff) x WHERE NOT EXISTS(SELECT 1 FROM public.users WHERE id=x AND organization_id=org AND status IN ('active','invited','locked') AND id<>auth.uid())) THEN RAISE EXCEPTION 'Selection changed or is unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO rejoyce_security.classroom_reduction_permits VALUES(txid_current(),org);
 UPDATE public.clients SET status='inactive' WHERE organization_id=org AND status='active' AND NOT(id=ANY(p_children));
 UPDATE public.users SET status='inactive' WHERE organization_id=org AND id<>auth.uid() AND status IN ('active','invited','locked') AND NOT(id=ANY(p_staff));
 UPDATE rejoyce_security.activity_classes SET active=false,version=version+1 WHERE organization_id=org AND active AND id IS DISTINCT FROM p_class;
 UPDATE public.organization_locations SET active=false WHERE organization_id=org AND active AND id<>p_branch;
 DELETE FROM rejoyce_security.classroom_seat_reservations WHERE organization_id=org;
 DELETE FROM rejoyce_security.classroom_reduction_permits WHERE organization_id=org AND transaction_id=txid_current();
END $$;
REVOKE ALL ON FUNCTION public.classroom_selection_context(),public.select_free_classroom(uuid,uuid,uuid[],uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.classroom_selection_context(),public.select_free_classroom(uuid,uuid,uuid[],uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
