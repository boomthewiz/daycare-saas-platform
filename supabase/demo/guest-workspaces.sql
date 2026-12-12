-- Demo-only operator script. Deliberately NOT a main Supabase migration.
-- Apply only against the isolated ReJoyce Demo project with the feature flag off.
BEGIN;

CREATE TABLE rejoyce_security.demo_guest_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO rejoyce_security.demo_guest_config DEFAULT VALUES;
ALTER TABLE rejoyce_security.demo_guest_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.demo_guest_config FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE rejoyce_security.demo_guest_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  guest_user_id uuid UNIQUE,
  sample_staff_id uuid UNIQUE,
  guest_session_id uuid UNIQUE,
  organization_id uuid UNIQUE,
  expires_at timestamptz,
  CHECK ((guest_user_id IS NULL AND guest_session_id IS NULL AND organization_id IS NULL AND expires_at IS NULL)
    OR (guest_user_id IS NOT NULL AND guest_session_id IS NOT NULL AND organization_id IS NOT NULL AND expires_at IS NOT NULL))
);
ALTER TABLE rejoyce_security.demo_guest_workspaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.demo_guest_workspaces FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.reserve_demo_guest_workspace() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reservation uuid;
BEGIN
  -- If restrictive session policy is off, never provision guest identities.
  IF NOT coalesce((SELECT enforced FROM rejoyce_security.session_policy WHERE singleton),false)
     OR NOT coalesce((SELECT enabled FROM rejoyce_security.demo_guest_config WHERE singleton),false) THEN
    RAISE EXCEPTION 'Demo device policy unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(41802, 90);
  -- Caps include failed attempts and all aliases/instances. The demo-only
  -- retention job removes expired reservations after the rate-limit windows.
  IF (SELECT count(*) FROM rejoyce_security.demo_guest_workspaces) >= 100
     OR (SELECT count(*) FROM rejoyce_security.demo_guest_workspaces
          WHERE requested_at > clock_timestamp()-interval '1 hour') >= 20
     OR (SELECT count(*) FROM rejoyce_security.demo_guest_workspaces
          WHERE requested_at > clock_timestamp()-interval '30 minutes') >= 12 THEN
    RETURN NULL;
  END IF;
  INSERT INTO rejoyce_security.demo_guest_workspaces DEFAULT VALUES RETURNING id INTO reservation;
  RETURN reservation;
END;
$$;

CREATE FUNCTION public.provision_demo_guest_workspace(p_reservation uuid,p_user uuid,p_session uuid,p_pin_hash text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  stamp timestamptz := clock_timestamp();
  expiry timestamptz := stamp + interval '30 minutes';
  synthetic_email text := 'guest-'||p_reservation::text||'@rejoyce-demo.invalid';
  demo_day date := (stamp AT TIME ZONE 'America/Chicago')::date;
  guest_workspace uuid;
  guest_branch uuid;
  sunshine_class uuid;
  sample_child uuid;
  sample_child2 uuid;
  sample_staff uuid := gen_random_uuid();
BEGIN
  IF NOT coalesce((SELECT enforced FROM rejoyce_security.session_policy WHERE singleton),false)
     OR NOT coalesce((SELECT enabled FROM rejoyce_security.demo_guest_config WHERE singleton),false)
     OR p_pin_hash IS NULL OR p_pin_hash !~ '^\$2[ab]\$10\$[./A-Za-z0-9]{53}$' THEN
    RAISE EXCEPTION 'Demo guest unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM rejoyce_security.demo_guest_workspaces
    WHERE id=p_reservation AND requested_at>=stamp-interval '2 minutes'
      AND guest_user_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Demo reservation unavailable' USING ERRCODE='42501'; END IF;

  -- Bind the synthetic reservation identity to exactly the fresh Auth session
  -- created by the handler. Never extend a shorter expiry from Auth.
  UPDATE auth.sessions s SET not_after=least(coalesce(s.not_after,expiry),expiry)
    FROM auth.users a WHERE s.id=p_session AND s.user_id=p_user AND a.id=p_user
      AND a.email=synthetic_email AND a.email_confirmed_at IS NOT NULL
      AND a.raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb
      AND s.created_at>=stamp-interval '2 minutes'
      AND (s.not_after IS NULL OR s.not_after>stamp)
    RETURNING s.not_after INTO expiry;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.users WHERE id=p_user)
    THEN RAISE EXCEPTION 'Demo Auth session unavailable' USING ERRCODE='42501'; END IF;

  -- Create an independent fictional workspace rather than clone customer or
  -- shared demo data. Normal tenant permission and device rules still apply.
  INSERT INTO public.organizations (name,organization_type)
    VALUES ('Sunshine Demo Center','Childcare Center') RETURNING id INTO guest_workspace;
  INSERT INTO public.users (id,organization_id,full_name,role,email,pin_hash)
    VALUES (p_user,guest_workspace,'Demo Guest','owner',synthetic_email,p_pin_hash);
  -- The fictional staff profile has no Auth identity, email, password or PIN.
  INSERT INTO public.users (id,organization_id,full_name,role)
    VALUES (sample_staff,guest_workspace,'Taylor Sample','teacher');
  INSERT INTO public.session_types (organization_id,name,code,default_duration_minutes)
    VALUES (guest_workspace,'Outdoor play','play',30);
  INSERT INTO rejoyce_security.service_model_settings(organization_id,model,version,updated_by,updated_at)
    VALUES (guest_workspace,'daycare',1,p_user,stamp);
  INSERT INTO rejoyce_security.reporting_settings(organization_id,timezone,updated_by)
    VALUES (guest_workspace,'America/Chicago',p_user);
  INSERT INTO rejoyce_security.scheduling_timezone_settings(organization_id,timezone,version,updated_by,updated_at)
    VALUES (guest_workspace,'America/Chicago',1,p_user,stamp);
  INSERT INTO public.organization_locations (organization_id,name)
    VALUES (guest_workspace,'Sunshine Campus') RETURNING id INTO guest_branch;
  INSERT INTO public.clients (organization_id,first_name,last_name)
    VALUES (guest_workspace,'Avery','Sample') RETURNING id INTO sample_child;
  INSERT INTO public.clients (organization_id,first_name,last_name)
    VALUES (guest_workspace,'Jordan','Sample') RETURNING id INTO sample_child2;
  INSERT INTO public.client_locations (organization_id,location_id,client_id)
    VALUES (guest_workspace,guest_branch,sample_child),(guest_workspace,guest_branch,sample_child2);
  INSERT INTO rejoyce_security.activity_classes(organization_id,branch_id,name)
    VALUES (guest_workspace,guest_branch,'Sunshine Classroom') RETURNING id INTO sunshine_class;
  INSERT INTO rejoyce_security.activity_class_children (organization_id,class_id,child_id)
    VALUES (guest_workspace,sunshine_class,sample_child),(guest_workspace,sunshine_class,sample_child2);
  INSERT INTO rejoyce_security.activity_class_staff (organization_id,class_id,user_id)
    VALUES (guest_workspace,sunshine_class,sample_staff);
  INSERT INTO public.tasks (organization_id,client_id,title,description,generated_date,due_at)
    VALUES (guest_workspace,sample_child,'Confirm lunch participation','Practice with this fictional record.',demo_day,stamp+interval '15 minutes'),
           (guest_workspace,sample_child2,'Review classroom handoff','Practice with this fictional record.',demo_day,stamp+interval '20 minutes');
  UPDATE rejoyce_security.demo_guest_workspaces SET guest_user_id=p_user,sample_staff_id=sample_staff,guest_session_id=p_session,
    organization_id=guest_workspace,expires_at=expiry WHERE id=p_reservation;
  INSERT INTO public.device_sessions (session_id,user_id,full_auth_at,last_pin_at,unlocked_until)
    VALUES (p_session,p_user,stamp,stamp,least(stamp+interval '5 minutes',expiry));
  RETURN expiry;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_demo_guest_workspace() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.provision_demo_guest_workspace(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_demo_guest_workspace() TO service_role;
GRANT EXECUTE ON FUNCTION public.provision_demo_guest_workspace(uuid,uuid,uuid,text) TO service_role;
-- A guest can talk directly to Supabase Auth, but extra login tokens must
-- never get a trusted device or renew the original one beyond its lease.
CREATE FUNCTION rejoyce_security.cap_demo_guest_device() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE expiry timestamptz;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=NEW.user_id AND raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb)
    THEN RETURN NEW; END IF;
  SELECT w.expires_at INTO expiry FROM rejoyce_security.demo_guest_workspaces w
    WHERE w.guest_user_id=NEW.user_id AND w.guest_session_id=NEW.session_id;
  IF expiry IS NULL OR expiry<=clock_timestamp() THEN
    RAISE EXCEPTION 'Guest session unavailable' USING ERRCODE='42501';
  END IF;
  NEW.unlocked_until := least(NEW.unlocked_until,expiry);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION rejoyce_security.cap_demo_guest_device() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER cap_demo_guest_device BEFORE INSERT OR UPDATE ON public.device_sessions
  FOR EACH ROW EXECUTE FUNCTION rejoyce_security.cap_demo_guest_device();

-- Select this function as the dedicated demo project's Auth Send Email Hook.
-- Supabase calls it instead of any SMTP sender. No auth email is delivered.
CREATE FUNCTION public.discard_demo_auth_email(event jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT '{}'::jsonb $$;
REVOKE ALL ON FUNCTION public.discard_demo_auth_email(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.discard_demo_auth_email(jsonb) TO supabase_auth_admin;
NOTIFY pgrst,'reload schema';
COMMIT;
