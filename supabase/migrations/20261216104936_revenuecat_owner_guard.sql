-- Release candidate only: requires transfer reconciliation before deployment.
-- Guard both existing RPC overloads and concurrent conflicting first purchases.
CREATE OR REPLACE FUNCTION public.guard_apple_subscription_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.provider = 'apple' AND
     (NEW.user_id IS DISTINCT FROM OLD.user_id OR
      NEW.revenuecat_app_user_id IS DISTINCT FROM OLD.revenuecat_app_user_id) THEN
    RAISE EXCEPTION 'RevenueCat ownership reconciliation required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_apple_subscription_owner() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_apple_subscription_owner
BEFORE UPDATE ON public.subscriptions
FOR EACH ROW EXECUTE FUNCTION public.guard_apple_subscription_owner();
