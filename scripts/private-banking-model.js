'use strict';
(function (root) {
  const cents = value => Math.round(Number(value) * 100);
  const normalize = value => String(value ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const signature = tx => JSON.stringify([tx.account_id, tx.amount, tx.currency, tx.transaction_date,
    tx.merchant_name, tx.description, !!tx.pending]);
  const manualSignature = row => JSON.stringify([row.bankAccountId, row.amount, row.type, row.date, row.name]);
  const direction = tx => tx.type === 'expense' ? 1 : tx.type === 'income' && !tx.taxOnly && !tx.isTransfer ? -1 : 0;
  const daysBetween = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
  const usd = tx => tx.currency === 'USD';
  const matches = (manual, bank) => manual.bankAccountId === bank.account_id &&
    direction(manual) * cents(manual.amount) === cents(bank.amount) &&
    daysBetween(manual.date, bank.transaction_date) <= 3 &&
    !!normalize(manual.name) &&
    [bank.merchant_name, bank.description].some(name => normalize(name) === normalize(manual.name));
  function latest(history = []) {
    return new Map(history.map(entry => [entry.bankId, entry]));
  }
  function validDecision(entry, bank, budget) {
    if (!entry || !bank || bank.pending || !usd(bank) ||
        entry.signature !== signature(bank) || bank.account_id !== budget.bankAccountId) return false;
    if (entry.kind === 'manual') {
      return budget.manualTransactions?.some(row => String(row.id) === entry.target &&
        row.bankAccountId === bank.account_id && direction(row) * cents(row.amount) === cents(bank.amount) &&
        (!entry.manualSignature || entry.manualSignature === manualSignature(row)));
    }
    if (entry.kind === 'paycheck') {
      return bank.amount < 0 && budget.paychecks?.some(row => String(row.id) === entry.target && !row.taxOnly);
    }
    if (entry.kind === 'bill') {
      return bank.amount > 0 && budget.bills?.some(row => String(row.id) === entry.target.split('|')[0]);
    }
    return entry.kind === 'separate';
  }
  function automaticMatches(budget, banks) {
    const decisions = latest(budget.bankDecisions);
    const posted = banks.filter(bank => !bank.pending && usd(bank) && bank.account_id === budget.bankAccountId);
    const manual = budget.manualTransactions || [];
    const results = [];
    for (const bank of posted) {
      const prior = decisions.get(bank.id);
      if (prior && !prior.automatic) continue;
      const found = manual.filter(row => matches(row, bank));
      const unique = found.length === 1 && posted.filter(other => matches(found[0], other)).length === 1;
      if (prior) {
        if (!unique || !validDecision(prior, bank, budget)) results.push({bankId:bank.id,kind:'review'});
      } else if (unique && ![...decisions.values()].some(entry => entry.kind === 'manual' &&
          entry.target === String(found[0].id))) {
        results.push({bankId: bank.id, signature: signature(bank), kind:'manual', target:String(found[0].id),
          manualSignature:manualSignature(found[0]), automatic: true});
      }
    }
    return results;
  }
  function cashEstimate(budget, banks) {
    const anchor = budget.bankAnchor;
    const manual = cents(budget.balance);
    let available = anchor ? cents(anchor.amount) + manual - cents(anchor.manualBalance) : manual;
    const asOf = anchor?.at || budget.manualBalanceAt;
    for (const [id, entry] of latest(budget.bankDecisions)) {
      const tx = banks.get(id);
      if (!validDecision(entry, tx, budget) || entry.cash !== 'apply' || (asOf && entry.at <= asOf)) continue;
      if (entry.kind === 'manual') continue;
      if (entry.kind === 'paycheck' && budget.paychecks.some(p => String(p.id) === entry.target && p.status === 'received')) continue;
      available -= cents(tx.amount);
    }
    return available / 100;
  }
  function availableBalanceAccount(budget, accounts) {
    if (budget.bankBalanceMode === 'manual') return null;
    const eligible = accounts.filter(account => account.type === 'depository' && account.currency === 'USD');
    const account = budget.bankAccountId
      ? eligible.find(account => account.id === budget.bankAccountId)
      : eligible.length === 1 ? eligible[0] : null;
    return Number.isFinite(account?.available_balance) ? account : null;
  }
  function availableFunds(budget, banks, accounts) {
    const account = availableBalanceAccount(budget, accounts);
    // The bank may already include card holds and recent postings in this snapshot.
    return account ? account.available_balance : cashEstimate(budget, banks);
  }
  function isInternalRecoveryKey(key) {
    if (typeof key !== 'string' || !key.startsWith('flowpay_guest_v2:')) return true;
    const name = key.slice('flowpay_guest_v2:'.length);
    return name === 'autosave-backup' ||
      name === 'previous-budget' ||
      name === 'recovery-journal-v1' ||
      name === 'recovery-snapshots-v1' ||
      name.startsWith('writer:') ||
      /^(?:journal|writer-lock|snapshots)$/.test(name);
  }
  function persistableRecords(snapshot) {
    return Object.fromEntries(Object.entries(snapshot || {}).filter(([key]) => !isInternalRecoveryKey(key)));
  }
  const workspaceDataBytes = records => new TextEncoder().encode(JSON.stringify({records})).byteLength;
  const sameWorkspace = (a,b) => Object.keys(a).length===Object.keys(b).length &&
    Object.keys(a).every(key=>Object.hasOwn(b,key)&&a[key]===b[key]);
  const budgetKey='flowpay_guest_v2:budget';
  const debtKey='flowpay_guest_v2:credit-debt-v1';
  const coreCollections=['manualTransactions','statementTransactions','bills','paychecks'];
  const returnsKey='flowpay_guest_v2:returns-v1';
  const taxKey='flowpay_guest_v2:tax-estimated-payments-2026';
  const planningFields=['goals','assets','tasks','services','quotes','reserves','scenarios'];
  const planningKind=field=>'planning:'+field;
  const coreKinds=[...coreCollections,'debtAccounts','debtEvents','returnPurchases','taxQuarter',...planningFields.map(planningKind)];
  function debtEventId(accountId,eventId){return JSON.stringify([String(accountId),String(eventId)]);}
  function validCoreChangeId(change){
    if(change.kind==='taxQuarter')return /^[0-3]$/.test(change.id)&&change.position===Number(change.id);
    if(change.kind==='debtEvents'){
      const {accountId,event}=change.value;
      return typeof accountId==='string'&&event?.id!=null&&debtEventId(accountId,event.id)===change.id;
    }
    return String(change.value.id)===change.id&&(change.kind!=='debtAccounts'||!Object.hasOwn(change.value,'events'));
  }
  function hasCoreFields(records){
    const budget=JSON.parse(records[budgetKey]??'{}');
    const debt=JSON.parse(records[debtKey]??'{}');
    const returns=JSON.parse(records[returnsKey]??'{}');
    return coreCollections.some(kind=>Object.hasOwn(budget,kind))||Object.hasOwn(debt,'accounts')||
      Object.hasOwn(returns,'purchases')||Object.hasOwn(records,taxKey)||
      Boolean(budget.moneyPlanning&&planningFields.some(field=>Object.hasOwn(budget.moneyPlanning,field)));
  }
  function splitCoreWorkspace(records){
    const remaining={...records},rows=[];
    const ids=new Set();
    function take(kind,collection,parent){
      if(!Array.isArray(collection))throw Error('Invalid collection');
      collection.forEach((record,position)=>{
        const recordId=record?.id;
        const id=parent===undefined?String(recordId):debtEventId(parent,recordId);
        const key=JSON.stringify([kind,id]);
        if(!['number','string'].includes(typeof recordId)||!String(recordId)||id.length>320||ids.has(key)){
          throw Error('Invalid or duplicate record ID');
        }
        ids.add(key);
        let value=record;
        if(kind==='debtAccounts'){
          take('debtEvents',record.events??[],id);
          value={...record};
          delete value.events;
        }else if(parent!==undefined)value={accountId:parent,event:record};
        rows.push({kind,id,position,value});
      });
    }
    function splitRecord(key,fields){
      const document=JSON.parse(remaining[key]??'{}');
      if(!document||typeof document!=='object'||Array.isArray(document))throw Error('Invalid workspace record');
      if(key===budgetKey&&document.moneyPlanning){
        const planning={...document.moneyPlanning};
        for(const field of planningFields){
          if(Object.hasOwn(planning,field))take(planningKind(field),planning[field]);
          delete planning[field];
        }
        document.moneyPlanning=planning;
      }
      for(const [field,kind] of fields){
        if(Object.hasOwn(document,field))take(kind,document[field]);
        delete document[field];
      }
      if(key===budgetKey||Object.hasOwn(remaining,key))remaining[key]=JSON.stringify(document);
    }
    splitRecord(budgetKey,coreCollections.map(kind=>[kind,kind]));
    splitRecord(debtKey,[['accounts','debtAccounts']]);
    splitRecord(returnsKey,[['purchases','returnPurchases']]);
    if(Object.hasOwn(remaining,taxKey)){
      const quarters=JSON.parse(remaining[taxKey]);
      if(!Array.isArray(quarters)||quarters.length!==4||quarters.some(value=>!value||typeof value!=='object'||Array.isArray(value))){
        throw Error('Invalid quarterly payment records');
      }
      quarters.forEach((value,position)=>rows.push({kind:'taxQuarter',id:String(position),position,value}));
      delete remaining[taxKey];
    }
    return {records:remaining,rows};
  }
  function restoreCoreWorkspace(records,rows){
    const budget=JSON.parse(records[budgetKey]??'{}');
    const debt=JSON.parse(records[debtKey]??'{}');
    const accounts=[],events=new Map(),purchases=[],quarters=[];
    const planning=budget.moneyPlanning;
    if(planning)for(const field of planningFields)planning[field]=[];
    for(const kind of coreCollections)budget[kind]=[];
    for(const {kind,value} of rows){
      if(kind==='debtEvents'){
        const list=events.get(value.accountId)??[];
        list.push(value.event);
        events.set(value.accountId,list);
      }else if(kind==='debtAccounts')accounts.push(value);
      else if(kind==='returnPurchases')purchases.push(value);
      else if(kind==='taxQuarter')quarters.push(value);
      else if(kind.startsWith('planning:')){
        const field=kind.slice('planning:'.length);
        if(!planning)throw Error('Missing Money Map workspace');
        planning[field].push(value);
      }else budget[kind].push(value);
    }
    const result={...records,[budgetKey]:JSON.stringify(budget)};
    if(records[debtKey]!==undefined||accounts.length){
      debt.accounts=accounts.map(account=>({...account,events:events.get(String(account.id))??[]}));
      result[debtKey]=JSON.stringify(debt);
    }
    if(records[returnsKey]!==undefined||purchases.length){
      const returns=JSON.parse(records[returnsKey]??'{"warningDays":14}');
      returns.purchases=purchases;
      result[returnsKey]=JSON.stringify(returns);
    }
    if(quarters.length){
      if(quarters.length!==4)throw Error('Incomplete quarterly payments');
      result[taxKey]=JSON.stringify(quarters);
    }
    return result;
  }
  function coreWorkspacePatch(previous,next){
    const before=splitCoreWorkspace(previous);
    const after=splitCoreWorkspace(next);
    const key=row=>JSON.stringify([row.kind,row.id]);
    const previousRows=new Map(before.rows.map(row=>[key(row),row]));
    const changes=[];
    for(const row of after.rows){
      const existing=previousRows.get(key(row));
      if(!existing||JSON.stringify(existing)!==JSON.stringify(row))changes.push(row);
      previousRows.delete(key(row));
    }
    for(const row of previousRows.values())changes.push({kind:row.kind,id:row.id,value:null});
    const previousBudget=JSON.parse(before.records[budgetKey]);
    const nextBudget=JSON.parse(after.records[budgetKey]);
    const budgetChanges=fieldChanges(previousBudget,nextBudget);
    delete before.records[budgetKey];
    delete after.records[budgetKey];
    return {data:null,changes,budgetChanges,workspaceChanges:fieldChanges(before.records,after.records)};
  }
  function fieldChanges(before,after){
    const changes=[];
    for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
      if(!Object.hasOwn(after,key))changes.push([key]);
      else if(!Object.hasOwn(before,key)||!sameJson(before[key],after[key]))changes.push([key,after[key]]);
    }
    return changes;
  }
  function sameJson(left,right){
    if(left===right)return true;
    if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
    const keys=Object.keys(left);
    return keys.length===Object.keys(right).length&&keys.every(key=>Object.hasOwn(right,key)&&sameJson(left[key],right[key]));
  }
  function sameCoreWorkspace(left,right){
    const normalized=records=>{
      const {records:remaining,rows}=splitCoreWorkspace(records);
      const normalized={...remaining,[budgetKey]:JSON.parse(remaining[budgetKey])};
      for(const key of [debtKey,returnsKey])if(remaining[key]!==undefined)normalized[key]=JSON.parse(remaining[key]);
      return {remaining:normalized,rows};
    };
    return sameJson(normalized(left),normalized(right));
  }
  function workspaceSaveQueue({revision, baseline, snapshot, put, read, change, prepare, matches=sameWorkspace}) {
    let confirmed=baseline, pending=null, closed=false, error=null;
    const changed=()=>!closed&&!sameWorkspace(snapshot(),confirmed);
    const status=()=>({pending:Boolean(pending), dirty:changed(), error});
    const report=()=>{if(!closed)change(status());};
    function payloadBytes(records,payload){
      return payload===undefined?workspaceDataBytes(records):new TextEncoder().encode(JSON.stringify(payload)).byteLength;
    }
    function fits(records,limit){
      try{return payloadBytes(records,prepare?.(confirmed,records))<=limit;}
      catch{return false;}
    }
    async function drain() {
      while(changed()) {
        const records=snapshot(), expected=revision+1;
        let payload;
        try{payload=prepare?.(confirmed,records);}
        catch(failure){error=failure;return false;}
        const bytes=payloadBytes(records,payload);
        if(bytes>500*1024){
          error=Object.assign(Error('Workspace storage limit reached.'),{httpStatus:413});
          return false;
        }
        let result;
        try {
          result=await put(revision,records,payload);
          if(result.revision!==expected)throw Error('Unexpected save confirmation.');
        }catch(failure){
          if(closed)return false;
          // A committed write can lose its response. Adopt it only if the server
          // returns the exact submitted records and the expected revision.
          try {
            const current=await read();
            if(current.revision!==expected||!matches(records,current.data?.records||{}))throw failure;
            result=current;
          }catch{
            if(!closed)error=failure;
            return false;
          }
        }
        if(closed)return false;
        confirmed=records;
        revision=result.revision;
      }
      return !closed;
    }
    function flush(){
      if(closed)return Promise.resolve(false);
      if(pending)return pending;
      if(!changed()){error=null;report();return Promise.resolve(true);}
      error=null;
      pending=Promise.resolve().then(drain).finally(()=>{pending=null;report();});
      report();
      return pending;
    }
    return {flush,status,report,fits,close(){closed=true;}};
  }
  const model = {cents, signature, manualSignature, latest, matches, validDecision, automaticMatches, cashEstimate,
    availableBalanceAccount, availableFunds, persistableRecords, workspaceDataBytes, workspaceSaveQueue, coreKinds, budgetKey, hasCoreFields, splitCoreWorkspace, restoreCoreWorkspace, validCoreChangeId, coreWorkspacePatch, sameCoreWorkspace};
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else root.privateBankingModel = model;
})(globalThis);
