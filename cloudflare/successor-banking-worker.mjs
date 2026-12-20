import production from './production-banking-worker.mjs';

// Separate entry point for a new physical database. The deployment operator
// must attest its UUID. A binding name alone cannot prove database identity.
function successor(env) {
  if (!env.MAINTENANCE_WEBHOOK_DB || !env.BANKING_DB_V2 || env.BANKING_DB || env.DB ||
      env.BANKING_DB_V2 === env.MAINTENANCE_WEBHOOK_DB ||
      env.ENABLE_FINANCE_RECORD_STORAGE !== 'true' ||
      !['true','false'].includes(env.PRIVATE_BANKING_MAINTENANCE))
    throw Error('Invalid successor bindings');
  return {...env, BANKING_DB: env.BANKING_DB_V2, requireRecordClient: true};
}

export default {
  fetch(request, env, ctx) {
    return production.fetch(request, successor(env), ctx);
  },
  scheduled(controller, env, ctx) {
    return production.scheduled(controller, successor(env), ctx);
  }
};
