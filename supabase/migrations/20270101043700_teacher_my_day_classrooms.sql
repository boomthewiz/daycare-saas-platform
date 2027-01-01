BEGIN;
-- Frontline staff need the labels of their own active scheduling rosters.
-- The class-management reader intentionally remains manager-only. This
-- additive metadata reader exposes no children, other staff or attendance.
CREATE FUNCTION rejoyce_security.my_day_classrooms(p_org uuid,p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; actor uuid:=auth.uid(); items jsonb; more boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR org IS DISTINCT FROM p_org OR actor IS DISTINCT FROM p_user OR NOT EXISTS(
  SELECT 1 FROM public.users u WHERE u.id=actor AND u.organization_id=org AND u.status='active'
  AND u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff')
 ) THEN RAISE EXCEPTION 'Classroom roster unavailable' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT c.id,c.name,b.id branch_id,b.name branch_name
  FROM rejoyce_security.activity_class_staff s
  JOIN rejoyce_security.activity_classes c ON c.id=s.class_id AND c.organization_id=s.organization_id
  JOIN public.organization_locations b ON b.id=c.branch_id AND b.organization_id=c.organization_id
  WHERE s.organization_id=org AND s.user_id=actor AND c.active AND b.active
  ORDER BY c.name,b.name,c.id LIMIT 101
 )
 SELECT coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.name,q.branch_name,q.id)
                  FROM (SELECT * FROM candidates ORDER BY name,branch_name,id LIMIT 100) q),'[]'::jsonb),
        (SELECT count(*)>100 FROM candidates)
 INTO items,more;
 RETURN jsonb_build_object('organizationId',org,'userId',actor,'rows',items,'hasMore',more);
END;
$$;
CREATE FUNCTION public.my_day_classrooms(p_org uuid,p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.my_day_classrooms(p_org,p_user)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.my_day_classrooms(uuid,uuid),public.my_day_classrooms(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rejoyce_security.my_day_classrooms(uuid,uuid),public.my_day_classrooms(uuid,uuid) TO authenticated;
COMMENT ON FUNCTION public.my_day_classrooms(uuid,uuid) IS 'Current active staff member scheduling-roster labels only. No child IDs, staff roster, permission changes, or physical-presence assertions.';
NOTIFY pgrst,'reload schema';
COMMIT;
