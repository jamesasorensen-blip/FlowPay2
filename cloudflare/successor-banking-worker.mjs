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

// This mode never opens the banking gate. Only an explicit true flag can
// admit the financial client, with a durable hold and record storage.
function mode(env) {
  const value = env.PRIVATE_FINANCIAL_ONLY;
  if (value === undefined || value === 'false') return false;
  if (value !== 'true' || env.PRIVATE_BANKING_MAINTENANCE !== 'true' ||
      env.ENABLE_PRODUCTION_BANKING !== 'true' || env.ENABLE_LIVE_BALANCE !== 'false' ||
      env.ENABLE_PRIVATE_ATTACHMENTS !== 'false') throw Error('Invalid financial-only configuration');
  return true;
}

async function financialFetch(request, runtime, ctx) {
  try {
    const row = await runtime.MAINTENANCE_WEBHOOK_DB.prepare(
      'SELECT mode FROM maintenance_control WHERE id=1').first();
    if (row?.mode !== 'hold') throw Error('Inbox unavailable');
  } catch {
    return Response.json({code:'BANKING_MAINTENANCE'}, {status:503});
  }
  return production.fetch(request, {...runtime, financialOnly:true}, ctx);
}

export default {
  fetch(request, env, ctx) {
    const runtime = successor(env);
    return mode(env) ? financialFetch(request, runtime, ctx) : production.fetch(request, runtime, ctx);
  },
  scheduled(controller, env, ctx) {
    if (mode(env)) return;
    return production.scheduled(controller, successor(env), ctx);
  }
};
