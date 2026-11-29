BEGIN;
-- Local meal-operations foundation: no eligibility, claim, receipt upload or compliance export.
CREATE TABLE rejoyce_security.meal_scopes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,user_id uuid NOT NULL,branch_id uuid NOT NULL,
 plan_meals boolean NOT NULL,record_meals boolean NOT NULL,review_meals boolean NOT NULL,version integer NOT NULL CHECK(version>0),
 UNIQUE(user_id,branch_id),FOREIGN KEY(user_id,organization_id) REFERENCES public.users(id,organization_id),FOREIGN KEY(branch_id,organization_id) REFERENCES public.organization_locations(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,class_id uuid NOT NULL,branch_id uuid NOT NULL,day date NOT NULL CHECK(isfinite(day)),timezone text NOT NULL,
 revision integer NOT NULL CHECK(revision>0),version integer NOT NULL CHECK(version>0),cancelled_at timestamptz,created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(id,organization_id),FOREIGN KEY(class_id,organization_id) REFERENCES rejoyce_security.activity_classes(id,organization_id),FOREIGN KEY(branch_id,organization_id) REFERENCES public.organization_locations(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_plan_revisions (
 plan_id uuid NOT NULL,organization_id uuid NOT NULL,revision integer NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),kind text NOT NULL CHECK(kind IN ('breakfast','lunch','dinner','snack','other')),
 menu text NOT NULL CHECK(length(btrim(menu)) BETWEEN 1 AND 2000),planned_time time CHECK(planned_time<'24:00'::time),timezone text NOT NULL,
 reason text,saved_by uuid NOT NULL,saved_at timestamptz NOT NULL DEFAULT statement_timestamp(),PRIMARY KEY(plan_id,revision),
 FOREIGN KEY(plan_id,organization_id) REFERENCES rejoyce_security.meal_plans(id,organization_id),FOREIGN KEY(saved_by,organization_id) REFERENCES public.users(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,plan_id uuid NOT NULL UNIQUE,plan_revision integer NOT NULL,
 served_at timestamptz NOT NULL CHECK(isfinite(served_at)),offered_food text NOT NULL CHECK(length(btrim(offered_food)) BETWEEN 1 AND 2000),
 roster jsonb NOT NULL CHECK(jsonb_typeof(roster)='array'),original_class_version integer NOT NULL,roster_class_version integer NOT NULL,acknowledged_class_version integer NOT NULL,
 version integer NOT NULL CHECK(version>0),recorded_by uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 reviewed_by uuid,reviewed_at timestamptz,review_token text,review_note text,
 UNIQUE(id,organization_id),FOREIGN KEY(plan_id,organization_id) REFERENCES rejoyce_security.meal_plans(id,organization_id),FOREIGN KEY(plan_id,plan_revision) REFERENCES rejoyce_security.meal_plan_revisions(plan_id,revision),
 FOREIGN KEY(recorded_by,organization_id) REFERENCES public.users(id,organization_id),FOREIGN KEY(reviewed_by,organization_id) REFERENCES public.users(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_participation (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,meal_id uuid NOT NULL,child_id uuid NOT NULL,child_name text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('participated','did_not_participate','unable_to_confirm')),version integer NOT NULL CHECK(version>0),
 recorded_by uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),reason text,
 UNIQUE(meal_id,child_id),UNIQUE(id,organization_id),FOREIGN KEY(meal_id,organization_id) REFERENCES rejoyce_security.meal_records(id,organization_id),
 FOREIGN KEY(child_id,organization_id) REFERENCES public.clients(id,organization_id),FOREIGN KEY(recorded_by,organization_id) REFERENCES public.users(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,organization_id uuid NOT NULL,record_type text NOT NULL,record_id uuid NOT NULL,
 version integer NOT NULL,action text NOT NULL,actor_id uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),snapshot jsonb NOT NULL,
 FOREIGN KEY(actor_id,organization_id) REFERENCES public.users(id,organization_id)
);
CREATE TABLE rejoyce_security.meal_operations (
 organization_id uuid NOT NULL,actor_id uuid NOT NULL,operation uuid NOT NULL,payload jsonb NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(organization_id,actor_id,operation),
 FOREIGN KEY(actor_id,organization_id) REFERENCES public.users(id,organization_id)
);
CREATE INDEX meal_plan_class_day ON rejoyce_security.meal_plans(organization_id,class_id,day,created_at DESC,id);
CREATE INDEX meal_history_lookup ON rejoyce_security.meal_history(organization_id,record_type,record_id,id DESC);
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['meal_scopes','meal_plans','meal_plan_revisions','meal_records','meal_participation','meal_history','meal_operations'] LOOP EXECUTE format('ALTER TABLE rejoyce_security.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('REVOKE ALL ON rejoyce_security.%I FROM PUBLIC,anon,authenticated',t);END LOOP;
END $$;
REVOKE ALL ON SEQUENCE rejoyce_security.meal_history_id_seq FROM PUBLIC,anon,authenticated;
CREATE FUNCTION rejoyce_security.meal_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE id=auth.uid() AND organization_id=public.current_organization_id() AND role='owner' AND status='active') $$;
CREATE FUNCTION rejoyce_security.meal_allowed(p_branch uuid,p_action text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.organization_locations b WHERE b.id=p_branch AND b.organization_id=public.current_organization_id() AND (rejoyce_security.meal_owner() OR EXISTS(SELECT 1 FROM rejoyce_security.meal_scopes s JOIN public.users u ON u.id=s.user_id AND u.organization_id=s.organization_id AND u.status='active' WHERE s.organization_id=b.organization_id AND s.branch_id=b.id AND s.user_id=auth.uid() AND CASE p_action WHEN 'plan' THEN s.plan_meals WHEN 'record' THEN s.record_meals WHEN 'review' THEN s.review_meals WHEN 'read' THEN s.plan_meals OR s.record_meals OR s.review_meals ELSE false END)))
$$;
CREATE FUNCTION rejoyce_security.meal_roster(p_class uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',coalesce(nullif(c.preferred_name,''),c.first_name)||' '||coalesce(c.last_name,''),'active',c.status='active') ORDER BY c.id),'[]') FROM rejoyce_security.activity_class_children x JOIN public.clients c ON c.id=x.child_id AND c.organization_id=x.organization_id WHERE x.class_id=p_class AND x.organization_id=public.current_organization_id()
$$;
CREATE FUNCTION rejoyce_security.meal_review_token(p_meal uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT md5(jsonb_build_object('version',r.version,'roster',r.roster,'acknowledgedClassVersion',r.acknowledged_class_version,'currentClassVersion',g.version,'results',coalesce((SELECT jsonb_agg(jsonb_build_object('child',p.child_id,'version',p.version) ORDER BY p.child_id) FROM rejoyce_security.meal_participation p WHERE p.meal_id=r.id AND p.organization_id=r.organization_id),'[]'))::text)
 FROM rejoyce_security.meal_records r JOIN rejoyce_security.meal_plans m ON m.id=r.plan_id AND m.organization_id=r.organization_id JOIN rejoyce_security.activity_classes g ON g.id=m.class_id AND g.organization_id=r.organization_id WHERE r.id=p_meal AND r.organization_id=public.current_organization_id()
$$;
REVOKE ALL ON FUNCTION rejoyce_security.meal_owner(),rejoyce_security.meal_allowed(uuid,text),rejoyce_security.meal_roster(uuid),rejoyce_security.meal_review_token(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION rejoyce_security.meal_context() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;owner boolean;tz text;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();owner:=rejoyce_security.meal_owner();IF org IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Active staff account required' USING ERRCODE='42501';END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'owner',owner,'canWrite',rejoyce_security.organization_can_write(org),'timezone',tz,'today',CASE WHEN tz IS NOT NULL THEN (statement_timestamp() AT TIME ZONE tz)::date END,
 'classes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'branchId',g.branch_id,'active',g.active) ORDER BY g.name,g.id) FROM rejoyce_security.activity_classes g WHERE g.organization_id=org AND rejoyce_security.meal_allowed(g.branch_id,'read')),'[]'),
 'branches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'active',b.active) ORDER BY b.name,b.id) FROM public.organization_locations b WHERE b.organization_id=org AND (owner OR rejoyce_security.meal_allowed(b.id,'read'))),'[]'),
 'staff',CASE WHEN owner THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',full_name,'active',status='active') ORDER BY full_name,id) FROM public.users WHERE organization_id=org),'[]') ELSE '[]'::jsonb END,
 'scopes',CASE WHEN owner THEN coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM rejoyce_security.meal_scopes s WHERE organization_id=org),'[]') ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION rejoyce_security.meal_command(p_type text,p_id uuid,p_version integer,p_action text,p_data jsonb,p_operation uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
<<mealwrite>>
DECLARE org uuid;tz text;request jsonb;saved rejoyce_security.meal_operations%rowtype;receipt jsonb;rid uuid;v integer;snapshot jsonb;branch uuid;target uuid;day date;
 g rejoyce_security.activity_classes%rowtype;m rejoyce_security.meal_plans%rowtype;r rejoyce_security.meal_records%rowtype;p rejoyce_security.meal_participation%rowtype;scope_row rejoyce_security.meal_scopes%rowtype;
 child uuid;child_name text;roster jsonb;supplied uuid[];expected uuid[];event_time timestamptz;reason text;token text;permission text;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();IF org IS NULL OR auth.uid() IS NULL OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Staff editing access required' USING ERRCODE='42501';END IF;
 IF p_version IS NULL OR p_version<0 OR p_operation IS NULL OR p_data IS NULL OR jsonb_typeof(p_data)<>'object' OR octet_length(p_data::text)>32000 OR p_type IS NULL OR p_type NOT IN ('scope','plan','record','participation') THEN RAISE EXCEPTION 'Valid versioned meal command required' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM rejoyce_security.require_unlocked();IF public.current_organization_id() IS DISTINCT FROM org OR NOT rejoyce_security.organization_can_write(org) THEN RAISE EXCEPTION 'Meal authority changed' USING ERRCODE='42501';END IF;
 IF p_type='scope' THEN
  IF NOT rejoyce_security.meal_owner() THEN RAISE EXCEPTION 'Owner required to configure meal authority' USING ERRCODE='42501';END IF;
 ELSE
  IF p_type='plan' THEN
   IF p_action='create' THEN SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=(p_data->>'classId')::uuid AND organization_id=org FOR SHARE;
   ELSE SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=p_id AND organization_id=org;SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=m.class_id AND organization_id=org FOR SHARE;END IF;
   permission:='plan';
  ELSE
   IF p_type='record' AND p_action='open' THEN SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=(p_data->>'planId')::uuid AND organization_id=org;
   ELSE
    IF p_type='participation' THEN
     IF p_id IS NULL THEN SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=(p_data->>'mealId')::uuid AND organization_id=org;
     ELSE SELECT * INTO p FROM rejoyce_security.meal_participation WHERE id=p_id AND organization_id=org;SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=p.meal_id AND organization_id=org;END IF;
    ELSE SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=p_id AND organization_id=org;END IF;
    SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=r.plan_id AND organization_id=org;
   END IF;
   SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=m.class_id AND organization_id=org FOR SHARE;
   permission:=CASE WHEN p_type='record' AND p_action='review' THEN 'review' ELSE 'record' END;
  END IF;
  IF g.id IS NULL OR NOT rejoyce_security.meal_allowed(g.branch_id,permission) THEN RAISE EXCEPTION 'Scoped meal authority required' USING ERRCODE='42501';END IF;
 END IF;
 request:=jsonb_build_object('type',p_type,'id',p_id,'version',p_version,'action',p_action,'data',p_data);
 SELECT * INTO saved FROM rejoyce_security.meal_operations WHERE organization_id=org AND actor_id=auth.uid() AND operation=p_operation;
 IF FOUND THEN IF saved.payload IS DISTINCT FROM request THEN RAISE EXCEPTION 'Operation used for different details' USING ERRCODE='40001';END IF;RETURN saved.receipt;END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;IF tz IS NULL THEN RAISE EXCEPTION 'Configure reporting timezone before meal changes' USING ERRCODE='22023';END IF;
 reason:=nullif(btrim(p_data->>'reason'),'');
 IF p_type='scope' THEN
  IF p_id IS NOT NULL OR p_action<>'configure' OR p_data-ARRAY['userId','branchId','plan','record','review']<>'{}'::jsonb OR jsonb_typeof(p_data->'plan') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_data->'record') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_data->'review') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Specify every independent meal authority' USING ERRCODE='22023';END IF;
  target:=(p_data->>'userId')::uuid;branch:=(p_data->>'branchId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=target AND organization_id=org AND (status='active' OR NOT((p_data->>'plan')::boolean OR (p_data->>'record')::boolean OR (p_data->>'review')::boolean))) OR NOT EXISTS(SELECT 1 FROM public.organization_locations WHERE id=branch AND organization_id=org) THEN RAISE EXCEPTION 'Organization staff and branch required' USING ERRCODE='42501';END IF;
  SELECT * INTO scope_row FROM rejoyce_security.meal_scopes WHERE user_id=target AND branch_id=branch AND organization_id=org FOR UPDATE;
  IF coalesce(scope_row.version,0)<>p_version THEN RAISE EXCEPTION 'Meal authority changed; refresh' USING ERRCODE='40001';END IF;
  rid:=coalesce(scope_row.id,gen_random_uuid());v:=p_version+1;
  INSERT INTO rejoyce_security.meal_scopes VALUES(rid,org,target,branch,(p_data->>'plan')::boolean,(p_data->>'record')::boolean,(p_data->>'review')::boolean,v) ON CONFLICT(user_id,branch_id) DO UPDATE SET plan_meals=excluded.plan_meals,record_meals=excluded.record_meals,review_meals=excluded.review_meals,version=excluded.version;
  SELECT to_jsonb(s) INTO snapshot FROM rejoyce_security.meal_scopes s WHERE id=rid;
 ELSIF p_type='plan' THEN
  IF p_action='create' THEN
   day:=(p_data->>'day')::date;IF p_id IS NOT NULL OR p_version<>0 OR day IS NULL OR NOT isfinite(day) OR NOT g.active THEN RAISE EXCEPTION 'Active class and finite meal day required' USING ERRCODE='22023';END IF;
   rid:=gen_random_uuid();v:=1;INSERT INTO rejoyce_security.meal_plans VALUES(rid,org,g.id,g.branch_id,day,tz,1,1,NULL,statement_timestamp());SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=rid;
  ELSE
   SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=p_id AND organization_id=org FOR UPDATE;IF m.version<>p_version THEN RAISE EXCEPTION 'Meal plan changed; refresh' USING ERRCODE='40001';END IF;
   IF m.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Cancelled plan is retained; create a replacement' USING ERRCODE='22023';END IF;
   rid:=m.id;v:=p_version+1;
  END IF;
  tz:=m.timezone;
  IF p_action IN ('create','edit') THEN
   IF p_data-ARRAY['classId','day','title','kind','menu','plannedTime','reason']<>'{}'::jsonb OR coalesce(p_data->>'kind','') NOT IN ('breakfast','lunch','dinner','snack','other') OR length(btrim(coalesce(p_data->>'title',''))) NOT BETWEEN 1 AND 150 OR length(btrim(coalesce(p_data->>'menu',''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Typed meal plan, title and menu required' USING ERRCODE='22023';END IF;
   IF p_action='edit' THEN
    IF p_data ? 'classId' OR p_data ? 'day' OR reason IS NULL OR length(reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Correction reason required; class and day stay fixed' USING ERRCODE='22023';END IF;
    m.revision:=m.revision+1;UPDATE rejoyce_security.meal_plans SET revision=m.revision,version=v WHERE id=rid;
   END IF;
   INSERT INTO rejoyce_security.meal_plan_revisions VALUES(rid,org,m.revision,btrim(p_data->>'title'),p_data->>'kind',btrim(p_data->>'menu'),nullif(p_data->>'plannedTime','')::time,tz,reason,auth.uid(),statement_timestamp());
  ELSIF p_action='cancel' THEN
   IF p_data-ARRAY['reason']<>'{}'::jsonb OR reason IS NULL OR length(reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Plan cancellation reason required' USING ERRCODE='22023';END IF;
   UPDATE rejoyce_security.meal_plans SET cancelled_at=statement_timestamp(),version=v WHERE id=rid;
  ELSE RAISE EXCEPTION 'Unknown meal plan command' USING ERRCODE='22023';END IF;
  SELECT to_jsonb(x)||jsonb_build_object('details',p_data) INTO snapshot FROM rejoyce_security.meal_plans x WHERE id=rid;
 ELSE
  tz:=m.timezone;
  IF p_type='record' AND p_action='open' THEN
   IF p_id IS NOT NULL OR m.version<>p_version OR m.cancelled_at IS NOT NULL OR NOT g.active OR p_data-ARRAY['planId','classVersion','roster','servedAt','offeredFood']<>'{}'::jsonb THEN RAISE EXCEPTION 'Review current active meal plan and roster' USING ERRCODE='40001';END IF;
   roster:=rejoyce_security.meal_roster(g.id);
   SELECT coalesce(array_agg((x->>'id')::uuid ORDER BY (x->>'id')::uuid),'{}') INTO expected FROM jsonb_array_elements(roster)x;
   SELECT coalesce(array_agg(x::uuid ORDER BY x::uuid),'{}') INTO supplied FROM jsonb_array_elements_text(p_data->'roster')x;
   IF jsonb_typeof(p_data->'roster') IS DISTINCT FROM 'array' OR (p_data->>'classVersion')::integer IS DISTINCT FROM g.version OR supplied IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Class roster changed; review it again' USING ERRCODE='40001';END IF;
   event_time:=(p_data->>'servedAt')::timestamptz;IF event_time IS NULL OR NOT isfinite(event_time) OR event_time>statement_timestamp()+interval '5 minutes' OR (event_time AT TIME ZONE tz)::date IS DISTINCT FROM m.day OR length(btrim(coalesce(p_data->>'offeredFood',''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Record actual meal time and food offered' USING ERRCODE='22023';END IF;
   rid:=gen_random_uuid();v:=1;
   INSERT INTO rejoyce_security.meal_records(id,organization_id,plan_id,plan_revision,served_at,offered_food,roster,original_class_version,roster_class_version,acknowledged_class_version,version,recorded_by) VALUES(rid,org,m.id,m.revision,event_time,btrim(p_data->>'offeredFood'),roster,g.version,g.version,g.version,1,auth.uid());
  ELSE
   SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=r.id AND organization_id=org FOR UPDATE;
   IF r.id IS NULL THEN RAISE EXCEPTION 'Meal record unavailable' USING ERRCODE='42501';END IF;
   IF p_type='participation' THEN
    IF p_action<>'record' OR p_data-ARRAY['mealId','childId','mealVersion','outcome','reason']<>'{}'::jsonb OR coalesce(p_data->>'outcome','') NOT IN ('participated','did_not_participate','unable_to_confirm') OR (p_data->>'mealId')::uuid IS DISTINCT FROM r.id OR (p_data->>'mealVersion')::integer IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'Review current meal context and explicit child outcome' USING ERRCODE='40001';END IF;
    child:=(p_data->>'childId')::uuid;
    SELECT * INTO p FROM rejoyce_security.meal_participation WHERE meal_id=r.id AND child_id=child AND organization_id=org FOR UPDATE;
    IF (p_id IS NOT NULL AND p.id IS DISTINCT FROM p_id) OR coalesce(p.version,0)<>p_version THEN RAISE EXCEPTION 'Child meal result changed; refresh' USING ERRCODE='40001';END IF;
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.roster)x WHERE (x->>'id')::uuid=child) AND NOT EXISTS(SELECT 1 FROM public.client_locations WHERE client_id=child AND location_id=m.branch_id AND organization_id=org) THEN RAISE EXCEPTION 'Reviewed roster or authorized branch child required' USING ERRCODE='42501';END IF;
    IF (p.version IS NOT NULL OR p_data->>'outcome'='unable_to_confirm' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.roster)x WHERE (x->>'id')::uuid=child)) AND (reason IS NULL OR length(reason) NOT BETWEEN 3 AND 500) THEN RAISE EXCEPTION 'Correction or unexpected-child reason required' USING ERRCODE='22023';END IF;
    SELECT coalesce(p.child_name,(SELECT x->>'name' FROM jsonb_array_elements(r.roster)x WHERE (x->>'id')::uuid=child),(SELECT coalesce(nullif(c.preferred_name,''),c.first_name)||' '||coalesce(c.last_name,'') FROM public.clients c WHERE c.id=child AND c.organization_id=org)) INTO child_name;
    IF child_name IS NULL THEN RAISE EXCEPTION 'Child unavailable' USING ERRCODE='42501';END IF;
    rid:=coalesce(p.id,gen_random_uuid());v:=p_version+1;
    INSERT INTO rejoyce_security.meal_participation VALUES(rid,org,r.id,child,child_name,p_data->>'outcome',v,auth.uid(),statement_timestamp(),reason) ON CONFLICT(meal_id,child_id) DO UPDATE SET outcome=excluded.outcome,version=excluded.version,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at,reason=excluded.reason;
    UPDATE rejoyce_security.meal_records SET reviewed_by=NULL,reviewed_at=NULL,review_token=NULL,review_note=NULL WHERE id=r.id;
   ELSE
    IF r.version<>p_version THEN RAISE EXCEPTION 'Meal record changed; refresh' USING ERRCODE='40001';END IF;
    rid:=r.id;v:=p_version+1;
    IF p_action='correct' THEN
     IF p_data-ARRAY['servedAt','offeredFood','reason']<>'{}'::jsonb OR reason IS NULL OR length(reason) NOT BETWEEN 3 AND 500 OR length(btrim(coalesce(p_data->>'offeredFood',''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Food/time correction and reason required' USING ERRCODE='22023';END IF;
     event_time:=(p_data->>'servedAt')::timestamptz;IF event_time IS NULL OR NOT isfinite(event_time) OR event_time>statement_timestamp()+interval '5 minutes' OR (event_time AT TIME ZONE tz)::date IS DISTINCT FROM m.day THEN RAISE EXCEPTION 'Valid meal event time required' USING ERRCODE='22023';END IF;
     UPDATE rejoyce_security.meal_records SET served_at=event_time,offered_food=btrim(p_data->>'offeredFood'),version=v,reviewed_at=NULL,reviewed_by=NULL,review_token=NULL,review_note=NULL WHERE id=rid;
    ELSIF p_action IN ('refresh_roster','keep_roster') THEN
     IF p_data-ARRAY['classVersion','roster','reason']<>'{}'::jsonb OR (p_data->>'classVersion')::integer IS DISTINCT FROM g.version OR reason IS NULL OR length(reason) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Review roster changes and give a reason' USING ERRCODE='40001';END IF;
     roster:=r.roster;
     IF p_action='refresh_roster' THEN
      roster:=rejoyce_security.meal_roster(g.id);SELECT coalesce(array_agg((x->>'id')::uuid ORDER BY (x->>'id')::uuid),'{}') INTO expected FROM jsonb_array_elements(roster)x;SELECT coalesce(array_agg(x::uuid ORDER BY x::uuid),'{}') INTO supplied FROM jsonb_array_elements_text(p_data->'roster')x;
      IF jsonb_typeof(p_data->'roster') IS DISTINCT FROM 'array' OR supplied IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Current roster changed; review again' USING ERRCODE='40001';END IF;
     END IF;
     UPDATE rejoyce_security.meal_records SET roster=mealwrite.roster,roster_class_version=CASE WHEN p_action='refresh_roster' THEN g.version ELSE roster_class_version END,acknowledged_class_version=g.version,version=v,reviewed_at=NULL,reviewed_by=NULL,review_token=NULL,review_note=NULL WHERE id=rid;
    ELSIF p_action='review' THEN
     IF p_data-ARRAY['token','note']<>'{}'::jsonb OR length(btrim(coalesce(p_data->>'note',''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Explicit operational review note required' USING ERRCODE='22023';END IF;
     token:=rejoyce_security.meal_review_token(rid);IF p_data->>'token' IS DISTINCT FROM token OR r.acknowledged_class_version<>g.version THEN RAISE EXCEPTION 'Meal results or roster changed; reconcile and review again' USING ERRCODE='40001';END IF;
     UPDATE rejoyce_security.meal_records SET version=v,reviewed_at=statement_timestamp(),reviewed_by=auth.uid(),review_note=btrim(p_data->>'note') WHERE id=rid;
     UPDATE rejoyce_security.meal_records SET review_token=rejoyce_security.meal_review_token(rid) WHERE id=rid;
    ELSE RAISE EXCEPTION 'Unknown meal record command' USING ERRCODE='22023';END IF;
   END IF;
  END IF;
  IF p_type='participation' THEN SELECT to_jsonb(x) INTO snapshot FROM rejoyce_security.meal_participation x WHERE id=rid;ELSE SELECT to_jsonb(x) INTO snapshot FROM rejoyce_security.meal_records x WHERE id=rid;END IF;
 END IF;
 snapshot:=snapshot||jsonb_build_object('commandDetails',p_data);
 INSERT INTO rejoyce_security.meal_history(organization_id,record_type,record_id,version,action,actor_id,snapshot) VALUES(org,p_type,rid,v,p_action,auth.uid(),snapshot);
 receipt:=jsonb_build_object('id',rid,'version',v,'type',p_type);INSERT INTO rejoyce_security.meal_operations VALUES(org,auth.uid(),p_operation,request,receipt);RETURN receipt;
END $$;
CREATE FUNCTION rejoyce_security.meal_workspace(p_class uuid,p_day date,p_page integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;g rejoyce_security.activity_classes%rowtype;rows jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=p_class AND organization_id=org;
 IF org IS NULL OR auth.uid() IS NULL OR g.id IS NULL OR NOT rejoyce_security.meal_allowed(g.branch_id,'read') THEN RAISE EXCEPTION 'Meal workspace unavailable' USING ERRCODE='42501';END IF;
 IF p_day IS NULL OR NOT isfinite(p_day) OR p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Valid meal day and page required' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO rows FROM(
  SELECT m.*,v.title,v.kind,v.menu,v.planned_time,r.id AS meal_id,r.version AS meal_version,r.plan_revision AS saved_plan_revision,CASE WHEN rejoyce_security.meal_allowed(g.branch_id,'record') OR rejoyce_security.meal_allowed(g.branch_id,'review') THEN r.reviewed_at END AS reviewed_at,
   CASE WHEN r.id IS NOT NULL AND (rejoyce_security.meal_allowed(g.branch_id,'record') OR rejoyce_security.meal_allowed(g.branch_id,'review')) THEN r.review_token IS NOT NULL AND r.review_token=rejoyce_security.meal_review_token(r.id) END AS current_review,
   CASE WHEN r.id IS NOT NULL AND (rejoyce_security.meal_allowed(g.branch_id,'record') OR rejoyce_security.meal_allowed(g.branch_id,'review')) THEN (SELECT count(*) FROM jsonb_array_elements(r.roster)x WHERE NOT EXISTS(SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.meal_id=r.id AND p.organization_id=org AND p.child_id=(x->>'id')::uuid)) END AS unrecorded
  FROM rejoyce_security.meal_plans m JOIN rejoyce_security.meal_plan_revisions v ON v.plan_id=m.id AND v.organization_id=org AND v.revision=m.revision LEFT JOIN rejoyce_security.meal_records r ON r.plan_id=m.id AND r.organization_id=org
  WHERE m.organization_id=org AND m.class_id=g.id AND m.day=p_day ORDER BY m.created_at DESC,m.id LIMIT 21 OFFSET p_page*20
 )q;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'classId',g.id,'branchId',g.branch_id,'day',p_day,'classVersion',g.version,'classActive',g.active,'canWrite',rejoyce_security.organization_can_write(org),
 'canPlan',rejoyce_security.meal_allowed(g.branch_id,'plan'),'canRecord',rejoyce_security.meal_allowed(g.branch_id,'record'),'canReview',rejoyce_security.meal_allowed(g.branch_id,'review'),
 'currentRoster',CASE WHEN rejoyce_security.meal_allowed(g.branch_id,'record') OR rejoyce_security.meal_allowed(g.branch_id,'review') THEN rejoyce_security.meal_roster(g.id) ELSE '[]'::jsonb END,
 'plans',CASE WHEN jsonb_array_length(rows)>20 THEN rows-20 ELSE rows END,'hasMore',jsonb_array_length(rows)>20);
END $$;

CREATE FUNCTION rejoyce_security.meal_record(p_meal uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;m rejoyce_security.meal_plans%rowtype;r rejoyce_security.meal_records%rowtype;g rejoyce_security.activity_classes%rowtype;record boolean;review boolean;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();SELECT * INTO r FROM rejoyce_security.meal_records WHERE id=p_meal AND organization_id=org;
 SELECT * INTO m FROM rejoyce_security.meal_plans WHERE id=r.plan_id AND organization_id=org;SELECT * INTO g FROM rejoyce_security.activity_classes WHERE id=m.class_id AND organization_id=org;
 record:=rejoyce_security.meal_allowed(g.branch_id,'record');review:=rejoyce_security.meal_allowed(g.branch_id,'review');
 IF org IS NULL OR auth.uid() IS NULL OR r.id IS NULL OR NOT(record OR review) THEN RAISE EXCEPTION 'Meal participation records unavailable' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'id',r.id,'classId',m.class_id,'branchId',m.branch_id,'day',m.day,'timezone',m.timezone,'version',r.version,'servedAt',r.served_at,'offeredFood',r.offered_food,
 'canWrite',rejoyce_security.organization_can_write(org),'canRecord',record,'canReview',review,'roster',r.roster,'currentRoster',rejoyce_security.meal_roster(g.id),'originalClassVersion',r.original_class_version,'rosterClassVersion',r.roster_class_version,'acknowledgedClassVersion',r.acknowledged_class_version,'currentClassVersion',g.version,
 'reviewToken',rejoyce_security.meal_review_token(r.id),'reviewCurrent',r.review_token IS NOT NULL AND r.review_token=rejoyce_security.meal_review_token(r.id),'reviewedAt',r.reviewed_at,'reviewNote',r.review_note,
 'savedPlan',(SELECT to_jsonb(v) FROM rejoyce_security.meal_plan_revisions v WHERE v.plan_id=m.id AND v.organization_id=org AND v.revision=r.plan_revision),'currentPlanRevision',m.revision,
 'results',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('actor',u.full_name,'expected',EXISTS(SELECT 1 FROM jsonb_array_elements(r.roster)x WHERE (x->>'id')::uuid=p.child_id)) ORDER BY p.child_name,p.child_id) FROM rejoyce_security.meal_participation p JOIN public.users u ON u.id=p.recorded_by AND u.organization_id=org WHERE p.meal_id=r.id AND p.organization_id=org),'[]'),
 'additionalChildren',CASE WHEN record THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',coalesce(nullif(c.preferred_name,''),c.first_name)||' '||coalesce(c.last_name,'')) ORDER BY c.id) FROM public.clients c JOIN public.client_locations l ON l.client_id=c.id AND l.organization_id=org WHERE c.organization_id=org AND l.location_id=m.branch_id AND c.status='active' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.roster)x WHERE (x->>'id')::uuid=c.id) AND NOT EXISTS(SELECT 1 FROM rejoyce_security.meal_participation p WHERE p.meal_id=r.id AND p.organization_id=org AND p.child_id=c.id)),'[]') ELSE '[]'::jsonb END);
END $$;

CREATE FUNCTION rejoyce_security.meal_record_history(p_type text,p_id uuid,p_page integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;branch uuid;rows jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();org:=public.current_organization_id();IF org IS NULL OR auth.uid() IS NULL OR p_type IS NULL OR p_type NOT IN ('plan','record','participation','scope') THEN RAISE EXCEPTION 'Meal history unavailable' USING ERRCODE='42501';END IF;
 IF p_type='scope' THEN IF NOT rejoyce_security.meal_owner() THEN RAISE EXCEPTION 'Owner authority required' USING ERRCODE='42501';END IF;
 ELSE
  IF p_type='plan' THEN SELECT branch_id INTO branch FROM rejoyce_security.meal_plans WHERE id=p_id AND organization_id=org;
  ELSIF p_type='record' THEN SELECT m.branch_id INTO branch FROM rejoyce_security.meal_records r JOIN rejoyce_security.meal_plans m ON m.id=r.plan_id AND m.organization_id=org WHERE r.id=p_id AND r.organization_id=org;
  ELSE SELECT m.branch_id INTO branch FROM rejoyce_security.meal_participation p JOIN rejoyce_security.meal_records r ON r.id=p.meal_id AND r.organization_id=org JOIN rejoyce_security.meal_plans m ON m.id=r.plan_id AND m.organization_id=org WHERE p.id=p_id AND p.organization_id=org;END IF;
  IF branch IS NULL OR NOT(CASE WHEN p_type='plan' THEN rejoyce_security.meal_allowed(branch,'read') ELSE rejoyce_security.meal_allowed(branch,'record') OR rejoyce_security.meal_allowed(branch,'review') END) THEN RAISE EXCEPTION 'Scoped meal history unavailable' USING ERRCODE='42501';END IF;
 END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Valid history page required' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id DESC),'[]') INTO rows FROM(SELECT h.id,h.version,h.action,h.recorded_at,h.snapshot,u.full_name AS actor FROM rejoyce_security.meal_history h JOIN public.users u ON u.id=h.actor_id AND u.organization_id=org WHERE h.organization_id=org AND h.record_type=p_type AND h.record_id=p_id ORDER BY h.id DESC LIMIT 21 OFFSET p_page*20)q;
 RETURN jsonb_build_object('organizationId',org,'userId',auth.uid(),'recordId',p_id,'recordType',p_type,'rows',CASE WHEN jsonb_array_length(rows)>20 THEN rows-20 ELSE rows END,'hasMore',jsonb_array_length(rows)>20);
END $$;
CREATE FUNCTION public.meal_context() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT rejoyce_security.meal_context()$$;
CREATE FUNCTION public.meal_workspace(p_class uuid,p_day date,p_page integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT rejoyce_security.meal_workspace(p_class,p_day,p_page)$$;
CREATE FUNCTION public.meal_record(p_meal uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT rejoyce_security.meal_record(p_meal)$$;
CREATE FUNCTION public.meal_command(p_type text,p_id uuid,p_version integer,p_action text,p_data jsonb,p_operation uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$SELECT rejoyce_security.meal_command(p_type,p_id,p_version,p_action,p_data,p_operation)$$;
CREATE FUNCTION public.meal_record_history(p_type text,p_id uuid,p_page integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT rejoyce_security.meal_record_history(p_type,p_id,p_page)$$;
DO $$ DECLARE f regprocedure;BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','rejoyce_security') AND p.proname IN ('meal_context','meal_workspace','meal_record','meal_command','meal_record_history') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);END LOOP;
END $$;
COMMIT;
