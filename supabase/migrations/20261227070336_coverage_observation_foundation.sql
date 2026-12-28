BEGIN;
-- Manual aggregate observations only. No roster, schedule, branch visits, staff
-- qualifications, attendance state or meal data is inferred or mutated.
CREATE TABLE rejoyce_security.coverage_site_versions (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 100),
 reported_capacity integer CHECK(reported_capacity BETWEEN 0 AND 10000),
 active boolean NOT NULL, recorded_at timestamptz NOT NULL, actor_id uuid NOT NULL, actor_name text NOT NULL,
 PRIMARY KEY(organization_id,id,version)
);
CREATE TABLE rejoyce_security.coverage_room_versions (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 site_id uuid NOT NULL, site_version integer NOT NULL,
 branch_id uuid NOT NULL, class_id uuid,
 branch_name text NOT NULL, class_name text,
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 100),
 reported_capacity integer CHECK(reported_capacity BETWEEN 0 AND 10000),
 active boolean NOT NULL, recorded_at timestamptz NOT NULL, actor_id uuid NOT NULL, actor_name text NOT NULL,
 PRIMARY KEY(organization_id,id,version),
 FOREIGN KEY(organization_id,site_id,site_version) REFERENCES rejoyce_security.coverage_site_versions(organization_id,id,version),
 FOREIGN KEY(branch_id,organization_id) REFERENCES public.organization_locations(id,organization_id),
 FOREIGN KEY(class_id,organization_id) REFERENCES rejoyce_security.activity_classes(id,organization_id)
);
CREATE TABLE rejoyce_security.coverage_observation_versions (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 room_id uuid NOT NULL, room_version integer NOT NULL,
 site_id uuid NOT NULL, site_version integer NOT NULL,
 observed_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL, timezone text NOT NULL,
 children_count integer CHECK(children_count BETWEEN 0 AND 10000),
 supervising_count integer CHECK(supervising_count BETWEEN 0 AND 10000),
 reason text CHECK(reason IN ('count_entry_error','unknown_status_error')),
 actor_id uuid NOT NULL, actor_name text NOT NULL,
 PRIMARY KEY(organization_id,id,version),
 FOREIGN KEY(organization_id,room_id,room_version) REFERENCES rejoyce_security.coverage_room_versions(organization_id,id,version),
 FOREIGN KEY(organization_id,site_id,site_version) REFERENCES rejoyce_security.coverage_site_versions(organization_id,id,version),
 CHECK(recorded_at>=observed_at AND ((version=1 AND reason IS NULL) OR (version>1 AND reason IS NOT NULL)))
);
CREATE INDEX coverage_room_observations ON rejoyce_security.coverage_observation_versions(organization_id,room_id,observed_at DESC,id,version DESC);
CREATE TABLE rejoyce_security.coverage_operations (
 organization_id uuid NOT NULL REFERENCES public.organizations(id), operation_id uuid NOT NULL,
 actor_id uuid NOT NULL, request jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(organization_id,operation_id)
);
-- Source ledgers are private and append only. No application deletion, even for owner.
CREATE FUNCTION rejoyce_security.coverage_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Coverage history is append-only' USING ERRCODE='42501'; END $$;
DO $guard$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['coverage_site_versions','coverage_room_versions','coverage_observation_versions','coverage_operations'] LOOP
  EXECUTE format('ALTER TABLE rejoyce_security.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON rejoyce_security.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('CREATE TRIGGER coverage_immutable BEFORE UPDATE OR DELETE ON rejoyce_security.%I FOR EACH ROW EXECUTE FUNCTION rejoyce_security.coverage_immutable()',t);
 END LOOP;
END $guard$;
REVOKE ALL ON FUNCTION rejoyce_security.coverage_immutable() FROM PUBLIC,anon,authenticated;
-- Deliberate owner-only pilot. Demo project must not produce new ledger rows
-- until explicit retention integration. This is a server-side environment
-- distinction based on the actual dedicated demo-only relation, not a Host header.
CREATE FUNCTION rejoyce_security.require_coverage_owner(p_org uuid,p_user uuid,p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 IF p_org IS NULL OR p_user IS NULL OR p_org IS DISTINCT FROM public.current_organization_id()
   OR p_user IS DISTINCT FROM auth.uid() OR public.is_organization_owner() IS DISTINCT FROM true
   OR public.can_access_reports() IS DISTINCT FROM true
   OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user AND u.organization_id=p_org AND u.role='owner' AND u.status='active')
   OR to_regclass('rejoyce_security.demo_guest_workspaces') IS NOT NULL
   OR (p_write AND rejoyce_security.organization_can_write(p_org) IS DISTINCT FROM true)
 THEN RAISE EXCEPTION 'Coverage pilot is available to authorized customer owners only' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION rejoyce_security.require_coverage_owner(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION rejoyce_security.coverage_workspace(p_org uuid,p_user uuid,p_room uuid,p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE sites jsonb; rooms jsonb; branches jsonb; classes jsonb; history jsonb; tz text;
BEGIN
 PERFORM rejoyce_security.require_coverage_owner(p_org,p_user,false);
 IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid history page' USING ERRCODE='22023'; END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=p_org;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.label,q.id),'[]') INTO sites FROM
  (SELECT DISTINCT ON(id) id,version,label,reported_capacity,active,recorded_at FROM rejoyce_security.coverage_site_versions WHERE organization_id=p_org ORDER BY id,version DESC) q;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.label,q.id),'[]') INTO rooms FROM (
  SELECT r.id,r.version,r.site_id,s.version AS site_version,s.label AS site_label,s.active AS site_active,
    r.branch_id,r.branch_name,r.class_id,r.class_name,r.label,r.reported_capacity,r.active,r.recorded_at,
    coalesce(b.active,false) AND (r.class_id IS NULL OR coalesce(c.active AND c.branch_id=r.branch_id,false)) AS mapping_active,
    CASE WHEN o.id IS NOT NULL THEN to_jsonb(o)-'organization_id'-'actor_id' END latest
  FROM (SELECT DISTINCT ON(id) * FROM rejoyce_security.coverage_room_versions WHERE organization_id=p_org ORDER BY id,version DESC) r
  JOIN LATERAL (SELECT * FROM rejoyce_security.coverage_site_versions WHERE organization_id=p_org AND id=r.site_id ORDER BY version DESC LIMIT 1) s ON true
  LEFT JOIN public.organization_locations b ON b.id=r.branch_id AND b.organization_id=p_org
  LEFT JOIN rejoyce_security.activity_classes c ON c.id=r.class_id AND c.organization_id=p_org
  LEFT JOIN LATERAL (SELECT v.* FROM rejoyce_security.coverage_observation_versions v WHERE v.organization_id=p_org AND v.room_id=r.id ORDER BY v.observed_at DESC,v.id,v.version DESC LIMIT 1) o ON true
 )q;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') INTO branches FROM (SELECT id,name FROM public.organization_locations WHERE organization_id=p_org AND active ORDER BY name,id LIMIT 101)q;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') INTO classes FROM (SELECT id,name,branch_id FROM rejoyce_security.activity_classes WHERE organization_id=p_org AND active ORDER BY name,id LIMIT 101)q;
 IF p_room IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rejoyce_security.coverage_room_versions WHERE organization_id=p_org AND id=p_room) THEN
  RAISE EXCEPTION 'Room unavailable' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.observed_at DESC,q.id,q.version DESC),'[]') INTO history FROM (
  SELECT v.id,v.version,v.room_version,v.site_version,v.observed_at,v.recorded_at,v.timezone,v.children_count,v.supervising_count,v.reason,v.actor_name,
    r.label room_label,r.reported_capacity room_capacity,s.label site_label,s.reported_capacity site_capacity,r.branch_name,r.class_name
  FROM rejoyce_security.coverage_observation_versions v
  JOIN rejoyce_security.coverage_room_versions r ON (r.organization_id,r.id,r.version)=(v.organization_id,v.room_id,v.room_version)
  JOIN rejoyce_security.coverage_site_versions s ON (s.organization_id,s.id,s.version)=(v.organization_id,v.site_id,v.site_version)
  WHERE v.organization_id=p_org AND v.room_id=p_room ORDER BY v.observed_at DESC,v.id,v.version DESC LIMIT 31 OFFSET p_page*30
 )q;
 RETURN jsonb_build_object('organizationId',p_org,'userId',p_user,'asOf',statement_timestamp(),'timezone',tz,'canWrite',rejoyce_security.organization_can_write(p_org),
  'sites',sites,'rooms',rooms,'branches',branches,'classes',classes,'room',p_room,'page',p_page,
  'historyHasMore',jsonb_array_length(history)>30,'history',CASE WHEN jsonb_array_length(history)>30 THEN history-30 ELSE history END);
END $$;
CREATE FUNCTION public.coverage_workspace(p_org uuid,p_user uuid,p_room uuid,p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.coverage_workspace(p_org,p_user,p_room,p_page)
$$;
-- Typed JSON keys checked exactly, no narratives or credentials; operation receipt
-- ensures interrupted requests can safely be retried with matching actor/payload.
CREATE FUNCTION rejoyce_security.coverage_save(p_org uuid,p_user uuid,p_op uuid,p_kind text,p_id uuid,p_expected integer,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE req jsonb; prev rejoyce_security.coverage_operations%rowtype; site rejoyce_security.coverage_site_versions%rowtype;
 room rejoyce_security.coverage_room_versions%rowtype; observation rejoyce_security.coverage_observation_versions%rowtype;
 instant timestamptz; actor_name text; tz text; requested_label text; capacity integer; desired_active boolean; branch uuid; classroom uuid; branch_label text; class_label text;
 child_count integer; staff_count integer; reason text; site_id uuid; version integer; receipt jsonb;
BEGIN
 PERFORM rejoyce_security.require_coverage_owner(p_org,p_user,true);
 IF p_op IS NULL OR p_id IS NULL OR p_expected IS NULL OR p_expected<0 OR p_kind IS NULL OR p_kind NOT IN ('site','room','observation','correction')
  OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>1500 THEN RAISE EXCEPTION 'Invalid coverage request' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Coverage writes require a fresh read-committed transaction' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=p_org FOR UPDATE;
 PERFORM rejoyce_security.require_coverage_owner(p_org,p_user,true);
 req:=jsonb_build_object('kind',p_kind,'id',p_id,'expected',p_expected,'payload',p_payload);
 SELECT * INTO prev FROM rejoyce_security.coverage_operations WHERE organization_id=p_org AND operation_id=p_op;
 IF FOUND THEN
  IF prev.actor_id<>p_user OR prev.request IS DISTINCT FROM req THEN RAISE EXCEPTION 'Different coverage operation; reload' USING ERRCODE='40001'; END IF;
  RETURN prev.receipt;
 END IF;
 instant:=clock_timestamp();
 SELECT coalesce(nullif(btrim(full_name),''),'Owner') INTO actor_name FROM public.users WHERE organization_id=p_org AND public.users.id=p_user;
 IF p_kind IN ('site','room') THEN
  IF NOT (p_payload ?& ARRAY['label','capacity','active']) OR jsonb_typeof(p_payload->'label')<>'string'
    OR jsonb_typeof(p_payload->'active')<>'boolean' OR jsonb_typeof(p_payload->'capacity') NOT IN ('number','null')
    OR (p_payload->>'capacity' IS NOT NULL AND p_payload->>'capacity' !~ '^[0-9]{1,5}$') THEN RAISE EXCEPTION 'Enter a label and whole capacity or unknown' USING ERRCODE='22023'; END IF;
  requested_label:=btrim(p_payload->>'label'); capacity:=(p_payload->>'capacity')::integer; desired_active:=(p_payload->>'active')::boolean;
  IF length(requested_label) NOT BETWEEN 1 AND 100 OR capacity>10000 THEN RAISE EXCEPTION 'Coverage label or capacity out of range' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_kind='site' THEN
  IF p_payload-ARRAY['label','capacity','active']<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid site fields' USING ERRCODE='22023'; END IF;
  SELECT v.* INTO site FROM rejoyce_security.coverage_site_versions v WHERE v.organization_id=p_org AND v.id=p_id ORDER BY v.version DESC LIMIT 1;
  IF coalesce(site.version,0)<>p_expected THEN RAISE EXCEPTION 'Site changed; reload before saving' USING ERRCODE='40001'; END IF;
  IF p_expected=0 AND (SELECT count(*) FROM rejoyce_security.coverage_site_versions v WHERE v.organization_id=p_org AND v.version=1)>=100 THEN RAISE EXCEPTION 'Site pilot directory limit reached' USING ERRCODE='22023'; END IF;
  IF NOT desired_active AND EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(v.id) v.active,v.site_id FROM rejoyce_security.coverage_room_versions v WHERE v.organization_id=p_org ORDER BY v.id,v.version DESC) r WHERE r.site_id=p_id AND r.active) THEN RAISE EXCEPTION 'Retire rooms before retiring site; this does not confirm departure' USING ERRCODE='22023'; END IF;
  IF desired_active AND EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(v.id) v.id,v.active,v.label FROM rejoyce_security.coverage_site_versions v WHERE v.organization_id=p_org ORDER BY v.id,v.version DESC) q
    WHERE q.id<>p_id AND q.active AND lower(q.label)=lower(requested_label)) THEN RAISE EXCEPTION 'Use a distinct name for each active site' USING ERRCODE='22023'; END IF;
  version:=p_expected+1;
  INSERT INTO rejoyce_security.coverage_site_versions VALUES(p_org,p_id,version,requested_label,capacity,desired_active,instant,p_user,actor_name);
 ELSIF p_kind='room' THEN
  IF NOT (p_payload ?& ARRAY['site','siteVersion','branch','class']) OR p_payload-ARRAY['label','capacity','active','site','siteVersion','branch','class']<>'{}'::jsonb
   OR jsonb_typeof(p_payload->'site')<>'string' OR jsonb_typeof(p_payload->'branch')<>'string' OR jsonb_typeof(p_payload->'class') NOT IN ('string','null')
   OR jsonb_typeof(p_payload->'siteVersion')<>'number' OR p_payload->>'siteVersion' !~ '^[0-9]{1,9}$' THEN RAISE EXCEPTION 'Invalid room mapping' USING ERRCODE='22023'; END IF;
  site_id:=(p_payload->>'site')::uuid; branch:=(p_payload->>'branch')::uuid; classroom:=(p_payload->>'class')::uuid;
  SELECT v.* INTO room FROM rejoyce_security.coverage_room_versions v WHERE v.organization_id=p_org AND v.id=p_id ORDER BY v.version DESC LIMIT 1;
  IF coalesce(room.version,0)<>p_expected THEN RAISE EXCEPTION 'Room changed; reload before saving' USING ERRCODE='40001'; END IF;
  IF p_expected>0 AND (room.site_id<>site_id OR room.branch_id<>branch) THEN RAISE EXCEPTION 'Physical room site/branch identity cannot be moved; create a separate room' USING ERRCODE='22023'; END IF;
  IF p_expected=0 AND (SELECT count(*) FROM rejoyce_security.coverage_room_versions v WHERE v.organization_id=p_org AND v.version=1)>=100 THEN RAISE EXCEPTION 'Room pilot directory limit reached' USING ERRCODE='22023'; END IF;
  SELECT v.* INTO site FROM rejoyce_security.coverage_site_versions v WHERE v.organization_id=p_org AND v.id=site_id ORDER BY v.version DESC LIMIT 1;
  IF site.id IS NULL OR site.version IS DISTINCT FROM (p_payload->>'siteVersion')::integer OR (desired_active AND NOT site.active) THEN RAISE EXCEPTION 'Site unavailable or changed' USING ERRCODE='40001'; END IF;
  SELECT b.name INTO branch_label FROM public.organization_locations b WHERE b.organization_id=p_org AND b.id=branch AND (b.active OR NOT desired_active) FOR SHARE;
  IF branch_label IS NULL THEN RAISE EXCEPTION 'Branch unavailable' USING ERRCODE='42501'; END IF;
  IF classroom IS NOT NULL THEN
   SELECT c.name INTO class_label FROM rejoyce_security.activity_classes c WHERE c.organization_id=p_org AND c.id=classroom AND c.branch_id=branch AND (c.active OR NOT desired_active) FOR SHARE;
   IF class_label IS NULL THEN RAISE EXCEPTION 'Class unavailable in this branch' USING ERRCODE='42501'; END IF;
  END IF;
  IF desired_active AND EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(v.id) v.id,v.site_id,v.active,v.label FROM rejoyce_security.coverage_room_versions v WHERE v.organization_id=p_org ORDER BY v.id,v.version DESC) q
    WHERE q.id<>p_id AND q.site_id=site.id AND q.active AND lower(q.label)=lower(requested_label)) THEN RAISE EXCEPTION 'Use a distinct name for each active room in this site' USING ERRCODE='22023'; END IF;
  version:=p_expected+1;
  INSERT INTO rejoyce_security.coverage_room_versions VALUES(p_org,p_id,version,site_id,site.version,branch,classroom,branch_label,class_label,requested_label,capacity,desired_active,instant,p_user,actor_name);
 ELSE
  IF NOT (p_payload ?& ARRAY['children','supervising','confirmed']) OR p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb
   OR jsonb_typeof(p_payload->'children') NOT IN ('number','null') OR jsonb_typeof(p_payload->'supervising') NOT IN ('number','null')
   OR (p_payload->>'children' IS NOT NULL AND p_payload->>'children' !~ '^[0-9]{1,5}$')
   OR (p_payload->>'supervising' IS NOT NULL AND p_payload->>'supervising' !~ '^[0-9]{1,5}$') THEN RAISE EXCEPTION 'Confirm manually observed whole counts or unknown' USING ERRCODE='22023'; END IF;
  child_count:=(p_payload->>'children')::integer; staff_count:=(p_payload->>'supervising')::integer;
  IF child_count>10000 OR staff_count>10000 THEN RAISE EXCEPTION 'Count out of range' USING ERRCODE='22023'; END IF;
  IF p_kind='observation' THEN
   IF NOT (p_payload ?& ARRAY['room','roomVersion','siteVersion']) OR p_payload-ARRAY['children','supervising','confirmed','room','roomVersion','siteVersion']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'room')<>'string' OR p_payload->>'roomVersion' !~ '^[0-9]{1,9}$' OR p_payload->>'siteVersion' !~ '^[0-9]{1,9}$'
    OR p_expected<>0 THEN RAISE EXCEPTION 'Invalid observation mapping' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM rejoyce_security.coverage_observation_versions v WHERE v.organization_id=p_org AND v.id=p_id) THEN RAISE EXCEPTION 'Observation already exists' USING ERRCODE='40001'; END IF;
   SELECT v.* INTO room FROM rejoyce_security.coverage_room_versions v WHERE v.organization_id=p_org AND v.id=(p_payload->>'room')::uuid ORDER BY v.version DESC LIMIT 1;
   IF room.id IS NULL OR NOT room.active OR room.version IS DISTINCT FROM (p_payload->>'roomVersion')::integer
    OR NOT EXISTS(SELECT 1 FROM public.organization_locations b WHERE b.organization_id=p_org AND b.id=room.branch_id AND b.active)
    OR (room.class_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rejoyce_security.activity_classes c WHERE c.organization_id=p_org AND c.id=room.class_id AND c.branch_id=room.branch_id AND c.active)) THEN RAISE EXCEPTION 'Room mapping changed or is unavailable' USING ERRCODE='40001'; END IF;
   PERFORM 1 FROM public.organization_locations b WHERE b.organization_id=p_org AND b.id=room.branch_id AND b.active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Branch changed; reload' USING ERRCODE='40001'; END IF;
   IF room.class_id IS NOT NULL THEN
    PERFORM 1 FROM rejoyce_security.activity_classes c WHERE c.organization_id=p_org AND c.id=room.class_id AND c.branch_id=room.branch_id AND c.active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Class mapping changed; reload' USING ERRCODE='40001'; END IF;
   END IF;
   SELECT v.* INTO site FROM rejoyce_security.coverage_site_versions v WHERE v.organization_id=p_org AND v.id=room.site_id ORDER BY v.version DESC LIMIT 1;
   IF NOT site.active OR site.version IS DISTINCT FROM (p_payload->>'siteVersion')::integer THEN RAISE EXCEPTION 'Site mapping changed' USING ERRCODE='40001'; END IF;
   SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=p_org;
   IF tz IS NULL THEN RAISE EXCEPTION 'Configure reporting timezone first' USING ERRCODE='22023'; END IF;
   version:=1;
   INSERT INTO rejoyce_security.coverage_observation_versions VALUES(p_org,p_id,version,room.id,room.version,site.id,site.version,instant,instant,tz,child_count,staff_count,NULL,p_user,actor_name);
  ELSE
   IF NOT (p_payload ? 'reason') OR p_payload-ARRAY['children','supervising','confirmed','reason']<>'{}'::jsonb
    OR p_payload->>'reason' IS NULL OR p_payload->>'reason' NOT IN ('count_entry_error','unknown_status_error') THEN RAISE EXCEPTION 'Choose a correction reason' USING ERRCODE='22023'; END IF;
   reason:=p_payload->>'reason';
   SELECT v.* INTO observation FROM rejoyce_security.coverage_observation_versions v WHERE v.organization_id=p_org AND v.id=p_id ORDER BY v.version DESC LIMIT 1;
   IF observation.id IS NULL OR observation.version<>p_expected THEN RAISE EXCEPTION 'Observation unavailable or changed; reload' USING ERRCODE='40001'; END IF;
   IF observation.children_count IS NOT DISTINCT FROM child_count AND observation.supervising_count IS NOT DISTINCT FROM staff_count THEN RAISE EXCEPTION 'Correction must change a count' USING ERRCODE='22023'; END IF;
   version:=p_expected+1;
   INSERT INTO rejoyce_security.coverage_observation_versions VALUES(p_org,p_id,version,observation.room_id,observation.room_version,observation.site_id,observation.site_version,
    observation.observed_at,instant,observation.timezone,child_count,staff_count,reason,p_user,actor_name);
  END IF;
 END IF;
 receipt:=jsonb_build_object('organizationId',p_org,'userId',p_user,'id',p_id,'version',version,'recordedAt',instant);
 INSERT INTO rejoyce_security.coverage_operations VALUES(p_org,p_op,p_user,req,receipt);
 RETURN receipt;
END $$;
CREATE FUNCTION public.coverage_save(p_org uuid,p_user uuid,p_op uuid,p_kind text,p_id uuid,p_expected integer,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.coverage_save(p_org,p_user,p_op,p_kind,p_id,p_expected,p_payload)
$$;
REVOKE ALL ON FUNCTION public.coverage_workspace(uuid,uuid,uuid,integer),rejoyce_security.coverage_workspace(uuid,uuid,uuid,integer),
 public.coverage_save(uuid,uuid,uuid,text,uuid,integer,jsonb),rejoyce_security.coverage_save(uuid,uuid,uuid,text,uuid,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.coverage_workspace(uuid,uuid,uuid,integer),rejoyce_security.coverage_workspace(uuid,uuid,uuid,integer),
 public.coverage_save(uuid,uuid,uuid,text,uuid,integer,jsonb),rejoyce_security.coverage_save(uuid,uuid,uuid,text,uuid,integer,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
