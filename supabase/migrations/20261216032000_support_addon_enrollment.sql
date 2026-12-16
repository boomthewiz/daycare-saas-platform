BEGIN;

-- Support grants are separate from legacy configuration and future paid grants.
-- A grant is an organization entitlement, never an individual clinical permission.
CREATE TABLE rejoyce_security.organization_addon_grants (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 addon text NOT NULL CHECK (addon='aba'),
 source text NOT NULL CHECK (source='support'),
 enabled boolean NOT NULL,
 expires_at timestamptz NOT NULL,
 version integer NOT NULL CHECK (version>0),
 PRIMARY KEY (organization_id,addon,source)
);
CREATE TABLE rejoyce_security.addon_support_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 workforce_version integer NOT NULL,
 addon text NOT NULL CHECK (addon='aba'),
 action text NOT NULL CHECK (action IN ('grant','revoke')),
 ticket text NOT NULL CHECK (ticket ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'),
 reason text NOT NULL CHECK (reason IN ('pilot','courtesy','ended','correction')),
 prior_state jsonb,
 new_state jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE rejoyce_security.organization_addon_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE rejoyce_security.addon_support_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.organization_addon_grants,rejoyce_security.addon_support_audit FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_addon_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON rejoyce_security.addon_support_audit FOR EACH STATEMENT EXECUTE FUNCTION rejoyce_security.reject_support_audit_change();

CREATE FUNCTION rejoyce_security.organization_addon_enabled(p_org uuid,p_addon text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(p_addon='aba' AND (
 EXISTS (SELECT FROM rejoyce_security.clinical_modules WHERE organization_id=p_org AND enabled)
 OR EXISTS (SELECT FROM rejoyce_security.organization_addon_grants
  WHERE organization_id=p_org AND addon=p_addon AND enabled AND expires_at>statement_timestamp())
 ),false)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.organization_addon_enabled(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Retain existing authentication, provider and client scopes. Fail the migration if
-- a predecessor has changed the expected predicate, rather than silently doing nothing.
DO $patch$
DECLARE fn regprocedure; body text; needle text:='EXISTS(SELECT 1 FROM rejoyce_security.clinical_modules WHERE organization_id=p_org AND enabled)';
BEGIN
 FOREACH fn IN ARRAY ARRAY['rejoyce_security.clinical_actor_allowed(uuid)'::regprocedure,
  'rejoyce_security.clinical_program_allowed(uuid,uuid,boolean)'::regprocedure] LOOP
  SELECT prosrc INTO body FROM pg_proc WHERE oid=fn;
  IF (length(body)-length(replace(body,needle,'')))<>length(needle) THEN
   RAISE EXCEPTION 'Unexpected clinical gating function: %',fn;
  END IF;
  EXECUTE replace(pg_get_functiondef(fn),needle,'rejoyce_security.organization_addon_enabled(p_org,''aba'')');
 END LOOP;
 fn:='rejoyce_security.support_organization_lookup_before_recovery(text,text,integer)'::regprocedure;
 needle:='''abaEnabled'',coalesce(m.enabled,false)';
 SELECT prosrc INTO body FROM pg_proc WHERE oid=fn;
 IF (length(body)-length(replace(body,needle,'')))<>length(needle) THEN
  RAISE EXCEPTION 'Unexpected support lookup function';
 END IF;
 EXECUTE replace(pg_get_functiondef(fn),needle,'''abaEnabled'',rejoyce_security.organization_addon_enabled(o.id,''aba'')');
END $patch$;

CREATE OR REPLACE FUNCTION rejoyce_security.support_organization_lookup(p_query text,p_ticket text,p_workforce_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; workforce_role text;
BEGIN
 result:=rejoyce_security.support_organization_lookup_before_recovery(p_query,p_ticket,p_workforce_version);
 SELECT role INTO workforce_role FROM rejoyce_security.support_workforce WHERE user_id=auth.uid();
 RETURN result||jsonb_build_object('billingRecovery',coalesce(workforce_role IN ('billing','administrator'),false),
  'addonManagement',coalesce(workforce_role='administrator',false));
END $$;

CREATE FUNCTION rejoyce_security.support_addon_context(p_org uuid,p_ticket text,p_workforce_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE found_org jsonb; grant_row rejoyce_security.organization_addon_grants%ROWTYPE;
BEGIN
 IF p_org IS NULL THEN RAISE EXCEPTION 'Choose an exact organization' USING ERRCODE='22023'; END IF;
 -- Existing lookup validates individually enrolled workforce, live MFA, device and ticket.
 found_org:=rejoyce_security.support_organization_lookup(p_org::text,p_ticket,p_workforce_version)->'organizations'->0;
 IF found_org IS NULL OR NOT EXISTS (SELECT FROM rejoyce_security.support_workforce WHERE user_id=auth.uid() AND role='administrator' AND active) THEN
  RAISE EXCEPTION 'Add-on management unavailable' USING ERRCODE='42501';
 END IF;
 SELECT * INTO grant_row FROM rejoyce_security.organization_addon_grants
  WHERE organization_id=p_org AND addon='aba' AND source='support';
 RETURN jsonb_build_object('organizationId',p_org,'organizationName',found_org->>'name',
  'enabled',rejoyce_security.organization_addon_enabled(p_org,'aba'),
  'manualOn',coalesce(grant_row.enabled,false) AND grant_row.expires_at>clock_timestamp(),
  'version',coalesce(grant_row.version,0),'expiresAt',grant_row.expires_at);
END $$;

CREATE FUNCTION rejoyce_security.set_support_addon_grant(p_org uuid,p_action text,p_days integer,p_expected_version integer,
 p_ticket text,p_reason text,p_workforce_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior rejoyce_security.organization_addon_grants%ROWTYPE; next_grant rejoyce_security.organization_addon_grants%ROWTYPE;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Add-on changes require current authorization' USING ERRCODE='25000';
 END IF;
 IF p_expected_version IS NULL OR p_expected_version<0 OR p_action IS NULL OR p_reason IS NULL OR NOT (
  (p_action='grant' AND p_days IS NOT NULL AND p_days BETWEEN 1 AND 90 AND p_reason IN ('pilot','courtesy')) OR
  (p_action='revoke' AND p_days IS NULL AND p_reason IN ('ended','correction'))) THEN
  RAISE EXCEPTION 'Review action, reason and duration' USING ERRCODE='22023';
 END IF;
 PERFORM rejoyce_security.support_addon_context(p_org,p_ticket,p_workforce_version);
 -- Use the existing per-center clinical lock. An inactive row is only a lock
 -- anchor, not a legacy grant. Existing guarded clinical writes take SHARE.
 INSERT INTO rejoyce_security.clinical_modules (organization_id,enabled,version) VALUES (p_org,false,1)
  ON CONFLICT (organization_id) DO NOTHING;
 PERFORM 1 FROM rejoyce_security.clinical_modules WHERE organization_id=p_org FOR UPDATE;
 PERFORM rejoyce_security.support_addon_context(p_org,p_ticket,p_workforce_version);
 SELECT * INTO prior FROM rejoyce_security.organization_addon_grants
  WHERE organization_id=p_org AND addon='aba' AND source='support';
 IF p_expected_version<>coalesce(prior.version,0) THEN
  RAISE EXCEPTION 'Add-on changed. Review again.' USING ERRCODE='40001';
 END IF;
 IF p_action='revoke' AND (NOT coalesce(prior.enabled,false) OR prior.expires_at<=clock_timestamp()) THEN
  RAISE EXCEPTION 'No active support grant to revoke' USING ERRCODE='22023';
 END IF;
 INSERT INTO rejoyce_security.organization_addon_grants (organization_id,addon,source,enabled,expires_at,version)
 VALUES (p_org,'aba','support',p_action='grant',CASE WHEN p_action='grant' THEN clock_timestamp()+p_days*interval '24 hours'
 ELSE prior.expires_at END,coalesce(prior.version,0)+1)
 ON CONFLICT (organization_id,addon,source) DO UPDATE SET enabled=excluded.enabled,expires_at=excluded.expires_at,version=excluded.version
 RETURNING * INTO next_grant;
 INSERT INTO rejoyce_security.addon_support_audit (organization_id,actor_id,workforce_version,addon,action,ticket,reason,prior_state,new_state)
 VALUES (p_org,auth.uid(),p_workforce_version,'aba',p_action,p_ticket,p_reason,CASE WHEN prior.version IS NULL THEN NULL ELSE to_jsonb(prior) END,to_jsonb(next_grant));
 RETURN rejoyce_security.support_addon_context(p_org,p_ticket,p_workforce_version);
END $$;

CREATE FUNCTION public.support_addon_context(p_org uuid,p_ticket text,p_workforce_version integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT rejoyce_security.support_addon_context(p_org,p_ticket,p_workforce_version) $$;
CREATE FUNCTION public.set_support_addon_grant(p_org uuid,p_action text,p_days integer,p_expected_version integer,
 p_ticket text,p_reason text,p_workforce_version integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.set_support_addon_grant(p_org,p_action,p_days,p_expected_version,p_ticket,p_reason,p_workforce_version)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.support_addon_context(uuid,text,integer),public.support_addon_context(uuid,text,integer),
 rejoyce_security.set_support_addon_grant(uuid,text,integer,integer,text,text,integer),
 public.set_support_addon_grant(uuid,text,integer,integer,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION rejoyce_security.support_addon_context(uuid,text,integer),public.support_addon_context(uuid,text,integer),
 rejoyce_security.set_support_addon_grant(uuid,text,integer,integer,text,text,integer),
 public.set_support_addon_grant(uuid,text,integer,integer,text,text,integer) TO authenticated;
COMMIT;
