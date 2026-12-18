import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import model from '../../scripts/private-banking-model.js';
import {wranglerD1} from '../local-record-storage/wrangler-d1.mjs';
import {stageMigration,freezeLegacy,rollbackBeforeWrites,buildRecoverySnapshot,recoverSource} from '../local-record-storage/migration.mjs';
import {readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {readFinancePage,readHistory,financeActive,digest} from '../local-record-storage/finance.mjs';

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
  const values={};
  for(let index=0;index<argv.length;index++){
    const token=argv[index];
    if(!token.startsWith('--'))throw error('Invalid argument');
    const key=token.slice(2);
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
  const script=`$content=Unprotect-CmsMessage -LiteralPath '${path.replaceAll("'","''")}'; [Console]::Out.Write($content)`;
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

function schemaCheck(db) {
  const required=['fp_record_workspace','fp_legacy_fence','fp_residual_workspace','fp_core_record',
    'fp_finance_record','fp_finance_event','fp_finance_request','fp_statement_import'];
  const {results}=db.prepare(`
    SELECT name FROM sqlite_schema WHERE name IN (?,?,?,?,?,?,?,?)
  `).bind(...required).all();
  const found=new Set(results.map(row=>row.name));
  if(required.some(name=>!found.has(name)))throw error('Unexpected record-storage schema');
  return required.length;
}

function currentSource(db,owner) {
  const row=db.prepare('SELECT data_json,revision FROM user_data WHERE user_id=?').bind(owner).first();
  if(!row)throw error('Owner workspace was not found');
  return {source:row.data_json,revision:row.revision};
}

function verifyPreflight(db,options,backup) {
  const current=currentSource(db,options.owner);
  if(current.source!==backup.source)throw error('Current source bytes differ from backup');
  if(current.revision!==backup.revision)throw error('Current source revision differs from backup');
  const schema=schemaCheck(db);
  const workspace=db.prepare(`
    SELECT source_revision,source_digest,active FROM fp_record_workspace WHERE workspace=? AND owner=?
  `).bind(options.workspace,options.owner).first();
  if(workspace&&(workspace.source_revision!==backup.revision||workspace.source_digest!==backup.sourceDigest)){
    throw error('Existing migration source differs');
  }
  return {schema,migrationWorkspace:workspace,sourceDigest:backup.sourceDigest,currentRevision:current.revision};
}

function sourceWithoutFinance(source) {
  const parsed=JSON.parse(source);
  const records={...parsed.records};
  const budget=JSON.parse(records[model.budgetKey]??'{}');
  delete budget.finance;
  records[model.budgetKey]=JSON.stringify(budget);
  return {records};
}

async function verifyEquivalence(db,identity,backup) {
  const current=await readCoreWorkspace(db,identity);
  if(!current)throw error('Residual workspace was not created');
  const expected=sourceWithoutFinance(backup.source);
  if(!model.sameCoreWorkspace(expected.records,current.data.records))throw error('Financial workspace equivalence failed');
  const original=JSON.parse(backup.source).records[model.budgetKey]??'{}';
  const finance=JSON.parse(original).finance??{};
  const overrides=await readFinancePage(db,identity,'override');
  const rules=await readFinancePage(db,identity,'rule');
  const actualEntries=new Map(overrides.rows.map(row=>[row.id,row.value]));
  const expectedEntries=new Map(finance.entries??[]);
  if(actualEntries.size!==expectedEntries.size||[...expectedEntries].some(([id,value])=>JSON.stringify(actualEntries.get(id))!==JSON.stringify(value))){
    throw error('Financial override equivalence failed');
  }
  const actualRules=new Map(rules.rows.map(row=>[row.id,row.value]));
  const expectedRules=new Map((finance.rules??[]).map(row=>[row.id,row]));
  if(actualRules.size!==expectedRules.size||[...expectedRules].some(([id,value])=>JSON.stringify(actualRules.get(id))!==JSON.stringify(value))){
    throw error('Smart rule equivalence failed');
  }
  const history=await readHistory(db,identity);
  if(history.events.length!==((finance.history??[]).length))throw error('Audit history count changed');
  return {recordCount:Object.keys(current.data.records).length,overrideCount:actualEntries.size,ruleCount:actualRules.size,
    historyCount:history.events.length,revision:current.revision};
}

function report(options,phase,status,details={}) {
  const output={status,phase,database:fingerprint(options.confirmDatabase||options.database),
    owner:fingerprint(options.owner),workspace:options.workspace||'private-banking',backupSha256:options.backupHash,
    sourceDigest:options.sourceDigest,...details};
  process.stdout.write(JSON.stringify(output)+'\n');
}

async function main() {
  const options=args(process.argv.slice(2));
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
  const backup=readBackup(options);
  options.backupHash=backup.backupSha;
  options.sourceDigest=backup.sourceDigest;
  const db=wranglerD1({database:options.database,config:options.config,local:Boolean(options.local),
    persistTo:options['persist-to'],cwd:process.cwd()});
  const identity={workspace:options.workspace,owner:options.owner};
  const preflight=verifyPreflight(db,options,backup);
  if(options['dry-run']||phase==='preflight'||phase==='verify'){
    report(options,phase,'ready',{...preflight,sourceRevision:backup.revision});
    return;
  }
  if(phase==='cutover'){
    if(!options.execute)throw error('Cutover requires explicit execution');
    const result=await stageMigration(db,identity,{source:backup.source,revision:backup.revision},
      {stopAfter:options['stop-after']?Number(options['stop-after']):Infinity,requireFence:true});
    if(options['simulate-concurrent-write']){
      if(!options.local)throw error('Concurrent-write simulation requires local synthetic execution');
      db.prepare('UPDATE user_data SET revision=revision+1 WHERE user_id=?').bind(options.owner).run();
    }
    if(options['simulate-lost-response']){
      if(!options.local)throw error('Lost-response simulation requires local synthetic execution');
      throw error('Simulated lost response after committed migration');
    }
    if(!result.active){report(options,phase,'interrupted',{records:result.records,events:result.events});process.exitCode=2;return;}
    const recovered=await recoverSource(db,identity);
    if(recovered.source!==backup.source||recovered.revision!==backup.revision)throw error('Migration source verification failed');
    await freezeLegacy(db,identity,backup.revision);
    if(!await financeActive(db,identity))throw error('Finance storage did not activate');
    const equivalence=await verifyEquivalence(db,identity,backup);
    report(options,phase,'complete',{...preflight,...equivalence,sourceRevision:backup.revision});
    return;
  }
  if(phase==='rollback'){
    if(!options.execute)throw error('Rollback requires explicit execution');
    await rollbackBeforeWrites(db,identity);
    report(options,phase,'complete',{sourceRevision:backup.revision});
    return;
  }
  if(phase==='recover'){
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
    if(!options['recovery-output']||!options['certificate-thumbprint'])throw error('Encrypted recovery output requires a certificate');
    const script=`$cert=Get-Item 'Cert:\\CurrentUser\\My\\${options['certificate-thumbprint']}'; $content=[Console]::In.ReadToEnd(); Protect-CmsMessage -To $cert -Content $content -OutFile '${options['recovery-output'].replaceAll("'","''")}'`;
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {input:json,encoding:'utf8',maxBuffer:32*1024*1024});
    if(result.status!==0)throw error('Recovery output could not be encrypted');
    report(options,phase,'complete',{recoverySha256:sha(json),recoveryBytes:Buffer.byteLength(json)});
  }
}

try{await main();}
catch(failure){process.stdout.write(JSON.stringify({status:'error',error:safeError(failure.message),
  ...(process.env.FLOWPAY_RUNNER_DEBUG==='true'?{stack:failure.stack}:{})})+'\n');process.exitCode=failure.status||1;}
