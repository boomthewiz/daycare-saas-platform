BEGIN;

-- Read only, no organization ID supplied by the caller and no staff permissions
-- or grant sources disclosed. The isolated demo database never exposes billing.
CREATE FUNCTION public.owner_addon_catalog() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE
  WHEN to_regclass('rejoyce_security.demo_guest_config') IS NOT NULL THEN NULL
  WHEN public.is_organization_owner() AND public.current_organization_id() IS NOT NULL
   THEN jsonb_build_object('abaEnabled',
    rejoyce_security.organization_addon_enabled(public.current_organization_id(),'aba'))
  ELSE NULL
 END
$$;
REVOKE ALL ON FUNCTION public.owner_addon_catalog() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.owner_addon_catalog() TO authenticated;

COMMIT;
