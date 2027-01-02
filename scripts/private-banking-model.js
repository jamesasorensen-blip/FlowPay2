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
  const billId = key => typeof key === 'string' ? key.slice(0,key.lastIndexOf('|')) : '';
  const occurrenceDate = key => typeof key === 'string' ? key.slice(key.lastIndexOf('|')+1) : '';
  const validDebit = (bank,budget) => !!bank && !bank.pending && usd(bank) &&
    bank.account_id === budget.bankAccountId && Number.isSafeInteger(cents(bank.amount)) && cents(bank.amount)>0;
  function purchaseRuleKey(bank) {
    const merchant=normalize(bank?.merchant_name), description=normalize(bank?.description);
    if(!bank?.account_id||(!merchant&&!description))return '';
    return JSON.stringify([bank.account_id,merchant?'merchant':'description',merchant||description]);
  }
  function rememberedPurchase(bank,budget) {
    const key=purchaseRuleKey(bank);
    return validDebit(bank,budget)&&!!key&&(budget.bankPurchaseRules||[]).some(rule=>rule.key===key);
  }
  function setPurchaseRule(budget,bank,remember) {
    const key=purchaseRuleKey(bank);
    if(!validDebit(bank,budget)||!key)return false;
    const rules=(budget.bankPurchaseRules||[]).filter(rule=>rule.key!==key);
    if(remember)rules.push({key,label:bank.merchant_name||bank.description});
    budget.bankPurchaseRules=rules;
    return true;
  }
  // Rules are scoped to one account and debit/credit direction, never to a broad spending category.
  // A description alias is useful when the bank omits the merchant name. Generic payment
  // descriptions and network names are not safe identifiers for unrelated transactions.
  function stableIdentity(value) {
    const name=normalize(value);
    if(!name||/^(?:zelle|venmo|paypal|cash app|square|stripe|ach|atm|pos)$/.test(name))return '';
    const generic=/^(?:a|an|the|bank|card|debit|credit|pos|ach|atm|online|mobile|purchase|payment|transfer|transaction|deposit|withdrawal|check|checking|savings|direct|electronic|point|of|sale|recurring|authorized|posted|refund|reversal|visa|mastercard|ending|from|to|via|zelle|venmo|paypal|cash|app|square|stripe|x+|\d+)$/;
    return name.split(' ').some(w=>!generic.test(w))?name:'';
  }
  function separateIdentity(bank) {
    if(!bank?.account_id||bank.pending||!usd(bank)||!validDay(bank.transaction_date)||
      !Number.isSafeInteger(cents(bank.amount))||!cents(bank.amount))return null;
    const scope=[bank.account_id,Math.sign(cents(bank.amount))], merchant=stableIdentity(bank.merchant_name), desc=stableIdentity(bank.description);
    const key=(type,value)=>value?JSON.stringify([...scope,type,value]):'';
    const merchantKey=key('merchant',merchant), descriptionKey=key('description',desc);
    return merchantKey||descriptionKey?{key:merchantKey||descriptionKey,merchantKey,descriptionKey,
      label:merchant?bank.merchant_name:bank.description}:null;
  }
  function separateRuleKey(bank) { return separateIdentity(bank)?.key||''; }
  const separateRulesCache=new WeakMap();
  function separateRules(budget) {
    const history=budget.bankDecisions, saved=budget.bankSeparateRules, cached=separateRulesCache.get(budget);
    if(cached&&cached.history===history&&cached.length===(history||[]).length&&cached.saved===saved)return cached.rules;
    const map=new Map();
    // Existing explicit "keep separate" matches also count as user-confirmed examples.
    for(const entry of latest(history).values()){
      if(entry.kind!=='separate'||entry.automatic||entry.rememberSeparate===false)continue;
      const rule=separateIdentity(originalBank(entry));
      if(!rule)continue;
      const prior=map.get(rule.key);
      const aliases=[...new Set([...(prior?.aliases||[]),rule.descriptionKey].filter(Boolean))];
      map.set(rule.key,{key:rule.key,label:rule.label,aliases});
    }
    // Explicit settings, including disabled rules, take precedence over historical examples.
    for(const rule of saved||[]) {
      const prior=map.get(rule.key);
      if(rule.enabled===false)map.delete(rule.key);
      else map.set(rule.key,{...rule,aliases:[...new Set([...(prior?.aliases||[]),...(rule.aliases||[])])]});
    }
    const rules=[...map.values()];
    separateRulesCache.set(budget,{history,length:(history||[]).length,saved,rules});
    return rules;
  }
  function rememberedSeparate(bank,budget,rules=separateRules(budget)) {
    const identity=separateIdentity(bank);
    if(!identity||bank.account_id!==budget.bankAccountId)return null;
    const exact=rules.find(rule=>rule.key===identity.key);
    if(exact)return exact;
    // Do not use a merchant's description alias to match a different named merchant.
    if(identity.merchantKey)return rules.find(rule=>rule.key===identity.descriptionKey)||null;
    const matches=rules.filter(rule=>identity.descriptionKey&&rule.aliases?.includes(identity.descriptionKey));
    return matches.length===1?matches[0]:null;
  }
  function setSeparateRule(budget,bank) {
    const identity=separateIdentity(bank);
    if(!identity||bank.account_id!==budget.bankAccountId)return false;
    const prior=separateRules(budget).find(rule=>rule.key===identity.key);
    budget.bankSeparateRules=[...(budget.bankSeparateRules||[]).filter(rule=>rule.key!==identity.key),
      {key:identity.key,label:identity.label,aliases:[...new Set([...(prior?.aliases||[]),identity.descriptionKey].filter(Boolean))]}];
    return true;
  }
  function disableSeparateRule(budget,key) {
    budget.bankSeparateRules=[...(budget.bankSeparateRules||[]).filter(rule=>rule.key!==key),{key,enabled:false}];
  }
  const recurringBill = bill => ['daily','weekly','monthly'].includes(bill?.frequency);
  function validDay(value) {
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
    const date=new Date(value+'T00:00:00Z');
    return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
  }
  function postedMonthRange(posted) {
    if(!validDay(posted))return null;
    const [y,m]=posted.split('-').map(Number), month=posted.slice(0,7);
    const last=new Date(Date.UTC(y,m,0)).getUTCDate();
    return {start:month+'-01',end:month+'-'+String(last).padStart(2,'0')};
  }
  function postedPeriodMatches(target,posted) {
    const date=occurrenceDate(target);
    return validDay(posted)&&(validDay(date)||/^\d{4}-(?:0[1-9]|1[0-2])$/.test(date))&&
      date.slice(0,7)===posted.slice(0,7);
  }
  const iso=date=>date.toISOString().slice(0,10);
  const addDays=(date,n)=>iso(new Date(Date.parse(date+'T00:00:00Z')+n*86400000));
  function postedBillOccurrences(bill,posted) {
    const range=postedMonthRange(posted);
    if(!range||!validDay(bill?.dueDate))return [];
    // A payment from before the first scheduled month may be linked as historical only.
    // Never create unpaid backdated occurrences or modify the recurring start date.
    if(bill.dueDate>range.end)return recurringBill(bill)?[{bill,date:posted,key:String(bill.id)+'|'+posted,historical:true}]:[];
    const start=bill.dueDate>range.start?bill.dueDate:range.start;
    const end=validDay(bill.endDate)&&bill.endDate<range.end?bill.endDate:range.end;
    if(start>end)return [];
    const result=[], add=date=>{if(date>=start&&date<=end)result.push({bill,date,key:String(bill.id)+'|'+date})};
    if(bill.frequency==='monthly'){
      const dueDay=Number(bill.dueDate.slice(-2)), lastDay=Number(range.end.slice(-2));
      add(range.start.slice(0,8)+String(Math.min(dueDay,lastDay)).padStart(2,'0'));
    } else if(bill.frequency==='weekly'){
      const offset=daysBetween(start,bill.dueDate);
      for(let date=addDays(start,(7-offset%7)%7);date<=end;date=addDays(date,7))add(date);
    } else if(bill.frequency==='daily'){
      for(let date=start;date<=end;date=addDays(date,1))add(date);
    } else add(bill.dueDate);
    return result;
  }
  function preferredPostedOccurrence(bill,posted) {
    const choices=postedBillOccurrences(bill,posted).sort((a,b)=>daysBetween(a.date,posted)-daysBetween(b.date,posted)||a.date.localeCompare(b.date));
    if(bill.frequency==='daily')return choices.find(o=>o.date===posted)||null;
    return choices[0]||null;
  }
  function sameBillOccurrence(a,b,bill) {
    if(a===b)return true;
    return bill.frequency==='monthly'&&billId(a)===billId(b)&&
      occurrenceDate(a).slice(0,7)===occurrenceDate(b).slice(0,7);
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
      return validDebit(bank,budget) && postedPeriodMatches(entry.target,bank.transaction_date) &&
        (entry.complete!==true || validDay(occurrenceDate(entry.target))) &&
        budget.bills?.some(row => String(row.id) === billId(entry.target));
    }
    if(entry.kind==='purchase')return validDebit(bank,budget)&&(!entry.automatic||rememberedPurchase(bank,budget));
    if(entry.kind==='separate')return !entry.automatic||!!entry.separateRuleKey&&rememberedSeparate(bank,budget)?.key===entry.separateRuleKey;
    return false;
  }
  function billMatches(budget,banks,bill) {
    return [...latest(budget.bankDecisions)].flatMap(([id,entry])=>{
      const bank=banks.get(id);
      return entry.kind==='bill'&&billId(entry.target)===String(bill.id)&&validDecision(entry,bank,budget)?[{entry,bank}]:[];
    });
  }
  function billOccurrenceMatches(budget,banks,occurrence) {
    return billMatches(budget,banks,occurrence.bill).filter(({entry})=>sameBillOccurrence(entry.target,occurrence.key,occurrence.bill));
  }
  function fullBillAmount(budget,banks,occurrence) {
    const full=billOccurrenceMatches(budget,banks,occurrence).filter(({entry})=>entry.complete===true);
    return full.length===1 ? cents(full[0].bank.amount)/100 : null;
  }
  function historicalBillOccurrences(budget,banks,bill,start,end) {
    if(!validDay(bill?.dueDate))return [];
    return billMatches(budget,banks,bill).flatMap(({entry})=>{
      const date=occurrenceDate(entry.target);
      return entry.complete===true&&entry.historical===true&&validDay(date)&&date<bill.dueDate&&
        date.slice(0,7)<bill.dueDate.slice(0,7)&&date>=start&&date<=end?
        [{bill,date,key:entry.target,historical:true}]:[];
    });
  }
  // The latest bank posting wins even when an older payment is matched or corrected later.
  // The original estimate is retained for Undo. Historical completed occurrences use their own bank amount.
  function updateRecurringBillAmount(budget,banks,id,newMatch=false) {
    const bill=budget.bills?.find(row=>String(row.id)===String(id));
    if(!recurringBill(bill))return;
    const source=bill.bankAmountSource;
    const changed=source&&cents(bill.amount)!==source.amountCents;
    if(changed&&!newMatch){delete bill.bankAmountSource;return;}
    if(!source&&!newMatch)return;
    const newest=billMatches(budget,banks,bill).filter(({entry})=>entry.complete===true)
      .sort((a,b)=>b.bank.transaction_date.localeCompare(a.bank.transaction_date)||
        occurrenceDate(b.entry.target).localeCompare(occurrenceDate(a.entry.target))||String(b.entry.at||'').localeCompare(String(a.entry.at||'')))[0];
    // A newly imported historical payment must not replace a more recent confirmed estimate,
    // even if the newer transaction is no longer present in the downloaded history.
    if(newMatch&&source&&validDay(source.postedDate)&&(!newest||(newest.bank.id!==source.bankId&&newest.bank.transaction_date<source.postedDate)))return;
    if(!newest){
      if(source&&!changed&&Number.isSafeInteger(source.baseCents))bill.amount=source.baseCents/100;
      delete bill.bankAmountSource;
      return;
    }
    const amountCents=cents(newest.bank.amount);
    const baseCents=source&&!changed?source.baseCents:cents(bill.amount);
    if(!Number.isSafeInteger(baseCents))return;
    bill.amount=amountCents/100;
    bill.bankAmountSource={baseCents,amountCents,bankId:newest.bank.id,occurrenceKey:newest.entry.target,
      postedDate:newest.bank.transaction_date};
  }
  // Display-only filtering; no classifications or decisions are written.
  function transactionMatchesFilter(tx, entry, budget, filter='all', query='') {
    const text=[tx.merchant_name,tx.description,tx.category,tx.payment_channel].filter(x=>typeof x==='string').join(' ');
    const words=normalize(text), matched=validDecision(entry,tx,budget);
    const bill=matched&&entry.kind==='bill'?budget.bills?.find(b=>String(b.id)===entry.target.split('|')[0]):null;
    const frequency=normalize(bill?.frequency);
    const recurring=!!bill&&!!frequency&&!['once','one time','one off','single','none'].includes(frequency);
    const search=normalize([text,tx.transaction_date,tx.amount,Math.abs(tx.amount).toFixed(2),bill?.name].filter(x=>x!=null).join(' '));
    const terms=normalize(query).split(' ').filter(Boolean);
    if(!terms.every(term=>search.includes(term)))return false;
    switch(filter) {
      case 'deposit':return tx.amount<0;
      case 'withdrawal':return tx.amount>0;
      case 'cash':return tx.amount<0&&/\b(?:cash deposit|atm (?:cash )?deposit|deposit cash)\b/.test(words);
      case 'mobile':return tx.amount<0&&/\b(?:mobile (?:check )?deposit|remote (?:check )?deposit|mobile deposit)\b/.test(words);
      case 'reversed':return /\b(?:reversal|reversed|payment reversal|return(?:ed)? payment)\b/.test(words);
      case 'zelle':return /\bzelle\b/.test(words);
      case 'venmo':return /\bvenmo\b/.test(words);
      case 'recurring':return recurring;
      case 'purchase':return matched&&entry.kind==='purchase';
      case 'review':return !tx.pending&&tx.currency==='USD'&&tx.account_id===budget.bankAccountId&&!matched;
      default:return true;
    }
  }
  function originalBank(entry) {
    try {
      const [account_id,amount,currency,transaction_date,merchant_name,description,pending]=JSON.parse(entry.signature);
      return {id:entry.bankId,account_id,amount,currency,transaction_date,merchant_name,description,pending};
    } catch {return null;}
  }
  const reversal = bank => /\b(?:revers(?:al|ed)|returned payment|payment return|refund|chargeback)\b/.test(normalize([bank.merchant_name,bank.description].join(' ')));
  const autoBillDisabled = (budget,bill) => (budget.bankAutoBillMatchingDisabled||[]).some(id=>String(id)===String(bill.id));
  function billRules(budget,decisions) {
    const rules=new Map(), bills=new Map((budget.bills||[]).map(b=>[String(b.id),b]));
    // Keep a verified legacy seed usable after the first learned bank amount differs from the old estimate.
    const learned=new Set([...decisions.values()].filter(e=>e.kind==='bill'&&e.complete===true&&e.automatic&&e.learnedFrom)
      .map(e=>JSON.stringify([e.learnedFrom,billId(e.target)])));
    for(const entry of decisions.values()){
      if(entry.kind!=='bill'||entry.automatic||entry.complete===false)continue;
      const bill=bills.get(billId(entry.target)), bank=originalBank(entry);
      if(!recurringBill(bill)||!validDebit(bank,budget)||!postedPeriodMatches(entry.target,bank.transaction_date)||
        reversal(bank)||(!entry.complete&&cents(bank.amount)!==cents(bill.amount)&&!learned.has(JSON.stringify([entry.bankId,String(bill.id)]))))continue;
      const key=purchaseRuleKey(bank);
      if(!key)continue;
      if(!rules.has(key))rules.set(key,new Map());
      const group=rules.get(key), prior=group.get(String(bill.id));
      if(!prior||bank.transaction_date>prior.bank.transaction_date)group.set(String(bill.id),{bill,bank});
    }
    return rules;
  }
  function occurrenceOccupied(occupied,occurrence) {
    return occupied.some(other=>sameBillOccurrence(other,occurrence.key,occurrence.bill));
  }
  function automaticMatches(budget, banks) {
    const decisions = latest(budget.bankDecisions);
    const posted = banks.filter(bank => !bank.pending && usd(bank) && bank.account_id === budget.bankAccountId);
    const table=new Map(banks.map(bank=>[bank.id,bank]));
    const bills=new Map((budget.bills||[]).map(b=>[String(b.id),b]));
    const manual = budget.manualTransactions || [], results = [];
    const occupied=[...decisions].filter(([id,entry])=>entry.kind==='bill'&&validDecision(entry,table.get(id),budget)).map(([,entry])=>entry.target);
    // Repair a previously confirmed match assigned to the wrong month, or a changed posted
    // amount on the same bank transaction, only when its identity and correct occurrence are unambiguous.
    const corrections=[];
    for(const bank of posted){
      const prior=decisions.get(bank.id);
      if(prior?.kind!=='bill'||validDecision(prior,bank,budget)||!validDebit(bank,budget)||reversal(bank))continue;
      const original=originalBank(prior), bill=bills.get(billId(prior.target));
      if(!bill||!original||!validDebit(original,budget)||
        (prior.signature!==signature(bank)&&(!purchaseRuleKey(original)||purchaseRuleKey(original)!==purchaseRuleKey(bank))))continue;
      const occurrence=preferredPostedOccurrence(bill,bank.transaction_date);
      if(!occurrence||(occurrence.historical&&prior.complete!==true)||occurrenceOccupied(occupied,occurrence))continue;
      corrections.push({occurrence,entry:{...prior,bankId:bank.id,signature:signature(bank),target:occurrence.key,
        amount:bank.amount,historical:!!occurrence.historical,cashAt:prior.cashAt||prior.at,correctedFrom:prior.target,correctedPosting:true}});
    }
    for(const {occurrence,entry} of corrections){
      if(corrections.filter(c=>sameBillOccurrence(c.occurrence.key,occurrence.key,occurrence.bill)).length!==1)continue;
      results.push(entry);decisions.set(entry.bankId,entry);occupied.push(occurrence.key);
    }
    const rules=billRules(budget,decisions), separate=separateRules(budget), proposed=[], purchaseHistory=new Map();
    for(const entry of decisions.values()){
      if(!['purchase','separate'].includes(entry.kind)||entry.automatic)continue;
      const bank=originalBank(entry), key=purchaseRuleKey(bank);
      if(!key||!validDebit(bank,budget))continue;
      if(!purchaseHistory.has(key))purchaseHistory.set(key,[]);
      purchaseHistory.get(key).push(normalize(bank.description));
    }
    for (const bank of posted) {
      const prior = decisions.get(bank.id);
      // Explicit bill and purchase decisions keep their own validity rules, not manual-entry matching rules.
      if(prior?.kind==='bill')continue;
      if(prior?.kind==='purchase'||prior?.kind==='separate'){
        if(prior.automatic&&!validDecision(prior,bank,budget))results.push({bankId:bank.id,kind:'review'});
        continue;
      }
      if (prior && !prior.automatic) continue;
      const found = manual.filter(row => matches(row, bank));
      const unique = found.length === 1 && posted.filter(other => matches(found[0], other)).length === 1;
      if (prior) {
        if (!unique || !validDecision(prior, bank, budget)) results.push({bankId:bank.id,kind:'review'});
      } else if (unique && ![...decisions.values()].some(entry => entry.kind === 'manual' &&
          entry.target === String(found[0].id))) {
        results.push({bankId: bank.id, signature: signature(bank), kind:'manual', target:String(found[0].id),
          manualSignature:manualSignature(found[0]), automatic: true});
      } else if(!found.length){
        const group=rules.get(purchaseRuleKey(bank)), purchase=rememberedPurchase(bank,budget), separateMatch=rememberedSeparate(bank,budget,separate);
        if(group?.size){
          // A merchant that pays multiple bills, or is also remembered as a purchase, needs explicit review.
          if(group.size!==1||purchase||separateMatch||!validDebit(bank,budget)||reversal(bank))continue;
          const [{bill,bank:seed}]=group.values();
          if(autoBillDisabled(budget,bill)||bank.transaction_date<=seed.transaction_date)continue;
          const occurrence=preferredPostedOccurrence(bill,bank.transaction_date);
          if(!occurrence||occurrenceOccupied(occupied,occurrence))continue;
          // Stable bank descriptions can confirm early or late payments; changed descriptions need
          // a plausible scheduled date or observed posting cadence. Never use the amount as a match requirement.
          const sameDescription=!!normalize(seed.description)&&normalize(seed.description)===normalize(bank.description);
          const knownPurchases=purchaseHistory.get(purchaseRuleKey(bank))||[];
          // A mixed-use merchant requires a distinct, previously confirmed bill description.
          if(knownPurchases.length&&(!sameDescription||knownPurchases.some(desc=>!desc||desc===normalize(bank.description))))continue;
          const nearDue=daysBetween(occurrence.date,bank.transaction_date)<=(bill.frequency==='monthly'?10:3);
          const nearObserved=bill.frequency==='monthly'&&Math.abs(Number(seed.transaction_date.slice(-2))-Number(bank.transaction_date.slice(-2)))<=7;
          if(!sameDescription&&!nearDue&&!nearObserved)continue;
          proposed.push({occurrence,entry:{bankId:bank.id,signature:signature(bank),kind:'bill',target:occurrence.key,
            complete:true,historical:!!occurrence.historical,cash:'included',amount:bank.amount,automatic:true,learnedFrom:seed.id}});
        } else if(separateMatch) {
          // A bank description without a merchant can also be a known bill's description.
          // When the identifier could represent either, leave it for the user to review.
          if(validDebit(bank,budget)&&!stableIdentity(bank.merchant_name)&&stableIdentity(bank.description)&&
            [...rules.values()].some(group=>[...group.values()].some(({bank:seed})=>stableIdentity(seed.description)===stableIdentity(bank.description))))continue;
          results.push({bankId:bank.id,signature:signature(bank),kind:'separate',cash:'included',amount:bank.amount,
            automatic:true,separateRuleKey:separateMatch.key});
        } else if(purchase) {
          results.push({bankId:bank.id,signature:signature(bank),kind:'purchase',cash:'included',automatic:true});
        }
      }
    }
    // Two otherwise plausible debits in the same cycle are ambiguous: let the user choose.
    for(const {occurrence,entry} of proposed){
      if(proposed.filter(c=>sameBillOccurrence(c.occurrence.key,occurrence.key,occurrence.bill)).length===1)results.push(entry);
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
      if (!validDecision(entry, tx, budget) || entry.cash !== 'apply' || (asOf && (entry.cashAt||entry.at) <= asOf)) continue;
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
  const coreKinds=[...coreCollections,'debtAccounts','debtEvents','debtHistory','returnPurchases','returnCases','returnReceipts','taxQuarter',...planningFields.map(planningKind)];
  function childId(parent,id){return JSON.stringify([String(parent),String(id)]);}
  const childRecords={
    debtEvents:{parent:'accountId',key:'id'},
    debtHistory:{parent:'accountId',key:'date'},
    returnCases:{parent:'purchaseId',key:'id'},
    returnReceipts:{parent:'caseId',key:'id'}
  };
  function validCoreChangeId(change){
    if(change.kind==='taxQuarter')return /^[0-3]$/.test(change.id)&&change.position===Number(change.id);
    if(Object.hasOwn(childRecords,change.kind)){
      const {parent,key}=childRecords[change.kind];
      const value=change.value;
      return typeof value[parent]==='string'&&value.event?.[key]!=null&&
        childId(value[parent],value.event[key])===change.id&&
        (change.kind!=='returnCases'||!Object.hasOwn(value.event,'receipts'));
    }
    return String(change.value.id)===change.id&&
      (change.kind!=='debtAccounts'||!['events','history'].some(field=>Object.hasOwn(change.value,field)))&&
      (change.kind!=='returnPurchases'||!Object.hasOwn(change.value,'returns'));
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
        const recordId=record?.[childRecords[kind]?.key??'id'];
        const id=parent===undefined?String(recordId):childId(parent,recordId);
        const key=JSON.stringify([kind,id]);
        if(!['number','string'].includes(typeof recordId)||!String(recordId)||id.length>320||ids.has(key)){
          throw Error('Invalid or duplicate record ID');
        }
        ids.add(key);
        const children={
          debtAccounts:[['events','debtEvents'],['history','debtHistory']],
          returnPurchases:[['returns','returnCases']],
          returnCases:[['receipts','returnReceipts']]
        }[kind]??[];
        let value={...record};
        for(const [field,childKind] of children){
          take(childKind,record[field]??[],id);
          delete value[field];
        }
        if(parent!==undefined)value={[childRecords[kind].parent]:parent,event:value};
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
  // Assemble privately before hydration or lost-response comparison. Older
  // servers return a complete workspace on the first request.
  async function readWorkspacePages(request){
    const accept='application/vnd.flowpay.workspace-v1+json';
    const first=await request(accept);
    if(!first.page)return first;
    const {revision,coreRecords,financeRecords,privateAttachments}=first;
    const storage=coreRecords?'core':'legacy';
    const chunks=[],budget=new Map(),entries=new Map(),rows=[];
    let current=first,offset=0;
    for(;;){
      const page=current.page;
      if(!page||page.offset!==offset||page.storage!==storage||current.revision!==revision||
          current.coreRecords!==coreRecords||current.financeRecords!==financeRecords||
          current.privateAttachments!==privateAttachments)throw Error('Workspace changed during loading');
      if(coreRecords){
        for(const {kind,id,value} of page.part){
          const parsed=JSON.parse(value);
          if(kind==='budgetField')budget.set(id,parsed.value);
          else if(kind==='workspaceField')entries.set(id,parsed.value);
          else rows.push({kind,id,value:parsed});
        }
      }else chunks.push(page.part);
      if(page.next===null)break;
      if(!Number.isSafeInteger(page.next)||page.next<=offset)throw Error('Invalid workspace cursor');
      offset=page.next;
      current=await request(accept+';offset='+offset+';revision='+revision+';storage='+storage);
    }
    entries.set(budgetKey,JSON.stringify(Object.fromEntries(budget)));
    const data=coreRecords?{records:restoreCoreWorkspace(Object.fromEntries(entries),rows)}:JSON.parse(chunks.join(''));
    const {page,...metadata}=first;
    return {...metadata,data};
  }
  function restoreCoreWorkspace(records,rows){
    const budget=JSON.parse(records[budgetKey]??'{}');
    const debt=JSON.parse(records[debtKey]??'{}');
    const accounts=[],purchases=[],quarters=[];
    const children=Object.fromEntries(Object.keys(childRecords).map(kind=>[kind,new Map()]));
    const childrenOf=(kind,parent)=>children[kind].get(String(parent))??[];
    const planning=budget.moneyPlanning;
    if(planning)for(const field of planningFields)planning[field]=[];
    for(const kind of coreCollections)budget[kind]=[];
    for(const {kind,value} of rows){
      if(Object.hasOwn(childRecords,kind)){
        const parent=value[childRecords[kind].parent];
        const list=childrenOf(kind,parent);
        list.push(value.event);
        children[kind].set(parent,list);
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
      debt.accounts=accounts.map(account=>({...account,events:childrenOf('debtEvents',account.id),history:childrenOf('debtHistory',account.id)}));
      result[debtKey]=JSON.stringify(debt);
    }
    if(records[returnsKey]!==undefined||purchases.length){
      const returns=JSON.parse(records[returnsKey]??'{"warningDays":14}');
      returns.purchases=purchases.map(purchase=>({...purchase,returns:childrenOf('returnCases',purchase.id)
        .map(entry=>({...entry,receipts:childrenOf('returnReceipts',childId(purchase.id,entry.id))}))}));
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
  function prepareCoreSave(previous,next){
    const patch=coreWorkspacePatch(previous,next);
    if(patch.budgetChanges.length||patch.workspaceChanges.length||!patch.changes.length)return patch;
    const match=/^statement-([a-f0-9]{64})-0$/.exec(patch.changes[0].id);
    if(!match)return patch;
    const id=match[1], rows=[];
    const priorIds=new Set(splitCoreWorkspace(previous).rows.filter(row=>row.kind==='statementTransactions').map(row=>row.id));
    for(const [index,change] of patch.changes.entries()){
      if(change.kind!=='statementTransactions'||!change.value||change.id!=='statement-'+id+'-'+index||priorIds.has(change.id))return patch;
      const {date,description,signedCents,kind,employer}=change.value;
      rows.push({date,description,signedCents,kind,employer});
    }
    const chunks=[];
    for(let offset=0;offset<rows.length;offset+=100)chunks.push({id,total:rows.length,part:chunks.length,rows:rows.slice(offset,offset+100)});
    return {statementImport:{id,total:rows.length},chunks};
  }
  function workspaceSaveQueue({revision, baseline, snapshot, put, read, change, prepare, matches=sameWorkspace}) {
    let confirmed=baseline, pending=null, closed=false, error=null;
    const changed=()=>!closed&&!sameWorkspace(snapshot(),confirmed);
    const status=()=>({pending:Boolean(pending), dirty:changed(), error});
    const report=()=>{if(!closed)change(status());};
    function payloadBytes(records,payload){
      const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
      if(payload?.statementImport)return Math.max(...payload.chunks.map(bytes));
      return payload===undefined?workspaceDataBytes(records):bytes(payload);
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
    billId, occurrenceDate, recurringBill, validDay, postedMonthRange, postedPeriodMatches, postedBillOccurrences, preferredPostedOccurrence, sameBillOccurrence, billOccurrenceMatches, fullBillAmount, historicalBillOccurrences, updateRecurringBillAmount, autoBillDisabled,
    purchaseRuleKey, rememberedPurchase, setPurchaseRule, separateRuleKey, separateRules, rememberedSeparate, setSeparateRule, disableSeparateRule,
    availableBalanceAccount, availableFunds, transactionMatchesFilter, persistableRecords, workspaceDataBytes, workspaceSaveQueue, coreKinds, budgetKey, hasCoreFields, splitCoreWorkspace, restoreCoreWorkspace, readWorkspacePages, validCoreChangeId, coreWorkspacePatch, prepareCoreSave, sameCoreWorkspace};
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else root.privateBankingModel = model;
})(globalThis);

