import {performance} from 'node:perf_hooks';
import {localD1,memoryBucket} from './fixtures.mjs';
import {applyCorrection,readRecord,readHistory} from './finance.mjs';
import {stageMigration,recoverSource} from './migration.mjs';
import {attachmentStorage} from './attachments.mjs';

const at='2026-12-16T14:00:00Z';
const identity={workspace:'benchmark',owner:'synthetic-owner'};
const rows=(n,build)=>Array.from({length:n},(_,i)=>build(i));
const round=ms=>Number(ms.toFixed(2));

for(const [years,count] of [[1,1000],[3,5000],[5,10000],[10,25000]]){
  const {db,sql,metrics}=localD1();
  const entries=rows(count,i=>['synthetic:'+i,{type:i%2?'loan':'reimbursement'}]);
  const history=entries.map(([id,value],i)=>({v:1,id:'history-'+i,op:'change',time:at,delta:{entries:[[id,null,[i,[id,value]]]]}}));
  const budget={balance:1750,
    statementTransactions:rows(years*1200,i=>({id:'csv-'+i,date:'2026-12-01',description:'Fictional purchase',signedCents:-3050})),
    bills:rows(years*12,i=>({id:'bill-'+i,amount:45,frequency:'monthly'})),
    paychecks:rows(years*26,i=>({id:'pay-'+i,amount:1250})),
    goals:rows(years*5,i=>({id:'goal-'+i,target:2500})),
    upkeep:rows(years*10,i=>({id:'asset-'+i,receipt:'synthetic receipt-'+i})),
    linkedBankIds:rows(4,i=>'synthetic-bank-'+i),
    finance:{entries,rules:[],history}};
  const debt={accounts:rows(years*4,i=>({id:'debt-'+i,balance:850,type:'Installment'}))};
  const source=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify(budget),'flowpay_guest_v2:credit-debt-v1':JSON.stringify(debt)}});
  const start=performance.now();
  await stageMigration(db,identity,{source,revision:12});
  const migration=round(performance.now()-start), migrationCalls={...metrics};
  const startRead=performance.now();
  const prior=await readRecord(db,identity,'override','synthetic:1');
  const first=round(performance.now()-startRead);
  const request={id:'new-correction',changes:[{kind:'override',id:'synthetic:1',revision:prior.revision,value:{type:'taxRefund'}}],
    event:{v:1,id:'new-correction',op:'change',time:at}};
  const startSave=performance.now();
  await applyCorrection(db,identity,request);
  const save=round(performance.now()-startSave);
  const startHistory=performance.now();
  const page=await readHistory(db,identity);
  const historyMs=round(performance.now()-startHistory);
  const startUndo=performance.now();
  await applyCorrection(db,identity,{...request,id:'undo-correction',event:{...request.event,id:'undo-correction',op:'undo'},
    changes:[{...request.changes[0],revision:prior.revision+1,value:page.events[0].effects[0].before}]});
  const undo=round(performance.now()-startUndo);
  if((await readRecord(db,identity,'override','synthetic:1')).value.type!==prior.value.type)throw Error('Undo mismatch');
  if((await recoverSource(db,identity)).source!==source)throw Error('Backup mismatch');
  const storage=sql.prepare('PRAGMA page_count').get().page_count*sql.prepare('PRAGMA page_size').get().page_size;
  const attachments=attachmentStorage(memoryBucket());
  const media=years*20, photo=new Uint8Array(64000);
  photo.set([255,216,255,224]);photo.set([255,217],photo.length-2);
  for(let i=0;i<media;i++)await attachments.upload(identity,{id:crypto.randomUUID(),purpose:i%2?'receipt':'upkeep-photo',bytes:photo,type:'image/jpeg'});
  console.log(JSON.stringify({years,corrections:count,legacyBytes:Buffer.byteLength(source),dbBytes:storage,mediaBytes:media*photo.length,
    saveBytes:Buffer.byteLength(JSON.stringify(request)),migrationMs:migration,firstRecordMs:first,
    saveMs:save,history50Ms:historyMs,undoMs:undo,migrationCalls,calls:metrics}));
  sql.close();
}
