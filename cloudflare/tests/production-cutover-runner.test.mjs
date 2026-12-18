import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root=process.cwd();
const runner=join(root,'cloudflare/scripts/production-cutover-runner.mjs');
const owner='11111111-1111-4111-8111-111111111111';
const database='cutover-test';
const npx=process.platform==='win32'?'cmd.exe':'npx';
const sha=value=>createHash('sha256').update(value).digest('hex');
const literal=value=>`'${value.replaceAll("'","''")}'`;

function executeLocal(config,persist,command,file) {
  const npxArgs=['wrangler','d1','execute','BANKING_DB','--config',config,'--local',
    '--persist-to',persist,'--json','--yes',...(file?['--file',file]:['--command',command])];
  const result=spawnSync(npx,process.platform==='win32'?['/d','/s','/c','npx.cmd',...npxArgs]:npxArgs,
    {cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
  assert.equal(result.status,0,String(result.stderr||result.stdout||''));
  return result.stdout;
}

function createFixture() {
  const directory=mkdtempSync(join(tmpdir(),'flowpay-cutover-runner-'));
  const config=join(directory,'wrangler.toml'),worker=join(directory,'worker.mjs'),persist=join(directory,'state');
  mkdirSync(persist);
  writeFileSync(config,`name="cutover-test"\nmain="worker.mjs"\ncompatibility_date="2026-11-08"\n[[d1_databases]]\nbinding="BANKING_DB"\ndatabase_name="${database}"\ndatabase_id="00000000-0000-4000-8000-000000000000"\n`);
  writeFileSync(worker,'export default {fetch(){return new Response("test");}}');
  for(const file of ['production-banking-schema.sql','migrations/0001_webhook_receipts.sql',
    'migrations/0002_webhook_sync_jobs.sql','migrations/0003_sync_reconnect_state.sql',
    'migrations/0004_private_banking_access.sql','migrations/0005_private_record_storage.sql']){
    executeLocal(config,persist,undefined,join(root,'cloudflare',file));
  }
  const source=JSON.stringify({records:{
    'flowpay_guest_v2:budget':JSON.stringify({balance:841,bills:[{id:'fixture',amount:10}],
      finance:{entries:[['bank:fictional',{type:'loan'}]],rules:[{id:'rule',type:'expense',incoming:false,party:'Synthetic'}],
        history:[{id:'legacy-event',op:'change',time:'2026-12-16T14:00:00Z'}]}})
  }});
  const insert=`INSERT INTO users(id) VALUES (${literal(owner)}); INSERT INTO user_data(user_id,data_json,revision) VALUES (${literal(owner)},${literal(source)},3);`;
  executeLocal(config,persist,insert);
  const backup=join(directory,'backup.sql');
  writeFileSync(backup,`CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT);\nINSERT INTO user_data(user_id,data_json,revision) VALUES (${literal(owner)},${literal(source)},3);\n`);
  return {directory,config,persist,backup,source,backupSha:sha(readFileSync(backup,'utf8'))};
}

function run(setup,extra=[]) {
  const result=spawnSync(process.execPath,[runner,'--config',setup.config,'--database',database,
    '--confirm-database',database,'--owner',owner,'--confirm-owner',owner,'--workspace','private-banking',
    '--environment','synthetic','--schema','0005',
    '--backup-sql',setup.backup,'--backup-sha256',setup.backupSha,'--source-revision','3',
    '--local','--allow-synthetic','--persist-to',setup.persist,...extra],
    {cwd:root,encoding:'utf8',maxBuffer:32*1024*1024});
  const line=result.stdout.trim().split(/\r?\n/).at(-1);
  let report;
  try{report=JSON.parse(line);}catch{throw Error(result.stderr||result.stdout||'Runner returned no report');}
  return {result,report};
}

test('production cutover runner preflight rejects unsafe conditions',()=>{
  const setup=createFixture();
  try{
    const preflight=run(setup,['--phase','preflight','--dry-run']);
    assert.equal(preflight.report.status,'ready',preflight.report.error);
    const wrongDb=run(setup,['--phase','preflight','--dry-run','--confirm-database','wrong']);
    assert.equal(wrongDb.report.status,'error',JSON.stringify(wrongDb.report));
    const wrongOwner=run(setup,['--phase','preflight','--dry-run','--confirm-owner','22222222-2222-4222-8222-222222222222']);
    assert.equal(wrongOwner.report.status,'error',JSON.stringify(wrongOwner.report));
    const wrongEnvironment=run(setup,['--phase','preflight','--dry-run','--environment','production-banking']);
    assert.equal(wrongEnvironment.report.status,'error',JSON.stringify(wrongEnvironment.report));
    const changed=join(setup.directory,'changed.sql');
    writeFileSync(changed,readFileSync(setup.backup,'utf8').replace('\\\"balance\\\":841','\\\"balance\\\":842'));
    const changedRun=spawnSync(process.execPath,[runner,'--config',setup.config,'--database',database,
      '--confirm-database',database,'--owner',owner,'--confirm-owner',owner,'--workspace','private-banking',
      '--environment','synthetic','--schema','0005',
      '--backup-sql',changed,'--backup-sha256',sha(readFileSync(changed,'utf8')),'--source-revision','3',
      '--local','--allow-synthetic','--persist-to',setup.persist,'--phase','preflight','--dry-run'],
      {cwd:root,encoding:'utf8'});
    const changedReport=JSON.parse(changedRun.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(changedReport.status,'error');
    const schemaFixture=createFixture();
    try{
      executeLocal(schemaFixture.config,schemaFixture.persist,'DROP TABLE fp_record_workspace');
      const schema=run(schemaFixture,['--phase','preflight','--dry-run']);
      assert.equal(schema.report.status,'error',JSON.stringify(schema.report));
    }finally{rmSync(schemaFixture.directory,{recursive:true,force:true});}
  }finally{rmSync(setup.directory,{recursive:true,force:true});}
});

test('production cutover runner resumes, retries, rolls back and recovers',()=>{
  const setup=createFixture();
  try{
    const interrupted=run(setup,['--phase','cutover','--execute','--stop-after','0']);
    assert.equal(interrupted.report.status,'interrupted',JSON.stringify(interrupted.report));
    const lost=run(setup,['--phase','cutover','--execute','--simulate-lost-response']);
    assert.equal(lost.result.status,1);
    assert.match(lost.report.error,/lost response/i);
    const complete=run(setup,['--phase','cutover','--execute']);
    assert.equal(complete.result.status,0);
    assert.equal(complete.report.status,'complete');
    const retry=run(setup,['--phase','cutover','--execute']);
    assert.equal(retry.result.status,0);
    assert.equal(retry.report.status,'complete');
    const recovery=join(setup.directory,'recovery.json');
    const recovered=run(setup,['--phase','recover','--recovery-output-json',recovery]);
    assert.equal(recovered.result.status,0);
    assert.equal(JSON.parse(readFileSync(recovery,'utf8')).legacyRevision,3);
    const rolled=run(setup,['--phase','rollback','--execute']);
    assert.equal(rolled.result.status,0);
    assert.equal(rolled.report.status,'complete');
  }finally{rmSync(setup.directory,{recursive:true,force:true});}
});

test('production cutover runner rejects concurrent source changes and legacy fence failures',()=>{
  const setup=createFixture();
  try{
    const concurrent=run(setup,['--phase','cutover','--execute','--simulate-concurrent-write']);
    assert.equal(concurrent.result.status,1);
    assert.match(concurrent.report.error,/source changed|revision/i);
    const fenceFixture=createFixture();
    try{
      executeLocal(fenceFixture.config,fenceFixture.persist,
        `CREATE TRIGGER fail_fence BEFORE INSERT ON fp_legacy_fence BEGIN SELECT RAISE(ABORT,'synthetic fence failure'); END;`);
      const fence=run(fenceFixture,['--phase','cutover','--execute']);
      assert.equal(fence.report.status,'error',JSON.stringify(fence.report));
    }finally{rmSync(fenceFixture.directory,{recursive:true,force:true});}
  }finally{rmSync(setup.directory,{recursive:true,force:true});}
});
