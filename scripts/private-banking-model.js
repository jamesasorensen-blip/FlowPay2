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
  function workspaceSaveQueue({revision, baseline, snapshot, put, read, change}) {
    let confirmed=baseline, pending=null, closed=false, error=null;
    const changed=()=>!closed&&!sameWorkspace(snapshot(),confirmed);
    const status=()=>({pending:Boolean(pending), dirty:changed(), error});
    const report=()=>{if(!closed)change(status());};
    async function drain() {
      while(changed()) {
        const records=snapshot(), expected=revision+1;
        if(workspaceDataBytes(records)>500*1024){
          error=Object.assign(Error('Workspace storage limit reached.'),{httpStatus:413});
          return false;
        }
        let result;
        try {
          result=await put(revision,records);
          if(result.revision!==expected)throw Error('Unexpected save confirmation.');
        }catch(failure){
          if(closed)return false;
          // A committed write can lose its response. Adopt it only if the server
          // returns the exact submitted records and the expected revision.
          try {
            const current=await read();
            if(current.revision!==expected||!sameWorkspace(records,current.data?.records||{}))throw failure;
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
    return {flush,status,report,close(){closed=true;}};
  }
  const model = {cents, signature, manualSignature, latest, matches, validDecision, automaticMatches, cashEstimate,
    availableBalanceAccount, availableFunds, persistableRecords, workspaceDataBytes, workspaceSaveQueue};
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else root.privateBankingModel = model;
})(globalThis);
