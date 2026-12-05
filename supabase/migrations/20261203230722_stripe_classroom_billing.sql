BEGIN;

CREATE TABLE rejoyce_security.stripe_classroom_accounts (
 organization_id uuid PRIMARY KEY REFERENCES rejoyce_security.classroom_plans(organization_id),
 customer_id text UNIQUE,
 attempt_id uuid UNIQUE,
 attempted_at timestamptz,
 interval_code text CHECK(interval_code IN ('month','year','early_year')),
 checkout_session_id text UNIQUE,
 subscription_id text UNIQUE,
 terminal_subscription boolean NOT NULL DEFAULT false
);
CREATE TABLE rejoyce_security.stripe_classroom_closed_subscriptions (
 subscription_id text PRIMARY KEY,
 organization_id uuid NOT NULL REFERENCES rejoyce_security.classroom_plans(organization_id),
 customer_id text NOT NULL,
 attempt_id uuid NOT NULL
);
CREATE TABLE rejoyce_security.stripe_classroom_events (
 event_id text PRIMARY KEY,
 organization_id uuid NOT NULL REFERENCES rejoyce_security.classroom_plans(organization_id),
 kind text NOT NULL,
 object_id text NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stripe_classroom_events_organization_id_idx
 ON rejoyce_security.stripe_classroom_events(organization_id);
ALTER TABLE rejoyce_security.stripe_classroom_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE rejoyce_security.stripe_classroom_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rejoyce_security.stripe_classroom_closed_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rejoyce_security.stripe_classroom_closed_subscriptions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON rejoyce_security.stripe_classroom_closed_subscriptions TO service_role;
CREATE POLICY stripe_classroom_closed_subscriptions_service ON rejoyce_security.stripe_classroom_closed_subscriptions TO service_role USING(true) WITH CHECK(true);
REVOKE ALL ON rejoyce_security.stripe_classroom_accounts,rejoyce_security.stripe_classroom_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON rejoyce_security.stripe_classroom_accounts TO service_role;
GRANT SELECT,INSERT ON rejoyce_security.stripe_classroom_events TO service_role;
CREATE POLICY stripe_classroom_accounts_service ON rejoyce_security.stripe_classroom_accounts TO service_role USING(true) WITH CHECK(true);
CREATE POLICY stripe_classroom_events_service ON rejoyce_security.stripe_classroom_events TO service_role USING(true) WITH CHECK(true);

-- Service role only. The route resolves the verified, unlocked owner, never a browser-supplied organization.
CREATE FUNCTION public.stripe_classroom_checkout(p_org uuid,p_action text,p_attempt uuid DEFAULT NULL,p_value text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE billing rejoyce_security.stripe_classroom_accounts%ROWTYPE; manual_until timestamptz;
BEGIN
 SELECT paid_until INTO manual_until FROM rejoyce_security.classroom_plans WHERE organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_action='reserve' THEN
  IF p_value IS NULL OR p_value NOT IN ('month','year','early_year') THEN RAISE EXCEPTION 'Invalid billing interval'; END IF;
  INSERT INTO rejoyce_security.stripe_classroom_accounts(organization_id) VALUES(p_org) ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO billing FROM rejoyce_security.stripe_classroom_accounts WHERE organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_action='reserve' AND (billing.subscription_id IS NULL OR billing.terminal_subscription) AND billing.attempt_id IS NULL
    AND (manual_until IS NULL OR manual_until<=now()) THEN
  UPDATE rejoyce_security.stripe_classroom_accounts SET attempt_id=gen_random_uuid(),attempted_at=clock_timestamp(),
     checkout_session_id=NULL,subscription_id=NULL,terminal_subscription=false,interval_code=p_value
   WHERE organization_id=p_org RETURNING * INTO billing;
 ELSIF p_action IN ('customer','session') THEN
  IF p_attempt IS NULL OR billing.attempt_id IS DISTINCT FROM p_attempt OR p_value IS NULL THEN RETURN NULL; END IF;
  IF p_action='customer' THEN
   UPDATE rejoyce_security.stripe_classroom_accounts SET customer_id=p_value
    WHERE organization_id=p_org AND (customer_id IS NULL OR customer_id=p_value) RETURNING * INTO billing;
  ELSE
   UPDATE rejoyce_security.stripe_classroom_accounts SET checkout_session_id=p_value
    WHERE organization_id=p_org AND (checkout_session_id IS NULL OR checkout_session_id=p_value) RETURNING * INTO billing;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
 ELSIF p_action NOT IN ('reserve','status') THEN
  RAISE EXCEPTION 'Unsupported billing action';
 END IF;
 RETURN jsonb_build_object('customer',billing.customer_id,'attempt',billing.attempt_id,'attemptedAt',billing.attempted_at,
 'interval',billing.interval_code,'session',billing.checkout_session_id,'subscription',billing.subscription_id,'terminal',billing.terminal_subscription);
END $$;

-- A Stripe event is recorded and applied atomically. No event overwrites
-- unexpired paid or manually granted time with a shorter entitlement.
CREATE FUNCTION public.stripe_classroom_event(p_customer text,p_attempt uuid,p_sub text,
 p_event text,p_kind text,p_object text,p_paid_until timestamptz DEFAULT NULL)
 RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE org uuid; billing rejoyce_security.stripe_classroom_accounts%ROWTYPE; closed_paid boolean;
BEGIN
 SELECT organization_id INTO org FROM rejoyce_security.stripe_classroom_accounts WHERE customer_id=p_customer;
 IF NOT FOUND THEN RETURN 'unmapped'; END IF;
 PERFORM 1 FROM rejoyce_security.classroom_plans WHERE organization_id=org FOR UPDATE;
 SELECT * INTO billing FROM rejoyce_security.stripe_classroom_accounts WHERE organization_id=org FOR UPDATE;
 IF p_kind NOT IN ('risk','expired','payment_failed','paid','deleted','changed') THEN RAISE EXCEPTION 'Unsupported event'; END IF;
 SELECT p_kind='paid' AND EXISTS (
  SELECT 1 FROM rejoyce_security.stripe_classroom_closed_subscriptions
   WHERE subscription_id=p_sub AND organization_id=org AND customer_id=p_customer AND attempt_id=p_attempt
 ) INTO closed_paid;
 IF NOT closed_paid AND p_kind <> 'risk' AND (p_attempt IS NULL OR billing.attempt_id IS DISTINCT FROM p_attempt) THEN RETURN 'stale'; END IF;
 IF NOT closed_paid AND p_kind IN ('payment_failed','paid','deleted','changed') AND (p_sub IS NULL OR
 (billing.subscription_id IS NOT NULL AND billing.subscription_id <> p_sub)) THEN RETURN 'stale'; END IF;
 IF p_kind='paid' AND (p_paid_until IS NULL OR NOT isfinite(p_paid_until)) THEN RAISE EXCEPTION 'Invalid entitlement'; END IF;
 INSERT INTO rejoyce_security.stripe_classroom_events(event_id,organization_id,kind,object_id)
 VALUES(p_event,org,p_kind,p_object) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicate'; END IF;
 IF p_kind='deleted' THEN
  INSERT INTO rejoyce_security.stripe_classroom_closed_subscriptions(subscription_id,organization_id,customer_id,attempt_id)
   VALUES(p_sub,org,p_customer,p_attempt) ON CONFLICT DO NOTHING;
 END IF;
 IF NOT closed_paid AND p_kind IN ('paid','changed','deleted','payment_failed') THEN
  UPDATE rejoyce_security.stripe_classroom_accounts SET subscription_id=p_sub,terminal_subscription=terminal_subscription OR p_kind='deleted',
    attempt_id=CASE WHEN p_kind='deleted' THEN NULL ELSE attempt_id END
   WHERE organization_id=org;
 END IF;
 IF p_kind='paid' THEN
  UPDATE rejoyce_security.classroom_plans SET paid_until=greatest(paid_until,p_paid_until) WHERE organization_id=org;
 END IF;
 IF p_kind='expired' AND billing.subscription_id IS NULL THEN
  UPDATE rejoyce_security.stripe_classroom_accounts SET attempt_id=NULL,attempted_at=NULL,checkout_session_id=NULL WHERE organization_id=org;
 END IF;
 RETURN 'applied';
END $$;

REVOKE ALL ON FUNCTION public.stripe_classroom_checkout(uuid,text,uuid,text),
 public.stripe_classroom_event(text,uuid,text,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_classroom_checkout(uuid,text,uuid,text),
 public.stripe_classroom_event(text,uuid,text,text,text,text,timestamptz) TO service_role;
COMMIT;
