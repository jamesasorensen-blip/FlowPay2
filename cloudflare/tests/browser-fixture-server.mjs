// Local-only browser verification API backed by the real authenticated Worker.
// It uses synthetic identities, generated signing keys and in-memory SQLite.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import successor from '../successor-banking-worker.mjs';
import {guards,verifyDrain,inspection} from '../scripts/maintenance-guards.mjs';
import {release,verifyFinancialGuards} from '../scripts/financial-guards.mjs';
import worker from '../production-banking-worker.mjs';
import model from '../../scripts/private-banking-model.js';
import {localD1, memoryBucket} from '../local-record-storage/fixtures.mjs';
import {stageMigration, freezeLegacy} from '../local-record-storage/migration.mjs';
import {readCoreWorkspace, writeCoreWorkspace} from '../local-record-storage/core-workspace.mjs';

const OWNER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const ISSUER = 'https://local-test.supabase.co/auth/v1';
const FRONTEND = 'https://guest-staging.test';
const identity = {workspace: 'private-banking', owner: OWNER};
const budgetKey = model.budgetKey;
const debtKey = 'flowpay_guest_v2:credit-debt-v1';
const returnsKey = 'flowpay_guest_v2:returns-v1';
const quarterKey = 'flowpay_guest_v2:tax-estimated-payments-2026';

const keys = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
const jwk = {...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'local-test', alg: 'ES256', use: 'sig'};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function accessToken(expired=false) {
  const now = Math.floor(Date.now() / 1000);
  const text = encode({alg: 'ES256', kid: 'local-test'}) + '.' + encode({
    sub: OWNER, iss: ISSUER, aud: 'authenticated', role: 'authenticated', is_anonymous: false,
    session_id: SESSION, iat: expired ? now - 120 : now, exp: expired ? now - 60 : now + 3600, aal: 'aal2',
    amr: [{method: 'password', timestamp: now - 1}, {method: 'totp', timestamp: now}]
  });
  return text + '.' + Buffer.from(await crypto.subtle.sign(
    {name: 'ECDSA', hash: 'SHA-256'}, keys.privateKey, new TextEncoder().encode(text))).toString('base64url');
}
const token = await accessToken();
let external=0;
globalThis.fetch = async url => {
  const target = String(url);
  if (target === ISSUER + '/.well-known/jwks.json') return Response.json({keys: [jwk]});
  if (target === 'https://local-test.supabase.co/rest/v1/rpc/flowpay_banking_session_is_active') {
    return Response.json(true);
  }
  external++;
  throw Error('External requests are disabled in the browser fixture');
};

function seedWorkspace(statementRows) {
  const today = '2026-12-15';
  const budget = {
    balance: 1800,
    bankAccountId: 'account-synthetic',
    manualBalanceAt: '2026-12-15T12:00:00.000Z',
    essentialSpending: 0,
    pendingTransactions: 0,
    manualTransactions: [{id: 'manual-seed', name: 'Coffee', amount: 4.5, date: today, type: 'expense', affectsBalance: true},
      {id:'manual-repayment',name:'Fictional reimbursement',amount:1.25,date:today,type:'income',affectsBalance:true}],
    statementTransactions: [{id: 'statement-seed', date: today, description: 'Corner Store', signedCents: -1250,
      kind: 'expense', employer: ''}],
    bills: [{id: 'bill-seed', name: 'Internet', dueDate: '2026-12-20', frequency: 'monthly', amount: 60}],
    paychecks: [{id: 'paycheck-seed', name: 'Northstar Design', amount: 500, status: 'actual', date: '2026-12-19'}],
    bankDecisions: [],
    moneyPlanning: {
      version: 1,
      goals: [{id: 'goal-seed', name: 'Emergency fund', target: 100000, saved: 10000, monthly: 5000}],
      assets: [{id: 'asset-seed', name: 'Laptop', category: 'Electronics', price: 80000, replacement: 80000,
        usage: 0, life: 4, annualUses: 0, annualCosts: 0,make:'',model:'',condition:'',
        warranty:'',receipt:'synthetic receipt reference',notes:'',warrantyEnds:'',supportEnds:'',purchased:''}],
      tasks: [{id: 'task-seed', assetId: 'asset-seed', name: 'Replace battery', mode: 'date', due:'2026-12-31', cost:5000, at:0, interval:0, reference:'', complete: false}],
      services: [], quotes: [], reserves: [], scenarios: []
    },
    finance: {
      entries: [['override:expense:statement-seed', {type: 'expense', category: 'Groceries'}]],
      rules: [],
      history: [{id: 'legacy-event', op: 'change', time: '2026-12-14T12:00:00.000Z', details: 'Seeded classification'}]
    }
  };
  for(let index=0;index<statementRows;index++){
    budget.statementTransactions.push({id:'fixture-'+index,
      date:new Date(Date.parse(today)-index*86400000).toISOString().slice(0,10),
      description:'Synthetic merchant '+index,signedCents:-(500+index%110),kind:'store',employer:''});
  }
  const debt = {accounts: [{id: 'debt-seed', name: 'Synthetic card', balance: 320, limit: 1000,
    dueDate: '2026-12-28', minimum: 25, logo: '',
    events: [], history: [], type:'Credit card',
    appearance:{logoChoice:'custom',logo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/f4sAAAAASUVORK5CYII='}}],
    assets:[],scores:[],snapshots:[]};
  const returns = {warningDays: 14, purchases: []};
  const quarters = Array.from({length:4},()=>({federal:0,state:0}));
  return JSON.stringify({records: {
    [budgetKey]: JSON.stringify(budget),
    [debtKey]: JSON.stringify(debt),
    [returnsKey]: JSON.stringify(returns),
    [quarterKey]: JSON.stringify(quarters)
  }});
}

async function reset(statementRows=0, legacy=false) {
  const {sql, db} = localD1();
  sql.exec(readFileSync(new URL('../production-banking-schema.sql', import.meta.url), 'utf8'));
  for (const name of ['0001_webhook_receipts.sql', '0002_webhook_sync_jobs.sql', '0003_sync_reconnect_state.sql',
    '0004_private_banking_access.sql']) {
    sql.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  }
  sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql', import.meta.url), 'utf8'));
  const source = seedWorkspace(statementRows);
  sql.prepare('INSERT INTO users(id) VALUES (?)').run(OWNER);
  sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,?)').run(OWNER, source, 3);
  sql.prepare("UPDATE private_banking_access SET enabled=1, ends_at=unixepoch()+7200, enrollment_ends_at=unixepoch()+7200").run();
  sql.prepare('INSERT INTO private_banking_sessions VALUES (?,?,unixepoch()+3600,NULL)').run(OWNER, SESSION);
  sql.prepare(`INSERT INTO bank_connections (id,user_id,item_id,institution_name,encrypted_access_token,token_iv)
    VALUES (?,?,?,?,?,?)`).run('connection-synthetic', OWNER, 'item-synthetic', 'Synthetic Bank', 'local', 'local');
  sql.prepare(`INSERT INTO bank_accounts (id,connection_id,name,mask,type,subtype,current_balance,available_balance,currency)
    VALUES (?,?,?,?,?,?,?,?,?)`).run('account-synthetic', 'connection-synthetic', 'Checking', '0000', 'depository', 'checking', 1800, 1800, 'USD');
  sql.prepare(`INSERT INTO bank_transactions (id,account_id,amount,transaction_date,merchant_name,description,pending,currency)
    VALUES (?,?,?,?,?,?,?,?)`).run('bank-purchase', 'account-synthetic', -25, '2026-12-14', 'Book Store', 'Card purchase', 0, 'USD');
  sql.prepare("INSERT INTO user_consents VALUES (?,?,'bank_connection','test',CURRENT_TIMESTAMP,NULL,NULL)").run('consent-synthetic', OWNER);
  if(!legacy){
    await stageMigration(db, identity, {source, revision: 3}, {requireFence: true});
    await freezeLegacy(db, identity, 3);
  }
  db.withSession = () => db;
  const bucket = memoryBucket();
  const env = {
    BANKING_DB: db, SUPABASE_URL: 'https://local-test.supabase.co',
    BANKING_OWNER_ID: OWNER, BANKING_STAGING_USER_ID: '22222222-2222-4222-8222-222222222222',
    BANKING_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', PLAID_ENV: 'production',
    PLAID_CLIENT_ID: 'test', PLAID_SECRET: 'test', TOKEN_ENCRYPTION_KEY: '00'.repeat(32),
    BANKING_FRONTEND_ORIGIN: FRONTEND, BANKING_SELF_SERVICE_APPROVAL: 'true',
    ENABLE_PRODUCTION_BANKING: 'false', ENABLE_FINANCE_RECORD_STORAGE: legacy?'false':'true',
    ENABLE_PRIVATE_ATTACHMENTS: 'false', BANKING_ATTACHMENTS: bucket,
    PLAID_WEBHOOK_URL: 'https://worker.example/plaid-webhook',
    PLAID_REDIRECT_URI: FRONTEND + '/private-banking'
  };
  const financial = !legacy && process.env.TEST_FINANCIAL_ONLY==='1';
  let box;
  if(financial){
    box=localD1(':memory:');
    box.sql.exec(readFileSync(new URL('../maintenance-inbox.sql',import.meta.url),'utf8'));
    sql.exec("UPDATE bank_accounts SET available_balance=9999,balance_updated_at='2026-03-08 06:30:00'; INSERT INTO plaid_sync_jobs(connection_id,generation,attempts) VALUES('connection-synthetic',1,30)");
    sql.prepare(`INSERT INTO bank_connections (id,user_id,item_id,institution_name,encrypted_access_token,token_iv)
      VALUES ('empty',?,'empty-item','Synthetic Bank','local','local')`).run(OWNER);
    sql.exec(`UPDATE plaid_sync_jobs SET last_error_code='USER_PERMISSION_REVOKED';
      INSERT INTO plaid_sync_jobs(connection_id,generation,last_error_code) VALUES('empty',1,'ITEM_NOT_FOUND')`);
    for(const g of guards)sql.exec(g.install);
    verifyDrain(sql.prepare(inspection).all());
    for(const g of release)sql.exec(g.release);
    verifyFinancialGuards(sql.prepare(inspection).all());
    delete env.BANKING_DB;
    Object.assign(env,{BANKING_DB_V2:db,MAINTENANCE_WEBHOOK_DB:box.db,PRIVATE_BANKING_MAINTENANCE:'true',
      PRIVATE_FINANCIAL_ONLY:'true',ENABLE_LIVE_BALANCE:'false',ENABLE_PRODUCTION_BANKING:'true'});
  }
  state?.box?.sql.close();
  state?.sql.close();
  state = {sql, db, env,financial,box};
  return {token, expiredToken:await accessToken(true), owner: OWNER, session: SESSION};
}

let state;
await reset();

async function authoritative() {
  return (await readCoreWorkspace(state.db, identity)).data.records;
}

async function handleApi(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const upstream = new Request('https://worker.example' + request.url, {
    method: request.method,
    headers: {...request.headers, host: 'worker.example'},
    ...(body.length ? {body} : {})
  });
  const result = await (state.financial?successor:worker).fetch(upstream, state.env, {waitUntil() {}});
  const payload = Buffer.from(await result.arrayBuffer());
  response.writeHead(result.status, {
    'content-type': result.headers.get('content-type') || 'application/json',
    'access-control-allow-origin': result.headers.get('access-control-allow-origin') ?? '',
    'vary': 'Origin'
  });
  response.end(payload);
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/__isolation' && state.financial) {
      await successor.scheduled({},state.env,{waitUntil(){throw Error('Unexpected task')}});
      verifyFinancialGuards(state.sql.prepare(inspection).all());
      response.end(JSON.stringify({external,job:state.sql.prepare('SELECT generation,attempts,processed_generation,lease_until FROM plaid_sync_jobs').get(),
        mode:state.box.sql.prepare('SELECT mode FROM maintenance_control').get().mode}));
      return;
    }
    if (url.pathname === '/__maintenance' && request.method === 'POST') {
      state.env.PRIVATE_BANKING_MAINTENANCE = url.searchParams.get('enabled')==='1' ? 'true' : 'false';
      response.writeHead(204);
      response.end();
      return;
    }
    if (url.pathname === '/__reset' && request.method === 'POST') {
      const fixture = await reset(url.searchParams.get("size")==="4500"?4500:0,url.searchParams.get("legacy")==="1");
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify(fixture));
      return;
    }
    if (url.pathname === '/__state' && request.method === 'GET') {
      const records = await authoritative();
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify({revision: state.sql.prepare(
        'SELECT revision FROM fp_residual_workspace WHERE workspace=? AND owner=?').get(identity.workspace, identity.owner).revision,
        records}));
      return;
    }
    if (url.pathname === '/__bump' && request.method === 'POST') {
      const current = await readCoreWorkspace(state.db, identity);
      const write = {...model.coreWorkspacePatch(current.data.records, current.data.records), revision: current.revision};
      const result = await writeCoreWorkspace(state.db, identity, write);
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify(result));
      return;
    }
    await handleApi(request, response);
  } catch (error) {
    console.error(error.stack);
    response.writeHead(500, {'content-type': 'application/json'});
    response.end(JSON.stringify({error: error.message}));
  }
});

const port = Number(process.env.PORT || 8799);
server.listen(port, '127.0.0.1', () => console.log('synthetic browser fixture listening on ' + port));
