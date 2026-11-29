# Frontend release health and monitoring

## Prepared endpoint
GET /healthz returns HTTP 200 with only {"status":"ok"} and Cache-Control: no-store.
It confirms the Node frontend process is responding. It does not prove Supabase,
MFA, Cloudflare, Plaid, webhooks or transaction processing are healthy.
No account data, tokens, configuration or provider credentials are returned.

After reviewing and deploying this branch to a Node/Docker web service, configure
that service's HTTP health-check path to /healthz. Do not configure this path on
Render's static staging site; static hosting does not run server.js.
The release container CI also checks the actual dashboard, MFA modules, manifest,
icon content and private-file blocking, which this minimal health route does not.

## Release acceptance remains separate
- Match the exact deployed frontend commit, Worker version and database binding
  to the reviewed release record; retain rollback targets.
- Confirm the intended Auth issuer and MFA/session enforcement using live tests.
- Confirm Plaid environment, consent expiry, reconnect and deletion results.
- Verify webhook signature validation and failed/stalled sync job monitoring.
- Ensure monitoring notifications reach an owner and perform a controlled alert
  delivery test before claiming alerts are operational.
- Validate recovery/rollback against current database and credential state.

No hosted monitoring settings or production deployment are changed by this PR.
