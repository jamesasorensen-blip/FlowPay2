-- Apply to FlowPay Staging only. This RPC returns only a boolean about the
-- requester's own Auth session. It takes no caller-supplied user or session IDs.
BEGIN;
CREATE FUNCTION public.flowpay_banking_session_is_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions AS s
    WHERE s.user_id = (SELECT auth.uid())
      AND s.id::text = (SELECT auth.jwt() ->> 'session_id')
      AND (s.not_after IS NULL OR s.not_after > now())
      AND (SELECT auth.jwt() ->> 'aal') = 'aal2'
      AND EXISTS (
        SELECT 1 FROM auth.mfa_factors AS factor
        WHERE factor.user_id = s.user_id AND factor.factor_type = 'totp'
          AND factor.status = 'verified'
      )
  );
$$;
REVOKE ALL ON FUNCTION public.flowpay_banking_session_is_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.flowpay_banking_session_is_active() TO authenticated;
COMMIT;
