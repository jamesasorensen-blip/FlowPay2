import staging from "./staging-worker.mjs";
import * as bankingPolicy from "./real-banking.mjs";

// This entry point is deployed as a separate Worker with a fresh D1 binding.
function bindings(env) {
  return {...env, REAL_BANKING: true, BANKING_POLICY: bankingPolicy, DB: env.BANKING_DB,
    STAGING_TEST_USER_ID: env.BANKING_OWNER_ID};
}

export default {
  fetch(request, env, ctx) {
    return staging.fetch(request, bindings(env), ctx);
  },
  scheduled(controller, env, ctx) {
    return staging.scheduled(controller, bindings(env), ctx);
  }
};
