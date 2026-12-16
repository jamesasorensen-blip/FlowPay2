'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {persistableRecords,workspaceDataBytes,workspaceSaveQueue}=require('../scripts/private-banking-model.js');

test('serializes later edits, shares one pending promise and compares persisted snapshots',async()=>{
 let records={budget:'old'}, remote={...records}, revision=2, writes=0;
 let complete;
 const gate=new Promise(resolve=>{complete=resolve;});
 const queue=workspaceSaveQueue({revision,baseline:records,snapshot:()=>records,
  put:async(expected,next)=>{writes++; assert.equal(expected,revision);
   if(writes===1)await gate;
   remote=next; return {revision:++revision};},
  change:()=>{}});
 assert.deepEqual(queue.status(),{pending:false,dirty:false,error:null});
 records={budget:'first'};
 const pending=queue.flush();
 assert.equal(queue.flush(),pending);
 await Promise.resolve();
 records={budget:'updated while saving'};
 assert.equal(queue.status().pending,true);
 complete();
 assert.equal(await pending,true);
 assert.equal(writes,2);
 assert.deepEqual(remote,records);
 assert.deepEqual(queue.status(),{pending:false,dirty:false,error:null});
 await queue.flush();
 assert.equal(writes,2);
});

test('preserves failed changes, retries without duplication and accepts an exact lost acknowledgement',async()=>{
 let attempts=0, persisted={}, revision=0;
 const next={budget:'fictional correction'};
 const queue=workspaceSaveQueue({revision,baseline:{},snapshot:()=>next,
  put:async()=>{attempts++; if(attempts===1)throw Error('offline');
   persisted=next;revision=1;throw Error('lost acknowledgement');},
  read:async()=>({revision,data:{records:persisted}}),change:()=>{}});
 assert.equal(await queue.flush(),false);
 assert.equal(queue.status().dirty,true);
 assert.equal(await queue.flush(),true);
 assert.equal(queue.status().dirty,false);
 assert.equal(attempts,2);
});

test('revision conflict with different remote data keeps local edits without overwriting them',async()=>{
 const next={budget:'local correction'}, remote={budget:'other tab correction'};
 let attempts=0;
 const queue=workspaceSaveQueue({revision:1,baseline:{budget:'original'},snapshot:()=>next,
  put:async()=>{attempts++; throw Object.assign(Error('Revision conflict'),{httpStatus:409});},
  read:async()=>({revision:2,data:{records:remote}}),change:()=>{}});
 assert.equal(await queue.flush(),false);
 assert.equal(attempts,1);
 assert.equal(queue.status().dirty,true);
 assert.equal(queue.status().error.httpStatus,409);
 assert.equal(remote.budget,'other tab correction');
});


test('remote payload retains financial features and excludes recovery internals',()=>{
 const prefix='flowpay_guest_v2:';
 const budget={[prefix+'budget']:'active',[prefix+'credit-debt-v1']:'debt',[prefix+'returns-v1']:'returns'};
 const records={...budget,[prefix+'recovery-snapshots-v1']:'x'.repeat(1400000),
  [prefix+'recovery-journal-v1']:'journal',[prefix+'writer:owner']:'lease',
  [prefix+'autosave-backup']:'backup',[prefix+'previous-budget']:'prior',unrelated:'ignore'};
 assert.deepEqual(persistableRecords(records),budget);
 assert.equal(records[prefix+'recovery-snapshots-v1'].length,1400000);
});


test('oversized saves retain edits and never start a rejected write',async()=>{
 const records={budget:'x'.repeat(512000)};
 let writes=0;
 const queue=workspaceSaveQueue({revision:1,baseline:{},snapshot:()=>records,
  put:async()=>{writes++;return {revision:2};},change:()=>{}});
 assert.ok(workspaceDataBytes(records)>500*1024);
 assert.equal(await queue.flush(),false);
 assert.equal(queue.status().dirty,true);
 assert.equal(queue.status().error.httpStatus,413);
 assert.equal(writes,0);
});
