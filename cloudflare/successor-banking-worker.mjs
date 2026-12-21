import production from './production-banking-worker.mjs';

// Separate entry point for a new physical database. The deployment operator
// must attest its UUID. A binding name alone cannot prove database identity.
function successor(env) {
  if (!env.MAINTENANCE_WEBHOOK_DB || !env.BANKING_DB_V2 || env.BANKING_DB || env.DB ||
      env.BANKING_DB_V2 === env.MAINTENANCE_WEBHOOK_DB ||
      env.ENABLE_FINANCE_RECORD_STORAGE !== 'true' ||
      !['true','false'].includes(env.PRIVATE_BANKING_MAINTENANCE))
    throw Error('Invalid successor bindings');
  // Management requires a separate opt-in and an explicitly normal configuration.
  const connectionManagement = env.ENABLE_BANK_CONNECTION_MANAGEMENT === 'true' &&
    env.PRIVATE_BANKING_MAINTENANCE === 'false' && env.PRIVATE_FINANCIAL_ONLY === 'false' &&
    env.PRIVATE_BANKING_RESTORATION === 'false';
  return {...env, BANKING_DB: env.BANKING_DB_V2, requireRecordClient: true, connectionManagement};
}

// This mode never opens the banking gate. Only an explicit true flag can
// admit the financial client, with a durable hold and record storage.
function mode(env) {
  const value = env.PRIVATE_FINANCIAL_ONLY;
  if (env.PRIVATE_BANKING_RESTORATION !== undefined &&
      env.PRIVATE_BANKING_RESTORATION !== 'false' &&
      (env.PRIVATE_BANKING_RESTORATION !== 'true' || value !== 'true'))
    throw Error('Invalid restoration configuration');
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
    const restoring = runtime.PRIVATE_BANKING_RESTORATION === 'true';
    if (row?.mode !== 'hold' && !(restoring && ['replay','direct'].includes(row?.mode)))
      throw Error('Inbox unavailable');
    runtime.restoring = restoring;
    runtime.directInbox = restoring && row.mode === 'direct';
    runtime.controlledRequest = runtime.directInbox && request.method === 'POST' &&
      new URL(request.url).pathname === '/sync-transactions';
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
    if (mode(env) && env.PRIVATE_BANKING_RESTORATION !== 'true') return;
    return production.scheduled(controller, successor(env), ctx);
  }
};
