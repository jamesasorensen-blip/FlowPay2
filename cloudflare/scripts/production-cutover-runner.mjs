import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {remoteTransport,sqliteTransport} from './cutover-db.mjs';
import {corePlan,stageCore,verifyEquivalence,publish} from './cutover-stages.mjs';
import {wranglerD1} from '../local-record-storage/wrangler-d1.mjs';
import {stageMigration,rollbackBeforeWrites,buildRecoverySnapshot} from '../local-record-storage/migration.mjs';
import {readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {financeActive} from '../local-record-storage/finance.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha=value=>createHash('sha256').update(value).digest('hex');
const fingerprint=value=>sha(value).slice(0,12);
const error=(message,status=1)=>Object.assign(new Error(message),{status});
const safeError=message=>{
  if(/^(Invalid|Missing|Backup|Current source|Unexpected|Existing migration|Financial|Smart rule|Audit history|Legacy source|Source|Cutover|Rollback|Recovery|Configuration|Database|Owner|Workspace|Environment|Schema|Encrypted|D1|Simulated|Synthetic)/.test(message||'')){
    return message;
  }
  return 'Runner failed';
};

function args(argv) {
  const values=Object.create(null);
  for(let index=0;index<argv.length;index++){
    const token=argv[index];
    if(!token.startsWith('--'))throw error('Invalid argument');
    const key=token.slice(2);
    if(Object.hasOwn(values,key))throw error('Invalid duplicate option');
    if(['dry-run','execute','local','allow-synthetic','resume','simulate-lost-response','simulate-concurrent-write'].includes(key)){
      values[key]=true;continue;
    }
    const value=argv[++index];
    if(value===undefined||value.startsWith('--'))throw error('Missing argument value');
    values[key]=value;
  }
  return values;
}

function decryptCms(path) {
  const script=`$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $content=Unprotect-CmsMessage -LiteralPath '${path.replaceAll("'","''")}'; [Console]::Out.Write($content)`;
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {encoding:'utf8',maxBuffer:32*1024*1024});
  if(result.status!==0||!result.stdout)throw error('Encrypted backup could not be decrypted');
  return result.stdout;
}

function readBackup(options) {
  let sql;
  if(options['backup-sql']){
    if(!options['allow-synthetic'])throw error('Synthetic backup SQL requires explicit local authorization');
    sql=readFileSync(options['backup-sql'],'utf8');
  }else{
    if(!options.backup)throw error('Encrypted backup is required');
    sql=decryptCms(options.backup);
  }
  const backupSha=sha(sql);
  if(options['backup-sha256']&&backupSha!==options['backup-sha256'].toLowerCase())throw error('Backup checksum mismatch');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(sql);
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
    if(integrity!=='ok')throw error('Backup integrity check failed');
    const rows=db.prepare('SELECT data_json,revision FROM user_data WHERE user_id=?').all(options.owner);
    if(rows.length!==1)throw error('Backup owner row is ambiguous');
    const source=rows[0].data_json,revision=rows[0].revision;
    if(!Number.isSafeInteger(revision)||revision<0)throw error('Backup revision is invalid');
    if(options['source-revision']&&revision!==Number(options['source-revision']))throw error('Backup revision mismatch');
    if(Buffer.byteLength(source)>1900000)throw error('D1 source too large for safe legacy comparison');
    JSON.parse(source);
    return {sql,backupSha,source,revision,sourceDigest:sha(source),integrity};
  }finally{db.close();}
}

function configDatabase(config) {
  const text=readFileSync(config,'utf8');
  const match=/database_name\s*=\s*"([^"]+)"/.exec(text);
  if(!match)throw error('D1 database name is missing from config');
  return match[1];
}

async function schemaCheck(db) {
  const required=['fp_record_workspace','fp_legacy_fence','fp_residual_workspace','fp_core_record',
    'fp_finance_record','fp_finance_event','fp_finance_request','fp_statement_import','fp_statement_import_chunk','fp_legacy_chunk','fp_fence_legacy_insert','fp_fence_legacy_update','fp_fence_legacy_delete'];
  const {results}=await db.prepare(`
    SELECT name FROM sqlite_schema WHERE name IN (?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).bind(...required).all();
  const found=new Set(results.map(row=>row.name));
  if(required.some(name=>!found.has(name)))throw error('Unexpected record-storage schema');
  return required.length;
}

async function currentSource(db,owner) {
  const row=await db.prepare('SELECT data_json,revision FROM user_data WHERE user_id=?').bind(owner).first();
  if(!row)throw error('Owner workspace was not found');
  return {source:row.data_json,revision:row.revision};
}

async function verifyPreflight(db,options,backup) {
  const current=await currentSource(db,options.owner);
  if(current.source!==backup.source)throw error('Current source bytes differ from backup');
  if(current.revision!==backup.revision)throw error('Current source revision differs from backup');
  const schema=await schemaCheck(db);
  const scope=[options.workspace,options.owner];
  if(options.phase!=='recover'){
    const pending=await db.prepare(`SELECT
      (SELECT COUNT(*) FROM fp_finance_request WHERE workspace=? AND owner=?)+
      (SELECT COUNT(*) FROM fp_statement_import WHERE workspace=? AND owner=?)+
      (SELECT COUNT(*) FROM fp_statement_import_chunk WHERE workspace=? AND owner=?) AS total`)
      .bind(...scope,...scope,...scope).first();
    if(pending.total)throw error('Recovery review required for existing requests or imports');
  }
  const workspace=await db.prepare(`
    SELECT source_revision,source_digest,active,fence_required FROM fp_record_workspace WHERE workspace=? AND owner=?
  `).bind(options.workspace,options.owner).first();
  if(workspace&&(workspace.fence_required!==1||workspace.source_revision!==backup.revision||workspace.source_digest!==backup.sourceDigest)){
    throw error('Existing migration source differs');
  }
  return {schema,migrationWorkspace:workspace,sourceDigest:backup.sourceDigest,currentRevision:current.revision};
}

function report(options,phase,status,details={}) {
  const output={status,phase,database:fingerprint(options.confirmDatabase||options.database),
    owner:fingerprint(options.owner),workspace:options.workspace||'private-banking',backupSha256:options.backupHash,
    sourceDigest:options.sourceDigest,...details};
  process.stdout.write(JSON.stringify(output)+'\n');
}

export async function runCutover(argv,fixture){
  const options=args(argv);
  if(fixture&&(!options.local||!options['allow-synthetic']||!options['backup-sql']||options.backup||
    options.database!==fixture.name||!/^fp-sim-[a-f0-9]{16}-(source|restore)$/.test(fixture.name)))
    throw error('Synthetic runner target mismatch');
  if(options.execute&&options['dry-run'])throw error('Invalid execution mode');
  const phase=options.phase||'preflight';
  if(!['preflight','cutover','rollback','recover','verify'].includes(phase))throw error('Invalid phase');
  if(!options.database||!options.owner||!options.config||!options['confirm-database']||!options['confirm-owner']){
    throw error('Database, owner and explicit confirmation are required');
  }
  if(options.environment!== (options.local?'synthetic':'production-banking'))throw error('Environment mismatch');
  if(options.schema!=='0005')throw error('Expected schema version 0005');
  if(!options['backup-sha256']||!options['source-revision'])throw error('Backup checksum and source revision are required');
  if(options['confirm-database']!==options.database||options['confirm-owner']!==options.owner)throw error('Confirmation mismatch');
  if(!UUID.test(options.owner))throw error('Owner identity is invalid');
  if(options.workspace&&options.workspace!=='private-banking')throw error('Workspace is invalid');
  options.workspace=options.workspace||'private-banking';
  if(!existsSync(options.config))throw error('Wrangler config was not found');
  if(configDatabase(options.config)!==options.database)throw error('Config database mismatch');
  if(options.local&&!options['allow-synthetic'])throw error('Synthetic local execution requires explicit authorization');
  if(options['stop-after']&&!options.local)throw error('Interrupted execution simulation requires local synthetic execution');
  if(options.execute&&!options['dry-run']&&phase==='cutover'&&(!options['confirm-database']||!options['confirm-owner']))throw error('Cutover confirmation is incomplete');
  if(!options.local&&['allow-synthetic','backup-sql','sqlite','stop-core','simulate-lost-response','simulate-concurrent-write','recovery-output-json'].some(k=>Object.hasOwn(options,k)))throw error('Synthetic options forbidden in production');
  if(!options.local&&phase==='recover'&&!options.execute)throw error('Recovery requires explicit execution');
  const backup=readBackup(options);
  options.backupHash=backup.backupSha;
  options.sourceDigest=backup.sourceDigest;
  const db=fixture?fixture.db:!options.local?remoteTransport(readFileSync(options.config,'utf8'),options):
    options.sqlite?sqliteTransport(new DatabaseSync(options.sqlite)):
    wranglerD1({database:options.database,config:options.config,local:true,persistTo:options['persist-to'],cwd:process.cwd()});
  const identity={workspace:options.workspace,owner:options.owner};
  const preflight=await verifyPreflight(db,{...options,phase},backup);
  if(['preflight','cutover','verify'].includes(phase)){
    // Run the identical serialized SQL against an isolated database before touching D1.
    const trial=new DatabaseSync(':memory:');
    try{
      trial.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER)');
      trial.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
      trial.prepare('INSERT INTO user_data VALUES (?,?,?)').run(options.owner,backup.source,backup.revision);
      const local=sqliteTransport(trial);
      const plan=corePlan(identity,backup.source);
      await stageMigration(local,identity,backup,{requireFence:true});
      await stageCore(local,identity,backup,plan);
      await verifyEquivalence(local,identity,backup);
      await publish(local,identity,backup);
      Object.assign(preflight,local.metrics,{chunks:plan.chunks.length});
    }finally{trial.close();}
  }
  if(phase==='verify'){
    if(!await financeActive(db,identity))throw error('Cutover is not fenced');
    report(options,phase,'complete',{...preflight,...await verifyEquivalence(db,identity,backup)});
    return;
  }
  if(options['dry-run']||phase==='preflight'){
    report(options,phase,'ready',{...preflight,sourceRevision:backup.revision});
    return;
  }
  if(phase==='cutover'){
    if(!options.execute)throw error('Cutover requires explicit execution');
    const fence=await db.prepare('SELECT workspace FROM fp_legacy_fence WHERE owner=?').bind(identity.owner).first();
    if(fence){
      if(!await financeActive(db,identity))throw error('Cutover requires reviewed recovery');
    }else{
      const result=await stageMigration(db,identity,backup,
        {stopAfter:options['stop-after']?Number(options['stop-after']):Infinity,requireFence:true});
      if(options['simulate-concurrent-write'])await db.prepare('UPDATE user_data SET revision=revision+1 WHERE user_id=?').bind(options.owner).run();
      if(options['simulate-lost-response'])throw error('Simulated lost response after committed migration');
      if(!result.active||!await stageCore(db,identity,backup,corePlan(identity,backup.source),Number(options['stop-core']))){
        report(options,phase,'interrupted');process.exitCode=2;return;
      }
      await verifyEquivalence(db,identity,backup);
      await publish(db,identity,backup);
    }
    if(!await financeActive(db,identity))throw error('Cutover fence unavailable');
    report(options,phase,'complete',{...preflight,...await verifyEquivalence(db,identity,backup),sourceRevision:backup.revision});
    return;
  }
  if(phase==='rollback'){
    if(!options.execute)throw error('Rollback requires explicit execution');
    await rollbackBeforeWrites(db,identity);
    report(options,phase,'complete',{sourceRevision:backup.revision});
    return;
  }
  if(phase==='recover'){
    if(!await financeActive(db,identity))throw error('Recovery requires active fenced records');
    const current=await readCoreWorkspace(db,identity);
    if(!current)throw error('Residual workspace was not found');
    const snapshot=await buildRecoverySnapshot(db,identity,current.data);
    const json=JSON.stringify(snapshot);
    if(options['recovery-output-json']){
      if(!options['allow-synthetic'])throw error('Synthetic recovery output requires explicit authorization');
      await import('node:fs').then(({writeFileSync})=>writeFileSync(options['recovery-output-json'],json));
      report(options,phase,'complete',{recoverySha256:sha(json),recoveryBytes:Buffer.byteLength(json)});
      return;
    }
    if(!options['recovery-output']||!/^[a-f0-9]{40}$/i.test(options['certificate-thumbprint']||''))throw error('Encrypted recovery output requires a certificate');
    if(existsSync(options['recovery-output']))throw error('Recovery output already exists');
    const script=`$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $cert=Get-Item 'Cert:\\CurrentUser\\My\\${options['certificate-thumbprint']}'; $content=[Console]::In.ReadToEnd(); Protect-CmsMessage -To $cert -Content $content -OutFile '${options['recovery-output'].replaceAll("'","''")}'`;
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {input:json,encoding:'utf8',maxBuffer:32*1024*1024});
    if(result.status!==0)throw error('Recovery output could not be encrypted');
    report(options,phase,'complete',{recoverySha256:sha(json),recoveryBytes:Buffer.byteLength(json)});
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{await runCutover(process.argv.slice(2));}
catch(failure){process.stdout.write(JSON.stringify({status:'error',error:safeError(failure.message),
  ...(process.env.FLOWPAY_RUNNER_DEBUG==='true'&&process.argv.includes('--local')?{stack:failure.stack}:{})})+'\n');process.exitCode=failure.status||1;}
