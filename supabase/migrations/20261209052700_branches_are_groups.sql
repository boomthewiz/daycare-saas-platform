BEGIN;
-- Branches remain operational groups, not capacity or billing units. Only drop
-- this plan trigger; tenant, write-access and branch-role policies are unchanged.
DROP TRIGGER classroom_capacity ON public.organization_locations;

CREATE OR REPLACE FUNCTION rejoyce_security.classroom_plan_state(p_org uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('tier',CASE WHEN paid_until>statement_timestamp() THEN 'paid' ELSE 'free' END,
 'paidUntil',paid_until,'limits',jsonb_build_object('classrooms',CASE WHEN paid_until>statement_timestamp() THEN classroom_cap ELSE 1 END,
 'children',CASE WHEN paid_until>statement_timestamp() THEN child_cap ELSE 10 END,
 'staff',CASE WHEN paid_until>statement_timestamp() THEN staff_cap ELSE 2 END),
 'usage',jsonb_build_object('classrooms',(SELECT count(*) FROM rejoyce_security.activity_classes WHERE organization_id=p_org AND active),
 'children',(SELECT count(*) FROM public.clients WHERE organization_id=p_org AND status='active'),
 'staff',(SELECT count(*) FROM public.users WHERE organization_id=p_org AND status IN ('active','invited','locked')) +
 (SELECT count(*) FROM rejoyce_security.classroom_seat_reservations r WHERE r.organization_id=p_org AND r.expires_at>clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM public.users u WHERE u.organization_id=p_org AND lower(u.email)=r.email AND u.status IN ('active','invited','locked')))))
 FROM rejoyce_security.classroom_plans WHERE organization_id=p_org
$$;

CREATE OR REPLACE FUNCTION rejoyce_security.guard_classroom_capacity() RETURNS trigger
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
 IF TG_TABLE_NAME='activity_classes' THEN
  resource:='classrooms'; entering:=(after_row->>'active')::boolean AND (TG_OP='INSERT' OR NOT (before_row->>'active')::boolean OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 ELSIF TG_TABLE_NAME='clients' THEN
  resource:='children'; entering:=after_row->>'status'='active' AND (TG_OP='INSERT' OR before_row->>'status'<>'active' OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 ELSE
  resource:='staff'; entering:=after_row->>'status' IN ('active','invited','locked') AND (TG_OP='INSERT' OR before_row->>'status' NOT IN ('active','invited','locked') OR (before_row->>'organization_id')::uuid IS DISTINCT FROM org);
 END IF;
 cap:=(state->'limits'->>resource)::integer;used:=(state->'usage'->>resource)::integer;
 IF entering AND used>=cap THEN RAISE EXCEPTION 'Plan limit reached: % of % % seats used. Review your plan before adding more. Your entered work has not been cleared.',used,cap,resource USING ERRCODE='P4021'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.select_free_classroom(p_branch uuid,p_class uuid,p_children uuid[],p_staff uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 SELECT organization_id INTO org FROM public.users WHERE id=auth.uid() AND status='active' AND role='owner';
 IF org IS NULL THEN RAISE EXCEPTION 'Organization owner required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 IF (rejoyce_security.classroom_plan_state(org)->>'tier') IS DISTINCT FROM 'free' THEN RAISE EXCEPTION 'Free classroom selection is unavailable'; END IF;
 IF p_children IS NULL OR p_staff IS NULL OR cardinality(p_children)>10 OR cardinality(p_staff)>1 OR array_position(p_children,NULL) IS NOT NULL OR array_position(p_staff,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Select up to 10 children and one teammate. The owner keeps the second staff seat.'; END IF;
 -- Keep the old RPC argument and validate it when supplied by an older client.
 -- It is no longer a capacity choice and never changes branch records.
 IF (p_branch IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.organization_locations WHERE id=p_branch AND organization_id=org AND active)) OR
 (p_class IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM rejoyce_security.activity_classes c JOIN public.organization_locations b
   ON b.id=c.branch_id AND b.organization_id=c.organization_id AND b.active
  WHERE c.id=p_class AND c.organization_id=org AND c.active AND (p_branch IS NULL OR c.branch_id=p_branch)
 )) OR
 EXISTS(SELECT 1 FROM unnest(p_children) x WHERE NOT EXISTS(SELECT 1 FROM public.clients WHERE id=x AND organization_id=org AND status='active')) OR
 EXISTS(SELECT 1 FROM unnest(p_staff) x WHERE NOT EXISTS(SELECT 1 FROM public.users WHERE id=x AND organization_id=org AND status IN ('active','invited','locked') AND id<>auth.uid())) THEN RAISE EXCEPTION 'Selection changed or is unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO rejoyce_security.classroom_reduction_permits VALUES(txid_current(),org);
 UPDATE public.clients SET status='inactive' WHERE organization_id=org AND status='active' AND NOT(id=ANY(p_children));
 UPDATE public.users SET status='inactive' WHERE organization_id=org AND id<>auth.uid() AND status IN ('active','invited','locked') AND NOT(id=ANY(p_staff));
 UPDATE rejoyce_security.activity_classes SET active=false,version=version+1 WHERE organization_id=org AND active AND id IS DISTINCT FROM p_class;
 DELETE FROM rejoyce_security.classroom_seat_reservations WHERE organization_id=org;
 DELETE FROM rejoyce_security.classroom_reduction_permits WHERE organization_id=org AND transaction_id=txid_current();
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
