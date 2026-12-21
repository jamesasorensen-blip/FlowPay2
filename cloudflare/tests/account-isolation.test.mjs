import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker, { validPlaidWebhookEvent, recordWebhookReceipt, processSyncJobs } from '../staging-worker.mjs';
import realWorker from '../production-banking-worker.mjs';

// Entirely local: generated signing keys, synthetic users, in-memory SQLite.
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const OTHER_SESSION = '44444444-4444-4444-8444-444444444444';
const CA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const issuer = 'https://local-test.supabase.co/auth/v1';
const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'local-test', alg: 'ES256', use: 'sig' };
const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(id, aal, claims = {}) {
  const now = Math.floor(Date.now()/1000);
  const text = enc({alg: 'ES256', kid: 'local-test'}) + '.' + enc({sub: id, iss: issuer, aud: 'authenticated',
    role: 'authenticated', is_anonymous:false, session_id:SESSION, iat:now, exp:now+600,
    amr:[{method:'password',timestamp:now-1},...(aal === 'aal2' ? [{method:'totp',timestamp:now}] : [])],
    ...(aal ? {aal} : {}), ...claims});
  return text + '.' + Buffer.from(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, keys.privateKey, new TextEncoder().encode(text))).toString('base64url');
}
const tokens = { [A]: await token(A), [B]: await token(B) };
const aal2Token = await token(A, 'aal2');
function databaseAdapter(sql) {
  const db = { withSession(mode) { assert.equal(mode,'first-primary'); return this; }, prepare(query) { let values=[]; return {
    bind(...args) { values=args; return this; },
    async first() { return sql.prepare(query).get(...values) ?? null; },
    async all() { return {results:sql.prepare(query).all(...values)}; },
    async run() { return {meta:sql.prepare(query).run(...values)}; },
    async batchResult() {
      const stmt = sql.prepare(query);
      return stmt.columns().length ? {results:stmt.all(...values)} : {meta:stmt.run(...values)};
    }
  }; }, async batch(items) {
    // Model D1's transactional batch behavior, including rollback on failure.
    sql.exec('BEGIN');
    try {
      const results = [];
      for (const statement of items) results.push(await statement.batchResult());
      sql.exec('COMMIT');
      return results;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  } };
  return db;
}

function fixture(production = false) {
  const sql = new DatabaseSync(':memory:');
  if (production) sql.exec(readFileSync(new URL('../production-banking-schema.sql', import.meta.url), 'utf8'));
  else sql.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE user_data(user_id TEXT PRIMARY KEY, data_json TEXT, revision INTEGER, updated_at TEXT);
    CREATE TABLE bank_connections(id TEXT PRIMARY KEY,user_id TEXT,item_id TEXT,encrypted_access_token TEXT,token_iv TEXT,institution_name TEXT,created_at TEXT,sync_cursor TEXT,last_synced_at TEXT);
    CREATE TABLE bank_accounts(id TEXT PRIMARY KEY,connection_id TEXT,name TEXT,mask TEXT,type TEXT,subtype TEXT,current_balance REAL,available_balance REAL,balance_updated_at TEXT);
    CREATE TABLE bank_transactions(id TEXT PRIMARY KEY,account_id TEXT,amount REAL,transaction_date TEXT,merchant_name TEXT,description TEXT,pending INTEGER,category TEXT);
    CREATE TABLE user_consents(id TEXT PRIMARY KEY,user_id TEXT,consent_type TEXT,policy_version TEXT,granted_at TEXT,withdrawn_at TEXT,connection_id TEXT);
    CREATE TABLE security_audit_log(id TEXT PRIMARY KEY,user_id TEXT,action TEXT,resource_type TEXT,resource_id TEXT);
  `);
  sql.exec(readFileSync(new URL('../migrations/0001_webhook_receipts.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0002_webhook_sync_jobs.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0003_sync_reconnect_state.sql', import.meta.url), 'utf8'));
  if (production) {
    sql.exec(readFileSync(new URL('../migrations/0004_private_banking_access.sql', import.meta.url), 'utf8'));
    assert.equal(sql.prepare('SELECT enabled FROM private_banking_access').get().enabled,0);
    sql.exec('UPDATE private_banking_access SET enabled=1, ends_at=unixepoch()+7200');
    sql.prepare('INSERT INTO private_banking_sessions VALUES (?, ?, unixepoch()+3600, NULL)').run(A,SESSION);
  }
  for (const [uid, cid, label] of [[A, CA, 'A'], [B, CB, 'B']]) {
    sql.prepare('INSERT INTO users VALUES (?)').run(uid);
    sql.prepare('INSERT INTO user_data (user_id,data_json,revision) VALUES (?,?,1)').run(uid, JSON.stringify({owner:label}));
    sql.prepare('INSERT INTO bank_connections (id,user_id,item_id,encrypted_access_token,token_iv,institution_name) VALUES (?,?,?,?,?,?)').run(cid,uid,'item-'+label,'placeholder','placeholder','Bank '+label);
    sql.prepare("INSERT INTO bank_accounts (id,connection_id,name,mask,type,subtype,current_balance,available_balance) VALUES (?,?,?,'0000','depository','checking',100,100)").run('account-'+label,cid,'Account '+label);
    sql.prepare("INSERT INTO bank_transactions (id,account_id,amount,transaction_date,merchant_name,pending) VALUES (?,?,1,'2026-01-01',?,0)").run('tx-'+label,'account-'+label,'Merchant '+label);
    sql.prepare("INSERT INTO user_consents VALUES (?,?,'bank_connection','test','2026-01-01',NULL,NULL)").run('consent-'+label,uid);
  }
  const db = databaseAdapter(sql);
  let externalCalls=0;
  let plaidResponder = null;
  let sessionResponder = () => Response.json(true);
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async (url, options) => {
    if (String(url)===issuer+'/.well-known/jwks.json') return Response.json({keys:[jwk]});
    if (production && String(url)==='https://local-test.supabase.co/rest/v1/rpc/flowpay_banking_session_is_active') {
      assert.equal(options.headers.apikey,'sb_publishable_fixture');
      assert.match(options.headers.Authorization,/^Bearer ey/);
      assert.equal(options.redirect,'manual');
      return sessionResponder();
    }
    if (production && String(url).startsWith('https://production.plaid.com/') && plaidResponder) {
      assert.equal(options.redirect,'manual');
      return plaidResponder(JSON.parse(options.body), new URL(url).pathname);
    }
    if (['https://sandbox.plaid.com/transactions/sync', 'https://sandbox.plaid.com/accounts/get', 'https://sandbox.plaid.com/link/token/create', 'https://sandbox.plaid.com/item/get'].includes(String(url)) && plaidResponder) {
      return plaidResponder(JSON.parse(options.body), String(url));
    }
    externalCalls++;
    throw Error('External network call blocked');
  };
  const realEnv = {
    BANKING_DB: db, SUPABASE_URL:'https://local-test.supabase.co', BANKING_OWNER_ID:A,
    BANKING_STAGING_USER_ID:B, BANKING_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    PLAID_ENV:'production', PLAID_CLIENT_ID:'test', PLAID_SECRET:'test', TOKEN_ENCRYPTION_KEY:'00'.repeat(32),
    BANKING_FRONTEND_ORIGIN:'https://guest-staging.test', ENABLE_PRODUCTION_BANKING:'true',
    PLAID_WEBHOOK_URL:'https://worker.test/plaid-webhook', PLAID_REDIRECT_URI:'https://guest-staging.test/private-banking'
  };
  return { sql, db, realEnv, setPlaidResponder(fn) { plaidResponder = fn; },
    setSessionResponder(fn) { sessionResponder = fn; }, externalCalls:()=>externalCalls,
    close() { globalThis.fetch=originalFetch; sql.close(); },
    async real(path, method='GET', body, bearer=aal2Token, extra={}, headers={}) {
      const response = await realWorker.fetch(new Request('https://worker.test'+path, {
        method, headers:{Origin:realEnv.BANKING_FRONTEND_ORIGIN, Authorization:'Bearer '+bearer,
          'Content-Type':'application/json', ...headers},
        ...(body === undefined ? {} : {body:JSON.stringify(body)})
      }), {...realEnv, ...extra});
      return {status:response.status, body:await response.json()};
    },
    async call(uid,path,method='GET',body,allowedUser=uid,requireAal2=false,overrideToken, config={}) {
      const response=await worker.fetch(new Request('https://worker.test'+path, {method, headers:{Origin:'https://flowpay-6aay.onrender.com',Authorization:'Bearer '+(overrideToken || tokens[uid]),'Content-Type':'application/json'}, ...(body===undefined?{}:{body:JSON.stringify(body)})}),
        {DB:db,SUPABASE_URL:'https://local-test.supabase.co',PLAID_ENV:'sandbox',STAGING_TEST_USER_ID:allowedUser,REQUIRE_AAL2:requireAal2?'true':'false',TOKEN_ENCRYPTION_KEY:'00'.repeat(32),PLAID_CLIENT_ID:'test',PLAID_SECRET:'test',...config});
      return {status:response.status,body:await response.json()};
    }
  };
}

test('every private workspace page rechecks owner, revision and session',async()=>{
  const f=fixture(true);
  try{
    const accept='application/vnd.flowpay.workspace-v1+json';
    const read=(Accept,bearer)=>f.real('/user-data?user_id='+B,'GET',undefined,bearer,{}, {Accept});
    const data=JSON.stringify({records:{memo:'a'.repeat(100000)}});
    f.sql.prepare('UPDATE user_data SET data_json=? WHERE user_id=?').run(data,A);
    const first=await read(accept);
    assert.equal(first.status,200);
    const tail=accept+';offset='+first.body.page.next+';revision=1;storage=legacy';
    assert.equal(first.body.page.part+(await read(tail)).body.page.part,data);
    assert.equal((await read(tail,await token(B,'aal2'))).status,403);
    assert.equal((await read(tail,await token(A,'aal1'))).status,401);
    f.sql.prepare('UPDATE user_data SET revision=2 WHERE user_id=?').run(A);
    assert.equal((await read(tail)).status,409);
    f.sql.exec('UPDATE private_banking_sessions SET revoked_at=unixepoch()');
    assert.equal((await read(tail)).body.code,'BANKING_SESSION_REVOKED');
    assert.equal(f.externalCalls(),0);
  }finally{f.close();}
});

test('a valid second user is rejected by the actual staging allowlist before data access', async()=>{
  const f=fixture(); try {
    for (const path of ['/me','/user-data','/bank-accounts','/bank-transactions','/consent']) {
      const r=await f.call(B,path,'GET',undefined,A); assert.equal(r.status,403); assert.equal(r.body.error,'Staging access restricted');
    }
    assert.equal(f.externalCalls(),0);
  } finally { f.close(); }
});

test('each allowed identity sees only its own data even with forged query user IDs', async()=>{
  const f=fixture(); try {
    // Switch only the local fixture allowlist to exercise ownership beneath that guard.
    for (const [uid, other, label] of [[A,B,'A'],[B,A,'B']]) {
      for (const [path,field,id] of [['/bank-accounts','accounts','account-'],['/bank-transactions','transactions','tx-'],['/consent','consents','consent-']]) {
        const r=await f.call(uid,path+'?user_id='+other); assert.equal(r.status,200); assert.deepEqual(r.body[field].map(x=>x.id),[id+label]);
      }
      const r=await f.call(uid,'/user-data?user_id='+other); assert.equal(r.status,200); assert.equal(r.body.data.owner,label);
    }
  } finally { f.close(); }
});

test('foreign connection sync and disconnect return 404 without Plaid calls or writes', async()=>{
  const f=fixture(); try {
    const before=JSON.stringify(f.sql.prepare('SELECT * FROM bank_connections ORDER BY id').all());
    for (const [uid,cid] of [[A,CB],[B,CA]]) {
      assert.equal((await f.call(uid,'/sync-transactions','POST',{connection_id:cid})).status,404);
      assert.equal((await f.call(uid,'/bank-connections/'+cid,'DELETE')).status,404);
    }
    assert.equal(f.externalCalls(),0); assert.equal(JSON.stringify(f.sql.prepare('SELECT * FROM bank_connections ORDER BY id').all()),before);
    assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM security_audit_log').get().n,0);
  } finally { f.close(); }
});

test('forged body user_id cannot overwrite the other user cloud data', async()=>{
  const f=fixture(); try {
    const r=await f.call(A,'/user-data','PUT',{user_id:B,revision:1,data:{owner:'updated A'}}); assert.equal(r.status,200);
    assert.equal(JSON.parse(f.sql.prepare('SELECT data_json FROM user_data WHERE user_id=?').get(B).data_json).owner,'B');
    assert.equal(JSON.parse(f.sql.prepare('SELECT data_json FROM user_data WHERE user_id=?').get(A).data_json).owner,'updated A');
  } finally { f.close(); }
});

test('consent withdrawal affects only the authenticated user', async()=>{
  const f=fixture(); try {
    const r=await f.call(A,'/consent/withdraw','POST',{consent_type:'bank_connection',user_id:B}); assert.equal(r.status,200); assert.equal(r.body.consents_updated,1);
    assert.equal(f.sql.prepare('SELECT withdrawn_at FROM user_consents WHERE user_id=?').get(B).withdrawn_at,null);
    assert.ok(f.sql.prepare('SELECT withdrawn_at FROM user_consents WHERE user_id=?').get(A).withdrawn_at);
    assert.equal(f.sql.prepare('SELECT user_id FROM security_audit_log').get().user_id,A);
  } finally { f.close(); }
});

test('local D1 batch simulator rolls back successful writes if a later statement fails', async () => {
  const f = fixture();
  try {
    const before = f.sql.prepare('SELECT COUNT(*) AS n FROM bank_transactions').get().n;
    await assert.rejects(f.db.batch([
      f.db.prepare("INSERT INTO bank_transactions (id,account_id,amount,transaction_date) VALUES (?,?,?,?)")
        .bind('new-test-transaction', 'account-A', 12, '2026-01-02'),
      f.db.prepare("INSERT INTO bank_transactions (id,account_id,amount,transaction_date) VALUES (?,?,?,?)")
        .bind('tx-A', 'account-A', 13, '2026-01-02')
    ]));
    assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM bank_transactions').get().n, before);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='new-test-transaction'").get().n, 0);
  } finally {
    f.close();
  }
});

test('failed sync batch rolls back transaction changes, cursor and audit together', async () => {
  const f = fixture();
  try {
    const before = f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor;
    await assert.rejects(f.db.batch([
      f.db.prepare('INSERT INTO bank_transactions (id,account_id,amount,transaction_date) VALUES (?,?,?,?)')
        .bind('new-sync-tx', 'account-A', 9, '2026-01-02'),
      f.db.prepare('UPDATE bank_connections SET sync_cursor=? WHERE id=?').bind('advanced-cursor', CA),
      f.db.prepare('INSERT INTO security_audit_log (id,user_id,action,resource_type,resource_id) VALUES (?,?,?,?,?)')
        .bind('new-sync-audit', A, 'transactions_synced', 'bank_connection', CA),
      f.db.prepare('INSERT INTO bank_transactions (id,account_id,amount,transaction_date) VALUES (?,?,?,?)')
        .bind('tx-A', 'account-A', 9, '2026-01-02')
    ]));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor, before);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='new-sync-tx'").get().n, 0);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE id='new-sync-audit'").get().n, 0);
  } finally {
    f.close();
  }
});

test('optional MFA gate rejects AAL1 and accepts signed AAL2 token', async () => {
  const f = fixture();
  try {
    const denied = await f.call(A, '/me', 'GET', undefined, A, true);
    assert.notEqual(denied.status, 200);
    const accepted = await f.call(A, '/me', 'GET', undefined, A, true, aal2Token);
    assert.equal(accepted.status, 200);
  } finally {
    f.close();
  }
});

async function enableSyntheticPlaid(f, connectionId = CA) {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, ['encrypt']);
  const iv = new Uint8Array(12);
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode('synthetic-access-token'));
  f.sql.prepare('UPDATE bank_connections SET encrypted_access_token=?,token_iv=? WHERE id=?')
    .run(Buffer.from(ciphertext).toString('base64'),Buffer.from(iv).toString('base64'),connectionId);
}
test('actual sync route commits a valid Plaid page and advances its cursor', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder(body => {
      assert.equal(body.cursor, '');
      return Response.json({
        added:[{transaction_id:'new-plaid-tx',account_id:'account-A',amount:17.5,date:'2026-11-10',name:'Test merchant'}],
        modified:[],removed:[],next_cursor:'cursor-1',has_more:false
      });
    });
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,200,JSON.stringify(response.body));
    assert.equal(response.body.added,1);
    assert.equal(response.body.modified,0);
    assert.equal(response.body.removed,0);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'cursor-1');
    assert.equal(f.sql.prepare("SELECT amount FROM bank_transactions WHERE id='new-plaid-tx'").get().amount,17.5);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE action='transactions_synced'").get().n,1);
  } finally { f.close(); }
});

test('private production banking requires owner MFA and rejects guest access before any Plaid calls', async () => {
  const f = fixture(true);
  try {
    const other = await token(B,'aal2');
    for (const [route,method,data] of [
      ['/user-data','GET'], ['/bank-accounts','GET'], ['/bank-transactions','GET'], ['/banking-usage','GET'],
      ['/paid-requests','POST',{enabled:true}], ['/live-balance','POST',{}], ['/link-token','POST',{}],
      ['/exchange-token','POST',{}], ['/sync-transactions','POST',{}]
    ]) {
      assert.equal((await f.real(route,method,data,'guest')).status,401);
      assert.equal((await f.real(route,method,data,tokens[A])).status,401);
      assert.equal((await f.real(route,method,data,other)).status,403);
    }
    assert.equal((await f.real('/bank-transactions')).body.transactions[0].id,'tx-A');
    assert.equal((await f.real('/user-data')).body.data.owner,'A');
    const disabled = {ENABLE_PRODUCTION_BANKING:'false'};
    assert.equal((await f.real('/link-token','POST',{},aal2Token,disabled)).status,403);
    assert.equal((await f.real('/user-data','GET',undefined,aal2Token,disabled)).status,200);
    assert.equal((await f.real('/user-data','GET',undefined,aal2Token,{BANKING_DB:null})).status,503);
    assert.equal(f.externalCalls(),0);
  } finally { f.close(); }
});

test('banking accepts only signed owner password and TOTP sessions with valid JWT claims', async () => {
  const f = fixture(true);
  try {
    const timestamp = Math.floor(Date.now()/1000);
    for (const overrides of [
      {amr:[{method:'password',timestamp},{method:'otp',timestamp}]},
      {amr:[{method:'recovery',timestamp},{method:'totp',timestamp}]},
      {amr:'totp'}, {session_id:'missing'}, {iss:'https://wrong.supabase.co/auth/v1'},
      {aud:'wrong'}, {exp:timestamp-1}, {is_anonymous:true}
    ]) {
      assert.equal((await f.real('/user-data','GET',undefined,await token(A,'aal2',overrides))).status,401);
    }
    const [header,payload,signature] = aal2Token.split('.');
    const forgedSignature = (signature[0] === 'a' ? 'b' : 'a') + signature.slice(1);
    assert.equal((await f.real('/user-data','GET',undefined,[header,payload,forgedSignature].join('.'))).status,401);
    assert.equal((await f.real('/user-data','GET',undefined,aal2Token,{BANKING_STAGING_USER_ID:A})).status,503);
    assert.equal((await f.real('/user-data','GET',undefined,aal2Token,{BANKING_STAGING_USER_ID:undefined})).status,503);
    assert.equal((await f.real('/user-data')).status,200);
    assert.equal(f.externalCalls(),0);
  } finally { f.close(); }
});

test('enrollment opens only for the configured owner and never admits AAL1 to financial data', async () => {
  const f = fixture(true);
  try {
    const owner = await token(A,'aal1');
    const stagingUser = await token(B,'aal1');
    assert.equal((await f.real('/banking-enrollment','GET',undefined,owner)).status,403);
    f.sql.exec('UPDATE private_banking_access SET enrollment_ends_at=unixepoch()+60');
    assert.equal((await f.real('/banking-enrollment','GET',undefined,owner)).status,200);
    assert.equal((await f.real('/banking-enrollment','GET',undefined,stagingUser)).status,403);
    const recovery = await token(A,'aal1',{amr:[{method:'recovery',timestamp:Math.floor(Date.now()/1000)}]});
    assert.equal((await f.real('/banking-enrollment','GET',undefined,recovery)).status,401);
    assert.equal((await f.real('/user-data','GET',undefined,owner)).status,401);
    assert.equal((await f.real('/banking-session','POST',{},owner)).status,401);
  } finally { f.close(); }
});

test('D1 approval is scoped to one session and revocation rejects both original and refreshed JWTs', async () => {
  const f = fixture(true);
  try {
    const separate = await token(A,'aal2',{session_id:OTHER_SESSION});
    assert.deepEqual((await f.real('/banking-session','GET',undefined,separate)).body,
      {session_id:OTHER_SESSION,approved:false});
    assert.equal((await f.real('/user-data','GET',undefined,separate)).status,403);
    assert.equal((await f.real('/banking-session','POST',{},aal2Token,{}, {Origin:'https://other.test'})).status,403);
    assert.equal((await f.real('/banking-session','POST',{session_id:OTHER_SESSION})).status,200);
    const renewed = await token(A,'aal2',{exp:Math.floor(Date.now()/1000)+1200});
    for (const bearer of [aal2Token, renewed]) {
      assert.equal((await f.real('/user-data','GET',undefined,bearer)).body.code,'BANKING_SESSION_REVOKED');
    }
    assert.equal((await f.real('/banking-session','GET',undefined,separate)).body.approved,false);
  } finally { f.close(); }
});

test('provider revocation and session-check outages fail closed for previously issued JWTs', async () => {
  const f = fixture(true);
  try {
    assert.equal((await f.real('/user-data')).status,200);
    for (const reply of [() => Response.json(false), () => Response.json(null), () => Response.json(true,{status:503}),
      () => Response.redirect('https://other.example',307), () => { throw Error('offline'); }]) {
      f.setSessionResponder(reply);
      assert.equal((await f.real('/user-data')).body.code,'BANKING_SESSION_INVALID');
      assert.equal((await f.real('/bank-accounts')).status,401);
    }
  } finally { f.close(); }
});

test('closing access during the live session check prevents stored data from being returned', async () => {
  const f = fixture(true);
  try {
    f.setSessionResponder(() => {
      f.sql.exec('UPDATE private_banking_access SET enabled=0');
      return Response.json(true);
    });
    const result = await f.real('/user-data');
    assert.equal(result.status,503);
    assert.equal(result.body.code,'BANKING_ACCESS_CLOSED');
    assert.equal(Object.hasOwn(result.body,'data'),false);
  } finally { f.close(); }
});

test('emergency cutoff blocks stored data and intake independently of flags and reopening does not restore sessions', async () => {
  const f = fixture(true);
  try {
    assert.equal((await f.real('/user-data')).status,200);
    f.sql.exec('UPDATE private_banking_access SET enabled=0');
    for (const settings of [{},{ENABLE_PRODUCTION_BANKING:'false',ENABLE_LIVE_BALANCE:'false'}]) {
      for (const route of ['/me','/user-data','/bank-transactions','/bank-accounts','/consent','/banking-usage']) {
        const result = await f.real(route,'GET',undefined,aal2Token,settings);
        assert.equal(result.body.code,'BANKING_ACCESS_CLOSED',route);
      }
    }
    assert.equal((await f.real('/plaid-webhook','POST',{})).status,403);
    assert.equal(f.externalCalls(),0);
    f.sql.exec('UPDATE private_banking_access SET enabled=1');
    assert.equal((await f.real('/user-data')).body.code,'BANKING_SESSION_REVOKED');
    f.sql.exec('UPDATE private_banking_access SET ends_at=unixepoch()-1');
    assert.equal((await f.real('/user-data')).body.code,'BANKING_ACCESS_CLOSED');
  } finally { f.close(); }
});

test('emergency cutoff fences a transaction sync already waiting on Plaid', async () => {
  const f = fixture(true);
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder((_, path) => {
      if (path === '/transactions/sync') return Response.json({
        added:[],modified:[],removed:[],has_more:false,next_cursor:'must-not-commit'
      });
      assert.equal(path,'/accounts/get');
      f.sql.exec('UPDATE private_banking_access SET enabled=0');
      return Response.json({accounts:[]});
    });
    const result = await f.real('/sync-transactions','POST',{connection_id:CA});
    assert.equal(result.body.code,'BANKING_ACCESS_CLOSED');
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
  } finally { f.close(); }
});

test('mocked Production sync handles pending-to-posted, modifications, removals and cursor updates', async () => {
  const f = fixture(true);
  try {
    await enableSyntheticPlaid(f);
    const cursors = [];
    const tx = (id, amount, extra={}) => ({transaction_id:id, account_id:'account-A',
      amount,date:'2026-12-03',name:'Corner Store',iso_currency_code:'USD',...extra});
    f.setPlaidResponder((body,path) => {
      if (path === '/accounts/get') return Response.json({accounts:[{
        account_id:'account-A',type:'depository',subtype:'checking',name:'Checking',
        balances:{current:84,available:80,iso_currency_code:'USD'}
      }]});
      assert.equal(path,'/transactions/sync');
      cursors.push(body.cursor);
      if (!body.cursor) return Response.json({added:[tx('pending',16,{pending:true})],
        modified:[],removed:[],has_more:false,next_cursor:'first'});
      if (body.cursor === 'first') return Response.json({
        added:[tx('posted',17,{pending_transaction_id:'pending'})],modified:[tx('tx-A',3)],
        removed:[{transaction_id:'pending'}],has_more:true,next_cursor:'partial'});
      return Response.json({added:[],modified:[],removed:[{transaction_id:'tx-A'}],has_more:false,next_cursor:'second'});
    });
    const sync = () => f.real('/sync-transactions','POST',{connection_id:CA});
    assert.equal((await sync()).status,200);
    assert.equal((await sync()).status,429);
    f.sql.exec('DELETE FROM real_banking_cooldowns');
    const twice = await sync();
    assert.equal(twice.status,200,JSON.stringify(twice.body));
    assert.equal(twice.body.removed,2);
    assert.deepEqual(cursors,['','first','partial']);
    const {body:{transactions}} = await f.real('/bank-transactions');
    assert.deepEqual(transactions.map(t => [t.id,t.amount,t.pending_transaction_id]),[['posted',17,'pending']]);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'second');
    assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM bank_transaction_changes WHERE account_id='account-A'").get().n,3);
  } finally { f.close(); }
});

test('paid requests require explicit confirmation and enforce atomic Item, global, cooldown and disable controls', async () => {
  const f = fixture(true);
  try {
    await enableSyntheticPlaid(f);
    const C2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    f.sql.prepare(`INSERT INTO bank_connections(id,user_id,item_id,encrypted_access_token,token_iv)
      SELECT ?,user_id,'item-A2',encrypted_access_token,token_iv FROM bank_connections WHERE id=?`).run(C2,CA);
    let paid = 0;
    f.setPlaidResponder((_,path) => {
      assert.equal(path,'/accounts/balance/get');
      paid++;
      return Response.json({accounts:[]});
    });
    const env = {ENABLE_LIVE_BALANCE:'true',LIVE_BALANCE_ITEM_MONTHLY_LIMIT:'2',
      LIVE_BALANCE_GLOBAL_MONTHLY_LIMIT:'2',LIVE_BALANCE_COOLDOWN_SECONDS:'3600'};
    const live = (id=CA,confirmed=true,settings=env) =>
      f.real('/live-balance','POST',{connection_id:id,confirmed},aal2Token,settings);
    assert.equal((await live(CA,true,{})).status,403);
    assert.equal((await live()).status,429);
    const toggle = enabled => f.real('/paid-requests','POST',{enabled},aal2Token,env);
    assert.equal((await toggle(true)).status,200);
    assert.equal((await live(CA,false)).status,400);
    for (const path of ['/me','/user-data','/bank-accounts?refresh=true','/bank-transactions','/banking-usage']) {
      assert.equal((await f.real(path,'GET',undefined,aal2Token,env)).status,200);
    }
    assert.equal(paid,0);
    const parallel = await Promise.all([live(),live()]);
    assert.deepEqual(parallel.map(r=>r.status).sort(),[200,429]);
    f.sql.exec('UPDATE real_live_balance_requests SET requested_at=unixepoch()-3601');
    assert.equal((await live(CA,true,{...env,LIVE_BALANCE_ITEM_MONTHLY_LIMIT:'1',LIVE_BALANCE_COOLDOWN_SECONDS:'1'})).status,429);
    assert.equal((await live(C2)).status,200);
    f.sql.exec('UPDATE real_live_balance_requests SET requested_at=unixepoch()-3601');
    assert.equal((await live(C2,true,{...env,LIVE_BALANCE_COOLDOWN_SECONDS:'1'})).status,429);
    assert.equal((await toggle(false)).status,200);
    assert.equal((await live(C2,true,{...env,LIVE_BALANCE_GLOBAL_MONTHLY_LIMIT:'10'})).status,429);
    assert.equal(paid,2);
  } finally { f.close(); }
});

test('stored live balance survives later cached writes and late older responses', async () => {
  const f = fixture(true);
  try {
    const reserve = f.sql.prepare("INSERT INTO real_live_balance_requests (id,item_id,month,requested_at) VALUES (?,'item-A','2026-12',unixepoch())");
    reserve.run('older');
    reserve.run('newer');
    const save = f.sql.prepare("INSERT INTO real_live_balance_snapshots (request_id,connection_id,balances_json,retrieved_at) VALUES (?,?,?,?)");
    const snapshot = (id, available, currency='USD') => JSON.stringify([{id,currency,available,current:130}]);
    save.run('newer',CA,snapshot('account-A',78.45),'2026-12-14T12:00:00.000Z');
    save.run('older',CA,snapshot('account-A',999),'2026-12-14T12:01:00.000Z');
    f.sql.prepare("UPDATE bank_accounts SET currency='USD',available_balance=200 WHERE id='account-A'").run();
    const shown = async () => {
      const response = await f.real('/bank-accounts');
      assert.equal(response.status,200);
      return response.body.accounts.find(account => account.id === 'account-A');
    };
    const account = await shown();
    assert.equal(account.available_balance,78.45);
    assert.equal(account.current_balance,130);
    assert.equal(account.balance_source,'plaid_live');
    assert.equal(account.balance_updated_at,'2026-12-14T12:00:00.000Z');
    reserve.run('null-available');
    save.run('null-available',CA,snapshot('account-A',null),'2026-12-14T13:00:00.000Z');
    assert.equal((await shown()).available_balance,null);
    assert.equal((await shown()).current_balance,130);
  } finally { f.close(); }
});

test('duplicate institution is removed and disconnect calls item/remove before deleting stored data', async () => {
  const f = fixture(true);
  try {
    await enableSyntheticPlaid(f);
    f.sql.prepare("UPDATE bank_connections SET institution_id='ins_1' WHERE id=?").run(CA);
    const removed = [];
    f.setPlaidResponder((body,path) => {
      if (path === '/item/public_token/exchange') return Response.json({item_id:'new-item',access_token:'new-access'});
      if (path === '/item/get') return Response.json({item:{institution_id:'ins_1'}});
      assert.equal(path,'/item/remove');
      removed.push(body.access_token);
      return Response.json({removed:true});
    });
    const request = () => f.real('/exchange-token','POST',{public_token:'public-duplicate'});
    const result = await request();
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.already_connected,true);
    assert.equal(result.body.connection_id,CA);
    assert.equal((await request()).status,409);
    assert.equal((await f.real('/bank-connections/'+CA,'DELETE')).status,200);
    assert.deepEqual(removed,['new-access','synthetic-access-token']);
    assert.equal((await f.real('/bank-transactions')).body.transactions.length,0);
    assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM bank_balance_observations WHERE account_id=?').get('account-A').n,0);
  } finally { f.close(); }
});

test('private Plaid Link rejects an upstream redirect', async () => {
  const f = fixture(true);
  try {
    f.setPlaidResponder(() => Response.redirect('https://other.example', 307));
    const response = await f.real('/link-token', 'POST', {});
    assert.equal(response.status, 500);
    assert.equal(response.body.link_token, undefined);
  } finally { f.close(); }
});

test('new private Link uses Transactions only and bootstraps a removable, encrypted Item', async () => {
  const f = fixture(true);
  try {
    const endpoints = [];
    f.setPlaidResponder((body,path) => {
      endpoints.push(path);
      switch (path) {
        case '/link/token/create':
          assert.deepEqual(body.products,['transactions']);
          assert.equal(body.transactions.days_requested,30);
          assert.equal(body.webhook,'https://worker.test/plaid-webhook');
          assert.equal(body.redirect_uri,'https://guest-staging.test/private-banking');
          assert.equal(body.user.client_user_id,A);
          return Response.json({link_token:'mock-link',expiration:'2030-01-01'});
        case '/item/public_token/exchange':
          return Response.json({item_id:'linked-item',access_token:'sensitive-mock'});
        case '/item/get':
          assert.equal(body.access_token,'sensitive-mock');
          return Response.json({item:{institution_id:'ins_2'}});
        case '/transactions/sync':
          assert.equal(body.cursor,'');
          return Response.json({added:[{transaction_id:'linked-tx', account_id:'linked-account',
            amount:12.30, date:'2026-12-04', name:'Store', iso_currency_code:'USD'}],
            modified:[], removed:[], has_more:false, next_cursor:'linked-cursor'});
        case '/accounts/get':
          return Response.json({accounts:[{account_id:'linked-account',name:'Linked checking',
            type:'depository',subtype:'checking',balances:{iso_currency_code:'USD',current:168.70}}]});
        default:
          throw Error('Unexpected Plaid call '+path);
      }
    });
    assert.equal((await f.real('/link-token','POST',{})).body.link_token,'mock-link');
    const linked = await f.real('/exchange-token','POST',{public_token:'public-new'});
    assert.equal(linked.status,200);
    assert.equal(linked.body.sync_complete,true);
    assert.doesNotMatch(JSON.stringify(linked.body),/sensitive-mock|linked-item/);
    const stored = f.sql.prepare('SELECT * FROM bank_connections WHERE id=?').get(linked.body.connection_id);
    assert.notEqual(stored.encrypted_access_token,'sensitive-mock');
    assert.equal(stored.sync_cursor,'linked-cursor');
    assert.equal((await f.real('/bank-accounts')).body.accounts.find(x=>x.id==='linked-account').current_balance,168.70);
    assert.deepEqual(endpoints,['/link/token/create','/item/public_token/exchange','/item/get','/transactions/sync','/accounts/get']);
  } finally { f.close(); }
});

test('private webhook verifies the original body and deduplicates a signed delivery', async () => {
  const f = fixture(true);
  try {
    f.setPlaidResponder((_,path) => {
      assert.equal(path,'/webhook_verification_key/get');
      return Response.json({key:jwk});
    });
    const event = {webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE',item_id:'item-A'};
    const request_body_sha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
      Buffer.from(JSON.stringify(event)))).toString('hex');
    const text = enc({alg:'ES256',kid:jwk.kid})+'.'+enc({iat:Math.floor(Date.now()/1000),request_body_sha256});
    const signature = Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,
      Buffer.from(text))).toString('base64url');
    const headers = {'Plaid-Verification':text+'.'+signature};
    assert.equal((await f.real('/plaid-webhook','POST',{...event,item_id:'item-B'},'',{},headers)).status,401);
    for (let i=0; i<2; i++) assert.equal((await f.real('/plaid-webhook','POST',event,'',{},headers)).status,200);
    assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM plaid_webhook_receipts').get().n,1);
    assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs WHERE connection_id=?').get(CA).generation,1);
  } finally { f.close(); }
});

test('actual sync route rejects foreign-account transactions without moving cursor', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder(() => Response.json({
      added:[{transaction_id:'foreign-plaid-tx',account_id:'account-B',amount:10,date:'2026-11-10'}],
      modified:[],removed:[],next_cursor:'should-not-commit',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,502);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='foreign-plaid-tx'").get().n,0);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE action='transactions_synced'").get().n,0);
  } finally { f.close(); }
});

test('actual sync route restarts pagination after Plaid mutation without duplicate writes', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    const cursors = [];
    f.setPlaidResponder(body => {
      cursors.push(body.cursor);
      if (cursors.length === 1) return Response.json({
        added:[{transaction_id:'stale-tx',account_id:'account-A',amount:1,date:'2026-11-10'}],
        modified:[],removed:[],next_cursor:'intermediate',has_more:true
      });
      if (cursors.length === 2) return Response.json({
        error_code:'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'
      },{status:400});
      return Response.json({
        added:[{transaction_id:'fresh-tx',account_id:'account-A',amount:2,date:'2026-11-10'}],
        modified:[],removed:[],next_cursor:'final-cursor',has_more:false
      });
    });
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,200,JSON.stringify(response.body));
    assert.deepEqual(cursors,['','intermediate','']);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='stale-tx'").get().n,0);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='fresh-tx'").get().n,1);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'final-cursor');
  } finally { f.close(); }
});

test('actual sync route rejects malformed dates without committing the cursor', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder(() => Response.json({
      added:[{transaction_id:'bad-date',account_id:'account-A',amount:3,date:'not-a-date'}],
      modified:[],removed:[],next_cursor:'bad-cursor',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,502,JSON.stringify(response.body));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='bad-date'").get().n,0);
  } finally { f.close(); }
});

test('actual sync route rejects cyclic Plaid cursors without saving partial pages', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    const cursors = [];
    f.setPlaidResponder(body => {
      cursors.push(body.cursor);
      return Response.json({
        added:[],modified:[],removed:[],
        next_cursor:cursors.length === 1 ? 'cursor-A' : 'cursor-A',
        has_more:true
      });
    });
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,502,JSON.stringify(response.body));
    assert.deepEqual(cursors,['','cursor-A']);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
  } finally { f.close(); }
});

test('actual sync route rejects transaction ID already owned by another account', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder(() => Response.json({
      added:[{transaction_id:'tx-B',account_id:'account-A',amount:7,date:'2026-11-10'}],
      modified:[],removed:[],next_cursor:'conflict-cursor',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,409,JSON.stringify(response.body));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT amount FROM bank_transactions WHERE id='tx-B'").get().amount,1);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE action='transactions_synced'").get().n,0);
  } finally { f.close(); }
});

test('actual sync route rejects contradictory account IDs for one transaction', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.sql.prepare("INSERT INTO bank_accounts (id,connection_id,name) VALUES (?,?,?)")
      .run('account-A2', CA, 'Second account A');
    f.setPlaidResponder(() => Response.json({
      added:[{transaction_id:'duplicate-tx',account_id:'account-A',amount:7,date:'2026-11-10'}],
      modified:[{transaction_id:'duplicate-tx',account_id:'account-A2',amount:8,date:'2026-11-10'}],
      removed:[],next_cursor:'contradictory-cursor',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,409,JSON.stringify(response.body));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='duplicate-tx'").get().n,0);
  } finally { f.close(); }
});

test('actual sync rejects impossible calendar dates without advancing cursor', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    f.setPlaidResponder(() => Response.json({
      added:[{transaction_id:'impossible-date',account_id:'account-A',amount:4,date:'2026-02-30'}],
      modified:[],removed:[],next_cursor:'impossible-cursor',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,502,JSON.stringify(response.body));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id='impossible-date'").get().n,0);
  } finally { f.close(); }
});

test('actual sync checks transaction ownership across multiple SQL lookup chunks', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    const added = Array.from({length: 91}, (_,i) => ({
      transaction_id: 'chunk-tx-'+i,
      account_id:'account-A',
      amount:i+1,
      date:'2026-11-10'
    }));
    added[90].transaction_id = 'tx-B';
    f.setPlaidResponder(() => Response.json({
      added,modified:[],removed:[],next_cursor:'chunk-cursor',has_more:false
    }));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,409,JSON.stringify(response.body));
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM bank_transactions WHERE id LIKE 'chunk-tx-%'").get().n,0);
  } finally { f.close(); }
});

test('withdrawn bank consent blocks actual sync before Plaid or cursor changes', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    let plaidCalls = 0;
    f.setPlaidResponder(() => {
      plaidCalls++;
      return Response.json({added:[],modified:[],removed:[],next_cursor:'unexpected',has_more:false});
    });
    const withdrawn = await f.call(A,'/consent/withdraw','POST',{consent_type:'bank_connection'});
    assert.equal(withdrawn.status,200,JSON.stringify(withdrawn.body));
    const response = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(response.status,403,JSON.stringify(response.body));
    assert.equal(plaidCalls,0);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
  } finally { f.close(); }
});

test('withdrawn bank consent blocks balance refresh before Plaid calls', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    let plaidCalls = 0;
    f.setPlaidResponder(() => {
      plaidCalls++;
      return Response.json({accounts:[]});
    });
    const withdrawn = await f.call(A,'/consent/withdraw','POST',{consent_type:'bank_connection'});
    assert.equal(withdrawn.status,200,JSON.stringify(withdrawn.body));
    const response = await f.call(A,'/bank-accounts?refresh=true');
    assert.equal(response.status,403,JSON.stringify(response.body));
    assert.equal(plaidCalls,0);
    assert.equal(f.sql.prepare("SELECT current_balance FROM bank_accounts WHERE id='account-A'").get().current_balance,100);
  } finally { f.close(); }
});

test('balance refresh refuses Plaid account ID owned by another connection', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    let plaidCalls = 0;
    f.setPlaidResponder(() => {
      plaidCalls++;
      return Response.json({
        accounts:[{account_id:'account-B',name:'Foreign account',balances:{current:999}}]
      });
    });
    const before = f.sql.prepare("SELECT current_balance FROM bank_accounts WHERE id='account-B'").get().current_balance;
    const response = await f.call(A,'/bank-accounts?refresh=true');
    assert.equal(plaidCalls,1);
    assert.equal(response.status,500);
    assert.equal(response.body.error,'Request failed');
    assert.equal(f.externalCalls(),0);
    assert.equal(f.sql.prepare("SELECT current_balance FROM bank_accounts WHERE id='account-B'").get().current_balance,before);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE action='balances_refreshed'").get().n,0);
  } finally { f.close(); }
});

test('duplicate Plaid account IDs reject refresh without partial balance updates', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    let plaidCalls = 0;
    f.setPlaidResponder(() => {
      plaidCalls++;
      return Response.json({
        accounts:[
          {account_id:'account-A',name:'Updated',balances:{current:900}},
          {account_id:'account-A',name:'Duplicate',balances:{current:901}}
        ]
      });
    });
    const response = await f.call(A,'/bank-accounts?refresh=true');
    assert.equal(plaidCalls,1);
    assert.equal(response.status,500);
    assert.equal(response.body.error,'Request failed');
    assert.equal(f.externalCalls(),0);
    assert.equal(f.sql.prepare("SELECT current_balance FROM bank_accounts WHERE id='account-A'").get().current_balance,100);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM security_audit_log WHERE action='balances_refreshed'").get().n,0);
  } finally { f.close(); }
});

test('staging health endpoint refuses non-sandbox Plaid configuration', async () => {
  const response = await worker.fetch(new Request('https://worker.test/'), {
    PLAID_ENV:'production'
  });
  assert.equal(response.status,403);
  assert.equal((await response.json()).error,'Sandbox only');
});

test('Plaid webhook receiver rejects unsigned and malformed events without database access', async () => {
  for (const headers of [{}, {'Plaid-Verification':'invalid.jwt.value'}]) {
    const response = await worker.fetch(new Request('https://worker.test/plaid-webhook', {
      method:'POST',headers:{'Content-Type':'application/json',...headers},
      body:JSON.stringify({webhook_type:'ITEM',webhook_code:'NEW_ACCOUNTS_AVAILABLE',item_id:'fake'})
    }), {PLAID_ENV:'sandbox'});
    assert.equal(response.status,401);
  }
});

test('Plaid webhook receiver never accepts GET or non-sandbox environment', async () => {
  const get = await worker.fetch(new Request('https://worker.test/plaid-webhook'), {PLAID_ENV:'sandbox'});
  assert.equal(get.status,405);
  const production = await worker.fetch(new Request('https://worker.test/plaid-webhook',{
    method:'POST',body:'{}'
  }), {PLAID_ENV:'production'});
  assert.equal(production.status,403);
});

test('signed NEW_ACCOUNTS_AVAILABLE webhook is acknowledged only with matching body hash', async () => {
  const f = fixture();
  const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const publicKey = {...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'synthetic-webhook-key',alg:'ES256'};
  const encode = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
  const body = JSON.stringify({webhook_type:'ITEM',webhook_code:'NEW_ACCOUNTS_AVAILABLE',item_id:'item-A'});
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))).toString('hex');
  const signed = encode({alg:'ES256',kid:publicKey.kid})+'.'+encode({
    iat:Math.floor(Date.now()/1000),request_body_sha256:digest
  });
  const signature = Buffer.from(await crypto.subtle.sign(
    {name:'ECDSA',hash:'SHA-256'},pair.privateKey,new TextEncoder().encode(signed)
  )).toString('base64url');
  const originalFetch = globalThis.fetch;
  let keyLookups = 0;
  globalThis.fetch = async (url,options) => {
    assert.equal(String(url),'https://sandbox.plaid.com/webhook_verification_key/get');
    assert.equal(JSON.parse(options.body).key_id,publicKey.kid);
    keyLookups++;
    return Response.json({key:publicKey});
  };
  try {
    const call = payload => worker.fetch(new Request('https://worker.test/plaid-webhook',{
      method:'POST',headers:{'Plaid-Verification':signed+'.'+signature},body:payload
    }),{PLAID_ENV:'sandbox',PLAID_CLIENT_ID:'synthetic',PLAID_SECRET:'synthetic', STAGING_TEST_USER_ID:A, DB:f.db});
    const accepted = await call(body);
    assert.equal(accepted.status,200,await accepted.text());
    assert.equal((await call(body)).status, 200);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM plaid_webhook_receipts').get().n, 1);
    f.sql.exec('DROP TABLE plaid_webhook_receipts');
    assert.equal((await call(body)).status, 503);
    const rejected = await call(body+' ');
    assert.equal(rejected.status,401);
    // An attacker cannot substitute another signing key or alter the signature.
    const badSignature = (signature.startsWith('A')?'B':'A')+signature.slice(1);
    const forged = await worker.fetch(new Request('https://worker.test/plaid-webhook',{
      method:'POST',headers:{'Plaid-Verification':signed+'.'+badSignature},body
    }),{PLAID_ENV:'sandbox',PLAID_CLIENT_ID:'synthetic',PLAID_SECRET:'synthetic', STAGING_TEST_USER_ID:A, DB:f.db});
    assert.equal(forged.status,401);
    assert.equal(keyLookups,5);
  } finally { globalThis.fetch = originalFetch; f.close(); }
});

test('Link token URL bindings accept only exact frontend and Worker HTTPS destinations', async () => {
  const f=fixture();
  try {
    let sent=null;
    f.setPlaidResponder(body=>{sent=body;return Response.json({link_token:'link-sandbox-test',expiration:'2026-12-01T00:00:00Z'});});
    const valid=await f.call(A,'/link-token','POST',{},A,false,undefined,{
      PLAID_OAUTH_REDIRECT_URI:'https://flowpay-6aay.onrender.com/',
      PLAID_WEBHOOK_URL:'https://worker.test/plaid-webhook'
    });
    assert.equal(valid.status,200,JSON.stringify(valid.body));
    assert.equal(sent.redirect_uri,'https://flowpay-6aay.onrender.com/');
    assert.equal(sent.webhook,'https://worker.test/plaid-webhook');
    for(const config of [
      {PLAID_OAUTH_REDIRECT_URI:'https://evil.example/'},
      {PLAID_OAUTH_REDIRECT_URI:'http://flowpay-6aay.onrender.com/'},
      {PLAID_OAUTH_REDIRECT_URI:'https://flowpay-6aay.onrender.com/other'},
      {PLAID_WEBHOOK_URL:'https://evil.example/plaid-webhook'},
      {PLAID_WEBHOOK_URL:'https://worker.test/plaid-webhook?token=bad'},
      {PLAID_WEBHOOK_URL:'https://worker.test/not-webhook'}
    ]) {
      sent=null;
      const response=await f.call(A,'/link-token','POST',{},A,false,undefined,config);
      assert.notEqual(response.status,200,JSON.stringify(config));
      assert.equal(sent,null,'invalid config must not be sent to Plaid');
    }
  } finally {f.close();}
});

test('Plaid webhook envelope rejects malformed fields but accepts future event codes', () => {
  const valid={webhook_type:'ITEM',webhook_code:'NEW_ACCOUNTS_AVAILABLE',item_id:'item_123-abc'};
  assert.equal(validPlaidWebhookEvent(valid),true);
  assert.equal(validPlaidWebhookEvent({...valid,webhook_code:'FUTURE_EVENT'}),true);
  for(const event of [
    null, [], 'not an object', {}, {...valid,item_id:''},
    {...valid,item_id:'../other'}, {...valid,webhook_type:'item'},
    {...valid,webhook_code:'X'.repeat(129)}, {...valid,webhook_code:42}
  ]) assert.equal(validPlaidWebhookEvent(event),false,JSON.stringify(event));
});

test('staging item webhook diagnostic rejects malformed and foreign connections without Plaid calls', async () => {
  const f=fixture(); try {
    for (const connection_id of ['', '../other', 4, null]) {
      const r=await f.call(A,'/diagnostics/item-webhook','POST',{connection_id});
      assert.equal(r.status,400);
    }
    const foreign=await f.call(A,'/diagnostics/item-webhook','POST',{connection_id:CB});
    assert.equal(foreign.status,404);
    const restricted=await f.call(B,'/diagnostics/item-webhook','POST',{connection_id:CB},A);
    assert.equal(restricted.status,403);
    assert.equal(f.externalCalls(),0);
  } finally { f.close(); }
});


test('webhook receipts deduplicate deliveries, retain distinct tokens and expire old receipts', async () => {
  const f = fixture();
  const env = {DB:f.db, STAGING_TEST_USER_ID:A};
  const event = {webhook_type:'TRANSACTIONS', webhook_code:'SYNC_UPDATES_AVAILABLE', item_id:'item-A'};
  try {
    f.sql.prepare("INSERT INTO plaid_webhook_receipts VALUES ('old','ITEM','ERROR',datetime('now','-8 days'))").run();
    await recordWebhookReceipt(env, event, 'verified-token-1');
    await recordWebhookReceipt(env, event, 'verified-token-1');
    await recordWebhookReceipt(env, event, 'verified-token-2');
    const rows = f.sql.prepare('SELECT * FROM plaid_webhook_receipts').all();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.match(row.id, /^[a-f0-9]{64}$/);
      assert.equal(row.webhook_code, 'SYNC_UPDATES_AVAILABLE');
    }
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM bank_transactions').get().n, 2);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n, 0);
  } finally { f.close(); }
});

test('webhook receipts require an unambiguous owned Item and active bank consent', async () => {
  const f = fixture();
  const event = {webhook_type:'ITEM', webhook_code:'NEW_ACCOUNTS_AVAILABLE', item_id:'item-A'};
  try {
    await assert.rejects(recordWebhookReceipt({DB:f.db}, event, 'token'));
    await recordWebhookReceipt({DB:f.db, STAGING_TEST_USER_ID:B}, event, 'foreign');
    await recordWebhookReceipt({DB:f.db, STAGING_TEST_USER_ID:A}, {...event,item_id:'unknown'}, 'unknown');
    f.sql.prepare('UPDATE bank_connections SET item_id = ? WHERE id = ?').run('item-A', CB);
    await recordWebhookReceipt({DB:f.db, STAGING_TEST_USER_ID:A}, event, 'ambiguous');
    f.sql.prepare('UPDATE bank_connections SET item_id = ? WHERE id = ?').run('item-B', CB);
    f.sql.prepare('UPDATE user_consents SET withdrawn_at = CURRENT_TIMESTAMP WHERE user_id = ?').run(A);
    await recordWebhookReceipt({DB:f.db, STAGING_TEST_USER_ID:A}, event, 'withdrawn');
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM plaid_webhook_receipts').get().n, 0);
  } finally { f.close(); }
});

test('a receipt storage failure remains retryable without a partial receipt', async () => {
  const f = fixture();
  try {
    f.sql.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON plaid_webhook_receipts BEGIN SELECT RAISE(ABORT, 'injected storage failure'); END;");
    await assert.rejects(recordWebhookReceipt({DB:f.db, STAGING_TEST_USER_ID:A}, {
      webhook_type:'TRANSACTIONS', webhook_code:'SYNC_UPDATES_AVAILABLE', item_id:'item-A'
    }, 'token'));
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM plaid_webhook_receipts').get().n, 0);
  } finally { f.close(); }
});

const syncEvent = {webhook_type:'TRANSACTIONS', webhook_code:'SYNC_UPDATES_AVAILABLE', item_id:'item-A'};
const syncEnv = f => ({DB:f.db, PLAID_ENV:'sandbox', STAGING_TEST_USER_ID:A,
  TOKEN_ENCRYPTION_KEY:'00'.repeat(32), PLAID_CLIENT_ID:'test', PLAID_SECRET:'test'});
const emptySyncPage = cursor => Response.json({added:[],modified:[],removed:[],next_cursor:cursor,has_more:false});

test('webhook enqueue is atomic, deduplicated and processed through the existing sync engine', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    const env = syncEnv(f);
    await recordWebhookReceipt(env, syncEvent, 'delivery-1');
    await recordWebhookReceipt(env, syncEvent, 'delivery-1');
    assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs').get().generation, 1);
    f.setPlaidResponder(() => emptySyncPage('background-cursor'));
    await processSyncJobs(env);
    const job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.generation, job.processed_generation);
    assert.equal(job.lease_token, '');
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id = ?').get(CA).sync_cursor, 'background-cursor');
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n, 1);
    // Account availability notifications retain a receipt without queuing transaction work.
    await recordWebhookReceipt(env, {...syncEvent,webhook_type:'ITEM',webhook_code:'NEW_ACCOUNTS_AVAILABLE'}, 'delivery-2');
    assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs').get().generation, 1);
  } finally { f.close(); }
});

test('queue failure rolls back receipt so a redelivery can enqueue successfully', async () => {
  const f = fixture();
  try {
    f.sql.exec("CREATE TRIGGER fail_job BEFORE INSERT ON plaid_sync_jobs BEGIN SELECT RAISE(ABORT, 'injected job failure'); END;");
    await assert.rejects(recordWebhookReceipt(syncEnv(f), syncEvent, 'delivery'));
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM plaid_webhook_receipts').get().n, 0);
    f.sql.exec('DROP TRIGGER fail_job');
    await recordWebhookReceipt(syncEnv(f), syncEvent, 'delivery');
    assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs').get().generation, 1);
  } finally { f.close(); }
});

test('failed background sync backs off and survives until a later successful retry', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f), syncEvent, 'retry-delivery');
    let calls = 0;
    f.setPlaidResponder(() => {calls++; throw Error('synthetic failure with private details');});
    await processSyncJobs(syncEnv(f));
    let job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.attempts, 1);
    assert.equal(job.processed_generation, 0);
    assert.ok(job.next_attempt_at > Date.now()/1000);
    await processSyncJobs(syncEnv(f));
    assert.equal(calls, 1);
    f.sql.exec('UPDATE plaid_sync_jobs SET next_attempt_at = 0');
    f.setPlaidResponder(() => emptySyncPage('retry-cursor'));
    await processSyncJobs(syncEnv(f));
    job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.attempts, 0);
    assert.equal(job.processed_generation, job.generation);
  } finally { f.close(); }
});

test('events arriving during sync remain pending and manual sync shares the lease', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    const env = syncEnv(f);
    await recordWebhookReceipt(env, syncEvent, 'before-sync');
    f.setPlaidResponder(async () => {
      const manual = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
      assert.equal(manual.status, 409);
      await recordWebhookReceipt(env, syncEvent, 'during-sync');
      return emptySyncPage('first-cursor');
    });
    await processSyncJobs(env);
    let job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.generation, 2);
    assert.equal(job.processed_generation, 1);
    f.setPlaidResponder(() => emptySyncPage('second-cursor'));
    await processSyncJobs(env);
    job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.processed_generation, 2);
  } finally { f.close(); }
});

test('lost leases and consent withdrawn during a Plaid call prevent all financial writes', async () => {
  for (const mutation of [
    "UPDATE plaid_sync_jobs SET lease_token = 'replacement'",
    'UPDATE plaid_sync_jobs SET lease_until = 0',
    'UPDATE user_consents SET withdrawn_at = CURRENT_TIMESTAMP'
  ]) {
    const f = fixture();
    try {
      await enableSyntheticPlaid(f);
      await recordWebhookReceipt(syncEnv(f), syncEvent, 'fenced-delivery');
      f.setPlaidResponder(() => {
        f.sql.exec(mutation);
        return Response.json({added:[{transaction_id:'must-rollback',account_id:'account-A',amount:1,date:'2026-11-11'}],modified:[],removed:[],next_cursor:'must-rollback',has_more:false});
      });
      await processSyncJobs(syncEnv(f));
      assert.equal(f.sql.prepare("SELECT count(*) AS n FROM bank_transactions WHERE id = 'must-rollback'").get().n, 0);
      assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id = ?').get(CA).sync_cursor, null);
      assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n, 0);
    } finally { f.close(); }
  }
});

test('sync status is private to the connection owner and exposes only operational fields', async () => {
  const f = fixture();
  try {
    await recordWebhookReceipt(syncEnv(f), syncEvent, 'status-delivery');
    const status = await f.call(A, '/diagnostics/sync-status?connection_id='+CA);
    assert.equal(status.status, 200);
    assert.deepEqual(status.body, {suspended:false,pending:true,requires_reconnect:false,running:false,attempts:0,next_retry_at:null,last_synced_at:null});
    assert.equal((await f.call(B, '/diagnostics/sync-status?connection_id='+CA)).status, 404);
  } finally { f.close(); }
});

test('withdrawn-consent jobs are cancelled before Plaid calls and scheduled processing is sandbox-only', async () => {
  const f = fixture();
  try {
    await recordWebhookReceipt(syncEnv(f), syncEvent, 'withdrawn-job');
    f.sql.exec('UPDATE user_consents SET withdrawn_at = CURRENT_TIMESTAMP');
    let task;
    await worker.scheduled({},syncEnv(f),{waitUntil(promise){task=promise;}});
    await task;
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM plaid_sync_jobs').get().n, 0);
    assert.equal(f.externalCalls(), 0);
    // Guard before database access for both missing test-user configuration and production.
    await processSyncJobs({PLAID_ENV:'production'});
    await processSyncJobs({PLAID_ENV:'sandbox'});
  } finally { f.close(); }
});

const loginErrorEvent = {webhook_type:'ITEM',webhook_code:'ERROR',item_id:'item-A',error:{error_code:'ITEM_LOGIN_REQUIRED'}};

test('login-required sync pauses both scheduled and manual retries without exposing Plaid details', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),syncEvent,'login-required-sync');
    let calls = 0;
    f.setPlaidResponder(() => {
      calls++;
      return Response.json({error_code:'ITEM_LOGIN_REQUIRED',error_message:'private upstream detail'},{status:400});
    });
    const first = await f.call(A,'/sync-transactions','POST',{connection_id:CA});
    assert.equal(first.status,409);
    assert.equal(first.body.code,'ITEM_LOGIN_REQUIRED');
    assert.doesNotMatch(JSON.stringify(first),/private upstream detail/);
    const job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.last_error_code,'ITEM_LOGIN_REQUIRED');
    assert.equal(job.attempts,1);
    assert.equal(job.next_attempt_at,0);
    await recordWebhookReceipt(syncEnv(f),syncEvent,'another-sync-event');
    await processSyncJobs(syncEnv(f));
    assert.equal((await f.call(A,'/sync-transactions','POST',{connection_id:CA})).status,409);
    assert.equal(calls,1);
    const status = await f.call(A,'/diagnostics/sync-status?connection_id='+CA);
    assert.equal(status.body.requires_reconnect,true);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id = ?').get(CA).sync_cursor,null);
  } finally {f.close();}
});

test('owned login-error and login-repaired events persist and deduplicate recovery state', async () => {
  const f = fixture();
  try {
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'login-error-event');
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'login-error-event');
    let job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.generation,1);
    assert.equal(job.last_error_code,'ITEM_LOGIN_REQUIRED');
    f.sql.prepare("UPDATE plaid_sync_jobs SET lease_token='old',lease_until=unixepoch()+300").run();
    const repaired = {webhook_type:'ITEM',webhook_code:'LOGIN_REPAIRED',item_id:'item-A'};
    await recordWebhookReceipt(syncEnv(f),repaired,'login-repaired-event');
    await recordWebhookReceipt(syncEnv(f),repaired,'login-repaired-event');
    job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.generation,2);
    assert.equal(job.last_error_code,null);
    assert.equal(job.lease_token,'');
    assert.equal(job.lease_until,0);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM bank_transactions').get().n,2);
  } finally {f.close();}
});

test('Link update tokens use only an owned consented connection and keep access tokens server-side', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    let requests = 0;
    f.setPlaidResponder((body,url) => {
      requests++;
      assert.ok(url.endsWith('/link/token/create'));
      assert.equal(body.access_token,'synthetic-access-token');
      assert.equal(Object.hasOwn(body,'products'),false);
      assert.equal(body.user.client_user_id,A);
      return Response.json({link_token:'link-sandbox-update',expiration:'2026-11-12T00:00:00Z'});
    });
    assert.equal((await f.call(A,'/link-token','POST',{connection_id:CB})).status,404);
    assert.equal((await f.call(A,'/link-token','POST',{connection_id:'invalid'})).status,400);
    assert.equal((await f.call(A,'/link-token','POST',null)).status,400);
    const result = await f.call(A,'/link-token','POST',{connection_id:CA});
    assert.equal(result.status,200);
    assert.equal(result.body.link_token,'link-sandbox-update');
    assert.doesNotMatch(JSON.stringify(result),/synthetic-token|access_token/);
    f.sql.prepare('UPDATE user_consents SET withdrawn_at=CURRENT_TIMESTAMP').run();
    assert.equal((await f.call(A,'/link-token','POST',{connection_id:CA})).status,403);
    assert.equal(requests,1);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM bank_connections').get().n,2);
  } finally {f.close();}
});

test('bodyless Link creation retains the original new-connection contract', async () => {
  const f = fixture();
  try {
    f.setPlaidResponder(body => {
      assert.deepEqual(body.products,['transactions']);
      assert.equal(Object.hasOwn(body,'access_token'),false);
      return Response.json({link_token:'link-sandbox-new'});
    });
    assert.equal((await f.call(A,'/link-token','POST')).status,200);
  } finally {f.close();}
});

test('reconnection completion requires a healthy matching Plaid Item before resuming', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'unrepaired');
    assert.equal((await f.call(A,'/reconnect-complete','POST',{connection_id:CB})).status,404);
    for (const item of [
      {item_id:'item-A',error:{error_code:'ITEM_LOGIN_REQUIRED'}},
      {item_id:'foreign-item',error:null},
      {item_id:'item-A'}
    ]) {
      f.setPlaidResponder(() => Response.json({item}));
      const result = await f.call(A,'/reconnect-complete','POST',{connection_id:CA});
      assert.ok([409,502].includes(result.status));
      assert.equal(f.sql.prepare('SELECT last_error_code FROM plaid_sync_jobs').get().last_error_code,'ITEM_LOGIN_REQUIRED');
      assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n,0);
    }
  } finally {f.close();}
});

test('verified reconnection queues sync once, audits atomically and preserves the existing connection', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'verified-reconnect');
    const before = JSON.stringify(f.sql.prepare('SELECT * FROM bank_connections ORDER BY id').all());
    f.setPlaidResponder((body,url) => {
      assert.ok(url.endsWith('/item/get'));
      assert.equal(body.access_token,'synthetic-access-token');
      return Response.json({item:{item_id:'item-A',error:null}});
    });
    const result = await f.call(A,'/reconnect-complete','POST',{connection_id:CA});
    assert.deepEqual(result,{status:200,body:{success:true,sync_queued:true}});
    const job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.last_error_code,null);
    assert.equal(job.generation,2);
    assert.equal(job.processed_generation,0);
    const repeated = await f.call(A,'/reconnect-complete','POST',{connection_id:CA});
    assert.equal(repeated.body.sync_queued,false);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n,1);
    assert.equal(JSON.stringify(f.sql.prepare('SELECT * FROM bank_connections ORDER BY id').all()),before);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM bank_accounts').get().n,2);
  } finally {f.close();}
});

test('reconnection audit failure rolls back the released job and consent revocation prevents release', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'atomic-reconnect');
    f.setPlaidResponder(() => Response.json({item:{item_id:'item-A',error:null}}));
    f.sql.exec("CREATE TRIGGER fail_reconnect_audit BEFORE INSERT ON security_audit_log BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
    assert.equal((await f.call(A,'/reconnect-complete','POST',{connection_id:CA})).status,500);
    assert.equal(f.sql.prepare('SELECT last_error_code FROM plaid_sync_jobs').get().last_error_code,'ITEM_LOGIN_REQUIRED');
    f.sql.exec('DROP TRIGGER fail_reconnect_audit');
    f.setPlaidResponder(() => {
      f.sql.prepare('UPDATE user_consents SET withdrawn_at=CURRENT_TIMESTAMP').run();
      return Response.json({item:{item_id:'item-A',error:null}});
    });
    assert.equal((await f.call(A,'/reconnect-complete','POST',{connection_id:CA})).status,403);
    assert.equal(f.sql.prepare('SELECT last_error_code FROM plaid_sync_jobs').get().last_error_code,'ITEM_LOGIN_REQUIRED');
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM security_audit_log').get().n,0);
  } finally {f.close();}
});

test('an old in-flight login error cannot overwrite a verified reconnection', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),syncEvent,'inflight-reconnect');
    let release, started;
    const waiting = new Promise(resolve => {release=resolve;});
    const requested = new Promise(resolve => {started=resolve;});
    f.setPlaidResponder(async (body,url) => {
      if (url.endsWith('/item/get')) return Response.json({item:{item_id:'item-A',error:null}});
      started();
      await waiting;
      return Response.json({error_code:'ITEM_LOGIN_REQUIRED'},{status:400});
    });
    const syncing = processSyncJobs(syncEnv(f));
    await requested;
    await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'inflight-login-error');
    assert.equal((await f.call(A,'/reconnect-complete','POST',{connection_id:CA})).status,200);
    release();
    await syncing;
    const job = f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
    assert.equal(job.last_error_code,null);
    assert.equal(job.attempts,0);
    assert.equal(job.generation,3);
    f.setPlaidResponder(() => emptySyncPage('reconnected-cursor'));
    await processSyncJobs(syncEnv(f));
    assert.equal(f.sql.prepare('SELECT processed_generation FROM plaid_sync_jobs').get().processed_generation,3);
  } finally {f.close();}
});

test('a login-error webhook during sync fences the commit and retains the reconnection requirement', async () => {
  const f = fixture();
  try {
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(syncEnv(f),syncEvent,'before-login-error');
    f.setPlaidResponder(async () => {
      await recordWebhookReceipt(syncEnv(f),loginErrorEvent,'during-successful-page');
      return Response.json({added:[{transaction_id:'blocked-by-login',account_id:'account-A',amount:1,date:'2026-11-11'}],modified:[],removed:[],next_cursor:'must-not-save',has_more:false});
    });
    await processSyncJobs(syncEnv(f));
    assert.equal(f.sql.prepare('SELECT last_error_code FROM plaid_sync_jobs').get().last_error_code,'ITEM_LOGIN_REQUIRED');
    assert.equal(f.sql.prepare("SELECT count(*) AS n FROM bank_transactions WHERE id='blocked-by-login'").get().n,0);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
  } finally {f.close();}
});

test('self-service approval requires opt-in, owner, fresh password plus TOTP, and open access', async()=>{
  const f=fixture(true);
  const route='/banking-session/approve', config={BANKING_SELF_SERVICE_APPROVAL:'true',ENABLE_PRODUCTION_BANKING:'false'};
  const now=Math.floor(Date.now()/1000);
  const fresh=await token(A,'aal2',{session_id:OTHER_SESSION});
  const stale=await token(A,'aal2',{session_id:OTHER_SESSION,amr:[
    {method:'password',timestamp:now-400},{method:'totp',timestamp:now-360}
  ]});
  try {
    assert.equal((await f.real(route,'POST',undefined,fresh)).status,403);
    assert.equal((await f.real(route,'POST',undefined,await token(B,'aal2'),config)).status,403);
    assert.equal((await f.real(route,'POST',undefined,await token(A,'aal1'),config)).status,401);
    assert.equal((await f.real(route,'POST',undefined,fresh,config,{Origin:'https://other.example'})).status,403);
    assert.equal((await f.real(route,'POST',undefined,stale,config)).body.code,'BANKING_TOTP_STALE');
    f.setSessionResponder(()=>Response.json(false));
    assert.equal((await f.real(route,'POST',undefined,fresh,config)).status,401);
    f.setSessionResponder(()=>Response.json(true));
    assert.equal((await f.real('/user-data','GET',undefined,fresh,config)).status,403);
    assert.equal((await f.real(route,'POST',undefined,fresh,config)).body.approved,true);
    const approval=f.sql.prepare('SELECT expires_at FROM private_banking_sessions WHERE session_id=?').get(OTHER_SESSION);
    assert.equal(approval.expires_at,f.sql.prepare('SELECT ends_at FROM private_banking_access WHERE id=1').get().ends_at);
    assert.equal((await f.real('/user-data','GET',undefined,fresh,config)).status,200);
    assert.equal((await f.real('/banking-session','POST',undefined,fresh,config)).status,200);
    assert.equal((await f.real(route,'POST',undefined,fresh,config)).body.code,'BANKING_SESSION_REVOKED');
    f.sql.exec('UPDATE private_banking_access SET enabled=0');
    assert.equal((await f.real(route,'POST',undefined,fresh,config)).body.code,'BANKING_ACCESS_CLOSED');
    assert.equal(f.externalCalls(),0);
  } finally { f.close(); }
});

test('private workspace persists a correction through D1 and rejects another tab stale revision', async()=>{
 const f=fixture(true);
 try {
  const first=await f.real('/user-data');
  assert.equal(first.status,200);
  for(const row of [{id:'sample-vehicle'},{id:'custom',fictional:true}]){
    const data={records:{'flowpay_guest_v2:budget':JSON.stringify({moneyPlanning:{assets:[row]}})}};
    assert.equal((await f.real('/user-data','PUT',{revision:first.body.revision,data})).status,400);
  }
  const records={'flowpay_guest_v2:budget':JSON.stringify({finance:{entries:[['fictional:deposit',{type:'taxRefund'}]]}})};
  const saved=await f.real('/user-data','PUT',{revision:first.body.revision,data:{records}});
  assert.equal(saved.status,200);
  const reopened=await f.real('/user-data');
  assert.equal(reopened.body.revision,saved.body.revision);
  assert.deepEqual(reopened.body.data.records,records);
  const stale=await f.real('/user-data','PUT',{revision:first.body.revision,data:{records:{}}});
  assert.equal(stale.status,409);
  assert.deepEqual((await f.real('/user-data')).body.data.records,records);
  assert.equal(JSON.parse(f.sql.prepare('SELECT data_json FROM user_data WHERE user_id=?').get(B).data_json).owner,'B');
  assert.equal(f.externalCalls(),0);
 }finally{f.close();}
});

test('packaged private record migration applies to a fresh dedicated database',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec(readFileSync(new URL('../production-banking-schema.sql',import.meta.url),'utf8'));
  for(const name of ['0001_webhook_receipts.sql','0002_webhook_sync_jobs.sql',
    '0003_sync_reconnect_state.sql','0004_private_banking_access.sql','0005_private_record_storage.sql']){
    sql.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
  }
  sql.prepare('INSERT INTO users(id) VALUES (?)').run(A);
  sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,?)').run(A,'{"records":{}}',3);
  sql.prepare('INSERT INTO fp_record_workspace(workspace,owner,source_revision,source_digest,fence_required,active) VALUES (?,?,?,?,?,?)')
    .run('private-banking',A,3,'synthetic-digest',1,1);
  sql.prepare('INSERT INTO fp_legacy_fence(owner,workspace) VALUES (?,?)').run(A,'private-banking');
  assert.throws(()=>sql.prepare('UPDATE user_data SET revision=4 WHERE user_id=?').run(A),/FP_LEGACY_FROZEN/);
  assert.equal(sql.prepare('SELECT active FROM fp_record_workspace WHERE workspace=? AND owner=?')
    .get('private-banking',A).active,1);
 }finally{sql.close();}
});

test('targeted finance API authenticates, writes one correction and rejects stale or foreign requests',async()=>{
 const f=fixture(true);
 try{
  const {readFileSync}=await import('node:fs');
  f.sql.exec(readFileSync(new URL('../local-record-storage/schema.sql',import.meta.url),'utf8'));
  f.sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
  const {stageMigration,freezeLegacy,rollbackBeforeWrites}=await import('../local-record-storage/migration.mjs');
  const identity={workspace:'private-banking',owner:A};
  const key='flowpay_guest_v2:budget';
  const source=JSON.stringify({records:{[key]:JSON.stringify({bills:[{id:'fixture'}],finance:{entries:[]}})}});
  f.sql.prepare('UPDATE user_data SET data_json=? WHERE user_id=?').run(source,A);
  await stageMigration(f.db,identity,{source,revision:1},{requireFence:true});
  await freezeLegacy(f.db,identity,1);
  const config={ENABLE_FINANCE_RECORD_STORAGE:'true',ENABLE_PRODUCTION_BANKING:'false'};
  const request={id:'fictional-correction',changes:[{kind:'override',id:'bank:fictional',revision:0,value:{type:'taxRefund'}}],
    event:{v:1,id:'fictional-correction',op:'change',time:'2026-12-16T14:00:00Z'}};
  assert.equal((await f.real('/finance-records','POST',request,'invalid',config)).status,401);
  assert.equal((await f.real('/finance-records','POST',request,await token(B,'aal2'),config)).status,403);
  const expired=await token(A,'aal2',{exp:Math.floor(Date.now()/1000)-1});
  assert.equal((await f.real('/finance-records','POST',request,expired,config)).status,401);
  assert.equal((await f.real('/finance-records','POST',request,aal2Token,config)).status,200);
  assert.equal((await f.real('/finance-records','POST',request,aal2Token,config)).status,200);
  const page=await f.real('/finance-records?kind=override','GET',undefined,aal2Token,config);
  assert.deepEqual(page.body.rows,[{id:'bank:fictional',revision:1,value:{type:'taxRefund'}}]);
  assert.equal((await f.real('/finance-records','POST',{...request,id:'stale',event:{...request.event,id:'stale'}},aal2Token,config)).status,409);
  assert.equal((await f.real('/finance-history','GET',undefined,aal2Token,config)).body.events.length,1);
  const undo={id:'fictional-undo',changes:[{kind:'override',id:'bank:fictional',revision:1,value:null}],
    event:{v:1,id:'fictional-undo',op:'undo',target:request.id,time:'2026-12-16T14:10:00Z'}};
  const forged={...undo,changes:[{...undo.changes[0],value:{type:'loan'}}]};
  assert.equal((await f.real('/finance-records','POST',forged,aal2Token,config)).status,409);
  assert.equal((await f.real('/finance-records','POST',undo,aal2Token,config)).status,200);
  assert.equal((await f.real('/finance-records?kind=override','GET',undefined,aal2Token,config)).body.rows[0].value,null);
  assert.equal((await f.real('/user-data','PUT',{revision:1,data:{records:{}}},aal2Token,config)).status,409);
  const read=()=>f.real('/user-data','GET',undefined,aal2Token,config);
  const save=(revision,changes,data=null)=>f.real('/user-data','PUT',{revision,changes,data,financeProtocol:2},aal2Token,config);
  for(const value of [{id:'sample-vehicle'},{id:'random',fictional:true}]){
    assert.equal((await save(1,[{kind:'planning:assets',id:value.id,value,position:0}])).status,400);
  }
  const bill={id:'fixture',amount:12};
  const originalBudget={manualTransactions:[],statementTransactions:[],bills:[{id:'fixture'}],paychecks:[]};
  const readBudget=async()=>JSON.parse((await read()).body.data.records[key]);
  assert.deepEqual(await readBudget(),originalBudget);
  assert.equal((await save(1,[],{records:{[key]:'{"finance":null}'}})).status,409);
  const change={kind:'bills',id:bill.id,position:0,value:bill};
  f.sql.exec(`CREATE TRIGGER fail_residual_write BEFORE UPDATE ON fp_residual_workspace
    BEGIN SELECT RAISE(ABORT, 'synthetic outage'); END`);
  assert.equal((await save(1,[change])).status,503);
  assert.deepEqual(await readBudget(),originalBudget);
  f.sql.exec('DROP TRIGGER fail_residual_write');
  const deletion={...change,value:null};
  const writes=await Promise.all([save(1,[deletion]),save(1,[deletion])]);
  assert.deepEqual(writes.map(result=>result.status).sort(),[200,409]);
  assert.equal((await save(1,[change])).status,409);
  assert.deepEqual(await readBudget(),{...originalBudget,bills:[]});
  const {default:model}=await import('../../scripts/private-banking-model.js');
  const debtKey='flowpay_guest_v2:credit-debt-v1';
  const previous=(await read()).body.data.records;
  const next={...previous,[key]:JSON.stringify({balance:83,...originalBudget,bills:[],
    manualTransactions:[{id:'manual-1',amount:17}],statementTransactions:[{id:'csv-1',signedCents:1200}],
    paychecks:[{id:'paycheck-1',amount:450}]}),
    [debtKey]:JSON.stringify({accounts:[{id:'debt-1',balance:83,history:[{date:'2026-12-16',balance:83}],events:[{id:'payment-1',principal:17}]}]})};
  const patch=model.coreWorkspacePatch(previous,next);
  const post=(revision,delta)=>f.real('/user-data','PUT',{revision,...delta,financeProtocol:2},aal2Token,config);
  assert.deepEqual(new Set(patch.changes.map(row=>row.kind)),
    new Set(['manualTransactions','statementTransactions','paychecks','debtAccounts','debtEvents','debtHistory']));
  assert.equal((await post(2,patch)).status,200);
  assert.equal((await post(2,patch)).status,409);
  assert.ok(model.sameCoreWorkspace(next,(await read()).body.data.records));
  const updated={...next,[key]:JSON.stringify({...JSON.parse(next[key]),paychecks:[{id:'paycheck-1',amount:475}]})};
  const single=model.coreWorkspacePatch(next,updated);
  assert.deepEqual(single.budgetChanges,[]);
  assert.deepEqual(single.workspaceChanges,[]);
  assert.deepEqual(single.changes.map(({kind,id})=>[kind,id]),[['paychecks','paycheck-1']]);
  assert.equal((await post(3,single)).status,200);
  assert.ok(model.sameCoreWorkspace(updated,(await read()).body.data.records));
  const returnsKey='flowpay_guest_v2:returns-v1';
  const taxKey='flowpay_guest_v2:tax-estimated-payments-2026';
  const goals=[{id:'goal-1',target:800}];
  const assets=[{id:'asset-1',name:'Synthetic appliance'}];
  const managed={...updated,[key]:JSON.stringify({...JSON.parse(updated[key]),moneyPlanning:{version:1,goals,assets}}),
    [returnsKey]:JSON.stringify({warningDays:14,purchases:[{id:'purchase-1',returns:[{id:'return-1',receipts:[{id:'receipt-1',amount:12}]}]}]}),
    [taxKey]:JSON.stringify(Array.from({length:4},()=>({federal:100,state:50})))};
  const managedPatch=model.coreWorkspacePatch(updated,managed);
  assert.equal((await post(4,{...managedPatch,changes:managedPatch.changes.slice(0,-1)})).status,503);
  assert.ok(model.sameCoreWorkspace(updated,(await read()).body.data.records));
  assert.equal((await post(4,managedPatch)).status,200);
  assert.ok(model.sameCoreWorkspace(managed,(await read()).body.data.records));
  const edited={...managed,[key]:JSON.stringify({...JSON.parse(managed[key]),moneyPlanning:{version:1,goals,assets:[{...assets[0],name:'New name'}]}})};
  const oneAsset=model.coreWorkspacePatch(managed,edited);
  assert.deepEqual(oneAsset.budgetChanges,[]);
  assert.deepEqual(oneAsset.workspaceChanges,[]);
  assert.deepEqual(oneAsset.changes.map(({kind,id})=>[kind,id]),[['planning:assets','asset-1']]);
  assert.equal((await post(5,oneAsset)).status,200);
  assert.ok(model.sameCoreWorkspace(edited,(await read()).body.data.records));
  const settingsKey='flowpay_guest_v2:activity-tab-collapsed';
  const preferences={...edited,[settingsKey]:'true'};
  const settingsPatch=model.coreWorkspacePatch(edited,preferences);
  assert.equal(settingsPatch.changes.length,0);
  assert.deepEqual(settingsPatch.workspaceChanges,[[settingsKey,'true']]);
  assert.equal((await post(6,settingsPatch)).status,200);
  assert.ok(model.sameCoreWorkspace(preferences,(await read()).body.data.records));
  assert.equal(f.sql.prepare('SELECT data_json FROM fp_residual_workspace WHERE owner=?').get(A).data_json,'{"records":{}}');
  const {digest}=await import('../local-record-storage/finance.mjs');
  const imported=Array.from({length:2400},(_,i)=>({date:'2026-12-16',description:'Fictional store '+i+' '+'.'.repeat(200),
    signedCents:-4099,kind:'store',employer:''}));
  assert.ok(Buffer.byteLength(JSON.stringify(imported))>512*1024);
  const manifest={id:await digest(JSON.stringify(imported)),total:imported.length};
  const upload=statementImport=>f.real('/user-data','PUT',{financeProtocol:2,statementImport},aal2Token,config);
  const chunk=part=>({...manifest,part,rows:imported.slice(part*100,(part+1)*100)});
  assert.equal((await upload(chunk(0))).body.received,100);
  assert.equal((await upload(chunk(0))).body.received,100);
  const modified=structuredClone(chunk(0));
  modified.rows[0].signedCents=-1;
  assert.equal((await upload(modified)).status,409);
  assert.equal((await upload({...manifest,revision:7})).status,409);
  assert.equal((await readBudget()).statementTransactions.length,1);
  for(let part=1;part<24;part++)assert.equal((await upload(chunk(part))).status,200);
  assert.equal((await upload({...manifest,revision:6})).status,409);
  assert.equal((await upload({...manifest,revision:7})).body.revision,8);
  assert.equal((await upload({...manifest,revision:7})).body.revision,8);
  const finalBudget=await readBudget();
  assert.equal(finalBudget.balance,83);
  assert.equal(finalBudget.statementTransactions.length,2401);
  assert.deepEqual(finalBudget.statementTransactions.slice(1).map(({id,...value})=>value),imported);
  const {memoryBucket}=await import('../local-record-storage/fixtures.mjs');
  const bucket=memoryBucket();
  const attachments={...config,ENABLE_PRIVATE_ATTACHMENTS:'true',BANKING_ATTACHMENTS:bucket};
  const attachment='/workspace-attachment?id='+crypto.randomUUID();
  const image={purpose:'debt-logo',type:'image/jpeg',base64:Buffer.from([255,216,255,224,255,217]).toString('base64')};
  assert.equal((await f.real(attachment,'POST',image,aal2Token,config)).status,404);
  assert.equal((await f.real(attachment,'POST',image,await token(B,'aal2'),attachments)).status,403);
  assert.equal((await f.real(attachment,'POST',image,aal2Token,attachments,{Origin:'https://unrelated.test'})).status,403);
  assert.equal((await f.real(attachment,'POST',{...image,type:'image/png'},aal2Token,attachments)).status,400);
  assert.equal((await f.real(attachment,'POST',image,aal2Token,attachments)).status,200);
  assert.equal((await f.real(attachment,'POST',image,aal2Token,attachments)).status,200);
  assert.equal((await f.real(attachment,'GET',undefined,await token(B,'aal2'),attachments)).status,403);
  assert.deepEqual((await f.real(attachment,'GET',undefined,aal2Token,attachments)).body,
    {type:image.type,base64:image.base64});
  const current=(await read()).body.data.records;
  const reference='fp-attachment:'+new URL(attachment,'https://fixture.invalid').searchParams.get('id');
  const logoPatch=logo=>{
    const debt=JSON.parse(current[debtKey]);
    debt.accounts[0].appearance={logo};
    return model.coreWorkspacePatch(current,{...current,[debtKey]:JSON.stringify(debt)});
  };
  const saveLogo=logo=>f.real('/user-data','PUT',{revision:8,...logoPatch(logo),financeProtocol:2},aal2Token,attachments);
  const disabledReference=await f.real('/user-data','PUT',{revision:8,...logoPatch(reference),financeProtocol:2},aal2Token,config);
  assert.equal(disabledReference.status,503);
  assert.ok(model.sameCoreWorkspace(current,(await read()).body.data.records));
  assert.equal((await saveLogo('fp-attachment:'+crypto.randomUUID())).status,409);
  assert.equal((await saveLogo(reference)).status,200);
  assert.equal(JSON.parse((await read()).body.data.records[debtKey]).accounts[0].appearance.logo,reference);
  assert.equal((await f.real(attachment,'DELETE',undefined,aal2Token,attachments)).status,405);
  assert.equal((await f.real('/user-data')).status,503);
  assert.equal(f.sql.prepare('SELECT data_json FROM user_data WHERE user_id=?').get(A).data_json,source);
  await assert.rejects(rollbackBeforeWrites(f.db,identity),/reviewed reconciliation/);
  assert.equal(f.externalCalls(),0);
 }finally{f.close();}
});

if(process.env.FLOWPAY_STORAGE_BENCHMARK==='true')test('authenticated record storage benchmark',async()=>{
  const f=fixture(true);
  try{
    const {readFileSync}=await import('node:fs');
    const {stageMigration,freezeLegacy}=await import('../local-record-storage/migration.mjs');
    f.sql.exec(readFileSync(new URL('../local-record-storage/schema.sql',import.meta.url),'utf8'));
    f.sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
    const key='flowpay_guest_v2:budget';
    const rows=(count,make)=>Array.from({length:count},(_,index)=>make(index));
    const budget={balance:1000,bills:rows(120,i=>({id:'bill-'+i,amount:50})),
      paychecks:rows(260,i=>({id:'paycheck-'+i,amount:1500})),
      statementTransactions:rows(4500,i=>({id:'csv-'+i,signedCents:-500,date:'2026-12-01'})),
      moneyPlanning:{version:1,goals:rows(50,i=>({id:'goal-'+i,target:1000})),
        assets:rows(100,i=>({id:'asset-'+i,name:'Fictional asset'}))}};
    const source=JSON.stringify({records:{[key]:JSON.stringify(budget),
      'flowpay_guest_v2:credit-debt-v1':JSON.stringify({accounts:rows(40,i=>({id:'debt-'+i,balance:900,events:[]}))})}});
    const identity={workspace:'private-banking',owner:A};
    f.sql.prepare('UPDATE user_data SET data_json=? WHERE user_id=?').run(source,A);
    const migrationStart=performance.now();
    await stageMigration(f.db,identity,{source,revision:1},{requireFence:true});
    await freezeLegacy(f.db,identity,1);
    const migrationMs=performance.now()-migrationStart;
    const config={ENABLE_FINANCE_RECORD_STORAGE:'true',ENABLE_PRODUCTION_BANKING:'false'};
    let statements=0;
    const prepare=f.db.prepare.bind(f.db);
    f.db.prepare=(...args)=>{statements++;return prepare(...args);};
    const call=(...args)=>f.real(...args,aal2Token,config);
    let measured=performance.now(),previous=0,requestBytes=0;
    const checkpoints=new Set([1000,5000,10000,25000]);
    for(let index=1;index<=25000;index++){
      const id='bench-'+String(index).padStart(5,'0');
      const body={id,changes:[{kind:'override',id,revision:0,value:{type:'expense'}}],
        event:{v:1,id,op:'change',time:'2026-12-16T14:00:00Z'}};
      requestBytes=Buffer.byteLength(JSON.stringify(body));
      const saved=await call('/finance-records','POST',body);
      assert.equal(saved.status,200);
      if(!checkpoints.has(index))continue;
      const saveMeanMs=(performance.now()-measured)/(index-previous);
      const statementsPerSave=statements/(index-previous);
      const historyStart=performance.now();
      const history=await call('/finance-history','GET',undefined);
      assert.equal(history.status,200);
      assert.equal(history.body.events.length,50);
      const historyMs=performance.now()-historyStart;
      const readStart=performance.now();
      const workspace=await call('/user-data','GET',undefined);
      assert.equal(JSON.parse(workspace.body.data.records[key]).statementTransactions.length,4500);
      const workspaceReadMs=performance.now()-readStart;
      const dbBytes=f.sql.prepare('PRAGMA page_count').get().page_count*f.sql.prepare('PRAGMA page_size').get().page_size;
      console.log(JSON.stringify({corrections:index,requestBytes,dbBytes,migrationMs,saveMeanMs,statementsPerSave,historyMs,workspaceReadMs}));
      statements=0;
      previous=index;
      measured=performance.now();
    }
    assert.equal(f.externalCalls(),0);
  }finally{f.close();}
});
import {guards,tables,verifyGuards,migrationTargets,retained} from '../scripts/maintenance-guards.mjs';

function windowFixture(t) {
  const f=fixture(true), box=new DatabaseSync(':memory:');
  t.after(()=>{box.close();f.close();});
  box.exec(readFileSync(new URL('../maintenance-inbox.sql',import.meta.url),'utf8'));
  const db=databaseAdapter(box);
  const config={PRIVATE_BANKING_MAINTENANCE:'true',MAINTENANCE_WEBHOOK_DB:db};
  f.setPlaidResponder((_,path)=>{
    assert.equal(path,'/webhook_verification_key/get');
    return Response.json({key:jwk});
  });
  async function sign(event) {
    const request_body_sha256=Buffer.from(await crypto.subtle.digest('SHA-256',
      Buffer.from(JSON.stringify(event)))).toString('hex');
    const text=enc({alg:'ES256',kid:jwk.kid})+'.'+enc({iat:Math.floor(Date.now()/1000),request_body_sha256});
    const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,Buffer.from(text));
    return {'Plaid-Verification':text+'.'+Buffer.from(signature).toString('base64url')};
  }
  const deliver=async(event,headers,extra={})=>f.real('/plaid-webhook','POST',event,'',
    {...config,...extra},headers??await sign(event));
  const tick=()=>realWorker.scheduled({}, {...f.realEnv,...config},{waitUntil:p=>p});
  const replay=()=>box.exec("UPDATE maintenance_control SET mode='replay'");
  return {...f,box,config,sign,deliver,tick,replay};
}

test('maintenance holds sessions, saves, leases, jobs and every application route until exit',async t=>{
  const f=windowFixture(t);
  f.sql.prepare('INSERT INTO private_banking_sessions VALUES (?,?,unixepoch()+600,NULL)').run(A,OTHER_SESSION);
  f.sql.prepare('INSERT INTO plaid_sync_jobs(connection_id,generation,attempts,next_attempt_at) VALUES (?,12,12,123)').run(CA);
  const before=f.sql.prepare('SELECT total_changes() n').get();
  for(const path of ['/user-data','/finance-records','/my-data','/me','/consent','/banking-session/approve',
    '/sync-transactions','/link-token','/exchange-token','/reconnect-complete','/bank-accounts','/paid-requests']){
    const result=await f.real(path,path==='/user-data'?'PUT':path==='/my-data'?'DELETE':'POST',{},aal2Token,f.config);
    assert.equal(result.status,503);
    assert.equal(result.body.code,'BANKING_MAINTENANCE');
  }
  await f.tick();
  const interrupted={...f.config,PRIVATE_BANKING_MAINTENANCE:'false'};
  assert.equal((await f.real('/me','GET',undefined,aal2Token,interrupted)).status,503);
  f.replay();
  await f.tick();
  assert.equal((await f.real('/me','GET',undefined,aal2Token,interrupted)).status,200);
  assert.deepEqual(f.sql.prepare('SELECT total_changes() n').get(),before);
  assert.equal((await f.real('/me','GET',undefined,aal2Token,{PRIVATE_BANKING_MAINTENANCE:'false'})).status,200);
});

test('maintenance verifies original body, rejects foreign/withdrawn events and survives ambiguous commits',async t=>{
  const f=windowFixture(t), h=await f.sign(syncEvent);
  assert.equal((await f.deliver(loginErrorEvent,h)).status,401);
  assert.equal((await f.deliver({...syncEvent,item_id:'item-B'})).status,503);
  f.sql.exec('UPDATE user_consents SET withdrawn_at=CURRENT_TIMESTAMP');
  assert.equal((await f.deliver(syncEvent,h)).status,503);
  f.sql.exec('UPDATE user_consents SET withdrawn_at=NULL');
  assert.equal((await f.deliver(syncEvent,h,{MAINTENANCE_WEBHOOK_DB:null})).status,503);
  f.box.exec("CREATE TRIGGER fail BEFORE INSERT ON deliveries BEGIN SELECT RAISE(ABORT,'full'); END");
  assert.equal((await f.deliver(syncEvent,h)).status,503);
  f.box.exec('DROP TRIGGER fail');
  const db=f.config.MAINTENANCE_WEBHOOK_DB;
  const lost={...db,async batch(items){await db.batch(items);throw Error('lost response');}};
  assert.equal((await f.deliver(syncEvent,h,{MAINTENANCE_WEBHOOK_DB:lost})).status,503);
  assert.equal((await f.deliver(syncEvent,h)).status,200);
  const rows=f.box.prepare('SELECT * FROM deliveries').all();
  assert.equal(rows.length,1);
  assert.doesNotMatch(JSON.stringify(rows),/item-A|placeholder|Plaid-Verification|access_token/);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM plaid_webhook_receipts').get().n,0);
  assert.throws(()=>f.box.exec("UPDATE maintenance_control SET mode='direct'"));
  assert.throws(()=>f.box.exec('DELETE FROM deliveries'));
  f.replay();
  f.sql.exec('UPDATE user_consents SET withdrawn_at=CURRENT_TIMESTAMP');
  await assert.rejects(f.tick());
  f.sql.exec('UPDATE user_consents SET withdrawn_at=NULL');
  f.sql.exec("CREATE TRIGGER fail BEFORE INSERT ON plaid_sync_jobs BEGIN SELECT RAISE(ABORT,'fault'); END");
  await assert.rejects(f.tick());
  assert.equal(f.sql.prepare('SELECT count(*) n FROM plaid_webhook_receipts').get().n,0);
  f.sql.exec('DROP TRIGGER fail');
  f.box.exec("CREATE TRIGGER fault BEFORE UPDATE ON deliveries BEGIN SELECT RAISE(ABORT,'interrupt'); END");
  await assert.rejects(f.tick());
  f.box.exec('DROP TRIGGER fault');
  await f.tick();
  assert.equal((await f.deliver(syncEvent,h)).status,200);
  assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs').get().generation,1);
  assert.equal(f.box.prepare('SELECT mode FROM maintenance_control').get().mode,'direct');
  f.box.exec('DELETE FROM deliveries');
  assert.equal((await f.deliver(syncEvent,h)).status,200);
  assert.equal(f.sql.prepare('SELECT generation FROM plaid_sync_jobs').get().generation,1);
});

test('maintenance orders item changes, holds ambiguous repairs, serializes ingress at handoff',async t=>{
  const f=windowFixture(t);
  const repaired={webhook_type:'ITEM',webhook_code:'LOGIN_REPAIRED',item_id:'item-A'};
  for(const event of [loginErrorEvent,repaired,{...loginErrorEvent,webhook_code:'PENDING_EXPIRATION'}])
    assert.equal((await f.deliver(event)).status,200);
  f.replay();
  // The first tick applies the lock, then stops at the unreviewed repair.
  await assert.rejects(f.tick(),/reconciliation/);
  await assert.rejects(f.tick(),/reconciliation/);
  const job=()=>f.sql.prepare('SELECT * FROM plaid_sync_jobs').get();
  assert.equal(job().generation,1);
  assert.equal(job().last_error_code,'ITEM_LOGIN_REQUIRED');
  f.box.exec('UPDATE deliveries SET reviewed=1 WHERE seq=2');
  const db=f.config.MAINTENANCE_WEBHOOK_DB;
  let injected=false;
  f.config.MAINTENANCE_WEBHOOK_DB={...db,prepare(query){
    if(!injected && query.startsWith('UPDATE maintenance_control'))return {async run(){
      injected=true;
      assert.equal((await f.deliver(syncEvent)).status,200);
      return db.prepare(query).run();
    }};
    return db.prepare(query);
  }};
  await f.tick();
  assert.equal(f.box.prepare('SELECT mode FROM maintenance_control').get().mode,'replay');
  await f.tick();
  assert.equal(injected,true);
  await f.tick();
  assert.equal(job().generation,4);
  assert.equal(job().last_error_code,'ITEM_LOGIN_REQUIRED');
  assert.equal((await f.deliver({...syncEvent,nonce:2})).status,200);
  assert.equal(job().generation,5);
  assert.equal(f.box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NULL').get().n,0);
});

test('maintenance barrier rejects old prepared statements, late commits and partial installation',async t=>{
  const f=windowFixture(t);
  f.sql.exec(readFileSync(new URL('../local-record-storage/schema.sql',import.meta.url),'utf8'));
  const schema=()=>f.sql.prepare("SELECT * FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all();
  const late=f.sql.prepare('UPDATE user_data SET revision=revision+1');
  const active=guards.filter(g=>schema().some(r=>r.name===g.table));
  assert.deepEqual(tables.filter(name=>!active.some(g=>g.table===name)),[]);
  for(const g of active.slice(0,-1))f.sql.exec(g.install);
  assert.throws(()=>verifyGuards(schema()));
  f.sql.exec(active.at(-1).install);
  verifyGuards(schema());
  assert.throws(()=>late.run(),/maintenance/);
  assert.throws(()=>f.sql.exec("UPDATE bank_connections SET sync_cursor='late'"),/maintenance/);
  assert.throws(()=>f.sql.exec('DELETE FROM private_banking_sessions'),/maintenance/);
  await assert.rejects(recordWebhookReceipt(syncEnv(f),syncEvent,'late'));
  assert.equal((await f.deliver(syncEvent)).status,200);
  for(const g of active)f.sql.exec(g.release);
  late.run();
});
test('maintenance rejects a pre-existing leased sync commit and leaves retry work recoverable', async t=>{
  const f=windowFixture(t);
  await enableSyntheticPlaid(f);
  const env=syncEnv(f);
  await recordWebhookReceipt(env,syncEvent,'queued-before-hold');
  let leased;
  f.setPlaidResponder(()=>{
    leased=f.sql.prepare("SELECT * FROM plaid_sync_jobs").get();
    for(const g of guards.filter(g=>!g.table.startsWith('fp_')))f.sql.exec(g.install);
    return Response.json({added:[{transaction_id:'late',account_id:'account-A',amount:1,date:'2026-11-11'}],
      modified:[],removed:[],next_cursor:'late-cursor',has_more:false});
  });
  await assert.rejects(processSyncJobs(env),/maintenance/);
  assert.ok(leased.lease_token);
  assert.deepEqual(f.sql.prepare("SELECT * FROM plaid_sync_jobs").get(),leased);
  assert.equal(f.sql.prepare("SELECT sync_cursor FROM bank_connections WHERE id=?").get(CA).sync_cursor,null);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM bank_transactions WHERE id='late'").get().n,0);
  assert.ok(leased.generation>leased.processed_generation);
});

test('maintenance preserves authority through pre-write rollback and post-write forward recovery',async t=>{
  const f=windowFixture(t);
  f.sql.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
  const {stageMigration,freezeLegacy,rollbackBeforeWrites,buildRecoverySnapshot}=
    await import('../local-record-storage/migration.mjs');
  const {readCoreWorkspace}=await import('../local-record-storage/core-workspace.mjs');
  const identity={workspace:'private-banking',owner:A};
  const key='flowpay_guest_v2:budget';
  const source=JSON.stringify({records:{[key]:JSON.stringify({bills:[{id:'fixture'}],finance:{entries:[]}})}});
  f.sql.prepare('UPDATE user_data SET data_json=? WHERE user_id=?').run(source,A);
  const migrate=async()=>{
    await stageMigration(f.db,identity,{source,revision:1},{requireFence:true});
    await freezeLegacy(f.db,identity,1);
  };
  const held={...f.config,ENABLE_FINANCE_RECORD_STORAGE:'true'};
  const stale=()=>f.real('/user-data','PUT',{revision:1,data:{records:{}}},aal2Token,held);
  assert.equal((await f.deliver(syncEvent)).status,200);
  for(const g of guards)f.sql.exec(g.install);
  for(const g of migrationTargets)f.sql.exec(g.release);
  assert.equal(retained.length,63);
  verifyGuards(f.sql.prepare("SELECT * FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all(),true);
  assert.throws(()=>f.sql.exec('UPDATE user_data SET revision=revision+1'),/maintenance/);
  await migrate();
  assert.equal((await stale()).status,503);
  await rollbackBeforeWrites(f.db,identity);
  assert.equal(f.sql.prepare('SELECT data_json FROM user_data WHERE user_id=?').get(A).data_json,source);
  await migrate();
  for(const g of retained)f.sql.exec(g.release);
  f.replay();
  await f.tick();
  const request={id:'first-write',changes:[{kind:'override',id:'bank:fictional',revision:0,value:{type:'taxRefund'}}],
    event:{v:1,id:'first-write',op:'change',time:'2026-12-16T14:00:00Z'}};
  const active={...held,PRIVATE_BANKING_MAINTENANCE:'false'};
  assert.equal((await f.real('/finance-records','POST',request,aal2Token,active)).status,200);
  // A subsequent maintenance window must have a new isolated inbox.
  const next=new DatabaseSync(':memory:');
  t.after(()=>next.close());
  next.exec(readFileSync(new URL('../maintenance-inbox.sql',import.meta.url),'utf8'));
  held.MAINTENANCE_WEBHOOK_DB=databaseAdapter(next);
  assert.equal((await stale()).status,503);
  await assert.rejects(rollbackBeforeWrites(f.db,identity),/require reviewed/);
  for(const g of guards)f.sql.exec(g.install);
  const current=await readCoreWorkspace(f.db,identity);
  const recovered=await buildRecoverySnapshot(f.db,identity,current.data);
  const finance=JSON.parse(recovered.records[key]).finance;
  assert.equal(finance.entries[0][1].type,'taxRefund');
  assert.equal(finance.history[0].id,request.id);
  for(const g of guards)f.sql.exec(g.release);
  assert.throws(()=>f.sql.exec("UPDATE user_data SET revision=1"),/FP_LEGACY_FROZEN/);
});

import financialWorker from '../successor-banking-worker.mjs';
import {release as financialRelease,verifyFinancialGuards} from '../scripts/financial-guards.mjs';
import {inspection} from '../scripts/maintenance-guards.mjs';

test('financial-only successor isolates providers, sessions, inbox and pending sync',async t=>{
  const f=windowFixture(t), calls=[];
  const env={...f.realEnv,...f.config,BANKING_DB_V2:f.db,ENABLE_FINANCE_RECORD_STORAGE:'true',
    PRIVATE_FINANCIAL_ONLY:'true',ENABLE_LIVE_BALANCE:'false',ENABLE_PRIVATE_ATTACHMENTS:'false',
    BANKING_SELF_SERVICE_APPROVAL:'true'};
  delete env.BANKING_DB;
  f.sql.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
  f.sql.prepare('INSERT INTO plaid_sync_jobs(connection_id,generation,attempts) VALUES (?,1,30)').run(CA);
  const snapshot=()=>JSON.stringify(['plaid_sync_jobs','bank_connections','bank_accounts','bank_transactions','plaid_webhook_receipts']
    .map(name=>f.sql.prepare('SELECT * FROM '+name).all()));
  const before=snapshot();
  for(const g of guards)f.sql.exec(g.install);
  for(const g of financialRelease)f.sql.exec(g.release);
  verifyFinancialGuards(f.sql.prepare(inspection).all());
  f.setPlaidResponder((_,path)=>{calls.push(path);return Response.json({key:jwk})});
  const ctx={waitUntil(){throw Error('Unexpected background work')}};
  const request=(path,method='GET',bearer=aal2Token,body,headers={})=>financialWorker.fetch(
    new Request('https://worker.test'+path,{method,headers:{Origin:env.BANKING_FRONTEND_ORIGIN,
      Authorization:'Bearer '+bearer,'X-FlowPay-Client':'records-3','Content-Type':'application/json',...headers},
      body:JSON.stringify(body)}),env,ctx);
  for(const path of ['/sync-transactions','/live-balance','/link-token','/exchange-token','/reconnect-complete',
    '/paid-requests','/consent','/consent/withdraw','/test-plaid','/diagnostics/fire-webhook','/unknown'])
    assert.equal((await request(path,'POST')).status,403,path);
  for(const path of ['/bank-connections/'+CA,'/my-data'])assert.equal((await request(path,'DELETE')).status,403);
  assert.equal((await request('/bank-accounts?refresh=true')).status,403);
  assert.equal((await request('/me','GET',tokens[A])).status,401);
  assert.equal((await request('/me','GET',await token(B,'aal2'))).status,403);
  assert.equal((await request('/me','GET',aal2Token,undefined,{'X-FlowPay-Client':'records-2'})).status,409);
  assert.equal((await request('/banking-session/approve','POST')).status,200);
  assert.equal((await (await request('/me')).json()).financialOnly,true);
  const history=await (await request('/bank-transactions')).json();
  assert.deepEqual(history.transactions.map(x=>x.id),['tx-A']);
  assert.equal((await request('/banking-session','POST')).status,200);
  assert.equal((await request('/me')).status,401);
  await financialWorker.scheduled({},env,ctx);
  await processSyncJobs({...env,financialOnly:true,DB:f.db});
  assert.deepEqual(calls,[]);
  const signed=await f.sign(syncEvent);
  const send=e=>request('/plaid-webhook','POST','',e,signed);
  assert.equal((await send(loginErrorEvent)).status,401);
  assert.equal((await send(syncEvent)).status,200);
  assert.equal((await send(syncEvent)).status,200);
  assert(calls.every(x=>x==='/webhook_verification_key/get'));
  assert.equal(f.box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NULL').get().n,1);
  f.replay();
  await financialWorker.scheduled({},env,ctx);
  assert.equal((await send(syncEvent)).status,503);
  assert.equal(f.box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NULL').get().n,1);
  assert.equal(snapshot(),before);
  assert.equal(f.externalCalls(),0);
});

const syncJob = f => f.sql.prepare('SELECT * FROM plaid_sync_jobs WHERE connection_id=?').get(CA);
const manualSync = f => f.call(A,'/sync-transactions','POST',{connection_id:CA});
for (const code of ['ITEM_NOT_FOUND','INVALID_ACCESS_TOKEN','USER_PERMISSION_REVOKED']) {
  test(code+' freezes only the affected job and preserves its history',async t=>{
    const f=fixture(), env=syncEnv(f);
    t.after(()=>f.close());
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(env,syncEvent,'initial');
    f.sql.prepare("UPDATE bank_connections SET sync_cursor='saved' WHERE id=?").run(CA);
    const history=()=>['bank_accounts','bank_transactions','bank_connections'].map(table=>
      f.sql.prepare('SELECT * FROM '+table).all());
    const before=history();
    let calls=0;
    f.setPlaidResponder(()=>{calls++;return Response.json({error_code:code},{status:400});});
    assert.equal((await manualSync(f)).body.code,code);
    const job=syncJob(f);
    assert.deepEqual([job.last_error_code,job.generation,job.processed_generation,job.attempts,job.lease_until],
      [code,1,0,1,0]);
    for(const event of [syncEvent,loginErrorEvent,{...loginErrorEvent,webhook_code:'LOGIN_REPAIRED',error:null}])
      await recordWebhookReceipt(env,event,event.webhook_code);
    await processSyncJobs(env);
    assert.equal((await manualSync(f)).status,409);
    assert.equal(calls,1);
    assert.deepEqual(syncJob(f),job);
    assert.deepEqual(history(),before);
    f.sql.prepare('UPDATE bank_connections SET user_id=? WHERE id=?').run(A,CB);
    await enableSyntheticPlaid(f,CB);
    await recordWebhookReceipt(env,{...syncEvent,item_id:'item-B'},'healthy');
    f.setPlaidResponder(()=>emptySyncPage('healthy'));
    await processSyncJobs(env);
    assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CB).sync_cursor,'healthy');
    assert.deepEqual(syncJob(f),job);
  });
}
for(const kind of ['timeout','institution','rate']) {
  test(kind+' backs off and resumes',async t=>{
    const f=fixture(), env=syncEnv(f);
    t.after(()=>f.close());
    await enableSyntheticPlaid(f);
    await recordWebhookReceipt(env,syncEvent,'first');
    f.setPlaidResponder(()=>{
      if(kind==='timeout') throw new DOMException('timeout','TimeoutError');
      return kind==='rate' ? new Response('busy',{status:429,headers:{'Retry-After':'120'}})
        : Response.json({error_code:'INSTITUTION_DOWN'},{status:503});
    });
    const start=Math.floor(Date.now()/1000);
    await processSyncJobs(env);
    assert.ok(syncJob(f).next_attempt_at>=start+(kind==='rate'?120:30));
    assert.equal((await manualSync(f)).status,429);
    f.setPlaidResponder(()=>emptySyncPage('recovered'));
    await processSyncJobs(env);
    assert.equal(syncJob(f).attempts,1);
    f.sql.exec('UPDATE plaid_sync_jobs SET next_attempt_at=0');
    await processSyncJobs(env);
    assert.equal(syncJob(f).processed_generation,1);
    assert.equal(syncJob(f).last_error_code,null);
  });
}
for(const success of [true,false]) test('revocation wins over in-flight '+(success?'success':'failure'),async t=>{
  const f=fixture(), env=syncEnv(f);
  t.after(()=>f.close());
  await enableSyntheticPlaid(f);
  await recordWebhookReceipt(env,syncEvent,'due');
  f.setPlaidResponder(async ()=>{
    await recordWebhookReceipt(env,{webhook_type:'ITEM',webhook_code:'USER_PERMISSION_REVOKED',item_id:'item-A'},'revoked');
    return success ? emptySyncPage('stale') : Response.json({error_code:'ITEM_NOT_FOUND'},{status:400});
  });
  await processSyncJobs(env);
  assert.equal(syncJob(f).last_error_code,'USER_PERMISSION_REVOKED');
  assert.equal(syncJob(f).processed_generation,0);
  assert.equal(syncJob(f).attempts,0);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
});
test('held terminal error survives signed receipt replay and login repair',async t=>{
  const f=windowFixture(t);
  for(const event of [{...loginErrorEvent,error:{error_code:'ITEM_NOT_FOUND'}},
    {webhook_type:'ITEM',webhook_code:'LOGIN_REPAIRED',item_id:'item-A'}])
    assert.equal((await f.deliver(event)).status,200);
  f.replay();
  await assert.rejects(f.tick(),/reconciliation/);
  assert.equal(syncJob(f).last_error_code,'ITEM_NOT_FOUND');
  f.box.exec('UPDATE deliveries SET reviewed=1 WHERE seq=2');
  await f.tick();
  assert.equal(syncJob(f).last_error_code,'ITEM_NOT_FOUND');
});

test('terminal failure during account fetch discards staged page and blocks refresh before cooldown',async t=>{
  const f=fixture(true);
  t.after(()=>f.close());
  await enableSyntheticPlaid(f);
  const requests=[];
  f.setPlaidResponder((_,path)=>{
    requests.push(path);
    if(path==='/transactions/sync') return emptySyncPage('uncommitted');
    return Response.json({error_code:'INVALID_ACCESS_TOKEN'},{status:400});
  });
  const sync=()=>f.real('/sync-transactions','POST',{connection_id:CA});
  assert.equal((await sync()).body.code,'INVALID_ACCESS_TOKEN');
  assert.equal((await sync()).body.code,'INVALID_ACCESS_TOKEN');
  assert.deepEqual(requests,['/transactions/sync','/accounts/get']);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
  assert.equal((await f.real('/banking-usage')).body.items[0].sync_suspended,true);
});

test('expired lease cannot publish after a successor records terminal failure',async t=>{
  const f=fixture(), env=syncEnv(f);
  t.after(()=>f.close());
  await enableSyntheticPlaid(f);
  await recordWebhookReceipt(env,syncEvent,'initial');
  f.setPlaidResponder(async ()=>{
    f.sql.exec("UPDATE plaid_sync_jobs SET lease_until=0");
    f.setPlaidResponder(()=>Response.json({error_code:'ITEM_NOT_FOUND'},{status:400}));
    await processSyncJobs(env);
    return emptySyncPage('stale');
  });
  await processSyncJobs(env);
  assert.equal(syncJob(f).last_error_code,'ITEM_NOT_FOUND');
  assert.equal(syncJob(f).attempts,1);
  assert.equal(syncJob(f).processed_generation,0);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,null);
});

async function restorationFixture(t) {
  const f=windowFixture(t);
  const env={...f.realEnv,...f.config,BANKING_DB_V2:f.db,ENABLE_FINANCE_RECORD_STORAGE:'true',
    PRIVATE_FINANCIAL_ONLY:'true',PRIVATE_BANKING_RESTORATION:'true',ENABLE_LIVE_BALANCE:'false',
    ENABLE_PRIVATE_ATTACHMENTS:'false',BANKING_SELF_SERVICE_APPROVAL:'true'};
  delete env.BANKING_DB;
  f.sql.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
  await enableSyntheticPlaid(f);
  f.sql.prepare("UPDATE bank_connections SET sync_cursor='saved',institution_id='verified',last_synced_at=CURRENT_TIMESTAMP WHERE id=?").run(CA);
  f.sql.prepare("INSERT INTO plaid_sync_jobs(connection_id,generation,processed_generation) VALUES (?,6,6)").run(CA);
  f.sql.prepare("INSERT INTO fp_core_record VALUES ('private-banking',?,'budgetField','manualBalanceAt',0,'123')").run(A);
  f.sql.prepare("INSERT INTO fp_finance_record VALUES ('private-banking',?,'override','tx-A',1,'{}')").run(A);
  const tick=()=>financialWorker.scheduled({},env,{waitUntil:p=>p});
  const request=(path,data,bearer=aal2Token,extra={})=>financialWorker.fetch(new Request('https://worker.test'+path,{
    method:data?'POST':'GET',headers:{Origin:env.BANKING_FRONTEND_ORIGIN,Authorization:'Bearer '+bearer,
      'X-FlowPay-Client':'records-3','Content-Type':'application/json',...extra},body:JSON.stringify(data)
  }),env,{waitUntil(){throw Error('Unexpected background work')}});
  const deliver=async event=>request('/plaid-webhook',event,'',await f.sign(event));
  const grant=()=>{
    const id='restore:'+crypto.randomUUID();
    f.sql.prepare("INSERT INTO real_banking_cooldowns SELECT ?, 'allow:'||connection_id||':'||generation||':'||processed_generation,unixepoch()+120 FROM plaid_sync_jobs WHERE connection_id=?").run(id,CA);
    return id;
  };
  const sync=(id,who=aal2Token,connection_id=CA)=>request('/sync-transactions',{connection_id,restore_grant:id},who);
  return {...f,env,tick,request,deliver,grant,sync};
}

test('restoration reconciles in order, never dispatches from cron or receipts, and consumes one owner grant',async t=>{
  const f=await restorationFixture(t);
  const snapshot=()=>['fp_core_record','fp_finance_record'].map(table=>f.sql.prepare('SELECT * FROM '+table).all());
  const before=snapshot();
  assert.equal((await f.deliver(syncEvent)).status,200);
  assert.equal((await f.sync('bad')).status,403);
  f.replay();
  f.box.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON deliveries BEGIN SELECT RAISE(ABORT,'lost'); END");
  await assert.rejects(f.tick());
  assert.equal(syncJob(f).generation,7);
  assert.equal((await f.request('/me')).status,200);
  assert.equal((await f.deliver({...syncEvent,extra:'arrival'})).status,200);
  f.box.exec('DROP TRIGGER interrupt');
  await f.tick();
  assert.equal(syncJob(f).generation,8);
  assert.equal(f.box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NULL').get().n,0);
  assert.equal((await f.deliver({...syncEvent,extra:'direct'})).status,200);
  await f.tick();
  assert.equal(syncJob(f).generation,9);
  assert.equal(syncJob(f).processed_generation,6);
  assert.equal((await f.sync('bad')).status,403);
  const id='restore:'+crypto.randomUUID();
  const grantSql=readFileSync(new URL('../../docs/banking-restoration.md',import.meta.url),'utf8')
    .split('~~~sql')[2].split('~~~')[0];
  const insert=f.sql.prepare(grantSql);
  const parameters={1:id,2:CA,3:A,4:'item-A',5:9,6:6};
  assert.equal(insert.get({...parameters,4:'wrong'}),undefined);
  assert.ok(insert.get(parameters).expires_at>0);
  assert.equal(insert.get(parameters),undefined);
  assert.equal((await (await f.request('/banking-usage')).json()).items[0].restore_grant,id);
  assert.equal((await f.sync(id,tokens[A])).status,401);
  assert.equal((await f.sync(id,aal2Token,CB)).status,404);
  for(const path of ['/link-token','/exchange-token','/reconnect-complete','/live-balance','/consent/withdraw'])
    assert.equal((await f.request(path,{})).status,403);
  const calls=[];
  f.setPlaidResponder(async (body,path)=>{
    calls.push(path);
    if(path==='/accounts/get') return Response.json({accounts:[]});
    assert.equal(body.cursor,'saved');
    assert.equal((await f.sync(id)).status,403);
    return emptySyncPage('advanced');
  });
  assert.equal((await f.sync(id)).status,200);
  assert.equal((await f.sync(id)).status,403);
  assert.deepEqual(calls,['/transactions/sync','/accounts/get']);
  assert.equal(syncJob(f).processed_generation,9);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'advanced');
  assert.deepEqual(snapshot(),before);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM real_banking_cooldowns WHERE action LIKE 'spent:%'").get().n,1);
});

test('controlled failure leaves access and cursor intact, requires fresh review and excludes terminal jobs',async t=>{
  const f=await restorationFixture(t);
  f.replay();
  await f.tick();
  const id=f.grant();
  let calls=0;
  f.setPlaidResponder(()=>{calls++;throw Error('interrupted');});
  f.sql.exec("UPDATE plaid_sync_jobs SET last_error_code='ITEM_NOT_FOUND'");
  assert.equal((await f.sync(id)).status,409);
  f.sql.exec('UPDATE plaid_sync_jobs SET last_error_code=NULL');
  assert.equal((await f.sync(id)).status,503);
  f.sql.exec('UPDATE plaid_sync_jobs SET next_attempt_at=0');
  await f.tick();
  assert.equal((await f.sync(id)).status,403);
  assert.equal(calls,1);
  assert.equal((await f.request('/me')).status,200);
  assert.equal(syncJob(f).processed_generation,6);
  assert.equal(syncJob(f).lease_until,0);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'saved');
});

test('one-page budget stops before additional calls and requires a new grant after backoff',async t=>{
  const f=await restorationFixture(t);
  f.replay();
  await f.tick();
  const calls=[];
  f.setPlaidResponder((_,path)=>{
    calls.push(path);
    return Response.json({added:[],modified:[],removed:[],has_more:true,next_cursor:'partial'});
  });
  const id=f.grant();
  assert.equal((await f.sync(id)).status,409);
  assert.deepEqual(calls,['/transactions/sync']);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'saved');
  f.sql.exec('UPDATE real_banking_cooldowns SET expires_at=0');
  const next=f.grant();
  assert.equal((await f.sync(next)).status,403);
  f.sql.exec('UPDATE plaid_sync_jobs SET next_attempt_at=0');
  assert.equal((await f.sync(id)).status,403);
  f.setPlaidResponder((body,path)=>{
    calls.push(path);
    if(path==='/accounts/get')return Response.json({accounts:[]});
    assert.equal(body.cursor,'saved');
    return emptySyncPage('complete');
  });
  assert.equal((await f.sync(next)).status,200);
  assert.equal(syncJob(f).last_error_code,null);
  assert.equal(syncJob(f).processed_generation,7);
});

test('controlled sync under selective guards reconciles posted, modified and removed transactions',async t=>{
  const f=await restorationFixture(t);
  f.replay();
  await f.tick();
  f.sql.exec(`INSERT INTO bank_transactions(id,account_id,amount,transaction_date,merchant_name,pending)
    VALUES('pending','account-A',4,'2026-12-01','shop',1),('removed','account-A',1,'2026-12-01','shop',0)`);
  const id=f.grant();
  const released=new Set(['plaid_sync_jobs_UPDATE','plaid_sync_jobs_INSERT','plaid_webhook_receipts_INSERT',
    'bank_balance_observations_INSERT','bank_transaction_changes_INSERT','security_audit_log_INSERT',
    'plaid_sync_commit_fence_INSERT','bank_accounts_INSERT','bank_accounts_UPDATE','bank_connections_UPDATE',
    'bank_transactions_INSERT','bank_transactions_UPDATE','bank_transactions_DELETE','real_banking_cooldowns_UPDATE']);
  for(const g of guards) if(!financialRelease.includes(g)&&!released.has(g.name.slice('maintenance_stop_'.length)))
    f.sql.exec(g.install);
  const tx=(transaction_id,extra={})=>({transaction_id,account_id:'account-A',amount:5,
    date:'2026-12-03',name:'shop',iso_currency_code:'USD',...extra});
  f.setPlaidResponder((body,path)=>path==='/accounts/get'
    ?Response.json({accounts:[{account_id:'account-A',type:'depository',name:'Checking',subtype:'checking',
      balances:{current:75,available:73,iso_currency_code:'USD'}}]})
    :Response.json({added:[tx('posted',{pending_transaction_id:'pending'})],modified:[tx('tx-A')],
      removed:[{transaction_id:'pending'},{transaction_id:'removed'}],has_more:false,next_cursor:'checked'}));
  assert.equal((await f.sync(id)).status,200);
  assert.deepEqual(f.sql.prepare("SELECT * FROM bank_transactions WHERE account_id='account-A' ORDER BY id").all()
    .map(x=>[x.id,x.amount,x.pending_transaction_id]),[['posted',5,'pending'],['tx-A',5,null]]);
  assert.equal(f.sql.prepare('SELECT value FROM fp_core_record').get().value,'123');
  assert.equal(f.sql.prepare('SELECT value FROM fp_finance_record').get().value,'{}');
});

test('restoration fails closed for invalid configuration, stale generation, expired or conflicting grants',async t=>{
  const f=await restorationFixture(t);
  f.replay();
  await f.tick();
  f.env.PRIVATE_BANKING_RESTORATION='yes';
  assert.throws(()=>f.request('/me'),/Invalid restoration/);
  f.env.PRIVATE_BANKING_RESTORATION='true';
  const first=f.grant();
  f.sql.exec('UPDATE plaid_sync_jobs SET generation=generation+1');
  assert.equal((await f.sync(first)).status,403);
  const second=f.grant();
  assert.equal((await f.sync(second)).status,403);
  f.sql.exec('UPDATE real_banking_cooldowns SET expires_at=0');
  assert.equal((await f.sync(second)).status,403);
  assert.equal(syncJob(f).attempts,0);
});

async function restrictedNormalFixture(t) {
  const f=await restorationFixture(t);
  f.replay();
  await f.tick();
  Object.assign(f.env,{PRIVATE_BANKING_RESTORATION:'false',PRIVATE_FINANCIAL_ONLY:'false',
    PRIVATE_BANKING_MAINTENANCE:'false',ENABLE_BANK_CONNECTION_MANAGEMENT:'false'});
  return f;
}

test('successor blocks every management path before provider, mutation or background dispatch',async t=>{
  const f=await restrictedNormalFixture(t);
  let provider=0;
  f.setPlaidResponder(()=>{provider++;throw Error('unexpected provider call');});
  const before=f.sql.prepare('SELECT total_changes() n').get().n;
  for(const flag of [undefined,'false','TRUE','1']) {
    f.env.ENABLE_BANK_CONNECTION_MANAGEMENT=flag;
    for(const [method,path] of [
      ['POST','/link-token'],['POST','/exchange-token'],['POST','/reconnect-complete'],
      ['DELETE','/bank-connections/'+CA],['DELETE','/BANK-CONNECTIONS/'+CA],
      ['DELETE','/my-data'],['POST','/consent'],['POST','/consent/withdraw'],
      ['POST','/paid-requests'],['POST','/live-balance'],['GET','/test-plaid'],
      ['POST','/diagnostics/item-webhook'],['POST','/diagnostics/fire-webhook']
    ]) {
      const response=await financialWorker.fetch(new Request('https://worker.test'+path+'?direct=1',{
        method,headers:{Origin:f.env.BANKING_FRONTEND_ORIGIN,Authorization:'Bearer '+aal2Token,
          'X-FlowPay-Client':'records-3','Content-Type':'application/json'},
        body:method==='GET'?undefined:JSON.stringify({connection_id:CA,confirmed:true,enabled:true,
          public_token:'mock',confirmation:'DELETE MY FLOWPAY DATA',consent_type:'bank_connection'})
      }),f.env,{waitUntil(){assert.fail('unexpected dispatch')}});
      assert.equal(response.status,403,path);
      assert.equal((await response.json()).code,'MANAGEMENT_DISABLED');
    }
  }
  assert.equal(f.sql.prepare('SELECT total_changes() n').get().n,before);
  assert.equal(provider,0);
  assert.equal((await f.request('/me')).status,200);
  assert.equal((await f.request('/consent')).status,200);
  const usage=await (await f.request('/banking-usage')).json();
  assert.equal(usage.connection_management,false);
  assert.equal(usage.live_configured,false);
  f.env.ENABLE_BANK_CONNECTION_MANAGEMENT='true';
  assert.equal((await (await f.request('/banking-usage')).json()).connection_management,true);
  assert.equal((await f.request('/live-balance',{confirmed:true,connection_id:CA})).status,403);
  assert.equal(provider,0);
});

test('restricted automatic cron sync preserves the terminal sibling and only calls sync and accounts',async t=>{
  const f=await restrictedNormalFixture(t);
  f.sql.prepare('UPDATE bank_connections SET user_id=? WHERE id=?').run(A,CB);
  f.sql.prepare("INSERT INTO plaid_sync_jobs(connection_id,generation,last_error_code,attempts) VALUES(?,1,'ITEM_NOT_FOUND',30)").run(CB);
  f.sql.prepare('UPDATE plaid_sync_jobs SET generation=7 WHERE connection_id=?').run(CA);
  const calls=[];
  f.setPlaidResponder((body,path)=>{
    calls.push(path);
    if(path==='/accounts/get')return Response.json({accounts:[]});
    assert.equal(body.cursor,'saved');
    return emptySyncPage('normal');
  });
  let task;
  await financialWorker.scheduled({},f.env,{waitUntil(p){task=p;}});
  await task;
  assert.deepEqual(calls,['/transactions/sync','/accounts/get']);
  assert.equal(syncJob(f).processed_generation,7);
  assert.equal(f.sql.prepare('SELECT sync_cursor FROM bank_connections WHERE id=?').get(CA).sync_cursor,'normal');
  assert.equal(f.sql.prepare("SELECT count(*) n FROM plaid_sync_jobs WHERE connection_id=? AND attempts=30 AND last_error_code='ITEM_NOT_FOUND' AND processed_generation=0").get(CB).n,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM real_live_balance_requests').get().n,0);
});

test('restoration overrides a stray management opt-in and retains signed webhook intake',async t=>{
  const f=await restorationFixture(t);
  f.env.ENABLE_BANK_CONNECTION_MANAGEMENT='true';
  assert.equal((await f.request('/link-token',{})).status,403);
  assert.equal((await f.deliver(syncEvent)).status,200);
  f.replay();
  await f.tick();
  assert.equal(syncJob(f).generation,7);
  assert.equal((await f.request('/reconnect-complete',{connection_id:CA})).status,403);
  assert.equal((await (await f.request('/banking-usage')).json()).connection_management,false);
});
