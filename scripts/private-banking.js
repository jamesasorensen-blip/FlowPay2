'use strict';
(function () {
  const config = privateBankingConfig;
  const model = privateBankingModel;
  const dbKey = 'flowpay-private-banking-auth';
  const oauthKey = 'flowpay-private-banking-link';
  const auth = window.supabase.createClient(config.auth, config.publishableKey, {
    auth: {storage: sessionStorage, storageKey: dbKey, detectSessionInUrl: false}
  }).auth;
  const wellsFargoLogo = 'data:image/webp;base64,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';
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
      <div class="private-match-link"><div><strong>Transaction Matching</strong><p>Review bank activity and match payments to your budget.</p></div><button type="button" class="fp-ui-btn" id="private-review-transactions">Review transactions</button></div>
      <dialog id="private-bank-dialog" aria-labelledby="private-bank-title">
        <div class="private-dialog-head"><h2 id="private-bank-title">Banking Info</h2><button type="button" class="fp-ui-btn" id="private-bank-close" aria-label="Close Banking Info">✕</button></div>
        <div id="private-bank-summary"></div>
        <div id="private-bank-feedback" role="status" aria-live="polite"></div>
        <section class="private-transaction-section">
          <h3>Transactions:</h3><p class="private-bank-muted">Match bank payments to bills or other records in your budget.</p>
          <div class="private-transaction-filters">
            <label class="private-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" id="private-transaction-search" aria-label="Search transactions" placeholder="Search transactions…"></label>
            <label class="private-filter"><i class="fa-solid fa-filter" aria-hidden="true"></i><select id="private-transaction-filter" aria-label="Filter transactions"><option value="all">All transactions</option><option value="deposit">Deposits</option><option value="withdrawal">Withdrawals</option><option value="cash">Cash deposits</option><option value="mobile">Mobile deposits</option><option value="reversed">Reversed payments</option><option value="zelle">Zelle</option><option value="venmo">Venmo</option><option value="recurring">Recurring Bills</option><option value="purchase">Purchases (not bills)</option><option value="review">Needs Review</option></select></label>
          </div>
          <details id="private-purchase-rules-panel"><summary>Remembered transactions</summary><div id="private-purchase-rules"></div></details><p id="private-transaction-count" class="private-bank-muted" role="status" aria-live="polite"></p><div id="private-transactions"></div>
        </section>
      </dialog>
      <details><summary>Transaction Match History</summary><div id="private-history"></div></details>
      <details><summary>Plaid usage</summary><div id="private-usage"></div></details>
      </details>
    </div>`;
  document.body.prepend(root);
  const field = id => root.querySelector('#private-' + id);
  // Keep the modal outside the collapsible Banking tools section.
  field('content').append(field('bank-dialog'));
  let modalAccountId = null, modalInvoker = null;
  const bankBar = document.createElement('div');
  bankBar.id = 'private-institution-bar';
  bankBar.hidden = true;
  bankBar.innerHTML = '<span>Institution:</span><span id="private-institution-logo"></span><button type="button" class="fp-ui-btn" id="private-bank-info"><i class="fa-solid fa-building-columns" aria-hidden="true"></i> Banking Info <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>';
  function openBankInfo(review = false) {
    if (!ready) return;
    const dialog = field('bank-dialog');
    modalInvoker = document.activeElement;
    modalAccountId = dashboardAccount()?.id || null;
    field('transaction-search').value = '';
    field('transaction-filter').value = review ? 'review' : 'all';
    visibleCount = 40;
    drawBankInfo();
    drawTransactions(model.latest(state.bankDecisions));
    field('bank-feedback').textContent = '';
    if (!dialog.open) dialog.showModal();
    field('bank-close').focus({preventScroll:true});
  }
  field('bank-close').onclick = () => field('bank-dialog').close();
  field('bank-dialog').addEventListener('click', event => {if(event.target === field('bank-dialog')) {const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.target.close();}});
  field('bank-dialog').addEventListener('close', () => {if (modalInvoker?.isConnected) modalInvoker.focus({preventScroll:true}); modalInvoker=null;});
  field('review-transactions').onclick = () => openBankInfo(true);
  bankBar.querySelector('#private-bank-info').onclick = () => openBankInfo();
  window.financeOpenReconciliation = () => { openBankInfo(true); };
  const status = message => { field('status').textContent = message; if(field('bank-dialog').open) field('bank-feedback').textContent=message; };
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
    if(field('bank-dialog').open)field('bank-dialog').close();
    field('bank-summary').replaceChildren();
    field('transactions').replaceChildren();
    field('history').replaceChildren();
    field('bank-feedback').textContent='';
    bankBar.hidden=true;
    bankBar.querySelector('#private-institution-logo').replaceChildren();
    modalAccountId=null;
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
  window.privateReadUpdate=async()=>{
    const response=await fetch('/flowpay-version.json',{cache:'no-store',credentials:'same-origin'});
    if(!response.ok)throw Error('Version unavailable');
    return (await response.json()).version;
  };
  window.privatePrepareUpdate=async()=>{
    if(!ready||drafts.size||financeSaving)return false;
    if(!await window.privateConfirmSave())return false;
    return !unsaved()&&!saveQueue?.status().error&&!financeError;
  };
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

  function saveDecision(entry,mutate) { return appendDecisions([entry],mutate,true); }
  function appendDecisions(entries,mutate,learn=false) {
    const before=structuredClone(state), affected=new Map(), at=new Date().toISOString();
    const mark=(id,apply)=>affected.set(id,Boolean(affected.get(id))||apply);
    mutate?.(state);
    state.bankDecisions=[...(state.bankDecisions||[])];
    function append(batch){
      const previous=model.latest(state.bankDecisions);
      for(const entry of batch){
        const old=previous.get(entry.bankId);
        // Only an explicit undo or replacement rolls back a learned forecast. A temporarily
        // missing/changed bank record must not replace the last displayed recurring amount.
        if(old?.kind==='bill'&&old.complete===true&&entry.kind!=='review'&&
          !(entry.kind==='bill'&&entry.complete===true&&model.billId(entry.target)===model.billId(old.target))){
          const id=model.billId(old.target), bill=state.bills?.find(b=>String(b.id)===id);
          // Undoing an older match must not roll back a newer bank-confirmed estimate.
          if(bill?.bankAmountSource?.bankId===entry.bankId)mark(id,false);
        }
        if(entry.kind==='bill'&&entry.complete===true)mark(model.billId(entry.target),true);
      }
      state.bankDecisions.push(...batch.map(entry=>({...entry,at})));
    }
    append(entries);
    if(learn&&!financialOnly){
      const bill=entries.some(entry=>entry.kind==='bill'&&entry.complete===true);
      const purchase=entries.some(entry=>entry.kind==='purchase'&&model.rememberedPurchase(transactions.get(entry.bankId),state));
      const separate=entries.some(entry=>entry.kind==='separate'&&entry.rememberSeparate===true);
      if(bill||purchase||separate){
        const additional=model.automaticMatches(state,[...transactions.values()]).filter(entry=>
          (bill&&entry.kind==='bill')||(purchase&&entry.kind==='purchase')||(separate&&entry.kind==='separate'));
        append(additional);
      }
    }
    for(const [id,newMatch] of affected)model.updateRecurringBillAmount(state,transactions,id,newMatch);
    if(!change()){state=before;render();drawBank();return false;}
    drawBank();
    return true;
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
  window.privateMatchedBillAmount = occurrence => model.fullBillAmount(state,transactions,occurrence);
  window.privateHistoricalBillOccurrences = (bill,start,end) => model.historicalBillOccurrences(state,transactions,bill,start,end);
  window.privateBillAllocations = (exact, months, budget) => {
    for (const [entry, tx] of activeDecisions(budget)) {
      if (entry.kind !== 'bill') continue;
      const cycle = model.billId(entry.target)+'|'+model.occurrenceDate(entry.target).slice(0,7), amount = model.cents(tx.amount);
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
    field('review-transactions').textContent='Review transactions'+(unreviewed?' ('+unreviewed+')':'');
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
      const syncButton = btn(actions,'Sync transactions', () => void run(async () => {
        try { await api('/sync-transactions','POST',{connection_id:item.id}); }
        finally { if (ready) await readBank(); }
        status('Transaction sync finished. Bank balances may still be cached.');
      }));
      syncButton.disabled = !usage.banking_enabled;
      syncButton.dataset.bankSync = item.id;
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
    drawBankInfo();
    drawTransactions(latest);
    drawUsage();
    const history = field('history');
    history.replaceChildren();
    for (const entry of [...(state.bankDecisions || [])].reverse().slice(0,50)) {
      const tx = transactions.get(entry.bankId);
      line(history, guestFormatTimestamp(entry.at) + ' · ' +
        (tx?.merchant_name || tx?.description || 'Bank transaction') + ' · ' +
        ({manual:'Matched to manual entry',paycheck:'Matched to paycheck',bill:entry.correctedPosting?'Corrected to posted bank date or amount':entry.automatic?'Automatically matched recurring bill':'Matched to bill',
          separate:'Kept separate',purchase:'Purchase (not a bill)',undo:'Match undone',review:'Returned to review'}[entry.kind] || 'Reviewed'));
    }
    if (!history.childElementCount) line(history,'No transaction match history yet.');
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
      else btn(row,'Use for Transaction Matching', async () => {
        if (state.bankAccountId && !(await flowpayConfirm('Switch the account used for transaction matching? Review open entries before changing accounts.'))) return;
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
  function dashboardAccount() {
    return model.availableBalanceAccount(state, balanceAccounts()) || accounts.find(a=>a.id===state.bankAccountId) ||
      (accounts.filter(a=>a.type==='depository'&&a.currency==='USD').length===1 ? accounts.find(a=>a.type==='depository'&&a.currency==='USD') : null);
  }
  function accountInstitution(account) {return usage?.items?.find(x=>x.id===account?.connection_id);}
  function institutionLogo(target, name) {
    target.replaceChildren();
    if (/^wells fargo(?: bank)?$/i.test(name||'')) {
      const img=document.createElement('img');img.src=wellsFargoLogo;img.alt='Wells Fargo';img.className='private-wf-logo';target.append(img);
    } else {target.textContent=name||'Not selected';}
  }
  function drawBankInfo() {
    if(!ready)return;
    const source=dashboardAccount(), sourceItem=accountInstitution(source);
    bankBar.hidden=false;
    institutionLogo(bankBar.querySelector('#private-institution-logo'),sourceItem?.institution_name);
    const box=field('bank-summary');box.replaceChildren();
    const account=accounts.find(a=>a.id===modalAccountId)||source||null;
    modalAccountId=account?.id||null;
    const item=accountInstitution(account);
    const info=document.createElement('div');info.className='private-bank-summary-row';box.append(info);
    const logo=document.createElement('span');logo.className='private-bank-logo';
    if(item?.institution_name&&/^wells fargo(?: bank)?$/i.test(item.institution_name)){institutionLogo(logo,item.institution_name);info.append(logo);}
    const detail=document.createElement('div');detail.className='private-bank-detail';info.append(detail);
    const heading=document.createElement('div');heading.className='private-bank-heading';detail.append(heading);
    const name=document.createElement('strong');name.textContent=item?.institution_name||'No bank selected';heading.append(name);
    const badge=document.createElement('span');badge.className='private-connection-status';heading.append(badge);
    const blocked=!item||!!item.sync_suspended||['ITEM_LOGIN_REQUIRED','INVALID_ACCESS_TOKEN','USER_ACCOUNT_REVOKED','USER_PERMISSION_REVOKED','ITEM_NOT_FOUND'].includes(item.last_error_code);
    const waiting=!blocked&&(financialOnly||!usage?.banking_enabled||!item.verified_institution||!item.last_synced_at||item.sync_pending||item.last_error_code==='SYNC_UNAVAILABLE');
    badge.textContent=blocked?'✕ Disconnected':waiting?'! Updates paused or pending':'✓ Connected';
    badge.dataset.status=blocked?'disconnected':waiting?'pending':'connected';
    if(account) {
      const subtype=account.subtype||account.type||'Account';
      const label=subtype.charAt(0).toUpperCase()+subtype.slice(1);
      line(detail,account.name+(account.mask?' ...'+account.mask:'')+' ('+label+(label.toLowerCase().endsWith('account')?'':' Account')+')');
      const timestamp=guestFormatDatabaseTimestamp(account.balance_source==='plaid_live'?account.balance_retrieved_at:account.balance_updated_at);
      line(detail,'Last retrieved by FlowPay: '+(timestamp||'Not available')).className='private-bank-muted';
    } else line(detail,'Connect or select a bank account in Banking tools.').className='private-bank-muted';
    const sync=Array.from(field('items').querySelectorAll('[data-bank-sync]')).find(b=>b.dataset.bankSync===item?.id);
    if(sync&&!blocked&&!financialOnly)btn(info,'Sync transactions',()=>{field('bank-feedback').textContent='Syncing transactions…';sync.click();}).disabled=sync.disabled;
    if(accounts.length>1){
      const label=document.createElement('label');label.className='private-bank-account-picker';label.textContent='Account ';
      const select=document.createElement('select');select.setAttribute('aria-label','Bank account');
      for(const a of accounts)select.add(new Option(a.name+(a.mask?' ...'+a.mask:''),a.id));
      select.value=modalAccountId||'';label.append(select);box.append(label);
      select.onchange=()=>{modalAccountId=select.value;visibleCount=40;drawBankInfo();drawTransactions(model.latest(state.bankDecisions));};
    }
  }
  const filterTransactions=()=>{visibleCount=40;drawTransactions(model.latest(state.bankDecisions));};
  field('transaction-search').addEventListener('input',filterTransactions);
  field('transaction-filter').addEventListener('change',filterTransactions);
  function drawPurchaseRules() {
    const box=field('purchase-rules'), rules=state.bankPurchaseRules||[];
    box.replaceChildren();
    const separate=model.separateRules(state);
    if(!rules.length&&!separate.length)line(box,'No remembered transactions yet.').className='private-bank-muted';
    for(const rule of rules){
      const row=document.createElement('div');box.append(row);
      let accountId;try{[accountId]=JSON.parse(rule.key)}catch{}
      const account=accounts.find(a=>a.id===accountId);
      line(row,(rule.label||'Purchase')+(account?' · '+account.name:''));
      btn(row,'Stop remembering',()=> {
        if(appendDecisions([],budget=>{budget.bankPurchaseRules=(budget.bankPurchaseRules||[]).filter(r=>r.key!==rule.key)}))
          status('Future matching purchases will need review. Previously confirmed purchases stay classified.');
      });
    }
    for(const rule of separate){
      const row=document.createElement('div');box.append(row);
      let accountId,direction;try{[accountId,direction]=JSON.parse(rule.key)}catch{}
      const account=accounts.find(a=>a.id===accountId);
      line(row,(rule.label||'Transaction')+(account?' · '+account.name:'')+
        (direction===1?' · Withdrawals':' · Deposits')+' · Separate transactions');
      btn(row,'Stop remembering',()=>{
        if(appendDecisions([],budget=>model.disableSeparateRule(budget,rule.key)))
          status('Future matching transactions and automatic matches will need review. Your confirmed matches stay classified.');
      });
    }
  }
  function drawTransactions(latest) {
    drawPurchaseRules();
    const classifications=window.financeBankClassifications?.(state);
    const box = field('transactions');
    box.replaceChildren();
    for (const [id, entry] of latest) {
      if (transactions.has(id) || entry.kind === 'undo') continue;
      const row = document.createElement('article');
      box.append(row);
      line(row,'A previously matched transaction is unavailable or was removed. Its adjustment is paused.');
      btn(row,'Dismiss old match', () => saveDecision({bankId:id,kind:'undo'}));
    }
    const filter = field('transaction-filter').value, query=field('transaction-search').value;
    const filtered=[...transactions.values()].filter(tx=>(!modalAccountId||tx.account_id===modalAccountId)&&model.transactionMatchesFilter(tx,latest.get(tx.id),state,filter,query));
    field('transaction-count').textContent=filtered.length+' transaction'+(filtered.length===1?'':'s');
    for (const tx of filtered.slice(0,visibleCount)) {
      const row = document.createElement('article');
      box.append(row);
      row.className='private-transaction-row';
      const header=document.createElement('div');header.className='private-transaction-row-head';row.append(header);
      const icon=document.createElement('span');icon.className='private-transaction-icon';icon.dataset.inflow=String(tx.amount<0);
      icon.innerHTML=tx.amount<0?'<i class="fa-solid fa-arrow-down" aria-hidden="true"></i>':'<i class="fa-solid fa-arrow-up" aria-hidden="true"></i>';header.append(icon);
      const desc=document.createElement('div');desc.className='private-transaction-desc';header.append(desc);
      const title=document.createElement('strong');title.textContent=tx.merchant_name||tx.description||'Transaction';desc.append(title);
      line(desc,guestFormatDate(tx.transaction_date)+(tx.pending?' · Pending':' · Posted')+(tx.description&&tx.description!==tx.merchant_name?' · '+tx.description:'')).className='private-bank-muted';
      const amount=document.createElement('strong');amount.className='private-transaction-amount';amount.dataset.inflow=String(tx.amount<0);
      amount.textContent=(tx.amount<0?'+':tx.amount>0?'−':'')+format(Math.abs(tx.amount),tx.currency);header.append(amount);
      const match=latest.get(tx.id);
      const key=match?.kind==='manual'?'m:'+match.target:'b:'+tx.id;
      const classification=window.financeBankInflowLabel?.(tx,classifications?.get(key));
      if(classification)line(row,classification);
      const entry = latest.get(tx.id);
      if (model.validDecision(entry,tx,state)) {
        const bill=entry.kind==='bill'?state.bills?.find(b=>String(b.id)===entry.target.split('|')[0]):null;
        const message=entry.kind==='purchase'?'✓ Purchase · not a bill'+(entry.automatic?' (remembered)':''):
          entry.kind==='separate'?'✓ Kept separate'+(entry.automatic?' (remembered)':''):
          entry.kind==='bill'&&entry.complete===true?'✓ '+(bill?.name||'Bill')+' paid · '+money(tx.amount)+' posted'+(entry.automatic?' · Auto-matched':''):
          '✓ Matched to '+(bill?.name||entry.kind);
        line(row,message).className='private-match-status';
        if(entry.kind==='bill'&&model.validDay(model.occurrenceDate(entry.target)))
          line(row,(entry.historical?'Historical payment posted ':'Applies to bill due ')+guestFormatDate(model.occurrenceDate(entry.target))).className='private-bank-muted';
        if(entry.kind==='bill'&&entry.complete===true&&bill?.bankAmountSource?.bankId===tx.id&&model.cents(bill.amount)===bill.bankAmountSource.amountCents)
          line(row,'Recurring amount updated to '+money(bill.amount)).className='private-bank-muted';
        btn(row,entry.kind==='purchase'?'Review again':'Undo match', () => saveDecision({bankId:tx.id,kind:'undo'}));
        if(entry.kind==='bill'&&entry.complete===true&&model.recurringBill(bill)){
          const disabled=model.autoBillDisabled(state,bill), id=String(bill.id);
          btn(row,disabled?'Enable automatic matching':'Stop automatic matching',()=>{
            if(appendDecisions([],budget=>{
              const off=(budget.bankAutoBillMatchingDisabled||[]).filter(x=>String(x)!==id);
              if(!disabled)off.push(id);
              budget.bankAutoBillMatchingDisabled=off;
            }))status(disabled?'Automatic matching enabled for future posted payments.':'Future payments for this bill will need review.');
          });
        }
      } else if (!tx.pending && tx.currency === 'USD' && tx.account_id === state.bankAccountId) {
        if(entry && entry.kind!=='undo')line(row,entry.kind==='bill'&&!model.postedPeriodMatches(entry.target,tx.transaction_date)?
          'The previous match was for a different posting month. Select a bill from this transaction’s posted month.':'Transaction changed. Review this match again.');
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
    if (filtered.length > visibleCount) btn(box,'Show older transactions', () => {
      visibleCount += 40; drawTransactions(latest);
    });
    if (!filtered.length) line(box,transactions.size?'No transactions match this search.':'No transactions imported yet.').className='private-bank-empty';
  }
  function reconciliationForm(box, tx, latest) {
    const form = document.createElement('form');
    form.innerHTML = '<label>Record <select name="target" required></select></label><label hidden class="private-bill-mode">Payment type <select name="billMode"><option value="full">Full bill — mark paid and update recurring amount</option><option value="partial">Partial payment — keep recurring amount</option></select></label><label hidden class="private-purchase-remember"><input type="checkbox" name="remember"> <span>Remember matching transactions on this account</span></label><p class="private-bank-muted" role="status"></p><label>Effect on this estimate <select name="cash" required><option value="">Choose an option</option><option value="included">Already included in the balance</option><option value="apply">Apply the amount to the balance</option></select></label><button class="fp-ui-btn">Confirm match</button>';
    box.append(form);
    if (financialOnly) {
      form.elements.cash.value = 'included';
      form.elements.cash.disabled = true;
      form.elements.cash.labels[0].firstChild.textContent = 'Saved transactions do not change the manual estimate';
    } else if (model.availableBalanceAccount(state, balanceAccounts())) {
      form.elements.cash.value = 'included';
      form.elements.cash.labels[0].firstChild.textContent = 'Effect on manual estimate';
    }
    const option = (kind,id,label) => form.elements.target.add(new Option(label, kind + ':' + id));
    option('separate','','Keep as a separate bank transaction');
    if(tx.amount>0)option('purchase','','Purchase — not a bill');
    const used = (kind,id) => [...latest].some(([bankId, entry]) => entry.kind === kind &&
      entry.target === String(id) && model.validDecision(entry, transactions.get(bankId), state));
    for (const row of state.manualTransactions || []) {
      if (row.bankAccountId && row.bankAccountId !== tx.account_id || used('manual',row.id) ||
          row.type !== (tx.amount > 0 ? 'expense' : 'income') || model.cents(row.amount) !== Math.abs(model.cents(tx.amount))) continue;
      option('manual',row.id,row.name+' · '+guestFormatDate(row.date)+' · manual');
    }
    const candidateBills=new Map();
    if (tx.amount < 0) {
      for (const p of state.paychecks) if (!p.taxOnly && !used('paycheck',p.id)) {
        option('paycheck',p.id,p.name+' · '+guestFormatDate(p.date)+' · '+money(p.amount)+' paycheck');
      }
    } else {
      const range=model.postedMonthRange(tx.transaction_date);
      const scheduled=range?billsBetween(range.start,range.end):[], keys=new Set(scheduled.map(o=>o.key));
      const historical=(state.bills||[]).flatMap(b=>model.postedBillOccurrences(b,tx.transaction_date).filter(o=>o.historical&&!keys.has(o.key)));
      const occurrences=[...scheduled,...historical].sort((a,b)=>
        Math.abs(Date.parse(a.date)-Date.parse(tx.transaction_date))-Math.abs(Date.parse(b.date)-Date.parse(tx.transaction_date))||a.date.localeCompare(b.date));
      for (const o of occurrences) {
        const matches=model.billOccurrenceMatches(state,transactions,o);
        if(matches.some(({entry})=>entry.complete===true)||(matches.length&&(isPaid(o)||o.historical)))continue;
        candidateBills.set(o.key,o);
        option('bill',o.key,o.bill.name+' · '+guestFormatDate(o.date)+' · '+money(o.bill.amount)+(o.historical?' · historical payment':isPaid(o)?' · manually paid':' scheduled'));
      }
    }
    const selectTarget=()=>form.elements.target.value.split(/:(.*)/s);
    const billMode=form.elements.billMode, remember=form.elements.remember, note=form.querySelector('p');
    function describe(){
      const [kind,target]=selectTarget(), o=candidateBills.get(target);
      billMode.parentElement.hidden=kind!=='bill';
      remember.parentElement.hidden=!(kind==='purchase'&&model.purchaseRuleKey(tx)||kind==='separate'&&model.separateRuleKey(tx));
      remember.parentElement.querySelector('span').textContent=kind==='purchase'?'Remember future purchases from this merchant on this account':'Remember matching transactions on this account';
      if(kind==='separate'){
        note.textContent=!remember.parentElement.hidden&&remember.checked?'Matching posted transactions will be kept separate now and in the future, unless they could also be bills.':'This transaction will be kept separate without marking a bill paid.';
      }else if(kind==='purchase'){
        note.textContent='This will remove the purchase from Needs Review without marking a bill paid.';
      }else if(kind==='bill'&&o){
        const priorPayments=model.billOccurrenceMatches(state,transactions,o);
        billMode.options[0].disabled=priorPayments.length>0;
        billMode.options[1].disabled=!!o.historical;
        if(o.historical)billMode.value='full';
        else if(priorPayments.length)billMode.value='partial';
        note.textContent=billMode.value==='partial'? 'Apply only this payment to the selected bill. Its recurring amount stays unchanged.':
          (o.historical?'Record this historical bill payment using ':'Mark the bill due '+guestFormatDate(o.date)+' paid using ')+money(tx.amount)+' posted '+guestFormatDate(tx.transaction_date)+
          '. '+(model.cents(o.bill.amount)!==model.cents(tx.amount)?'Update the recurring estimate from '+money(o.bill.amount)+' to '+money(tx.amount)+' when this is the newest posted payment. ':'')+'The scheduled due date stays unchanged.'+
          (model.autoBillDisabled(state,o.bill)?' Automatic matching for future payments is disabled.':' Future unambiguous payments from this merchant may be matched automatically.');
      }else note.textContent=tx.amount>0?(candidateBills.size?'Bill choices use the transaction’s posted month.':'No eligible unpaid or manually paid bill occurs in the transaction’s posted month. Check its first due date.'):'';
    }
    function resetRemember(){remember.checked=selectTarget()[0]==='separate'&&!!model.separateRuleKey(tx);}
    form.elements.target.addEventListener('change',()=>{billMode.value='full';resetRemember();describe()});
    remember.addEventListener('change',describe);
    billMode.addEventListener('change',describe);resetRemember();describe();
    form.onsubmit = event => {
      event.preventDefault();
      const [kind,target]=selectTarget(), current=transactions.get(tx.id);
      if(!current||model.signature(current)!==model.signature(tx)||current.pending||current.account_id!==state.bankAccountId||current.currency!=='USD'){
        status('This transaction changed. Review its current posted details.');drawTransactions(model.latest(state.bankDecisions));return;
      }
      let cash=form.elements.cash.value;
      const complete=kind==='bill'&&billMode.value==='full';
      if(kind==='bill'){
        const selected=candidateBills.get(target);
        const o=selected&&(billsBetween(selected.date,selected.date).find(row=>row.key===target)||
          (selected.historical&&model.postedBillOccurrences(state.bills.find(b=>String(b.id)===String(selected.bill.id)),current.transaction_date).find(row=>row.key===target&&row.historical)));
        if(!o||!model.postedPeriodMatches(target,current.transaction_date)||model.billOccurrenceMatches(state,transactions,o).some(({entry})=>entry.complete===true)||
          (complete&&model.billOccurrenceMatches(state,transactions,o).length)){
          status('This bill payment changed. Review the current bill before matching.');drawTransactions(model.latest(state.bankDecisions));return;
        }
      }
      const manual=kind==='manual'?state.manualTransactions.find(row=>String(row.id)===target):null;
      if(kind==='manual'&&!manual){status('This manual entry is unavailable.');return;}
      if(kind==='manual')cash='included';
      if(kind==='paycheck'&&state.paychecks.some(p=>String(p.id)===target&&p.status==='received'))cash='included';
      const manualSignature=manual?model.manualSignature({...manual,bankAccountId:tx.account_id}):null;
      const rememberSeparate=kind==='separate'&&remember.checked&&!!model.separateRuleKey(tx);
      const saved=saveDecision({bankId:tx.id,signature:model.signature(tx),kind,target,cash,amount:tx.amount,
        ...(kind==='separate'?{rememberSeparate}:{}),...(kind==='bill'?{complete,historical:!!candidateBills.get(target)?.historical}:{}),...(manual?{manualSignature}:{})},budget=>{
        if(manual)manual.bankAccountId=tx.account_id;
        if(kind==='purchase'&&remember.checked)model.setPurchaseRule(budget,tx,true);
        if(rememberSeparate)model.setSeparateRule(budget,tx);
      });
      if(saved)status(kind==='bill'&&complete?'Bill marked paid using the posted bank amount. Recurring bills and cash-flow estimates updated.':
        kind==='purchase'?'Purchase classified as not a bill.':rememberSeparate?'Separate transaction saved. Matching transactions remembered.':'Transaction match saved.');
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
    const balanceSource=document.getElementById('flowpay-balance-source');
    balanceSource?.parentElement?.parentElement?.append(bankBar);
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

