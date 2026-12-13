-- Demo only. Install after guest-workspaces and guest-retention, with the
-- database guest toggle off. Preserves the service-only RPC signature.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $$BEGIN
  IF (SELECT enabled FROM rejoyce_security.demo_guest_config WHERE singleton) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Disable demo guest admission before this upgrade';
  END IF;
END$$;

CREATE OR REPLACE FUNCTION public.provision_demo_guest_workspace(p_reservation uuid,p_user uuid,p_session uuid,p_pin_hash text)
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
  guest_role public.users.role%TYPE;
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

  -- Only the trusted backend sets this app_metadata claim. User metadata
  -- and raw request fields do not grant roles at the database boundary.
  SELECT raw_app_meta_data->>'rejoyce_demo_role' INTO guest_role FROM auth.users
    WHERE id=p_user AND email=synthetic_email AND raw_app_meta_data->'rejoyce_demo_guest'='true'::jsonb;
  IF guest_role IS NULL OR guest_role NOT IN ('owner','admin','teacher') THEN
    RAISE EXCEPTION 'Demo role unavailable' USING ERRCODE='42501';
  END IF;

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
    VALUES (p_user,guest_workspace,'Demo Guest',guest_role,synthetic_email,p_pin_hash);
  -- The fictional staff profile has no Auth identity, email, password or PIN.
  -- Exactly one non-login profile remains registered in the cleanup ledger.
  IF guest_role = 'owner' THEN
    INSERT INTO public.users (id,organization_id,full_name,role)
      VALUES (sample_staff,guest_workspace,'Taylor Sample','teacher');
  ELSE
    INSERT INTO public.users (id,organization_id,full_name,role)
      VALUES (sample_staff,guest_workspace,'Taylor Sample','owner');
  END IF;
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
  INSERT INTO public.staff_locations (organization_id,user_id,location_id)
    VALUES (guest_workspace,p_user,guest_branch);
  INSERT INTO public.client_care_members (organization_id,client_id,user_id)
    VALUES (guest_workspace,sample_child,p_user),(guest_workspace,sample_child2,p_user);
  IF guest_role <> 'owner' THEN
    INSERT INTO public.user_permissions
      (organization_id,user_id,can_view_attendance,can_record_attendance,can_correct_attendance,
       can_manage_users,can_manage_clients,can_manage_sessions,can_review_sessions,can_view_reports)
    VALUES
      (guest_workspace,p_user,true,true,guest_role='admin',guest_role='admin',guest_role='admin',
       guest_role='admin',guest_role='admin',guest_role='admin');
    INSERT INTO rejoyce_security.attendance_scopes (organization_id,user_id,branch_id)
      VALUES (guest_workspace,p_user,guest_branch);
  END IF;
  INSERT INTO rejoyce_security.activity_classes(organization_id,branch_id,name)
    VALUES (guest_workspace,guest_branch,'Sunshine Classroom') RETURNING id INTO sunshine_class;
  INSERT INTO rejoyce_security.activity_class_children (organization_id,class_id,child_id)
    VALUES (guest_workspace,sunshine_class,sample_child),(guest_workspace,sunshine_class,sample_child2);
  INSERT INTO rejoyce_security.activity_class_staff (organization_id,class_id,user_id)
    VALUES (guest_workspace,sunshine_class,sample_staff),(guest_workspace,sunshine_class,p_user);
  INSERT INTO public.tasks (organization_id,client_id,teacher_id,title,description,generated_date,due_at)
    VALUES (guest_workspace,sample_child,p_user,'Confirm lunch participation','Practice with this fictional record.',demo_day,least(stamp+interval '15 minutes',((demo_day+1)::timestamp AT TIME ZONE 'America/Chicago')-interval '1 second')),
           (guest_workspace,sample_child2,p_user,'Review classroom handoff','Practice with this fictional record.',demo_day,least(stamp+interval '20 minutes',((demo_day+1)::timestamp AT TIME ZONE 'America/Chicago')-interval '1 second'));
  UPDATE rejoyce_security.demo_guest_workspaces SET guest_user_id=p_user,sample_staff_id=sample_staff,guest_session_id=p_session,
    organization_id=guest_workspace,expires_at=expiry WHERE id=p_reservation;
  INSERT INTO public.device_sessions (session_id,user_id,full_auth_at,last_pin_at,unlocked_until)
    VALUES (p_session,p_user,stamp,stamp,least(stamp+interval '5 minutes',expiry));
  RETURN expiry;
END;
$$;
REVOKE ALL ON FUNCTION public.provision_demo_guest_workspace(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.provision_demo_guest_workspace(uuid,uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
