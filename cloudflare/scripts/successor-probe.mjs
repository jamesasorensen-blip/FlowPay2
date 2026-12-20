// Synthetic harness only. Bundled with a pinned predecessor from Git.
import {recordWebhookReceipt,processSyncJobs} from 'predecessor';
import {maintenanceTick,retain} from '../banking-maintenance.mjs';
import {applyVerifiedReceipt} from '../staging-worker.mjs';
import {writeCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import successor from '../successor-banking-worker.mjs';
const owner='11111111-1111-4111-8111-000000000001';
const event={item_id:'item',webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE'};
const connection={id:'c'};
async function blocked(fn){
  try{await fn()}catch(e){if(String(e).includes('banking maintenance'))return 'blocked';throw e}
  throw Error('unexpected acceptance');
}
export default {
 async fetch(req,env){
  if(req.method!=='POST'||!env.KEY||req.headers.get('Authorization')!=='Bearer '+env.KEY)return new Response(null,{status:404});
  const op=new URL(req.url).pathname.slice(1),DB=env.BANKING_DB_V2||env.BANKING_DB;
  if(!DB||!!env.BANKING_DB_V2===!!env.BANKING_DB)return new Response(null,{status:403});
  const e={DB,STAGING_TEST_USER_ID:owner,PLAID_ENV:'sandbox',MAINTENANCE_WEBHOOK_DB:env.MAINTENANCE_WEBHOOK_DB,PRIVATE_BANKING_MAINTENANCE:'true'};
  const send=n=>retain(e,connection,event,n.repeat(64));
  const ok=x=>Response.json(x);
  try{
   if(op==='tick'){await maintenanceTick(e);return ok('tick')}
   if(op==='early'){await send('a');return ok('early')}
   if(env.BANKING_DB){
    if(op==='oldtick')return ok(await blocked(()=>maintenanceTick(e)));
    if(op==='late')return ok(await blocked(()=>send('f')));
    if(op==='delay'){
      const prepared=DB.prepare("UPDATE bank_connections SET sync_cursor='bad' WHERE id='c'");
      const signal=e.MAINTENANCE_WEBHOOK_DB;
      await signal.prepare('UPDATE synthetic_signal SET phase=1 WHERE phase=0').run();
      for(let i=0;i<50;i++){
        if((await signal.prepare('SELECT phase FROM synthetic_signal').first()).phase===2)
          return ok(await blocked(()=>prepared.run()));
        await new Promise(resolve=>setTimeout(resolve,400));
      }
      throw Error('no release signal');
    }
    if(op==='old')return ok(await Promise.all([
     blocked(()=>processSyncJobs(e)),blocked(()=>recordWebhookReceipt(e,event,'old')),
     blocked(()=>DB.prepare("UPDATE user_data SET revision=200").run())
    ]));
   }else{
    if(op==='hold')return ok((await successor.fetch(new Request('https://fixture.invalid/user-data'),
      {...env,ENABLE_FINANCE_RECORD_STORAGE:'true',PRIVATE_BANKING_MAINTENANCE:'true'},{})).status);
    if(op==='write'){
      await writeCoreWorkspace(DB,{workspace:'private-banking',owner},
        {revision:163,data:null,changes:[],budgetChanges:[['balance',322.45]]});
      return ok('written');
    }
    if(op==='lost'){await applyVerifiedReceipt(e,connection,event,'a'.repeat(64),true);return ok('interrupted')}
    if(['b','c','f'].includes(op)){await send(op);return ok(op)}
   }
   return new Response(null,{status:404});
  }catch(err){return ok({failed:op,guard:String(err).includes('maintenance'),code:err.status})}
 }
};
