import {readFileSync, writeFileSync} from 'node:fs';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function replaceOnce(text, from, to) {
  if (!text.includes(from)) throw new Error('Guest build source marker missing: '+from.slice(0,80));
  return text.replace(from,to);
}
const dateRuntime=readFileSync(new URL('./guest-date-format.txt',import.meta.url),'utf8');
let html=source;
html=html.replaceAll('Active Month Bills','Total Remaining Unpaid Bills');
const authStart=html.indexOf('<!-- Supabase Auth integration:');
const authEnd=html.indexOf('<!-- End FlowPay Plaid Sandbox -->');
if(authStart<0||authEnd<authStart)throw new Error('Integration boundaries changed');
html=html.slice(0,authStart)+html.slice(authEnd+'<!-- End FlowPay Plaid Sandbox -->'.length);
html=html.replace(/<script src="[^"]*supabase[^"]*"[^>]*><\/script>/g,'');
html=html.replace(/<link rel="manifest"[^>]*>/g,'');
html=html.replace(/<script src="https:\/\/unpkg.com\/lucide@latest"><\/script>/g,'');
html=replaceOnce(html,'<head>',`<head>
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://cdnjs.cloudflare.com; font-src https://cdnjs.cloudflare.com; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'; manifest-src 'none'">
<script>
let guestBudgetRead=false, guestBudgetRaw=null, guestBudgetBlocked=false;
const guestStorage={
 getItem(key){try{const raw=localStorage.getItem('flowpay_guest_v2:'+key);if(key==='budget'){guestBudgetRead=true;guestBudgetRaw=raw;if(raw!==null){try{const parsed=JSON.parse(raw);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||typeof parsed.balance!=='number'||!Number.isFinite(parsed.balance))throw Error('Invalid budget')}catch{guestBudgetBlocked=true;throw Error('Saved budget requires recovery')}}}return raw}catch(e){if(key==='budget'){guestBudgetBlocked=true;throw e}return null}},
 setItem(key,value){if(key==='budget'){if(!guestBudgetRead||guestBudgetBlocked)throw Error('Budget storage requires recovery');const current=localStorage.getItem('flowpay_guest_v2:'+key);if(current!==guestBudgetRaw){guestBudgetBlocked=true;throw Error('Budget changed in another tab')}if(current===value)return;if(current!==null)localStorage.setItem('flowpay_guest_v2:autosave-backup',current);localStorage.setItem('flowpay_guest_v2:'+key,value);guestBudgetRaw=value;return}localStorage.setItem('flowpay_guest_v2:'+key,value)},
 removeItem(key){localStorage.removeItem('flowpay_guest_v2:'+key)}
};
${dateRuntime}
window.flowpayActiveUserId='guest-local-v2';
</script>`);
html=html.replace(/<title>[^<]*<\/title>/,'<title>FlowPay — Guest workspace</title>');
// Remove credential-related code entirely. Guest mode never impersonates a signed-in session.
const credentialStart=html.indexOf('async function hashSecret(');
const credentialEnd=html.indexOf('function monthOptions(',credentialStart);
if(credentialStart<0||credentialEnd<0)throw new Error('Core auth boundaries changed');
html=html.slice(0,credentialStart)+html.slice(credentialEnd);
const initStart=html.indexOf('function init(){');
const navigationStart=html.indexOf("bind('hamburger-menu-btn'",initStart);
if(initStart<0||navigationStart<0)throw new Error('Core init boundaries changed');
html=html.slice(0,initStart)+`function init(){load();theme();monthOptions('bills-month-select',selectedMonth);monthOptions('calendar-month-select',calendarMonth);$('calc-pay-date').value=day();$('bill-due-date').value=day();reorder();
bind('btn-settings','click',()=>openModal('modal-settings'));
`+html.slice(navigationStart);
html=replaceOnce(html,"function load(){try{const x=JSON.parse(localStorage.getItem('flowpay_state')||'{}');", "function load(){try{const x=JSON.parse(guestStorage.getItem('budget')||'null')||guestSample();");
html=replaceOnce(html,"function save(){try{if(window.flowpayActiveUserId)localStorage.setItem('flowpay_state_user_'+window.flowpayActiveUserId,JSON.stringify(state));window.flowpayCloudChanged?.()}catch{toast('Unable to save browser data. Check storage settings.',true)}}", "function save(){try{guestStorage.setItem('budget',JSON.stringify(state));$('guest-save-status').textContent='Saved in this browser only';}catch{ $('guest-save-status').textContent='Not saved — browser storage unavailable';toast('Browser storage is unavailable. Keep this page open or export a backup.',true)}}");
html=replaceOnce(html,"if(storageNotice)storageNotice.textContent='Data is account-scoped; see cloud sync status for details.';$('auth-subtitle').textContent='Local browser account; not cloud-secured.';updateBiometricUI();calcPreview();render()", "if(storageNotice)storageNotice.textContent='Guest workspace — saved only in this browser.';calcPreview();render()");
html=html.replace(/\['↗ Bank transactions',\(\)=>view\('transactions'\)\]/g,"['↗ Manual activity',()=>view('transactions')]");
html=replaceOnce(html,"if(btn)btn.click();else toast('Connect a Sandbox bank to view transactions.',true);","if(btn)btn.click();else {switchPage('guest-activity');renderGuestActivity();}");
html=replaceOnce(html,"['Connect a bank (optional)',()=>{$id('app-sidebar')?.classList.remove('-translate-x-full');$id('sidebar-overlay')?.classList.remove('hidden')}]","['Enter your own starting balance',()=>$id('open-balance-btn')?.click()]");
html=html.replaceAll("label.textContent='Cloud sync enabled'","label.textContent='Local guest workspace'");
html=html.replace('function load(){','function loadGuestBudget(){').replace('function init(){load();','function init(){');
html=html.replace(/localStorage/g,'guestStorage');
// The adapter is the sole direct browser-storage access; all app reads/writes are namespaced.
html=html.replaceAll("return guestStorage.getItem('flowpay_guest_v2:'+key)","return localStorage.getItem('flowpay_guest_v2:'+key)").replaceAll("guestStorage.setItem('flowpay_guest_v2:'+key,value)","localStorage.setItem('flowpay_guest_v2:'+key,value)").replaceAll("guestStorage.removeItem('flowpay_guest_v2:'+key)","localStorage.removeItem('flowpay_guest_v2:'+key)");
// Restore native storage access inside the guarded adapter only.
const adapterStart=html.indexOf('const guestStorage={');
const adapterEnd=html.indexOf('\n};',adapterStart)+3;
if(adapterStart<0||adapterEnd<3)throw new Error('Guest storage adapter missing');
html=html.slice(0,adapterStart)+html.slice(adapterStart,adapterEnd).replaceAll('guestStorage.getItem(', 'localStorage.getItem(').replaceAll('guestStorage.setItem(', 'localStorage.setItem(').replaceAll('guestStorage.removeItem(', 'localStorage.removeItem(')+html.slice(adapterEnd);
html=replaceOnce(html,'<!-- AUTHENTICATION & REGISTRATION MODAL GATE -->','<!-- Guest workspace: no authentication controls -->');
html=html.replace(/<div id="auth-modal"[\s\S]*?(?=    <!--)/,'');
html=html.replace(/<div id="modal-settings"[\s\S]*?(?=    <!-- SAFE TO SPEND)/,`<div id="modal-settings" class="fixed inset-0 bg-slate-950/80 z-[110] hidden items-center justify-center p-4">
<div class="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4">
<h2 class="font-bold text-lg">Guest workspace settings</h2>
<p class="text-sm">Your entries stay in this browser. They are not encrypted, backed up online, or shared with the FlowPay owner. Anyone using this browser profile can view them. Bank linking and account security require a signed-in account.</p>
<button type="button" id="guest-export" class="fp-ui-btn">Export my guest budget</button>
<button type="button" class="close-modal-btn fp-ui-btn">Close</button>
</div></div>
`);
html=html.replace(/<button id="btn-logout"[\s\S]*?<\/button>/,'');
html=html.replace('aria-label="Account Settings"','aria-label="Guest workspace settings"');
html=replaceOnce(html,'<body', '<body'); // Explicit fail-fast check above remains effective.
const banner=`<aside id="guest-banner" class="px-4 sm:px-8 py-3 bg-indigo-50 dark:bg-slate-800 border-b border-indigo-200 dark:border-slate-700 text-slate-900 dark:text-white">
<div class="flex flex-wrap items-center gap-2"><strong>Guest workspace</strong><span class="text-xs">Try the full manual budgeting tools. No login or bank connection.</span></div>
<p class="text-xs my-2">Sample data on first visit. Enter your own bills, income, balances, and expenses. Stored only in this browser; clearing browser data removes it. <span id="guest-save-status" role="status">No online sync</span></p>
<div class="flex gap-2 flex-wrap"><button type="button" id="guest-empty" class="fp-ui-btn">Start with my own empty budget</button><button type="button" id="guest-sample" class="fp-ui-btn">Restore sample budget</button><button type="button" id="guest-clear" class="fp-ui-btn">Clear guest data</button></div>
</aside>`;
html=html.replace(/(<body[^>]*>)/,'$1'+banner);
html=html.replace('</head>',`<style>
header:has(#header-page-title){display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center}
header:has(#header-page-title)>div:first-child{min-width:0}
header:has(#header-page-title)>div:first-child>button,header:has(#header-page-title)>div:first-child>.w-10{flex-shrink:0}
#header-page-title{overflow-wrap:break-word}
#fp-toolbar{grid-column:1/-1;width:100%;justify-content:flex-start}
#fp4-shortcuts{grid-column:1/-1}
#fp-dock{display:flex!important}
body{padding-bottom:80px}
#modal-settings>div{max-height:85vh;overflow:auto}
@media(max-width:640px){#fp4-shortcuts{display:none}#header-page-title{font-size:16px}header:has(#header-page-title){padding:12px}#fp-toolbar .fp-label{display:inline}#fp-toolbar{gap:7px}#fp2-save-status{white-space:normal}#guest-banner{font-size:12px}}
</style></head>`);
html=html.replace('</main>', '<section id="guest-pay-visible-anchor" class="rounded-2xl border border-indigo-300 bg-indigo-50 dark:bg-slate-800 p-4 my-4"><h2 class="font-bold text-lg">Upcoming Paychecks</h2><p class="text-sm">Loading paycheck manager…</p></section></main>');

// Keep the compact next-bill summary identifiable as bills change.
html=replaceOnce(html,"$('fp2-next').textContent=next?money(next.bill.amount):'None';","$('fp2-next').textContent=next?money(next.bill.amount):'None';\n   const nextLabel=$('fp2-next').previousElementSibling;\n   const nextDetail=$('fp2-next').nextElementSibling;\n   nextLabel.replaceChildren(document.createTextNode('Next Bill: '));\n   nextDetail.replaceChildren();\n   if(next){\n    const name=document.createElement('strong');\n    name.textContent=next.bill.name||'Unnamed bill';\n    name.style.color='#2563eb';\n    nextLabel.append(name);\n    const parts=String(next.date).split('-').map(Number);\n    const due=new Date(Date.UTC(parts[0],parts[1]-1,parts[2]));\n    const weekdays=['Sun','Mon','Tues','Wed','Thurs','Fri','Sat'];\n    const stamp=String(parts[1]).padStart(2,'0')+'/'+String(parts[2]).padStart(2,'0')+'/'+String(parts[0]).slice(-2);\n    const when=document.createElement('em');\n    when.textContent='('+weekdays[due.getUTCDay()]+', '+stamp+')';\n    when.style.color='#2563eb';\n    nextDetail.append(when);\n   }else nextLabel.append(document.createTextNode('None'));");
html=replaceOnce(html,"category:$('bill-category').value,frequency:","category:$('bill-category').value,icon:$('guest-bill-icon')?.value||'auto',frequency:");
const billControls=readFileSync(new URL('./guest-bill-controls.txt',import.meta.url),'utf8');
html=replaceOnce(html,'</i> Next Month Bills (<span id="included-next-bills-count">0</span>)',`</i> <span class="min-w-0 text-center leading-tight">Include Next Month's Bills: <span class="whitespace-nowrap">(<span id="included-next-bills-count">0</span>)</span></span>`);
html=replaceOnce(html,'</i> Buffer ($<span id="buffer-display-val">75</span>)','</i> <span class="min-w-0 text-center leading-tight">Emergency Savings Buffer: <span class="whitespace-nowrap">($<span id="buffer-display-val">75</span>)</span></span>');
const shortcuts=readFileSync(new URL('./guest-dashboard-shortcuts.txt',import.meta.url),'utf8');
html=replaceOnce(html,"state.balance=num($('balance-input').value);log('Balance manually updated');change();closeModal('modal-balance')","const before=structuredClone(state);const balance=num($('balance-input').value);if(!Number.isSafeInteger(Math.round(balance*100))){toast('Enter a valid balance.',true);return;}state.balance=Math.round(balance*100)/100;for(const tx of state.manualTransactions||[])tx.affectsBalance=false;log('Balance manually updated');try{guestStorage.setItem('budget',JSON.stringify(state));}catch{state=before;toast('Balance not saved. Your previous budget is unchanged.',true);return;}render();closeModal('modal-balance')");
const runtime=readFileSync(new URL('./guest-workspace-runtime.txt',import.meta.url),'utf8').replace('loadGuestBudget();reorder();render();renderGuestActivity();save();','loadGuestBudget();reorder();render();renderGuestActivity();');

 // Separate potential income from currently spendable money; never include received checks.
 html=replaceOnce(html,'id="safe-to-spend-amount">$0.00</div>','id="safe-to-spend-amount">$0.00</div><div id="potential-safe-dashboard" class="hidden mt-2 text-sm text-violet-300"><span>Potential Safe to Spend: </span><strong id="potential-safe-value"></strong><div id="potential-safe-note" class="text-xs mt-1"></div></div>');
 html=replaceOnce(html,'function safeBreakdown(){','function potentialIncomeThrough(end){return (state.paychecks||[]).filter(p=>p.status==="potential"&&p.date>=day()&&(!end||p.date<=end)).reduce((sum,p)=>sum+num(p.amount),0)}\nfunction potentialSafeLabel(value){return (value>0?"↑ +":value<0?"↓ −":"")+money(Math.abs(value))}\nfunction safeBreakdown(){');
 html=replaceOnce(html,"$('safe-to-spend-amount').textContent=money(s.safe);",`$('safe-to-spend-amount').textContent=money(s.safe);const potential=potentialIncomeThrough(),potentialSafe=s.safe+potential;$('potential-safe-dashboard').classList.toggle('hidden',potential<=0);$('potential-safe-value').textContent=potentialSafeLabel(potentialSafe);$('potential-safe-value').className=potentialSafe<0?'text-rose-300':potentialSafe>0?'text-emerald-300':'text-white';$('potential-safe-note').textContent='Includes '+money(potential)+' in upcoming potential paychecks';`);
 html=replaceOnce(html,'<tbody id="paychecks-table-body"','<tbody id="paychecks-table-body"');
 html=replaceOnce(html,"function renderPaychecks(){const tbody=$('paychecks-table-body');",`function renderPaychecks(){const tbody=$('paychecks-table-body');let summary=$('potential-safe-calculator');if(!summary){summary=document.createElement('p');summary.id='potential-safe-calculator';summary.className='text-sm font-semibold my-2';tbody.closest('table').before(summary)}const potential=potentialIncomeThrough(),value=safeBreakdown().safe+potential;summary.hidden=potential<=0;summary.textContent='Potential Safe to Spend: '+potentialSafeLabel(value);summary.style.color=value<0?'#e11d48':value>0?'#059669':'inherit';`);
 html=replaceOnce(html,'for(let i=0;i<offset;i++)grid.append','for(const [eventDate,events] of Object.entries(eventMap))if(eventDate<calendarMonth+"-01")for(const e of events)running+=num(e.amount);for(let i=0;i<offset;i++)grid.append');
 html=replaceOnce(html,'${money(running)}</div>${(eventMap[s]||[])','${money(running)}</div>${s>=start&&potentialIncomeThrough(s)>0?\`<div class="text-[9px] font-semibold ${safeBreakdown().safe+potentialIncomeThrough(s)<0?"text-rose-500":"text-emerald-600"}">Potential safe: ${potentialSafeLabel(safeBreakdown().safe+potentialIncomeThrough(s))}</div>\`:""}${(eventMap[s]||[])');


 // Guest-only recurring bill frequency and inclusive end date.
 html=replaceOnce(html,"!['weekly','monthly'].includes(b.frequency)","!['daily','weekly','monthly'].includes(b.frequency)");
 html=replaceOnce(html,"let d=b.dueDate;if(d>end)return out;if(b.frequency==='weekly'){","if(b.endDate&&b.endDate<end)end=b.endDate;let d=b.dueDate;if(d>end||start>end)return out;if(b.frequency==='daily'){let x=d>start?d:start;for(;x<=end;x=plusDays(x,1))out.push({bill:b,date:x,key:b.id+'|'+x});return out}if(b.frequency==='weekly'){");
 html=replaceOnce(html,"frequency:$('bill-frequency').value,dueDate:","frequency:$('bill-frequency').value,endDate:$('guest-bill-end').value,dueDate:");
 html=replaceOnce(html,"if(!b.name||b.amount<=0||!b.dueDate)","if(b.endDate&&b.endDate<b.dueDate){toast('End date must be on or after the first due date.',true);return}if(!b.name||b.amount<=0||!b.dueDate)");
 html=replaceOnce(html,"$('bill-frequency').value=b.frequency;","$('bill-frequency').value=b.frequency;$('guest-bill-end').value=b.endDate||'';$('guest-bill-end').dispatchEvent(new Event('change'));");
 html=replaceOnce(html,"esc(o.bill.frequency)}</td>","esc(o.bill.frequency)}${o.bill.endDate?' · Until '+esc(guestFormatDate(o.bill.endDate)):''}</td>");
 const recurrenceRuntime=`document.addEventListener('DOMContentLoaded',()=>queueMicrotask(()=>{
 const f=document.getElementById('bill-frequency'),form=document.getElementById('form-bill');
 if(!f||!form)return;
 const daily=new Option('Daily','daily');f.insertBefore(daily,f.firstChild);
 f.add(new Option('Until...','until'));
 const hidden=document.createElement('input');hidden.type='hidden';hidden.id='guest-bill-end';form.append(hidden);
 const summary=document.createElement('button');summary.type='button';summary.className='fp-ui-btn';f.after(summary);
 const dialog=document.createElement('dialog');dialog.className='rounded-2xl p-5 bg-white dark:bg-slate-800 text-slate-900 dark:text-white';dialog.style.width='min(360px,calc(100% - 24px))';
 dialog.innerHTML='<h2 class="font-bold text-lg mb-3">Recurring Bill End Date</h2><label class="block mb-2">Payment frequency<select class="block w-full p-2 rounded bg-slate-100 dark:bg-slate-700"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label><label class="block mb-3">Until: <input type="date" class="block w-full p-2 rounded bg-slate-100 dark:bg-slate-700"></label><p class="text-xs mb-3">Payments stop after this date. Previous payments remain in history.</p><p role="alert" class="text-red-500 text-sm"></p><div class="flex flex-wrap gap-2"><button type="button" class="fp-ui-btn" data-apply>Apply End Date</button><button type="button" class="fp-ui-btn" data-clear>Remove End Date</button><button type="button" class="fp-ui-btn" data-cancel>Cancel</button></div>';
 document.body.append(dialog);
 const freq=dialog.querySelector('select'),end=dialog.querySelector('input'),error=dialog.querySelector('[role=alert]');
 let previous=f.value;
 function refresh(){summary.textContent=hidden.value?'Until: '+guestFormatDate(hidden.value):'Set end date…';previous=f.value}
 function open(){freq.value=previous==='until'?'monthly':previous;end.value=hidden.value;error.textContent='';dialog.showModal()}
 f.addEventListener('change',()=>{if(f.value==='until'){f.value=previous;open()}else previous=f.value});
 summary.onclick=open;hidden.addEventListener('change',refresh);
 dialog.querySelector('[data-apply]').onclick=()=>{const first=document.getElementById('bill-due-date').value;if(!end.value||end.value<first){error.textContent='Choose an end date on or after the first due date.';return}hidden.value=end.value;f.value=freq.value;refresh();dialog.close()};
 dialog.querySelector('[data-clear]').onclick=()=>{hidden.value='';refresh();dialog.close()};
 dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
 form.addEventListener('reset',()=>{hidden.value='';queueMicrotask(refresh)});
 refresh();
}),{once:true});`;
 html=html.replace('</body>','<script>'+recurrenceRuntime+'</script></body>');
const paycheckRuntime=readFileSync(new URL('./guest-upcoming-paychecks-runtime.txt',import.meta.url),'utf8');
html=html.replace('</body>', '<script>\n'+runtime+'\n</script>\n<script>\n'+paycheckRuntime+'\n</script>\n<script>\n'+billControls+'\n</script>\n<script>\n'+shortcuts+'\n</script>\n</body>');
// Format only displayed values; stored keys, comparisons and date arithmetic remain ISO.
for(const [from,to] of [
 ["esc(o.date)","esc(guestFormatDate(o.date))"],
 ["esc(p.date)","esc(guestFormatDate(p.date))"],
 ["`Due ${upcoming.date}`","`Due ${guestFormatDate(upcoming.date)}`"],
 ["$('modal-date-title').textContent=s;","$('modal-date-title').textContent=guestFormatDate(s);"],
 ["$('modal-paycheck-date-label').textContent=s;","$('modal-paycheck-date-label').textContent=guestFormatDate(s);"],
 ["labels:p.series.map(x=>x.date)","labels:p.series.map(x=>guestFormatDate(x.date))"],
 ["new Date(a.time).toLocaleString()","guestFormatTimestamp(a.time)"],
 ["new Date(entry.time).toLocaleString()","guestFormatTimestamp(entry.time)"],
 ["tx.name+' · '+tx.date","tx.name+' · '+guestFormatDate(tx.date)"],
 ["meta.textContent=p.date+","meta.textContent=guestFormatDate(p.date)+"],
 ["String(parts[0]).slice(-2)","String(parts[0])"],
 ["const formatDate=s=>{try{return new Date(s+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}catch{return s}};","const formatDate=guestFormatDate;"]
])html=html.replaceAll(from,to);
for(const forbidden of ['supabase.co','workers.dev','cdn.plaid.com','flowpayGetAccessToken','flowpay_session_active','flowpay_user_account','fetch(','XMLHttpRequest','sendBeacon','serviceWorker.register']){
 if(html.includes(forbidden))throw new Error('Guest output contains forbidden integration: '+forbidden);
}
// Guest accounting: potential income is not a confirmed funding cutoff.
html=replaceOnce(html,"function nextPayDate(){return state.paychecks.filter(p=>p.status!=='received'&&p.date>=day())","function nextPayDate(){return state.paychecks.filter(p=>p.status==='actual'&&p.date>=day())");
html=replaceOnce(html,"o.date<pay","o.date<=pay");
// Preserve reconciled historical deposits; new deposits track their balance impact.
html=replaceOnce(html,"for(const tx of state.manualTransactions||[])tx.affectsBalance=false;","for(const tx of state.manualTransactions||[])tx.affectsBalance=false;for(const p of state.paychecks||[])p.affectsBalance=false;");
html=replaceOnce(html,"state.paychecks=state.paychecks.filter(x=>String(x.id)!==id);log('Paycheck deleted');change()","const before=structuredClone(state);const p=state.paychecks.find(x=>String(x.id)===id);if(p?.status==='received'&&p.affectsBalance===true)state.balance=Math.round((state.balance-p.amount)*100)/100;state.paychecks=state.paychecks.filter(x=>String(x.id)!==id);log('Paycheck deleted');if(guestPersistPayChange(before))render()");
html=replaceOnce(html,"p.name=$('edit-paycheck-name').value.trim();p.amount=num($('edit-paycheck-amount').value);p.date=$('edit-paycheck-date').value;change();closeModal('modal-edit-paycheck')","const before=structuredClone(state),amount=Number($('edit-paycheck-amount').value),name=$('edit-paycheck-name').value.trim(),date=$('edit-paycheck-date').value;if(!name||!date||!Number.isSafeInteger(Math.round(amount*100))||amount<=0){toast('Enter valid paycheck details.',true);return;}if(p.status==='received'&&p.affectsBalance===true)state.balance=Math.round((state.balance+amount-p.amount)*100)/100;p.name=name;p.amount=Math.round(amount*100)/100;p.date=date;if(guestPersistPayChange(before)){render();closeModal('modal-edit-paycheck')}");
html=replaceOnce(html,"const amount=num($('receive-paycheck-amount').value);if(amount<=0)","const before=structuredClone(state),amount=Math.round(Number($('receive-paycheck-amount').value)*100)/100;if(!Number.isSafeInteger(Math.round(amount*100))||amount<=0||!$('receive-paycheck-date').value||$('receive-paycheck-date').value>day())");
html=replaceOnce(html,"p.status='received';state.balance+=amount;","p.status='received';p.affectsBalance=true;state.balance=Math.round((state.balance+amount)*100)/100;");
html=replaceOnce(html,"change();closeModal('modal-mark-received')","if(guestPersistPayChange(before)){render();closeModal('modal-mark-received')}");
html=replaceOnce(html,"function renderPaychecks(){","function guestPersistPayChange(before){try{guestStorage.setItem('budget',JSON.stringify(state));return true}catch{state=before;toast('Paycheck change not saved. Reload before retrying.',true);return false}}\nfunction renderPaychecks(){");
// Calendar: show historical records without replaying them against today's balance.
html=replaceOnce(html,"for(const o of billsBetween(start,end)){","for(const o of billsBetween(calendarMonth+'-01'<start?calendarMonth+'-01':start,end)){");
html=replaceOnce(html,"if(!isPaid(o))eventMap[o.date].at(-1).amount","if(!isPaid(o)&&o.date>=start)eventMap[o.date].at(-1).amount");
html=replaceOnce(html,"if(p.date>=start&&p.date<=end)(eventMap[p.date]??=[]).push","if(p.date>=(calendarMonth+'-01'<start?calendarMonth+'-01':start)&&p.date<=end)(eventMap[p.date]??=[]).push");
html=replaceOnce(html,"amount:p.status==='received'?0:num(p.amount)","amount:p.status==='actual'&&p.date>=start?num(p.amount):0");
html=replaceOnce(html,'${money(running)}</div>','${s<start?"—":money(running)}</div>');

html=replaceOnce(html,"when.textContent='('+weekdays[due.getUTCDay()]+', '+stamp+')';","when.textContent='('+(next.date===day()?'Today':weekdays[due.getUTCDay()])+', '+stamp+')';");
html=replaceOnce(html,"}else nextLabel.append(document.createTextNode('None'));",` }else nextLabel.append(document.createTextNode('None'));
   const nextCard=$('fp2-next').parentElement;
   let mini=$('guest-next-mini-calendar');
   if(!mini){mini=document.createElement('div');mini.id='guest-next-mini-calendar';mini.style.cssText='grid-column:2;grid-row:1 / 4;align-self:start;min-width:0;width:100%;max-width:180px;justify-self:end;font-size:10px';nextCard.style.display='grid';nextCard.style.gridTemplateColumns='minmax(0,1fr) minmax(105px,45%)';nextCard.style.gridTemplateRows='auto auto 1fr';nextCard.style.columnGap='8px';nextCard.style.alignContent='start';for(const [i,el] of [nextLabel,$('fp2-next'),nextDetail].entries()){el.style.gridColumn='1';el.style.gridRow=String(i+1);el.style.minWidth='0';el.style.overflowWrap='anywhere';} $('fp2-next').style.fontSize='clamp(18px, 1.7vw, 26px)';nextCard.append(mini);}
   mini.replaceChildren();
   const todayKey=day(),month=todayKey.slice(0,7),partsMonth=month.split('-').map(Number),first=new Date(Date.UTC(partsMonth[0],partsMonth[1]-1,1)),count=new Date(Date.UTC(partsMonth[0],partsMonth[1],0)).getUTCDate();
   const heading=document.createElement('div');heading.textContent=first.toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});heading.style.cssText='text-align:center;font-weight:600';mini.append(heading);
   const days=document.createElement('div');days.style.cssText='display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center';mini.append(days);
   for(const label of ['S','M','T','W','T','F','S']){const cell=document.createElement('span');cell.textContent=label;days.append(cell);}
   for(let i=0;i<first.getUTCDay()+count;i++){const cell=document.createElement('span'),n=i-first.getUTCDay()+1;cell.style.cssText='border-radius:3px;line-height:16px';if(n>0){const key=month+'-'+String(n).padStart(2,'0');cell.textContent=n;const isToday=key===todayKey,isDue=key===next?.date;if(isToday||isDue){cell.style.background=isDue?'#dc2626':'#7c3aed';cell.style.color='white';if(isToday&&isDue)cell.style.outline='2px solid #7c3aed';cell.title=(isToday?'Today':'')+(isDue?' Bill due':'');}}days.append(cell);}
   const legend=document.createElement('div');legend.textContent='Today · Bill due';legend.style.cssText='text-align:center;margin-top:3px';mini.append(legend);
`);
html=replaceOnce(html,"$('safe-to-spend-amount').textContent=money(s.safe);",`$('safe-to-spend-amount').textContent=money(s.safe);
   const safeParts=safeBreakdown(),safeBalance=effectiveBalance();
   let equation=$('guest-safe-equation');if(!equation){equation=document.createElement('div');equation.id='guest-safe-equation';equation.className='text-xs opacity-80';const value=$('safe-to-spend-amount'),pill=value.previousElementSibling;const group=document.createElement('div');group.style.cssText='display:inline-flex;flex-direction:column;align-items:center;width:max-content;max-width:100%;vertical-align:top';if(pill&&pill.textContent.trim().toLowerCase()==='available to spend safely'){pill.before(group);group.append(pill,equation);}else value.before(equation);}
   const deductions=[safeParts.billTotal,safeParts.nextTotal,num(state.essentialSpending),selectedBankBalance()===null?num(state.pendingTransactions):0,num(state.emergencyBuffer)];
   equation.style.cssText='display:flex;flex-wrap:wrap;justify-content:center;align-items:flex-start;gap:4px;text-align:center;margin:4px 0';equation.replaceChildren();const term=(value,label,color)=>{const group=document.createElement('span');group.style.cssText='display:inline-flex;flex-direction:column;align-items:center;white-space:nowrap';const amount=document.createElement('span');amount.textContent=money(value);const caption=document.createElement('span');caption.textContent=label;caption.style.cssText='font-weight:600;color:'+color;group.append(amount,caption);return group;};equation.append(document.createTextNode('('),term(safeBalance,'Balance','#86efac'),document.createTextNode('−'),term(deductions[0]+deductions[1],'Bills','#fca5a5'));for(const [i,label] of ['Essentials','Pending','Buffer'].entries()){if(deductions[i+2]!==0)equation.append(document.createTextNode('−'),term(deductions[i+2],label,'inherit'));}equation.append(document.createTextNode(') ='));
`);
html=replaceOnce(html,'<strong>Guest workspace</strong>','<strong>Guest workspace</strong><button type="button" id="guest-banner-dismiss" aria-label="Close Guest Workspace" class="ml-auto text-lg font-bold px-2">×</button>');
html=html.replace('</body>',`<script>document.addEventListener('DOMContentLoaded',()=>{const banner=document.getElementById('guest-banner'),button=document.getElementById('guest-banner-dismiss');if(!banner||!button)return;try{if(sessionStorage.getItem('flowpay_guest_banner_dismissed')==='1')banner.hidden=true;}catch{}button.addEventListener('click',()=>{banner.hidden=true;try{sessionStorage.setItem('flowpay_guest_banner_dismissed','1')}catch{}});});</script></body>`);

writeFileSync(new URL('../guest-demo.html',import.meta.url),html);
console.log('Built isolated guest workspace from original FlowPay layout.');

