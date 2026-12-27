BEGIN;
-- Read-only operational receipt report. No snapshot details, source rows, or writes.
-- Both deployed contracts have identical handoff_class_access; do not replace it.
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('rejoyce_security.handoff_class_access(uuid,uuid,uuid,uuid,text[])')) IS DISTINCT FROM '2ffae98d607190385ba64546f0f7ae82' THEN
  RAISE EXCEPTION 'Handoff scope contract differs; reconcile report authorization first';
 END IF;
END;
$guard$;
CREATE INDEX classroom_handoff_report_dates ON rejoyce_security.classroom_handoffs(organization_id,local_date,published_at DESC,id);
CREATE FUNCTION rejoyce_security.classroom_handoff_report(p_org uuid,p_user uuid,p_from date,p_to date,p_branch uuid,p_class uuid,p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; actor uuid:=auth.uid(); tz text; page_rows jsonb; choices jsonb;
BEGIN
 PERFORM rejoyce_security.require_unlocked();
 org:=public.current_organization_id();
 IF org IS NULL OR actor IS NULL OR org IS DISTINCT FROM p_org OR actor IS DISTINCT FROM p_user
    OR public.can_access_reports() IS DISTINCT FROM true
    OR NOT coalesce(public.is_organization_owner() OR
         (public.current_user_role()='admin' AND (public.can_manage_clients() OR public.can_manage_sessions())),false)
 THEN RAISE EXCEPTION 'Handoff report access required' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from>p_to OR p_to-p_from>30 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN
   RAISE EXCEPTION 'Choose a date range of at most 31 days and a valid report page' USING ERRCODE='22023';
 END IF;
 SELECT timezone INTO tz FROM rejoyce_security.reporting_settings WHERE organization_id=org;
 -- These are historical publication-date/branch/class values, not a recast
 -- of receipt history in the current organization timezone or roster.
 WITH visible AS MATERIALIZED (
   SELECT h.id,h.class_id,h.branch_id,h.class_name,h.branch_name,h.sender_name,h.recipient_name,h.cues,
          h.local_date,h.timezone,h.published_at,h.acknowledged_at
   FROM rejoyce_security.classroom_handoffs h WHERE h.organization_id=org
     AND h.local_date BETWEEN p_from AND p_to
     AND (public.is_organization_owner() OR rejoyce_security.handoff_class_access(org,actor,h.class_id,h.branch_id,h.cues))
 ), options AS (
   SELECT DISTINCT ON (branch_id,class_id) branch_id,class_id,branch_name,class_name
   FROM visible ORDER BY branch_id,class_id,published_at DESC,id LIMIT 101
 ), filtered AS (
   SELECT * FROM visible WHERE (p_branch IS NULL OR branch_id=p_branch) AND (p_class IS NULL OR class_id=p_class)
   ORDER BY published_at DESC,id LIMIT 101 OFFSET p_page*100
 )
 SELECT (SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.published_at DESC,f.id),'[]'::jsonb) FROM filtered f),
        (SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.branch_id,o.class_id),'[]'::jsonb) FROM options o)
 INTO page_rows,choices;
 RETURN jsonb_build_object('organizationId',org,'userId',actor,'asOf',statement_timestamp(),'timezone',tz,
     'from',p_from,'to',p_to,'branch',p_branch,'class',p_class,'page',p_page,'hasMore',jsonb_array_length(page_rows)>100,
     'choicesTruncated',jsonb_array_length(choices)>100,
     'rows',(SELECT coalesce(jsonb_agg(value ORDER BY ordinality),'[]'::jsonb) FROM jsonb_array_elements(page_rows) WITH ORDINALITY WHERE ordinality<=100),
     'choices',(SELECT coalesce(jsonb_agg(value ORDER BY ordinality),'[]'::jsonb) FROM jsonb_array_elements(choices) WITH ORDINALITY WHERE ordinality<=100));
END;
$$;
CREATE FUNCTION public.classroom_handoff_report(p_org uuid,p_user uuid,p_from date,p_to date,p_branch uuid,p_class uuid,p_page integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT rejoyce_security.classroom_handoff_report(p_org,p_user,p_from,p_to,p_branch,p_class,p_page)
$$;
REVOKE ALL ON FUNCTION rejoyce_security.classroom_handoff_report(uuid,uuid,date,date,uuid,uuid,integer),
 public.classroom_handoff_report(uuid,uuid,date,date,uuid,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rejoyce_security.classroom_handoff_report(uuid,uuid,date,date,uuid,uuid,integer),
 public.classroom_handoff_report(uuid,uuid,date,date,uuid,uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
