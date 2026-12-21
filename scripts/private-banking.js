'use strict';
(function () {
  const config = privateBankingConfig;
  const model = privateBankingModel;
  const dbKey = 'flowpay-private-banking-auth';
  const oauthKey = 'flowpay-private-banking-link';
  const auth = window.supabase.createClient(config.auth, config.publishableKey, {
    auth: {storage: sessionStorage, storageKey: dbKey, detectSessionInUrl: false}
  }).auth;
  const root = document.createElement('section');
  root.id = 'private-banking';
  root.innerHTML = `
    <header class="bank-actions"><h1>Private banking</h1><button type="button" class="fp-ui-btn" id="private-logout" hidden>Sign out</button></header>
    <p role="status" aria-live="polite" id="private-status"></p>
    <form id="private-login">
      <label>Email <input type="email" name="email" autocomplete="username" required></label>
      <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
      <button class="fp-ui-btn fp-primary">Sign in</button>
    </form>
    <form id="private-mfa" hidden>
      <p id="private-mfa-setup"></p>
      <label>Authenticator code <input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required></label>
      <button class="fp-ui-btn fp-primary">Verify</button>
    </form>
    <p id="private-session-reference" hidden></p>
    <button type="button" class="fp-ui-btn" id="private-check-session" hidden>Check session approval</button>
    <button type="button" class="fp-ui-btn fp-primary" id="private-approve" hidden>Approve this device session</button>
    <div id="private-content" hidden>
      <details id="private-banking-tools"><summary>Banking tools</summary>
      <p id="private-estimate"></p>
      <details><summary>Bank connections</summary>
        <div class="bank-actions">
          <label><input type="checkbox" id="private-consent"> Allow FlowPay to securely store balances and transactions from the accounts I select.</label>
          <button type="button" class="fp-ui-btn fp-primary" id="private-connect">Connect a bank</button>
        </div>
        <div id="private-items"></div>
        <div id="private-accounts"></div>
      </details>
      <details><summary>Bank transactions and reconciliation</summary><div id="private-transactions"></div></details>
      <details><summary>Reconciliation history</summary><div id="private-history"></div></details>
      <details><summary>Plaid usage</summary><div id="private-usage"></div></details>
      </details>
    </div>`;
  document.body.prepend(root);
  const field = id => root.querySelector('#private-' + id);
  window.financeOpenReconciliation = () => {
    const target = field('transactions').closest('details');
    document.getElementById('private-banking-tools').open = true;
    target.open = true;
    target.querySelector('summary').focus();
    target.scrollIntoView({block:'start'});
  };
  const status = message => { field('status').textContent = message; };
  const btn = (parent, label, handler) => {
    const node = document.createElement('button');
    node.className = 'fp-ui-btn';
    node.type = 'button';
    node.textContent = label;
    node.onclick = handler;
    parent.append(node);
    return node;
  };
  const line = (parent, content) => {
    const node = document.createElement('p');
    node.textContent = content;
    parent.append(node);
    return node;
  };
  let ready = false, busy = false, factorId;
  let saveQueue, guardingUnload=false;
  let coreRecords=false, financeRecords=false, financeCursor=null, financeSaving=false, financeError=false;
  const financeRevisions=new Map();
  let preservedWorkspace=null, preservedFinance=null;

  const drafts=new Set();
  let accounts = [], transactions = new Map(), usage, visibleCount = 40, lastRead = 0;
  let consent = false;
  let sessionGeneration = 0;

  let financialOnly = false;
  async function api(path, method = 'GET', data, accept) {
    if(path==='/user-data'&&method==='GET'&&!accept){
      const generation=sessionGeneration;
      return model.readWorkspacePages(async format=>{
        const result=await api(path,method,undefined,format);
        if(generation!==sessionGeneration)throw Error('Banking session changed');
        return result;
      });
    }
    const {data: {session}} = await auth.getSession();
    if (!session) throw Error('Sign in to continue.');
    const response = await fetch(config.api + path, {
      method, cache: 'no-store', redirect: 'error',
      headers: {'X-FlowPay-Client':'records-3', Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json',...(accept?{Accept:accept}:{})},
      ...(data === undefined ? {} : {body: JSON.stringify(data)})
    });
    let body;
    try { body=await response.json(); }
    catch(error) { if(response.ok)throw error;body={}; }
    if (!response.ok) {
      if (ready && (response.status === 401 ||
          ['BANKING_ACCESS_CLOSED','BANKING_SESSION_APPROVAL_REQUIRED'].includes(body.code))) {
            resetView({preserveUnsaved:response.status===401});
          }
      throw Object.assign(Error(body.error || 'Banking request failed.'), {httpStatus: response.status,code:body.code});
    }
    return body;
  }
  function resetView({preserveUnsaved=false}={}) {
    if(preserveUnsaved){
      if(saveQueue?.status().dirty)preservedWorkspace=workspaceRecords();
      if(financeSaving)preservedFinance=state.finance;
    }
    ready = false;
    sessionGeneration++;
    document.querySelector('.flowpay-confirmation[open]')?.close('cancel');
    privateAttachments=false;attachmentCache.clear();
    coreRecords=false;financeRecords=false;financeCursor=null;financeSaving=false;financeError=false;financeRevisions.clear();
    saveQueue?.close();saveQueue=null;
    if(!preserveUnsaved)drafts.clear();
    updateSaveStatus();
    delete document.documentElement.dataset.bankingAuthorized;
    field('content').hidden = true;
    field('approve').hidden = true;
    field('login').hidden = false;
    field('logout').hidden = true;
    privateStorage.clear();
    privateTabStorage.clear();
    try { sessionStorage.removeItem(guestLocationKey); } catch {}
    transactions.clear();
    accounts = [];
    state = guestEmpty();
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy','true');
    try { await action(); }
    catch (error) { status(error.message || 'Unable to complete this request.'); }
    finally { busy = false; root.removeAttribute('aria-busy'); }
  }
  let privateAttachments=false;
  const attachmentCache=new Map();
  const attachmentPrefix='fp-attachment:';
  window.privateStoreImage=async(value,purpose)=>{
    if(!privateAttachments)return value;
    const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(value);
    if(!match)throw Error('Unsupported private image');
    const generation=sessionGeneration;
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(purpose+':'+value));
    const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
    await api('/workspace-attachment?id='+id,'POST',{type:match[1],base64:match[2],purpose});
    if(generation!==sessionGeneration)throw Error('Sign in to save the image');
    attachmentCache.set(id,Promise.resolve(value));
    return attachmentPrefix+id;
  };
  window.privateShowImage=(element,value)=>{
    if(!value.startsWith(attachmentPrefix)){element.src=value;return;}
    if(!privateAttachments)return;
    const id=value.slice(attachmentPrefix.length),generation=sessionGeneration;
    if(!attachmentCache.has(id)){
      attachmentCache.set(id,api('/workspace-attachment?id='+encodeURIComponent(id)).then(({type,base64})=>{
        if(!/^image\/(?:jpeg|png|webp)$/.test(type))throw Error('Unsupported private image');
        return 'data:'+type+';base64,'+base64;
      }).catch(()=>{attachmentCache.delete(id);return null;}));
    }
    void attachmentCache.get(id).then(url=>{if(url&&generation===sessionGeneration)element.src=url;});
  };
  window.privatePrepareStatementImport=async rows=>{
    if(!coreRecords)return rows;
    const values=rows.map(({date,description,signedCents,kind,employer})=>({date,description,signedCents,kind,employer}));
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(values)));
    const id=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    return values.map((row,index)=>({...row,id:'statement-'+id+'-'+index}));
  };
  async function putCoreWorkspace(revision,payload){
    if(!payload.statementImport)return api('/user-data','PUT',{revision,...payload,financeProtocol:2});
    for(const chunk of payload.chunks){
      const progress=await api('/user-data','PUT',{financeProtocol:2,statementImport:chunk});
      if(progress.revision!=null)return progress;
      window.dispatchEvent(new CustomEvent('private-statement-progress',{detail:progress.received}));
    }
    return api('/user-data','PUT',{financeProtocol:2,statementImport:{...payload.statementImport,revision}});
  }
  window.privateStatementImportFits = () => {
    const key = 'flowpay_guest_v2:budget';
    const records = workspaceRecords();
    const budget={...state};
    if(financeRecords)delete budget.finance;
    records[key] = JSON.stringify(budget);
    if(coreRecords)return saveQueue?.fits(records,480*1024)??false;
    return model.workspaceDataBytes(records) <= 480 * 1024;
  };
  function workspaceRecords(){
    const records=model.persistableRecords(privateStorage.snapshot());
    const key='flowpay_guest_v2:budget';
    if(financeRecords&&records[key]){
      const budget=JSON.parse(records[key]);
      delete budget.finance;
      records[key]=JSON.stringify(budget);
    }
    return records;
  }
  async function loadPrivateFinance(generation){
    const finance={entries:[],rules:[],history:[]}, revisions=new Map();
    for(const kind of ['override','rule']){
      let after='';
      do{
        const query=new URLSearchParams({kind,after});
        const page=await api('/finance-records?'+query);
        for(const record of page.rows){
          revisions.set(kind+':'+record.id,record.revision);
          if(record.value===null)continue;
          if(kind==='override')finance.entries.push([record.id,record.value]);
          else finance.rules.push(record.value);
        }
        after=page.next;
      }while(after);
    }
    const history=await api('/finance-history');
    if(generation!==sessionGeneration)return;
    finance.history=history.events.reverse();
    financeCursor=history.next;
    financeRevisions.clear();
    for(const [key,revision] of revisions)financeRevisions.set(key,revision);
    state.finance=finance;
  }
  window.privateUsesFinanceRecords=()=>financeRecords;
  window.privateLoadOlderFinanceHistory=async()=>{
    if(!financeRecords||!financeCursor)return false;
    const generation=sessionGeneration;
    const history=await api('/finance-history?before='+financeCursor);
    if(generation!==sessionGeneration)return false;
    const current=state.finance.history;
    const ids=new Set(current.map(e=>e.id).filter(Boolean));
    state.finance={...state.finance,history:[...history.events.reverse().filter(e=>!e.id||!ids.has(e.id)),...current]};
    financeCursor=history.next;
    return true;
  };
  window.privateHasOlderFinanceHistory=()=>!!financeCursor;
  const financeRequests=new WeakMap();
  window.privateSaveFinanceRecords=async(next,deltas)=>{
    if(!ready||!financeRecords)throw Error('Sign in to save financial records.');
    let request=financeRequests.get(next);
    if(!request){
      const event=next.history.at(-1), changes=[];
      for(const [collection,rows] of Object.entries(deltas)){
        const kind=collection==='entries'?'override':'rule';
        for(const [id,,after] of rows)changes.push({
          kind,id,revision:financeRevisions.get(kind+':'+id)??0,
          value:after?(kind==='override'?after[1][1]:after[1]):null
        });
      }
      if(!changes.length)return;
      request={id:event.id,changes,event};
      financeRequests.set(next,request);
    }
    const generation=sessionGeneration;
    financeSaving=true;financeError=false;updateSaveStatus();
    try{
      const answer=await api('/finance-records','POST',request);
      if(generation!==sessionGeneration)throw Error('Sign in to confirm the save.');
      for(const record of answer.revisions)financeRevisions.set(record.kind+':'+record.id,record.revision);
      state.finance=next;
    }catch(error){
      if(generation===sessionGeneration)financeError=true;
      if(error.code==='BANKING_MAINTENANCE')throw Error('Private Banking is under maintenance. Keep this tab open and retry after maintenance.');
      if(error.httpStatus===409)throw Error('These records changed in another tab. Your edits are still open.');
      throw Error('Unable to confirm this save. Retry before refreshing.');
    }finally{
      if(generation===sessionGeneration){financeSaving=false;updateSaveStatus();}
    }

  };

  function unsaved(){
    const state=saveQueue?.status();
    return !!(state?.dirty||state?.pending||financeSaving||drafts.size);
  }
  function protectUnload(event){event.preventDefault();event.returnValue='';}
  function updateSaveStatus(){
    const state=saveQueue?.status(), needed=unsaved();
    if(guardingUnload!==needed){
      if(needed)window.addEventListener('beforeunload',protectUnload);
      else window.removeEventListener('beforeunload',protectUnload);
      guardingUnload=needed;
    }
    const badge=document.getElementById('guest-save-status');
    if(!badge)return;
    const tone=state?.error||financeError?'error':state?.pending||financeSaving?'saving':needed?'dirty':'saved';
    badge.dataset.saveTone=tone;
    badge.textContent={error:state?.error?.code==='BANKING_MAINTENANCE'?
      'Private Banking is under maintenance. Keep this tab open and retry saving after maintenance.':
      state?.error?.httpStatus===409?'Unable to save. A newer revision exists. Keep this tab open and compare your edits with the saved workspace.':state?.error?.httpStatus===413?'Unable to save. Workspace storage limit reached. Keep this tab open to preserve your edits.':'Unable to save changes',
      saving:'Saving changes…',dirty:'Unsaved changes',saved:ready?(config.preview?'Saved in temporary preview':'All changes saved'):'Private workspace'}[tone];
    if(retries)retries.hidden=!state?.error||[409,413].includes(state.error.httpStatus);
    if(ready&&state&&!state.dirty&&!state.pending&&!state.error){
      window.dispatchEvent(new Event('private-workspace-saved'));
    }

  }
  window.privateDraftChanged=(key,active)=>{
    if(!ready)return;
    if(active)drafts.add(key);else drafts.delete(key);
    updateSaveStatus();
  };
  window.privateBudgetChanged=()=>{
    if(!saveQueue)return;
    saveQueue.report();
    if(!saveQueue.status().dirty||saveQueue.status().error)return;
    void saveQueue.flush();
  };
  window.privateConfirmSave=()=>saveQueue?.flush()??Promise.resolve(false);
  const retries=btn(root,'Retry saving',()=>void window.privateConfirmSave());
  retries.hidden=true;
  document.addEventListener('visibilitychange',()=>{
    const state=saveQueue?.status();
    if(document.hidden&&state?.dirty&&!state.error)void window.privateConfirmSave();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

  async function authorize() {
    const {data: {session}} = await auth.getSession();
    if (!session) return;
    field('login').hidden = true;
    field('logout').hidden = false;
    const levels = await auth.mfa.getAuthenticatorAssuranceLevel();
    if (levels.error) throw levels.error;
    const methods = levels.data.currentAuthenticationMethods || [];
    if (!methods.some(entry => entry.method === 'password')) throw Error('Sign out and sign in with the banking password.');
    if (levels.data.currentLevel !== 'aal2' || !methods.some(entry => entry.method === 'totp')) {
      const {data, error} = await auth.mfa.listFactors();
      if (error) throw error;
      factorId = data.totp[0]?.id;
      if (!factorId) {
        await api('/banking-enrollment');
        const factor = await auth.mfa.enroll({factorType:'totp', friendlyName:'FlowPay banking ' + Date.now()});
        if (factor.error) throw factor.error;
        factorId = factor.data.id;
        field('mfa-setup').textContent = 'Add a time-based account in your authenticator and enter this setup key: ' + factor.data.totp.secret;
      }
      field('mfa').hidden = false;
      return;
    }
    field('mfa').hidden = true;
    field('mfa-setup').textContent = '';
    const generation = sessionGeneration;
    const admission = await api('/banking-session');
    if (generation !== sessionGeneration) return;
    if (!admission.approved && admission.self_service) {
      field('session-reference').hidden = true;
      field('check-session').hidden = true;
      field('approve').hidden = false;
      status('Approve this session to open Private Banking for up to eight hours.');
      return;
    }
    field('approve').hidden = true;
    if (!admission.approved) {
      field('session-reference').textContent = 'Banking session ID: ' + admission.session_id;
      field('session-reference').hidden = false;
      field('check-session').hidden = false;
      status('Approve this session in the private banking database, then check again.');
      return;
    }
    field('session-reference').hidden = true;
    field('session-reference').textContent = '';
    field('check-session').hidden = true;
    const identity = await api('/me');
    if (identity.workspace !== 'full-guest-staging-private-banking') throw Error('Private banking service could not be verified.');
    financialOnly = identity.financialOnly === true;
    document.documentElement.toggleAttribute('data-financial-only', financialOnly);
    const saved = await api('/user-data');
    if(financialOnly && (!saved.financeRecords || !saved.coreRecords)) throw Error('Record storage required.');
    if (generation !== sessionGeneration) return;
    privateStorage.hydrate(saved.data?.records || {});
    loadGuestBudget();
    const serverRecords=workspaceRecords();
    financeRecords=saved.financeRecords===true;
    coreRecords=saved.coreRecords===true;
    privateAttachments=coreRecords&&saved.privateAttachments===true;
    if(financeRecords)await loadPrivateFinance(generation);
    if(generation!==sessionGeneration)return;
    if(preservedWorkspace){
      privateStorage.hydrate(preservedWorkspace);
      loadGuestBudget();
    }
    if(preservedFinance)state.finance=preservedFinance;
    preservedWorkspace=null;preservedFinance=null;
    document.dispatchEvent(new Event('guest-budget-loaded'));
    ready = true;
    saveQueue?.close();
    saveQueue=model.workspaceSaveQueue({revision:saved.revision,baseline:serverRecords,snapshot:workspaceRecords,
      ...(coreRecords?{prepare:model.prepareCoreSave,matches:model.sameCoreWorkspace}:{}),
      put:(revision,records,payload)=>coreRecords?putCoreWorkspace(revision,payload):api('/user-data','PUT',
        {revision,data:{records},...(financeRecords?{financeProtocol:1}:{})}),read:()=>api('/user-data'),change:updateSaveStatus});
    document.documentElement.dataset.bankingAuthorized = 'true';
    field('content').hidden = false;
    updateSaveStatus();
    if(saveQueue.status().dirty)await saveQueue.flush();
    reorder();
    render();
    renderGuestActivity();
    root.querySelectorAll('details').forEach(section => { section.open = false; });
    for (const id of ['private-budgeting-tools', 'guest-workspace-guide']) {
      const section = document.getElementById(id);
      if (section) section.open = false;
    }
    document.dispatchEvent(new Event('private-banking-authorized'));
    status('Private workspace ready.');
    try { await readBank(); }
    finally {
      if (new URLSearchParams(location.search).has('oauth_state_id')) setTimeout(() => void run(resumeLink),0);
    }
  }
  field('check-session').onclick = () => void run(authorize);
  let approveAfterTotp = false;
  async function approveHere() {
    try {
      await api('/banking-session/approve','POST');
    } catch (error) {
      if (error.code !== 'BANKING_TOTP_STALE') throw error;
      const {data,error:factorError} = await auth.mfa.listFactors();
      if (factorError) throw factorError;
      factorId = data.totp[0]?.id;
      if (!factorId) throw Error('A verified authenticator is required.');
      approveAfterTotp = true;
      field('approve').hidden = true;
      field('mfa').hidden = false;
      field('mfa').elements.code.focus();
      status('Enter a fresh authenticator code to approve this session.');
      return;
    }
    await authorize();
  }
  field('approve').onclick = () => void run(approveHere);
  field('login').onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      const form = event.currentTarget || field('login');
      const {error} = await auth.signInWithPassword({email: form.elements.email.value, password: form.elements.password.value});
      form.reset();
      if (error) throw error;
      await authorize();
    });
  };
  field('mfa').onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      const form = field('mfa');
      const {error} = await auth.mfa.challengeAndVerify({factorId, code: form.elements.code.value});
      form.reset();
      if (error) throw error;
      if (approveAfterTotp) {
        approveAfterTotp = false;
        await approveHere();
      } else await authorize();
    });
  };
  field('logout').onclick = () => void run(async () => {
    const saved=await window.privateConfirmSave();
    if ((!saved||drafts.size) && !(await flowpayConfirm('Changes are still unsaved. Sign out and discard them?'))) return;
    resetView();
    sessionStorage.removeItem(oauthKey);
    let revoked = false;
    try {
      await api('/banking-session','POST');
      revoked = true;
    } catch { /* Supabase sign-out provides a separate server-side revocation path. */ }
    let signedOut = false;
    try {
      const {error} = await auth.signOut({scope:'local'});
      signedOut = !error;
    } catch { /* The D1 revocation may already have succeeded. */ }
    sessionStorage.removeItem(dbKey);
    if (!revoked && !signedOut) {
      field('login').hidden = false;
      field('logout').hidden = true;
      field('session-reference').hidden = true;
      field('check-session').hidden = true;
      throw Error('Local data cleared. Close access in the private banking database to revoke this session.');
    }
    location.replace('/private-banking');
  });
  auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && ready) {
      resetView();
      location.replace('/private-banking');
    }
  });

  async function readBank() {
    const generation = sessionGeneration;
    const [accountData, usageData, permission] = await Promise.all([
      api('/bank-accounts'), api('/banking-usage'), api('/consent')
    ]);
    const all = new Map();
    let cursor = '';
    for (;;) {
      const page = (await api('/bank-transactions' + cursor)).transactions;
      for (const tx of page) all.set(tx.id, tx);
      if (page.length < 200) break;
      const last = page.at(-1);
      const next = '?' + new URLSearchParams({before_date:last.transaction_date, before_id:last.id});
      if (cursor === next) throw Error('Transaction history could not be loaded.');
      cursor = next;
    }
    if (generation !== sessionGeneration || !ready) return;
    lastRead = Date.now();
    accounts = accountData.accounts;
    usage = usageData;
    transactions = all;
    consent = permission.consents.some(x => x.consent_type === 'bank_connection' && !x.withdrawn_at);
    field('consent').parentElement.hidden = consent;
    window.dispatchEvent(new Event("private-bank-accounts-updated"));
    const matches = financialOnly ? [] : model.automaticMatches(state, [...all.values()]);
    if (matches.length) {
      appendDecisions(matches);
    } else {
      render();
      drawBank();
    }
    document.dispatchEvent(new Event('private-finance-bank-loaded'));
  }
  const refreshStored = () => {
    if (ready && !busy && !document.hidden && Date.now() - lastRead > 30_000) void run(readBank);
  };
  window.addEventListener('focus', refreshStored);
  document.addEventListener('visibilitychange', refreshStored);
  // Reads FlowPay's database only, so an open dashboard can reflect new webhook imports.
  setInterval(refreshStored, 120_000);

  function saveDecision(entry) { appendDecisions([entry]); }
  function appendDecisions(entries) {
    const before = structuredClone(state);
    const at = new Date().toISOString();
    state.bankDecisions = [...(state.bankDecisions || []), ...entries.map(entry => ({...entry, at}))];
    if (!change()) { state = before; return; }
    drawBank();
  }
  window.privateObserveBalance = () => {
    const at = new Date().toISOString();
    delete state.bankAnchor;
    state.bankBalanceMode = 'manual';
    state.manualBalanceAt = at;
    (state.manualBalanceObservations ||= []).push({at, amount: state.balance, accountId: state.bankAccountId || null});
  };
  window.privateTagManualTransaction = row => { if (state.bankAccountId) row.bankAccountId = state.bankAccountId; };
  window.privateCreditCards = () => ready ? accounts.filter(account =>
    account.type === 'credit' && account.subtype === 'credit card' && account.currency === 'USD'
  ) : [];
  const paused = account => usage?.items.some(item => item.id === account.connection_id && item.sync_suspended);
  const balanceAccounts = () => financialOnly ? [] : accounts.map(a =>
    paused(a) ? {...a, available_balance:null} : a);
  window.privateEstimatedBalance = () => model.availableFunds(state, transactions, balanceAccounts());
  window.privateBalanceSource = () => {
    if (financialOnly) {
      const at = guestFormatTimestamp(state.manualBalanceAt);
      return 'Bank updates paused \u00b7 ' + (state.bankAnchor ? 'Estimate from a saved balance' :
        at ? 'Manual estimate as of ' + at : 'Budget estimate \u00b7 Enter a manual balance to update');
    }
    const account = model.availableBalanceAccount(state, balanceAccounts());
    if (account) {
      const timestamp = guestFormatDatabaseTimestamp(account.balance_source === 'plaid_live' ? account.balance_retrieved_at : account.balance_updated_at);
      if (account.balance_source === 'plaid_live') {
        const retrieved = Date.parse(account.balance_retrieved_at);
        const stale = !Number.isFinite(retrieved) || Date.now() - retrieved > 24 * 60 * 60 * 1000;
        return 'Bank available balance from live retrieval' + (timestamp ? '\nLast retrieved: ' + timestamp : '') + (stale ? ' / may be outdated' : '');
      }
      return 'Bank available balance (cached)' + (timestamp ? '\nLast retrieved: ' + timestamp : '');
    }
    if (state.bankBalanceMode !== 'manual' && accounts.some(a => a.type === 'depository' && a.currency === 'USD')) {
      return 'Budget estimate / bank available balance unavailable or account not selected';
    }
    return state.bankAnchor ? 'Estimate from a saved bank balance' :
      state.manualBalanceAt ? 'Estimate from your manual balance' : 'Estimated from manual records';
  };
  const activeDecisions = function* (budget = state) {
    for (const [id, entry] of model.latest(budget.bankDecisions)) {
      const tx = transactions.get(id);
      if (model.validDecision(entry, tx, budget)) yield [entry, tx];
    }
  };
  window.financeAccounts = () => accounts.filter(a=>a.currency==='USD').map(a=>[a.id,a.name+' · '+a.mask]);
  window.financeBank = budget => {
    const decisions = new Map([...activeDecisions(budget)].map(([entry,tx])=>[tx.id,entry]));
    return [...transactions.values()].filter(t=>t.account_id===budget.bankAccountId && !t.pending && t.currency==="USD")
      .map(t=>({...t,match:decisions.get(t.id)}));
  };
  window.privatePaycheckReceived = p => [...activeDecisions()].some(([entry]) =>
    entry.kind === 'paycheck' && entry.target === String(p.id));
  window.privateReceivedPaycheck = p => [...activeDecisions()].find(([entry]) =>
    entry.kind === 'paycheck' && entry.target === String(p.id))?.[1];
  window.privateBillAllocations = (exact, months, budget) => {
    for (const [entry, tx] of activeDecisions(budget)) {
      if (entry.kind !== 'bill') continue;
      const cycle = entry.target.slice(0,-3), amount = model.cents(tx.amount);
      exact.set(entry.target,(exact.get(entry.target) || 0) + amount);
      months.set(cycle,(months.get(cycle) || 0) + amount);
    }
  };

  let plaidScript;
  function loadPlaidLink() {
    if (window.Plaid?.create) return Promise.resolve();
    plaidScript ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
      script.onload = () => window.Plaid?.create ? resolve() : reject(Error('Plaid Link is unavailable.'));
      script.onerror = () => reject(Error('Plaid Link could not load.'));
      document.head.append(script);
    }).catch(error => {
      plaidScript = null;
      throw error;
    });
    return plaidScript;
  }

  async function openLink(connection) {
    if (financialOnly || !usage?.banking_enabled || usage.connection_management !== true || usage.connection_management !== true) throw Error('Bank connections are disabled.');
    await loadPlaidLink();
    if (!consent && !connection) {
      if (!field('consent').checked) throw Error('Review and select the bank data permission.');
      await api('/consent','POST',{agreed:true,consent_type:'bank_connection',policy_version:'private-banking-v1'});
      consent = true;
    }
    const link = await api('/link-token','POST', connection ? {connection_id:connection} : {});
    sessionStorage.setItem(oauthKey, JSON.stringify({linkToken:link.link_token, connection, expires:link.expiration}));
    showLink(link.link_token, connection);
  }
  async function resumeLink() {
    if (financialOnly || !usage?.banking_enabled) return;
    const saved = JSON.parse(sessionStorage.getItem(oauthKey) || 'null');
    if (!saved || Date.parse(saved.expires) <= Date.now()) return status('Bank session expired. Start the connection again.');
    await loadPlaidLink();
    showLink(saved.linkToken, saved.connection, location.href);
  }
  function showLink(token, connection, receivedRedirectUri) {
    const generation = sessionGeneration;
    let handler;
    const close = () => {
      sessionStorage.removeItem(oauthKey);
      if (receivedRedirectUri) history.replaceState(null,'','/private-banking');
      handler?.destroy();
    };
    handler = window.Plaid.create({
      token, ...(receivedRedirectUri ? {receivedRedirectUri} : {}),
      onSuccess(publicToken, metadata) {
        close();
        if (generation !== sessionGeneration || !ready) return;
        void run(async () => {
          if (connection) await api('/reconnect-complete','POST',{connection_id:connection});
          else await api('/exchange-token','POST',{public_token:publicToken,institution_name:metadata.institution?.name});
          await readBank();
          status(connection ? 'Bank sign-in updated.' : 'Bank connected. Transaction history may take time to arrive.');
        });
      },
      onExit(error) { close(); if (error) status('Bank sign-in ended. Try again when ready.'); }
    });
    handler.open();
  }
  field('connect').onclick = () => void run(() => openLink());

  window.privateUpdateEstimate = () => {
    if (!ready) return;
    const latest = model.latest(state.bankDecisions);
    const unresolved = [...latest].filter(([id, entry]) => entry.kind !== 'undo' &&
      !model.validDecision(entry, transactions.get(id), state)).length;
    const unreviewed = [...transactions.values()].filter(tx => tx.account_id === state.bankAccountId &&
      !tx.pending && tx.currency === 'USD' && !model.validDecision(latest.get(tx.id), tx, state)).length;
    field('estimate').textContent = 'Estimated current balance ' + money(effectiveBalance()) +
      ' · Daily Safe to Spend estimate ' + money(safeBreakdown().safe) +
      (state.manualBalanceAt ? ' · Manual observation ' + guestFormatTimestamp(state.manualBalanceAt) : '') +
      (unresolved ? ' · ' + unresolved + ' changed or unavailable matches to review' : '') +
      (unreviewed ? ' · '+unreviewed+' posted transactions to review' : '');
  };
  function drawBank() {
    if (!ready || !usage) return;
    window.privateUpdateEstimate();
    const latest = model.latest(state.bankDecisions);
    const selected = accounts.find(a => a.id === state.bankAccountId);
    const locked = financialOnly || usage.connection_management !== true;
    field('connect').hidden = locked;
    field('consent').parentElement.hidden = locked;
    field('connect').disabled = !usage.banking_enabled;
    const list = field('items');
    list.replaceChildren();
    if (financialOnly) line(list,'Bank updates paused \u00b7 Saved transactions only');
    else if (!usage.banking_enabled) line(list,'Bank connections are disabled. Manual budgeting is available.');
    else if (!usage.items.length) line(list,'No connected banks.');
    for (const item of usage.items) {
      const row = document.createElement('article');
      list.append(row);
      line(row, item.institution_name || 'Connected institution');
      if (item.sync_suspended) {
        const title = item.last_error_code === 'USER_ACCOUNT_REVOKED' ? 'Account access revoked' :
          item.last_error_code.endsWith('_REVOKED') ? 'Access revoked' :
          item.last_error_code === 'INVALID_ACCESS_TOKEN' ? 'Authorization unavailable' : 'Connection unavailable';
        const heading = line(row,title);
        heading.className = 'bank-suspended';
        const icon = document.createElement('span');
        icon.setAttribute('aria-hidden','true');
        icon.textContent = '\u26a0 ';
        heading.prepend(icon);
        line(row,'Automatic updates are paused. ' + (accounts.some(a => a.connection_id === item.id)
          ? 'Your financial history is preserved.' : 'No accounts were imported from this connection.'));
        if (item.last_synced_at) line(row,'Last successful sync ' + guestFormatDatabaseTimestamp(item.last_synced_at));
        continue;
      }
      if (financialOnly) {
        line(row,'Last successful sync ' + (guestFormatDatabaseTimestamp(item.last_synced_at) || 'unavailable'));
        if (item.restore_grant) {
          const once = btn(row,'Sync once', () => void run(async () => {
            if (!await flowpayConfirm('Run one approved sync for ' + item.institution_name + '?')) return;
            const generation = sessionGeneration;
            once.disabled = true;
            once.textContent = 'Syncing\u2026';
            once.setAttribute('aria-busy','true');
            status('Syncing transactions. Automatic updates remain paused.');
            let result;
            try {
              await api('/sync-transactions','POST',{connection_id:item.id,restore_grant:item.restore_grant});
              result = 'Approved sync completed. Automatic updates remain paused.';
            } catch (error) {
              result = error.httpStatus === 403 ? 'Sync not authorized. Review the approval before continuing.' :
                error.httpStatus === 409 ? 'Sync stopped. Review the connection and sync progress before continuing.' :
                'Sync could not be confirmed. Review the result before trying again.';
            }
            if (!ready || generation !== sessionGeneration) return;
            once.removeAttribute('aria-busy');
            once.textContent = 'Review sync status';
            try { await readBank(); }
            catch { result += ' Saved data could not be refreshed.'; }
            if (ready && generation === sessionGeneration) status(result);
          }));
        }
        continue;
      }
      line(row, item.last_error_code === 'ITEM_LOGIN_REQUIRED' ? 'Bank sign-in required' :
        item.last_error_code === 'SYNC_UNAVAILABLE' ? 'Updates temporarily unavailable. A retry is scheduled.' :
        !item.verified_institution ? 'Institution needs verification.' :
        item.sync_pending ? 'Waiting for available updates' : item.last_synced_at ? 'Connected' : 'Waiting for first sync');
      line(row, 'Last successful sync ' + (guestFormatDatabaseTimestamp(item.last_synced_at) || 'pending'));
      const actions = document.createElement('div');
      actions.className = 'bank-actions';
      row.append(actions);
      btn(actions,'Sync transactions', () => void run(async () => {
        try { await api('/sync-transactions','POST',{connection_id:item.id}); }
        finally { if (ready) await readBank(); }
        status('Transaction sync finished. Bank balances may still be cached.');
      })).disabled = !usage.banking_enabled;
      if (!locked) btn(actions,'Reconnect', () => void run(() => openLink(item.id))).disabled = !usage.banking_enabled;
      if (!locked) btn(actions,'Disconnect', () => void run(async () => {
        if (!(await flowpayConfirm('Disconnect this bank and remove its imported records?'))) return;
        await api('/bank-connections/'+item.id,'DELETE');
        await readBank();
        status('Bank disconnected.');
      })).disabled = !usage.banking_enabled;
      if (usage.live_enabled) btn(actions,'Refresh bank balance', () => void run(async () => {
        if (!(await flowpayConfirm('Request a fresh balance for up to $0.10? This may leave transaction history unchanged.'))) return;
        status('Requesting bank balances?');
        await api('/live-balance','POST',{connection_id:item.id,confirmed:true});
        await readBank();
        status('Bank balance retrieval finished. Check the balance source and retrieval time.');
      }));
    }
    drawAccounts(selected);
    drawTransactions(latest);
    drawUsage();
    const history = field('history');
    history.replaceChildren();
    for (const entry of [...(state.bankDecisions || [])].reverse().slice(0,50)) {
      const tx = transactions.get(entry.bankId);
      line(history, guestFormatTimestamp(entry.at) + ' · ' +
        (tx?.merchant_name || tx?.description || 'Bank transaction') + ' · ' +
        ({manual:'Matched to manual entry',paycheck:'Matched to paycheck',bill:'Matched to bill',
          separate:'Kept separate',undo:'Match undone',review:'Returned to review'}[entry.kind] || 'Reviewed'));
    }
    if (!history.childElementCount) line(history,'No reconciliation history yet.');
  }
  function format(value, currencyCode) {
    if (value == null) return 'Unavailable';
    return currencyCode === 'USD' ? money(value) : [value, currencyCode || 'currency unavailable'].join(' ');
  }
  function drawAccounts(selected) {
    const box = field('accounts');
    box.replaceChildren();
    const source = model.availableBalanceAccount(state, balanceAccounts());
    for (const a of accounts) {
      const row = document.createElement('article');
      const label = a.name + (a.mask ? ' ••'+a.mask : '') + ' · ' + (a.subtype || a.type || 'Account');
      box.append(row);
      line(row,label);
      line(row,(paused(a) ? 'Historical balance ' : financialOnly ? 'Cached balance ' : 'Bank-reported current ') + format(a.current_balance,a.currency) +
        ' · available ' + format(a.available_balance,a.currency));
      line(row,a.balance_source === 'plaid_live' ? 'Retrieved from Plaid: ' + (guestFormatDatabaseTimestamp(a.balance_retrieved_at) || 'Time unavailable') :
        'Last retrieved by FlowPay: ' + (guestFormatDatabaseTimestamp(a.balance_updated_at) || 'Time unavailable'));
      if (a.institution_balance_updated_at) line(row,'Institution update: ' + (guestFormatTimestamp(a.institution_balance_updated_at) || 'Time unavailable'));
      if (financialOnly || paused(a)) continue;
      if (a.type !== 'depository' || a.currency !== 'USD') continue;
      if (source?.id === a.id) line(row,'Used for Available Funds. Includes any holds reflected in the stored balance.');
      if (selected?.id === a.id) line(row,'Selected for this budget.');
      else btn(row,'Use for reconciliation', async () => {
        if (state.bankAccountId && !(await flowpayConfirm('Switch the reconciliation account? Review open entries before changing accounts.'))) return;
        const before = structuredClone(state);
        if (state.bankAnchor) state.balance = model.cashEstimate(state, transactions);
        delete state.bankAnchor;
        delete state.bankBalanceMode;
        state.bankAccountId = a.id;
        if (!change()) { state = before; render(); }
        drawBank();
      });
      if (state.bankBalanceMode === 'manual' && Number.isFinite(a.available_balance) &&
          (selected?.id === a.id || (!state.bankAccountId &&
            accounts.filter(account => account.type === 'depository' && account.currency === 'USD').length === 1))) {
        btn(row,'Use bank available balance', () => {
          const before = structuredClone(state);
          delete state.bankBalanceMode;
          if (!change()) { state = before; render(); }
          drawBank();
        });
      }
    }
  }
  function drawUsage() {
    const box = field('usage');
    box.replaceChildren();
    line(box, usage.items.length + ' active Items · ' + money(usage.estimated_active_transactions_cents / 100) + ' estimated monthly Transactions cost');
    line(box, usage.live_requests + ' live requests reserved this UTC month · ' + money(usage.estimated_balance_cents / 100) + ' estimated maximum cost for these requests');
    line(box, 'Limits: ' + usage.limits.item + ' per Item, ' + usage.limits.global + ' total per month, ' + usage.limits.cooldown_seconds + ' seconds between requests per Item.');
    line(box, usage.last_webhook ? 'Latest verified webhook '+guestFormatDatabaseTimestamp(usage.last_webhook.received_at)+' · '+usage.last_webhook.webhook_code : 'No verified webhook received.');
    const errors = usage.items.filter(item => item.last_error_code);
    for (const item of errors) line(box,(item.institution_name || 'Institution') + ' · ' + item.last_error_code);
    line(box,'These estimates are separate from your Plaid invoice.');
    if (usage.live_configured) btn(box,usage.live_enabled ? 'Disable paid requests' : 'Enable paid requests', () => void run(async () => {
      await api('/paid-requests','POST',{enabled:!usage.live_enabled});
      await readBank();
    }));
    if (!usage.live_enabled) line(box,'Paid balance requests are disabled.');
  }
  function drawTransactions(latest) {
    const classifications=window.financeBankClassifications?.(state);
    const box = field('transactions');
    box.replaceChildren();
    for (const [id, entry] of latest) {
      if (transactions.has(id) || entry.kind === 'undo') continue;
      const row = document.createElement('article');
      box.append(row);
      line(row,'A previously reconciled transaction is unavailable or was removed. Its adjustment is paused.');
      btn(row,'Dismiss old match', () => saveDecision({bankId:id,kind:'undo'}));
    }
    for (const tx of [...transactions.values()].slice(0,visibleCount)) {
      const row = document.createElement('article');
      box.append(row);
      line(row,(tx.merchant_name || tx.description || 'Transaction') + ' · ' + format(-tx.amount,tx.currency) +
        ' · ' + guestFormatDate(tx.transaction_date) + (tx.pending ? ' · Pending' : ' · Posted'));
      const match=latest.get(tx.id);
      const key=match?.kind==='manual'?'m:'+match.target:'b:'+tx.id;
      const classification=window.financeBankInflowLabel?.(tx,classifications?.get(key));
      if(classification)line(row,classification);
      const entry = latest.get(tx.id);
      if (model.validDecision(entry,tx,state)) {
        line(row,entry.kind === 'separate' ? 'Kept separate' : 'Matched to '+entry.kind);
        btn(row,'Undo', () => saveDecision({bankId:tx.id,kind:'undo'}));
      } else if (!tx.pending && tx.currency === 'USD' && tx.account_id === state.bankAccountId) {
        if (entry && entry.kind !== 'undo') line(row,'Transaction changed. Review this match again.');
        const controls = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Review transaction';
        controls.append(summary);
        row.append(controls);
        controls.addEventListener('toggle', () => {
          if (controls.open && !controls.querySelector('select')) reconciliationForm(controls,tx,latest);
        });
      }
    }
    if (transactions.size > visibleCount) btn(box,'Show older transactions', () => {
      visibleCount += 40; drawTransactions(latest);
    });
    if (!transactions.size) line(box,'No transactions imported yet.');
  }
  function reconciliationForm(box, tx, latest) {
    const form = document.createElement('form');
    form.innerHTML = '<label>Record <select name="target" required></select></label><label>Effect on this estimate <select name="cash" required><option value="">Choose an option</option><option value="included">Already included in the balance</option><option value="apply">Apply the amount to the balance</option></select></label><button class="fp-ui-btn">Confirm</button>';
    box.append(form);
    if (financialOnly) {
      form.elements.cash.value = 'included';
      form.elements.cash.disabled = true;
      form.elements.cash.labels[0].firstChild.textContent = 'Saved transactions do not change the manual estimate';
    } else if (model.availableBalanceAccount(state, balanceAccounts())) {
      form.elements.cash.labels[0].firstChild.textContent = 'Effect on manual estimate';
    }
    const option = (kind,id,label) => form.elements.target.add(new Option(label, kind + ':' + id));
    option('separate','','Keep as a separate bank transaction');
    const used = (kind,id) => [...latest].some(([bankId, entry]) => entry.kind === kind &&
      entry.target === String(id) && model.validDecision(entry, transactions.get(bankId), state));
    for (const row of state.manualTransactions || []) {
      if (row.bankAccountId && row.bankAccountId !== tx.account_id || used('manual',row.id) ||
          row.type !== (tx.amount > 0 ? 'expense' : 'income') || model.cents(row.amount) !== Math.abs(model.cents(tx.amount))) continue;
      option('manual',row.id,row.name+' · '+guestFormatDate(row.date)+' · manual');
    }
    if (tx.amount < 0) {
      for (const p of state.paychecks) if (!p.taxOnly && !used('paycheck',p.id)) {
        option('paycheck',p.id,p.name+' · '+guestFormatDate(p.date)+' · '+money(p.amount)+' paycheck');
      }
    } else {
      for (const o of billsBetween(plusDays(tx.transaction_date,-31),plusDays(tx.transaction_date,31))) {
        if (!isPaid(o)) option('bill',o.key,o.bill.name+' · '+guestFormatDate(o.date)+' · '+money(guestBillRemaining(o)/100)+' remains');
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      const [kind,target] = form.elements.target.value.split(/:(.*)/s);
      let cash = form.elements.cash.value;
      if (kind === 'manual') {
        const manual = state.manualTransactions.find(row => String(row.id) === target);
        manual.bankAccountId = tx.account_id;
        cash = 'included';
      }
      if (kind === 'paycheck' && state.paychecks.some(p => String(p.id) === target && p.status === 'received')) cash = 'included';
      const manual = kind === 'manual' ? state.manualTransactions.find(row => String(row.id) === target) : null;
      saveDecision({bankId:tx.id, signature:model.signature(tx), kind, target, cash, amount:tx.amount,
        ...(manual ? {manualSignature:model.manualSignature(manual)} : {})});
    };
  }
  document.addEventListener('DOMContentLoaded', () => {
    const toolbar=document.getElementById('fp2-save-status');
    const badge=document.getElementById('guest-save-status');
    if(toolbar&&badge){
      const indicator=document.createElement('span');
      indicator.id='private-save-indicator';
      indicator.setAttribute('aria-label',config.preview?'Temporary fictional workspace':'Authenticated private workspace');
      indicator.append(badge,retries);toolbar.replaceWith(indicator);
      if(config.preview)indicator.title='Fictional saves persist while the preview service is running and can reset on restart.';

    }
    const banner = document.getElementById('guest-banner');
    const heading = banner.querySelector('strong');
    const panel = document.createElement('details');
    panel.id = 'private-budgeting-tools';
    const summary = document.createElement('summary');
    summary.textContent = heading.textContent;
    const dismiss = document.getElementById('guest-banner-dismiss');
    dismiss.addEventListener('click', event => {
      event.stopImmediatePropagation();
      panel.open = false;
    }, {capture: true});
    banner.firstElementChild.remove();
    panel.append(summary, ...banner.childNodes);
    banner.append(panel);
    document.getElementById('guest-settings-guide')?.addEventListener('click', () => { panel.open = true; });
    void run(authorize);
  });
})();
