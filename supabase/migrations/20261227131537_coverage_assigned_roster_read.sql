BEGIN;
-- Current explicit class assignments, not people associated with aggregate
-- observations. No writes, inferred room presence, attendance or eligibility.
CREATE FUNCTION rejoyce_security.coverage_assigned_roster(
 p_org uuid,p_user uuid,p_room uuid,p_room_version integer,p_site_version integer,p_class uuid,p_kind text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE room rejoyce_security.coverage_room_versions%rowtype;
 site rejoyce_security.coverage_site_versions%rowtype;
 classroom rejoyce_security.activity_classes%rowtype;
 records jsonb:='[]'; result_status text; max_rows integer; truncated boolean:=false;
BEGIN
 PERFORM rejoyce_security.require_coverage_owner(p_org,p_user,false);
 -- Match the existing activity_class_context class-reading gate as well.
 IF NOT coalesce(public.can_manage_clients() OR public.can_manage_sessions(),false) THEN
  RAISE EXCEPTION 'Class roster access required' USING ERRCODE='42501';
 END IF;
 IF p_room IS NULL OR p_room_version IS NULL OR p_room_version<1 OR p_site_version IS NULL OR p_site_version<1
    OR p_kind IS NULL OR p_kind NOT IN ('children','staff') THEN
  RAISE EXCEPTION 'Choose a room and roster type' USING ERRCODE='22023';
 END IF;
 SELECT v.* INTO room FROM rejoyce_security.coverage_room_versions v
  WHERE v.organization_id=p_org AND v.id=p_room ORDER BY v.version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Room unavailable' USING ERRCODE='42501'; END IF;
 SELECT v.* INTO site FROM rejoyce_security.coverage_site_versions v
  WHERE v.organization_id=p_org AND v.id=room.site_id ORDER BY v.version DESC LIMIT 1;
 IF NOT FOUND OR room.version IS DISTINCT FROM p_room_version OR site.version IS DISTINCT FROM p_site_version
   OR room.class_id IS DISTINCT FROM p_class THEN RAISE EXCEPTION 'Room mapping changed; refresh the board' USING ERRCODE='40001'; END IF;
 IF NOT room.active OR NOT site.active OR NOT EXISTS(
   SELECT 1 FROM public.organization_locations b WHERE b.organization_id=p_org AND b.id=room.branch_id AND b.active
 ) THEN result_status:='inactive_mapping';
 ELSIF room.class_id IS NULL THEN result_status:='unlinked';
 ELSE
  SELECT c.* INTO classroom FROM rejoyce_security.activity_classes c
   WHERE c.organization_id=p_org AND c.id=room.class_id AND c.branch_id=room.branch_id AND c.active;
  IF NOT FOUND THEN result_status:='inactive_mapping';
  ELSE
   result_status:='available';
   IF p_kind='children' THEN
    max_rows:=200;
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') INTO records FROM (
      SELECT c.id,left(coalesce(nullif(btrim(c.preferred_name),''),nullif(btrim(c.first_name),''),'Unnamed student'),150) name
      FROM rejoyce_security.activity_class_children a JOIN public.clients c ON c.id=a.child_id AND c.organization_id=a.organization_id
      WHERE a.organization_id=p_org AND a.class_id=classroom.id AND c.status='active'
       AND EXISTS(SELECT 1 FROM public.client_locations l WHERE l.organization_id=p_org AND l.client_id=c.id AND l.location_id=room.branch_id)
      ORDER BY name,c.id LIMIT 201
    ) q;
   ELSE
    max_rows:=30;
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') INTO records FROM (
      SELECT u.id,left(coalesce(nullif(btrim(u.full_name),''),'Unnamed staff'),150) name,u.role
      FROM rejoyce_security.activity_class_staff a JOIN public.users u ON u.id=a.user_id AND u.organization_id=a.organization_id
      WHERE a.organization_id=p_org AND a.class_id=classroom.id AND u.status='active'
       AND u.role IN ('teacher','educator','therapist','assistant','aide','caregiver','staff')
      ORDER BY name,u.id LIMIT 31
    ) q;
   END IF;
   truncated:=jsonb_array_length(records)>max_rows;
   IF truncated THEN records:=records-max_rows; END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('organizationId',p_org,'userId',p_user,'roomId',room.id,
   'roomVersion',room.version,'siteVersion',site.version,'classId',room.class_id,'kind',p_kind,
   'className',CASE WHEN result_status='available' THEN classroom.name ELSE NULL END,
   'status',result_status,'members',records,'truncated',truncated,'asOf',statement_timestamp());
END $$;
CREATE FUNCTION public.coverage_assigned_roster(
 p_org uuid,p_user uuid,p_room uuid,p_room_version integer,p_site_version integer,p_class uuid,p_kind text
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.coverage_assigned_roster(p_org,p_user,p_room,p_room_version,p_site_version,p_class,p_kind)
$$;
REVOKE ALL ON FUNCTION public.coverage_assigned_roster(uuid,uuid,uuid,integer,integer,uuid,text),
 rejoyce_security.coverage_assigned_roster(uuid,uuid,uuid,integer,integer,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.coverage_assigned_roster(uuid,uuid,uuid,integer,integer,uuid,text),
 rejoyce_security.coverage_assigned_roster(uuid,uuid,uuid,integer,integer,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
