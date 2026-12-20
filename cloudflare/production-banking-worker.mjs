import { paused, retain, maintenanceTick } from './banking-maintenance.mjs';
import staging from "./staging-worker.mjs";
import * as bankingPolicy from "./real-banking.mjs";
import * as bankingAccess from "./banking-access.mjs";

// This entry point is deployed as a separate Worker with a fresh D1 binding.
function bindings(env, held) {
  return {...env, maintenanceReceipt:held ? retain : null, REAL_BANKING: true, BANKING_POLICY: bankingPolicy, BANKING_ACCESS: bankingAccess, DB: env.BANKING_DB,
    STAGING_TEST_USER_ID: env.BANKING_OWNER_ID};
}

export default {
  async fetch(request, env, ctx) {
    const webhook = new URL(request.url).pathname === '/plaid-webhook';
    const runtime = bindings(env, env.financialOnly ? webhook : await paused(env));
    const response = await staging.fetch(request, runtime, ctx);
    if (!runtime.bankingSession) return response;
    const state = await bankingAccess.bankingAccessState(runtime, runtime.bankingSession);
    if (state?.access_open && state.session_approved) return response;
    return new Response(JSON.stringify(state?.access_open
      ? {error:"This banking session is no longer authorized",code:"BANKING_SESSION_INVALID"}
      : {error:"Private banking access is closed",code:"BANKING_ACCESS_CLOSED"}), {
      status: state?.access_open ? 401 : 503,
      headers: response.headers
    });
  },
  async scheduled(controller, env, ctx) {
    if (await paused(env)) return ctx.waitUntil(maintenanceTick(bindings(env,true)));
    return staging.scheduled(controller, bindings(env), ctx);
  }
};
