import {mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync} from 'node:fs';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function replaceOnce(text, from, to) {
  if (!text.includes(from)) throw new Error('Guest build source marker missing: '+from.slice(0,80));
  return text.replace(from,to);
}
const recoverySource=readFileSync(new URL('./guest-recovery-core.txt',import.meta.url),'utf8');
const fuelTravelModel=readFileSync(new URL('./guest-fuel-travel-model.txt',import.meta.url),'utf8');
const commuteModel=readFileSync(new URL('./guest-commute-model.txt',import.meta.url),'utf8');
const commuteUI=readFileSync(new URL('./guest-commute-ui.txt',import.meta.url),'utf8');
const payrollModel=readFileSync(new URL('./guest-payroll-model.txt',import.meta.url),'utf8');
const payrollUI=readFileSync(new URL('./guest-payroll-ui.txt',import.meta.url),'utf8');
const payrollPreferences=readFileSync(new URL('./guest-payroll-preferences.txt',import.meta.url),'utf8');
const financialDefinitions=readFileSync(new URL('./guest-financial-definitions.txt',import.meta.url),'utf8');
const vehicleCatalog=readFileSync(new URL('./guest-vehicle-catalog.json.gz',import.meta.url)).toString('base64');
const stationLogoDirectory=new URL('./station-logos/',import.meta.url);
const stationLogos=Object.fromEntries(readdirSync(stationLogoDirectory).filter(name=>name.endsWith('.svg')).map(name=>[
  name.slice(0,-4),'data:image/svg+xml;base64,'+readFileSync(new URL(name,stationLogoDirectory)).toString('base64')
]));
const recoveryStorage=readFileSync(new URL('./guest-recovery-storage.txt',import.meta.url),'utf8');
const recoveryUI=readFileSync(new URL('./guest-recovery-ui.txt',import.meta.url),'utf8');
const recoveryRuntime=replaceOnce(recoverySource,'/* recovery-storage */',()=>recoveryStorage);
const dateRuntime=readFileSync(new URL('./guest-date-format.txt',import.meta.url),'utf8');
const taxPlanningRuntime=readFileSync(new URL('./guest-tax-planning.txt',import.meta.url),'utf8');
const insightsRuntime=readFileSync(new URL('./guest-financial-insights.txt',import.meta.url),'utf8');
const guestDesign=readFileSync(new URL('./guest-design.css',import.meta.url),'utf8');
const insightsTheme=readFileSync(new URL('./guest-insights-theme.css',import.meta.url),'utf8');
const insightsDetailRuntime=readFileSync(new URL('./guest-insights-detail.txt',import.meta.url),'utf8');
let debtRuntime=readFileSync(new URL('./guest-credit-debt.txt',import.meta.url),'utf8');
for(const part of ['model','accounts','activity','views']) {
  const source=readFileSync(new URL('./guest-debt-'+part+'.txt',import.meta.url),'utf8');
  debtRuntime=debtRuntime.replace('/* debt-'+part+' */',()=>source);
}
const returnsRuntime=readFileSync(new URL('./guest-returns.txt',import.meta.url),'utf8');
let shoppingRuntime=readFileSync(new URL('./guest-shopping.txt',import.meta.url),'utf8');
for(const part of ['model','products','planning','fuel','fuel-travel','fuel-vehicles']) {
  const path=part.startsWith('fuel-') ? './guest-'+part+'.txt' : './guest-shopping-'+part+'.txt';
  const source=readFileSync(new URL(path,import.meta.url),'utf8');
  shoppingRuntime=shoppingRuntime.replace('/* shopping-'+part+' */',()=>source);
}
const purchaseRuntime=readFileSync(new URL('./guest-purchase-planner.txt',import.meta.url),'utf8');
let html=source;
html=html.replaceAll('Active Month Bills','Total Remaining Unpaid Bills');
const authStart=html.indexOf('<!-- Supabase Auth integration:');
const authEnd=html.indexOf('<!-- End FlowPay Plaid Sandbox -->');
if(authStart<0||authEnd<authStart)throw new Error('Integration boundaries changed');
html=html.slice(0,authStart)+html.slice(authEnd+'<!-- End FlowPay Plaid Sandbox -->'.length);
html=html.replace(/<script src="[^"]*supabase[^"]*"[^>]*><\/script>/g,'');
html=html.replace(/<link rel="manifest"[^>]*>/g,'');
html=html.replace(/<script src="https:\/\/unpkg.com\/lucide@latest"><\/script>/g,'');
html=replaceOnce(html,"@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');",'');
html=replaceOnce(html,'<head>',`<head>
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://cdn.tailwindcss.com https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://cdnjs.cloudflare.com; font-src https://cdnjs.cloudflare.com; img-src data:; frame-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'; manifest-src 'none'">
<style>
html[data-guest-restoring] #view-dashboard,html[data-guest-restoring] #header-page-title{visibility:hidden}
</style>
<script>
const guestLocationKey = 'flowpay_guest_v2:current-view';
function guestReadLocation() {
  try { return JSON.parse(sessionStorage.getItem(guestLocationKey)) || {}; }
  catch { return {}; }
}
function guestFinishRestoringLocation() {
  document.documentElement.removeAttribute('data-guest-restoring');
}
{
  const {page, calculator} = guestReadLocation();
  if (typeof page === 'string' && (page !== 'dashboard' || calculator === true)) {
    document.documentElement.setAttribute('data-guest-restoring', '');
    window.addEventListener('load', () => setTimeout(guestFinishRestoringLocation, 1000), {once: true});
  }
}
${fuelTravelModel}
${commuteModel}
${payrollModel}
const guestStationLogos=${JSON.stringify(stationLogos)};
const guestVehicleCatalogCompressed=${JSON.stringify(vehicleCatalog)};
${recoveryRuntime}
let guestBudgetRead=false, guestBudgetRaw=null, guestBudgetBlocked=false, guestBudgetView=null;
const guestStorage={
 getItem(key){try{const raw=localStorage.getItem('flowpay_guest_v2:'+key);if(key==='budget'){guestBudgetRead=true;guestBudgetRaw=raw;if(raw!==null){try{const parsed=JSON.parse(raw);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||typeof parsed.balance!=='number'||!Number.isFinite(parsed.balance))throw Error('Invalid budget')}catch{guestBudgetBlocked=true;throw Error('Saved budget requires recovery')}}}return raw}catch(e){if(key==='budget'){guestBudgetBlocked=true;throw e}return null}},
 setItem(key,value,expected){return guestRecovery.withWriter(localStorage,()=>{if(key==='budget'){if(!guestBudgetRead||guestBudgetBlocked)throw Error('Budget storage requires recovery');const current=localStorage.getItem('flowpay_guest_v2:'+key);if(current!==guestBudgetRaw){guestBudgetBlocked=true;throw Error('Budget changed in another tab')}if(current===value)return;if(current!==null)try{localStorage.setItem('flowpay_guest_v2:autosave-backup',current)}catch(error){if(error.name!=='QuotaExceededError')throw error;}guestRecovery.write(localStorage,'flowpay_guest_v2:'+key,value);guestBudgetRaw=value;guestBudgetView=JSON.parse(value);return}guestRecovery.write(localStorage,'flowpay_guest_v2:'+key,value,false,expected)})},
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
html=replaceOnce(html,"function save(){try{if(window.flowpayActiveUserId)localStorage.setItem('flowpay_state_user_'+window.flowpayActiveUserId,JSON.stringify(state));window.flowpayCloudChanged?.()}catch{toast('Unable to save browser data. Check storage settings.',true)}}", "function save(){try{guestStorage.setItem('budget',JSON.stringify(state));$('guest-save-status').textContent='Saved in this browser only';}catch{ $('guest-save-status').textContent='Not saved — browser storage unavailable';if(guestBudgetView)state=structuredClone(guestBudgetView);toast('Budget change could not be saved. Saved values were restored.',true);return false}return true}");
html=replaceOnce(html,"if(storageNotice)storageNotice.textContent='Data is account-scoped; see cloud sync status for details.';$('auth-subtitle').textContent='Local browser account; not cloud-secured.';updateBiometricUI();calcPreview();render()", "if(storageNotice)storageNotice.textContent='Guest workspace — saved only in this browser.';calcPreview();render()");
html=html.replace(/\['↗ Bank transactions',\(\)=>view\('transactions'\)\]/g,"['↗ Manual activity',()=>view('transactions')]");
html=replaceOnce(html,"const btn=$id('flowpay-open-transactions');","");
html=replaceOnce(html,"if(btn)btn.click();else toast('Connect a Sandbox bank to view transactions.',true);","guestOpenTransactions();");
html=replaceOnce(html,"['Connect a bank (optional)',()=>{$id('app-sidebar')?.classList.remove('-translate-x-full');$id('sidebar-overlay')?.classList.remove('hidden')}]","['Enter your own starting balance',()=>$id('open-balance-btn')?.click()]");
html=html.replaceAll("label.textContent='Cloud sync enabled'","label.textContent='Local guest workspace'");
html=replaceOnce(html,'catch{state={...defaults}}','catch{state=guestEmpty()}finally{guestBudgetView=structuredClone(state)}');
html=html.replace('function load(){','function loadGuestBudget(){').replace('function init(){load();','function init(){');
html=html.replace(/localStorage/g,'guestStorage');
// The adapter is the sole direct browser-storage access; all app reads/writes are namespaced.
html=html.replaceAll("return guestStorage.getItem('flowpay_guest_v2:'+key)","return localStorage.getItem('flowpay_guest_v2:'+key)").replaceAll("guestStorage.setItem('flowpay_guest_v2:'+key,value)","localStorage.setItem('flowpay_guest_v2:'+key,value)").replaceAll("guestStorage.removeItem('flowpay_guest_v2:'+key)","localStorage.removeItem('flowpay_guest_v2:'+key)");
// Restore native storage access inside the guarded adapter only.
const adapterStart=html.indexOf('const guestStorage={');
const adapterEnd=html.indexOf('\n};',adapterStart)+3;
if(adapterStart<0||adapterEnd<3)throw new Error('Guest storage adapter missing');
html=html.slice(0,adapterStart)+html.slice(adapterStart,adapterEnd).replaceAll('guestStorage.getItem(', 'localStorage.getItem(').replaceAll('guestStorage.setItem(', 'localStorage.setItem(').replaceAll('guestStorage.removeItem(', 'localStorage.removeItem(').replaceAll('guestRecovery.write(guestStorage,','guestRecovery.write(localStorage,').replaceAll('guestRecovery.withWriter(guestStorage,','guestRecovery.withWriter(localStorage,')+html.slice(adapterEnd);
html=replaceOnce(html,'<!-- AUTHENTICATION & REGISTRATION MODAL GATE -->','<!-- Guest workspace: no authentication controls -->');
html=html.replace(/<div id="auth-modal"[\s\S]*?(?=    <!--)/,'');
html=html.replace(/<div id="modal-settings"[\s\S]*?(?=    <!-- SAFE TO SPEND)/,`<div id="modal-settings" class="fixed inset-0 bg-slate-950/80 z-[110] hidden items-center justify-center p-4">
<div role="dialog" aria-modal="true" aria-labelledby="guest-settings-heading" class="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4">
<h2 id="guest-settings-heading" class="font-bold text-lg">Guest workspace settings</h2>
<section aria-labelledby="guest-settings-preferences" class="space-y-2">
  <h3 id="guest-settings-preferences" class="font-semibold">Preferences</h3>
  <button type="button" id="guest-settings-theme" class="fp-ui-btn" aria-pressed="false">Dark mode</button>
  <button type="button" id="guest-settings-guide" class="fp-ui-btn">Open workspace guide</button>
</section>
<section aria-labelledby="guest-settings-data" class="space-y-2">
  <h3 id="guest-settings-data" class="font-semibold">Browser data and backups</h3>
  <p class="text-sm">This browser profile stores your workspace locally. Anyone with access to this profile can view it. Download a workspace backup to keep a copy elsewhere.</p>
  <div class="flex flex-wrap gap-2">
    <button type="button" id="guest-settings-recovery" class="fp-ui-btn">Data Protection &amp; Recovery</button>
    <button type="button" id="guest-export" class="fp-ui-btn">Export budget only</button>
  </div>
</section>
<details id="guest-budget-setup" class="space-y-2">
  <summary class="cursor-pointer font-semibold">Replace this budget</summary>
  <p class="text-sm">These actions replace the current budget. Download a workspace backup first if you want to keep a separate copy.</p>
  <div class="flex flex-wrap gap-2">
    <button type="button" id="guest-clear" class="fp-ui-btn">Start with an empty budget</button>
    <button type="button" id="guest-sample" class="fp-ui-btn">Load the sample budget</button>
  </div>
  <details class="guest-projection-options">
    <summary>Fictional sample workspace</summary>
    <p>Load a fictional household across all tools, including sample store and fuel prices. These actions replace workspace records and create a recovery checkpoint.</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="guest-load-full-sample" class="fp-ui-btn">Load full sample workspace</button>
      <button type="button" id="guest-clear-full-workspace" class="fp-ui-btn">Clear workspace records</button>
    </div>
  </details>
</details>
<button type="button" class="close-modal-btn fp-ui-btn">Close</button>
</div></div>
`);
html=html.replace(/<button id="btn-logout"[\s\S]*?<\/button>/,'');
html=html.replace('aria-label="Account Settings"','aria-label="Guest workspace settings"');
html=replaceOnce(html,'<body', '<body'); // Explicit fail-fast check above remains effective.
const banner=`<a id="guest-skip-link" href="#guest-main-content">Skip to main content</a>
<aside id="guest-banner" class="px-4 sm:px-8 py-3 bg-indigo-50 dark:bg-slate-800 border-b border-indigo-200 dark:border-slate-700 text-slate-900 dark:text-white">
<div class="flex items-center justify-between gap-2"><strong>Guest workspace</strong></div>
<p class="text-sm my-2">First visits use sample data. <span id="guest-save-status" role="status">No online sync</span></p>
<div class="flex flex-wrap gap-2"><button type="button" id="guest-welcome-dashboard" class="fp-ui-btn fp-primary">View dashboard</button><button type="button" id="guest-welcome-setup" class="fp-ui-btn">Budget setup</button></div>
<details id="guest-workspace-guide" class="mt-3 space-y-2">
  <summary class="cursor-pointer font-semibold">Explore budgeting tools</summary>
  <ul class="flex flex-wrap gap-2">
    <li><button type="button" class="fp-ui-btn" data-guest-guide-page="income">Schedule a paycheck</button></li>
    <li><button type="button" class="fp-ui-btn" data-guest-guide-page="bills">Review upcoming bills</button></li>
    <li><button type="button" class="fp-ui-btn" data-guest-guide-page="guest-activity">Record a transaction</button></li>
    <li><button type="button" class="fp-ui-btn" data-guest-guide-page="data-recovery">Back up your workspace</button></li>
  </ul>
</details>
</aside>`;
html=html.replace(/(<body[^>]*>)/,'$1'+banner);
html=replaceOnce(html,'<main class="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">',
  '<main id="guest-main-content" tabindex="-1" class="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">');
html=replaceOnce(html,'<header class="sticky top-0 z-30 glass','<header id="guest-dashboard-header" class="sticky top-0 z-30 glass');
html=html.replaceAll('Wall Calendar & Dynamic Cash Flow','Cash Flow Calendar')
  .replaceAll('Wall Calendar & Cash Flow','Cash Flow Calendar');
html=replaceOnce(html,'aria-label="Main mobile navigation"','aria-label="Quick navigation"');
html=replaceOnce(html,'<button type="button" data-fp-go="calendar">','<button type="button" data-fp-go="calendar" aria-label="Cash Flow Calendar">');
html=replaceOnce(html,'<button type="button" data-fp-go="transactions">',`<button type="button" id="guest-dock-calculator"
  aria-label="Paycheck Calculator" title="Paycheck Calculator" aria-haspopup="dialog">
  <i class="fa-solid fa-calculator" aria-hidden="true"></i>Paycheck
</button>
<button type="button" data-fp-go="transactions">`);
html=replaceOnce(html,'<button id="btn-settings"',`<button type="button" id="guest-header-toggle" class="fp-ui-btn" aria-expanded="true"
 aria-controls="fp-toolbar fp4-shortcuts" aria-label="Collapse dashboard header" title="Collapse dashboard header">
 <i class="fa-solid fa-chevron-up" aria-hidden="true"></i>
</button>
<button id="btn-settings"`);
html=html.replace('</head>',`<style>
header:has(#header-page-title){display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center}
header:has(#header-page-title)>div:first-child{min-width:0}
header:has(#header-page-title)>div:first-child>button,header:has(#header-page-title)>div:first-child>.w-10{flex-shrink:0}
#header-page-title{overflow-wrap:break-word}
#fp-toolbar{grid-column:1/-1;width:100%;justify-content:flex-start}
#fp4-shortcuts{grid-column:1/-1}
#guest-dashboard-header{background:var(--guest-surface,#fff)}
#guest-dashboard-header[data-collapsed] :is(#fp-toolbar,#fp4-shortcuts){display:none!important}
#guest-header-toggle{display:grid;place-items:center;min-width:44px;min-height:44px;padding:0}
#guest-header-toggle[aria-expanded="false"] i{transform:rotate(180deg)}
html{scroll-padding-block-start:var(--guest-header-height,0px)}
#modal-settings>div{max-height:85vh;overflow:auto}
@media(max-width:640px){#fp4-shortcuts{display:none}#header-page-title{font-size:16px}header:has(#header-page-title){padding:12px}#fp-toolbar .fp-label{display:inline}#fp-toolbar{gap:7px}#fp2-save-status{white-space:normal}#guest-banner{font-size:12px}}
#app-sidebar{overflow-y:auto;overscroll-behavior:contain}
#guest-skip-link{position:fixed;top:12px;inset-inline-start:12px;z-index:150;padding:10px 14px;border-radius:8px;background:#fff;color:#172554;font-weight:700;transform:translateY(calc(-100% - 16px))}
#guest-skip-link:focus{transform:none;outline:3px solid #4f46e5;outline-offset:2px}
#guest-main-content{scroll-margin-top:1rem}
#guest-nav-transactions[aria-current=page]{background:#4338ca;color:white}
#guest-nav-transactions[aria-current=page] i{color:inherit}
:is(#guest-bill-schedule-heading,#guest-pay-schedule-heading,#guest-savings-goal-heading){scroll-margin-top:1rem}
:is(#guest-bill-schedule-heading,#guest-pay-schedule-heading,#guest-savings-goal-heading):focus-visible{outline:2px solid #6366f1;outline-offset:4px}
 .guest-dismissible-dialog-header{position:sticky;top:0;z-index:1;background-color:inherit;display:flex;align-items:center;justify-content:space-between;gap:.75rem}
 .guest-dialog-close{flex:none;min-width:44px;min-height:44px;padding:0;font-size:1.5rem;line-height:1}
${guestDesign}
${insightsTheme}
</style></head>`);
html=replaceOnce(html,'</body>',`<script>
(() => {
  const header = document.getElementById('guest-dashboard-header');
  const toggle = document.getElementById('guest-header-toggle');
  toggle.addEventListener('click', () => {
    const collapsed = header.toggleAttribute('data-collapsed');
    const label = collapsed ? 'Expand dashboard header' : 'Collapse dashboard header';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  });
  const dock = document.getElementById('fp-dock');
  const resize = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--guest-header-height', header.offsetHeight + 'px');
    document.documentElement.style.setProperty('--guest-dock-height', dock.offsetHeight + 'px');
  });
  resize.observe(header);
  resize.observe(dock);
})();
</script></body>`);
html=html.replace('</main>', '<section id="guest-pay-visible-anchor" class="rounded-2xl border border-indigo-300 bg-indigo-50 dark:bg-slate-800 p-4 my-4"><h2 class="font-bold text-lg">Upcoming Paychecks</h2><p class="text-sm">Loading paycheck manager…</p></section></main>');

const summaryStart=html.indexOf("function summary(){");
const summaryEnd=html.indexOf('function setup(){',summaryStart);
if(summaryStart<0||summaryEnd<0) throw new Error('Guest dashboard summary source changed');
html=html.slice(0,summaryStart)+html.slice(summaryEnd);
html=replaceOnce(html,' summary();','');
html=replaceOnce(html,"category:$('bill-category').value,frequency:","category:$('bill-category').value,icon:$('guest-bill-icon')?.value||'auto',frequency:");
const coverageListStart=html.indexOf("$('month-bills-coverage-list').innerHTML=");
const coverageListEnd=html.indexOf(";openModal('modal-active-month-bills')",coverageListStart);
if(coverageListStart<0||coverageListEnd<0)throw new Error('Guest coverage list source changed');
html=html.slice(0,coverageListStart)+"guestRenderBillCoverage($('month-bills-coverage-list'),unpaidMonth(monthKey(day())))"+html.slice(coverageListEnd);
const billControls=readFileSync(new URL('./guest-bill-controls.txt',import.meta.url),'utf8');
html=replaceOnce(html,'</i> Next Month Bills (<span id="included-next-bills-count">0</span>)',`</i> <span class="min-w-0 leading-tight">Include next month's bills<span id="included-next-bills-count" hidden></span></span>`);
html=replaceOnce(html,'</i> Buffer ($<span id="buffer-display-val">75</span>)','</i> <span class="min-w-0 leading-tight">Emergency savings buffer: <span class="whitespace-nowrap">$<span id="buffer-display-val">75</span></span></span>');
html=replaceOnce(html,"$('included-next-bills-count').textContent=state.includedNextMonthBillIds.length;",
  "const selectedBills=state.includedNextMonthBillIds.length,selectionLabel=$('included-next-bills-count');selectionLabel.hidden=selectedBills===0;selectionLabel.textContent=' ('+selectedBills+' selected)';");
const shortcuts=readFileSync(new URL('./guest-dashboard-shortcuts.txt',import.meta.url),'utf8');
html=replaceOnce(html,"state.balance=num($('balance-input').value);log('Balance manually updated');change();closeModal('modal-balance')","const before=structuredClone(state);const balance=num($('balance-input').value);if(!Number.isSafeInteger(Math.round(balance*100))){toast('Enter a valid balance.',true);return;}state.balance=Math.round(balance*100)/100;for(const tx of state.manualTransactions||[])tx.affectsBalance=false;log('Balance manually updated');try{guestStorage.setItem('budget',JSON.stringify(state));}catch{state=before;toast('Balance not saved. Your previous budget is unchanged.',true);return;}render();closeModal('modal-balance')");
const runtime=readFileSync(new URL('./guest-workspace-runtime.txt',import.meta.url),'utf8').replace('loadGuestBudget();reorder();render();renderGuestActivity();save();','loadGuestBudget();reorder();render();renderGuestActivity();');
const sampleWorkspace=readFileSync(new URL('./guest-sample-workspace.txt',import.meta.url),'utf8');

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
 const recurrenceRuntime=readFileSync(new URL('./guest-bill-form.txt',import.meta.url),'utf8');
 html=replaceOnce(html,'if(i>=0)state.bills[i]=b;else state.bills.push(b);','if(i>=0)state.bills[i]={...state.bills[i],...b};else state.bills.push(b);');
 html=html.replace('</body>','<script>'+recurrenceRuntime+'</script></body>');
const paycheckRuntime=readFileSync(new URL('./guest-upcoming-paychecks-runtime.txt',import.meta.url),'utf8');
html=html.replace('</body>', '<script>\n'+sampleWorkspace+'\n'+runtime+'\n</script>\n<script>\n'+paycheckRuntime+'\n</script>\n<script>\n'+billControls+'\n</script>\n<script>\n'+shortcuts+'\n</script>\n</body>');
// Format only displayed values; stored keys, comparisons and date arithmetic remain ISO.
for(const [from,to] of [
 ["esc(o.date)","esc(guestFormatDate(o.date))"],
 ["esc(p.date)","esc(p.date)"],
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
html=replaceOnce(html,"t.textContent=message;$('toast-container').append(t)","t.setAttribute('role',error?'alert':'status');t.textContent=message;$('toast-container').append(t)");
html=replaceOnce(html,'function change(){save();render()}','function change(){const saved=save();render();return saved}');
for(const modal of ['bill','buffer','savings'])html=replaceOnce(html,"change();closeModal('modal-"+modal+"')","if(change())closeModal('modal-"+modal+"')");
 html=replaceOnce(html,"if(change())closeModal('modal-bill')","if(change()){closeModal('modal-bill');toast(i>=0?'Bill updated':'Bill saved')}");
html=replaceOnce(html,"if(!b.name||b.amount<=0||!b.dueDate)","if(!b.name||!Number.isSafeInteger(Math.round(b.amount*100))||b.amount<=0||!b.dueDate)");
html=replaceOnce(html,"{state.bills=state.bills.filter(x=>String(x.id)!==id);","{if(guestBillHasLinkedDebt(id)){toast('Unlink the debt account before deleting this bill.',true);return;}state.includedNextMonthBillIds=state.includedNextMonthBillIds.filter(value=>String(value)!==id);state.bills=state.bills.filter(x=>String(x.id)!==id);");
html=replaceOnce(html,'<head>',()=>'<head><style>button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,[tabindex]:focus-visible{outline:2px solid #6366f1;outline-offset:2px}.dark :focus-visible{outline-color:#a5b4fc}#app-sidebar .nav-link{min-height:24px;white-space:normal;overflow-wrap:anywhere}@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;transition-duration:.01ms!important}}</style>');
// Guest cash-flow uses the same expected-income and obligation rules on every page.
const auditRuntime=readFileSync(new URL('./guest-financial-accuracy.txt',import.meta.url),'utf8');
const auditStart=html.indexOf('function projected(start,end)');
const auditEnd=html.indexOf('function render(){',auditStart);
if(auditStart<0||auditEnd<0)throw Error('Guest cash-flow boundaries changed');
html=html.slice(0,auditStart)+auditRuntime+html.slice(auditEnd);
html=replaceOnce(html,'for(let i=0;d<=end&&i<1000;i++,d=plusDays(d,7))','for(;d<=end;d=plusDays(d,7))');
html=replaceOnce(html,'i<240;i++','i<lastMonthOffset;i++');
html=replaceOnce(html,'for(;i<lastMonthOffset;i++)','const lastMonthOffset=(date(end).getFullYear()-date(d).getFullYear())*12+date(end).getMonth()-date(d).getMonth()+1;for(;i<lastMonthOffset;i++)');
html=replaceOnce(html,"(typeof p==='string'?p:p.key)===o.key","guestMatchesBillOccurrence(typeof p==='string'?p:p.key,o)");
html=replaceOnce(html,"function isPaid(o){return state.paidOccurrences.some","function isPaid(o){return guestBillRemaining(o)===0||state.paidOccurrences.some");
html=replaceOnce(html,"unpaid.reduce((a,o)=>a+num(o.bill.amount),0)","unpaid.reduce((a,o)=>a+guestBillRemaining(o)/100,0)");
// Preserve reconciled historical deposits; new deposits track their balance impact.
html=replaceOnce(html,"for(const tx of state.manualTransactions||[])tx.affectsBalance=false;","for(const tx of state.manualTransactions||[])tx.affectsBalance=false;for(const p of state.paychecks||[])p.affectsBalance=false;");
html=replaceOnce(html,"state.paychecks=state.paychecks.filter(x=>String(x.id)!==id);log('Paycheck deleted');change()","const before=structuredClone(state);const p=state.paychecks.find(x=>String(x.id)===id);if(p?.status==='received'&&p.affectsBalance===true)state.balance=Math.round((state.balance-p.amount)*100)/100;state.paychecks=state.paychecks.filter(x=>String(x.id)!==id);for(const tx of state.manualTransactions||[])if(tx.paycheckId!=null&&String(tx.paycheckId)===id)delete tx.paycheckId;log('Paycheck deleted');if(guestPersistPayChange(before))render()");
html=replaceOnce(html,"p.name=$('edit-paycheck-name').value.trim();p.amount=num($('edit-paycheck-amount').value);p.date=$('edit-paycheck-date').value;change();closeModal('modal-edit-paycheck')","const before=structuredClone(state),amount=Number($('edit-paycheck-amount').value),name=$('edit-paycheck-name').value.trim(),date=$('edit-paycheck-date').value;if(!name||!date||!Number.isSafeInteger(Math.round(amount*100))||amount<=0){toast('Enter valid paycheck details.',true);return;}if(p.status==='received'&&p.affectsBalance===true)state.balance=Math.round((state.balance+amount-p.amount)*100)/100;p.name=name;p.amount=Math.round(amount*100)/100;p.date=date;if(guestPersistPayChange(before)){render();closeModal('modal-edit-paycheck')}");
html=replaceOnce(html,"const before=structuredClone(state),amount=Number($('edit-paycheck-amount').value)","if(state.manualTransactions?.some(tx=>tx.paycheckId!=null&&String(tx.paycheckId)===String(p.id))){toast('This paycheck is linked to a recorded deposit. Unlink it by deleting the paycheck before making a correction.',true);return;}const before=structuredClone(state),amount=Number($('edit-paycheck-amount').value)");
html=replaceOnce(html,"const amount=num($('receive-paycheck-amount').value);if(amount<=0)","const before=structuredClone(state),amount=Math.round(Number($('receive-paycheck-amount').value)*100)/100;if(!Number.isSafeInteger(Math.round(amount*100))||amount<=0||!$('receive-paycheck-date').value||$('receive-paycheck-date').value>day())");
html=replaceOnce(html,"p.status='received';state.balance+=amount;","const depositDate=$('receive-paycheck-date').value;if(state.paychecks.some(row=>String(row.id)!==String(p.id)&&row.status==='received'&&!row.taxOnly&&guestSameIncome(row,p.name,amount,depositDate))){toast('A matching paycheck is already marked received.',true);return;}const posted=guestMatchingDeposit(state,p.name,amount,depositDate,p.id);if(posted&&!window.confirm('A matching deposit is already saved. Link this paycheck to it without adding money again?'))return;if(!posted&&!Number.isSafeInteger(guestCents(state.balance)+guestCents(amount))){toast('The resulting balance is outside the supported range.',true);return;}p.status='received';p.affectsBalance=!posted;if(posted)posted.paycheckId=p.id;else state.balance=(guestCents(state.balance)+guestCents(amount))/100;");
html=replaceOnce(html,"change();closeModal('modal-mark-received')","if(guestPersistPayChange(before)){render();closeModal('modal-mark-received')}");
html=replaceOnce(html,"function renderPaychecks(){","function guestPersistPayChange(before){try{guestStorage.setItem('budget',JSON.stringify(state));return true}catch{state=before;toast('Paycheck change not saved. Reload before retrying.',true);return false}}\nfunction renderPaychecks(){");
// Calendar: show historical records without replaying them against today's balance.
html=replaceOnce(html,"for(const o of billsBetween(start,end)){","for(const o of billsBetween(calendarMonth+'-01'<start?calendarMonth+'-01':start,end)){");
html=replaceOnce(html,"if(!isPaid(o))eventMap[o.date].at(-1).amount","if(!isPaid(o)&&o.date>=start)eventMap[o.date].at(-1).amount");
html=replaceOnce(html,"if(p.date>=start&&p.date<=end)(eventMap[p.date]??=[]).push","if(p.date>=(calendarMonth+'-01'<start?calendarMonth+'-01':start)&&p.date<=end)(eventMap[p.date]??=[]).push");
html=replaceOnce(html,'let running=effectiveBalance();const eventMap={};','const balances=new Map(projected(start,end).series.map(row=>[row.date,row.balance]));const eventMap={};');
html=replaceOnce(html,'const eventMap={};for(const o of billsBetween(calendarMonth','const conditional=potentialIncomeThrough(end)>0?new Map(projected(start,end,p=>guestIncomeProjection(p)||p.status==="potential").series.map(row=>[row.date,row.balance])):null;const eventMap={};for(const o of billsBetween(calendarMonth');
html=html.replaceAll('safeBreakdown().safe+potentialIncomeThrough(s)','safeBreakdown(s,conditional.get(s),true).safe');

html=replaceOnce(html,'for(const [eventDate,events] of Object.entries(eventMap))if(eventDate<calendarMonth+"-01")for(const e of events)running+=num(e.amount);','');
html=replaceOnce(html,'for(const e of eventMap[s]||[])running+=num(e.amount);','const running=balances.get(s);');
html=replaceOnce(html,"amount:p.status==='received'?0:num(p.amount)","amount:p.status==='actual'&&p.date>=start?num(p.amount):0");
html=replaceOnce(html,'${money(running)}</div>','${s<start?"—":money(running)}</div>');

html=replaceOnce(html,"$('safe-to-spend-amount').textContent=money(s.safe);",`$('safe-to-spend-amount').textContent=money(s.safe);
   const safeStatus=$('guest-safe-status');
   const safeTone=s.safe<0?'shortfall':s.safe>0?'positive':'zero';
   $('widget-safespend').dataset.safeTone=safeTone;
   const safeMessage=safeTone==='shortfall'
     ? 'Your available funds are '+money(Math.abs(s.safe))+' short of the expenses and buffer included here.'
     : safeTone==='zero'?'Your available funds cover the expenses and buffer included here, with nothing left over.':'';
   if(safeStatus.textContent!==safeMessage) safeStatus.textContent=safeMessage;
   const safeParts=safeBreakdown(),safeBalance=effectiveBalance();
   let equation=$('guest-safe-equation');if(!equation){equation=document.createElement('div');equation.id='guest-safe-equation';equation.className='text-xs opacity-80';$('guest-safe-details').append(equation);}
   const deductions=[safeParts.billTotal,safeParts.nextTotal,num(state.essentialSpending),selectedBankBalance()===null?num(state.pendingTransactions):0,num(state.emergencyBuffer)];
   equation.style.cssText='display:flex;flex-wrap:wrap;justify-content:center;align-items:flex-start;gap:4px;text-align:center;margin:4px 0';equation.replaceChildren();const term=(value,label,color)=>{const group=document.createElement('span');group.style.cssText='display:inline-flex;flex-direction:column;align-items:center;white-space:nowrap';const amount=document.createElement('span');amount.textContent=money(value);const caption=document.createElement('span');caption.textContent=label;caption.style.cssText='font-weight:600;color:'+color;group.append(amount,caption);return group;};equation.append(document.createTextNode('('),term(safeBalance,'Balance','#86efac'),document.createTextNode('−'),term(deductions[0]+deductions[1],'Bills','#fca5a5'));for(const [i,label] of ['Essentials','Pending','Buffer'].entries()){if(deductions[i+2]!==0)equation.append(document.createTextNode('−'),term(deductions[i+2],label,'inherit'));}equation.append(document.createTextNode(') ='));
`);
html=replaceOnce(html,'<strong>Guest workspace</strong>','<strong>Guest workspace</strong><button type="button" id="guest-banner-dismiss" aria-label="Close Guest Workspace" class="ml-auto text-lg font-bold px-2">×</button>');
html=html.replace('</body>',`<script>document.addEventListener('DOMContentLoaded',()=>{const banner=document.getElementById('guest-banner'),button=document.getElementById('guest-banner-dismiss');if(!banner||!button)return;try{if(sessionStorage.getItem('flowpay_guest_banner_dismissed')==='1')banner.hidden=true;}catch{}button.addEventListener('click',()=>{banner.hidden=true;try{sessionStorage.setItem('flowpay_guest_banner_dismissed','1')}catch{}});});</script></body>`);

html=html.replace('</body>',()=>'<script>\n'+readFileSync(new URL('./guest-tax-center.txt',import.meta.url),'utf8')+'\n</script></body>');
html=html.replace('</body>', '<script>'+ "\nfunction guestEstimate2026(status,agi,fd,sd,fc,sc,fr,fp,sp){\n const rules={single:[16100,12750,12400,50400,105700,201775,256225,640600],joint:[32200,25500,24800,100800,211400,403550,512450,768700],head:[24150,19125,17700,67450,105700,201750,256200,640600],separate:[16100,12750,12400,50400,105700,201775,256225,384350]};\n const rule=rules[status];if(!rule||![agi,fd,sd,fc,sc,fr,fp,sp].every(v=>Number.isFinite(v)&&v>=0&&v<=10000000))return null;\n const taxable=Math.max(0,agi-fd),rates=[.10,.12,.22,.24,.32,.35,.37],bounds=[0,...rule.slice(2),Infinity];let tax=0;\n for(let i=0;i<7;i++)tax+=Math.max(0,Math.min(taxable,bounds[i+1])-bounds[i])*rates[i];\n const federal=Math.max(0,Math.round(tax*100)/100-fc),nc=Math.max(0,Math.round(Math.max(0,agi-sd)*.0399*100)/100-sc);\n return {federal,nc,federalRefund:fp+fr-federal,stateRefund:sp-nc};\n}\ndocument.addEventListener('DOMContentLoaded',()=>queueMicrotask(()=>{\n const host=document.getElementById('guest-upcoming-paychecks');if(!host)return;\n const button=document.createElement('button');button.type='button';button.className='fp-ui-btn';button.style.marginInlineStart='12px';button.textContent='2026 Refund Estimate';host.append(button);\n const d=document.createElement('dialog');d.className='rounded-2xl p-5 bg-white dark:bg-slate-800 text-slate-900 dark:text-white';d.style.cssText='width:min(680px,calc(100% - 24px));max-height:85vh;overflow:auto';\n d.innerHTML='<h2 class=\"font-bold text-lg\">2026 refund estimate (filing in 2027)</h2><p class=\"text-sm my-2\">Simplified regular income tax only, full-year North Carolina residents. Not a filing calculation. Excludes self-employment tax, AMT, special income rates, penalties and automatic credit eligibility. Enter verified annual adjusted gross income and eligible deductions separately; gross pay may differ from taxable wages.</p><p data-recorded class=\"my-2\"></p><label>Filing status <select data-status><option value=\"single\">Single</option><option value=\"joint\">Married jointly</option><option value=\"head\">Head of household</option><option value=\"separate\">Married separately</option></select></label><div data-fields></div><p data-result aria-live=\"polite\" class=\"my-3\"></p><button type=\"button\" data-close class=\"fp-ui-btn\">Close</button>';\n document.body.append(d);const fields={};for(const [key,label] of [['agi','Projected annual adjusted gross income'],['fd','Eligible federal deductions'],['sd','Eligible NC deductions'],['fc','Federal nonrefundable credits'],['sc','NC nonrefundable credits'],['fr','Federal refundable credits'],['fp','Federal tax payments (projected full year)'],['sp','NC tax payments (projected full year)']]){const l=document.createElement('label');l.className='block my-2';l.textContent=label+' ($)';const i=document.createElement('input');i.type='number';i.min='0';i.step='0.01';i.className='block w-full p-2 rounded bg-slate-100 dark:bg-slate-700';l.append(i);d.querySelector('[data-fields]').append(l);fields[key]=i;}\n const status=d.querySelector('[data-status]'),out=d.querySelector('[data-result]');function defaults(){const x={single:[16100,12750],joint:[32200,25500],head:[24150,19125],separate:[16100,12750]}[status.value];fields.fd.value=x[0];fields.sd.value=x[1];}\n function calc(){const values=Object.values(fields);const x=values.every(i=>i.value!==''&&i.validity.valid)?guestEstimate2026(status.value,...values.map(i=>Number(i.value))):null;out.replaceChildren();if(!x){out.textContent='Complete every amount to calculate an estimate.';return;}for(const [label,v] of [['Federal estimated liability',x.federal],['NC estimated liability',x.nc],['Federal projected refund (+) / owed (-)',x.federalRefund],['NC projected refund (+) / owed (-)',x.stateRefund],['Combined projected refund (+) / owed (-)',x.federalRefund+x.stateRefund]]){const p=document.createElement('p');p.textContent=label+': '+money(v);out.append(p);}}\n status.onchange=()=>{defaults();calc();};d.oninput=calc;d.querySelector('[data-close]').onclick=()=>d.close();button.onclick=()=>{const t=guestTaxTotals(guestTaxRecords(state),'2026','',day());d.querySelector('[data-recorded]').textContent='Recorded withholding: federal '+money(t.federal/100)+', NC field '+money(t.stateTax/100)+'. Complete records: '+t.complete+'/'+t.count+'. Verify state and full-year amounts before using.';fields.agi.value='';defaults();for(const k of ['fc','sc','fr'])fields[k].value='0';fields.fp.value=t.complete?(t.federal/100).toFixed(2):'';fields.sp.value='';calc();d.showModal();};\n}),{once:true});\n" +'</script></body>');
html=replaceOnce(html,'add.onclick=()=>openHistory();',()=> 'add.onclick=()=>openHistory();\n'+taxPlanningRuntime+'\n');
html=replaceOnce(html,'</body>',()=>'<script id="guest-financial-insights-script">\n'+insightsDetailRuntime+'\n'+insightsRuntime+'\n</script>\n</body>');
html=replaceOnce(html,'</body>',()=>'<script id="guest-purchase-planner-script">\n'+purchaseRuntime+'\n</script>\n</body>');
html=replaceOnce(html,'</body>',()=>'<script id="guest-returns-script">\n'+returnsRuntime+'\n</script>\n</body>');
html=replaceOnce(html,'</body>',()=>'<script id="guest-credit-debt-script">\n'+debtRuntime+'\n</script>\n</body>');
html=replaceOnce(html,'</body>',()=>'<script id="guest-smart-shopping-script">\n'+shoppingRuntime+'\n</script>\n</body>');
html=replaceOnce(html,'</body>',()=>'<script id="guest-commute-script">\n'+commuteUI+'\n</script>\n</body>');
const payPreviewStart=html.indexOf('function calcPreview(){');
const payPreviewEnd=html.indexOf('\n',payPreviewStart);
if(payPreviewStart<0||payPreviewEnd<0)throw Error('Paycheck preview boundary changed');
html=html.slice(0,payPreviewStart)+'function calcPreview(){return typeof guestPreviewPaycheck==="function"?guestPreviewPaycheck():{gross:null,net:null}}'+html.slice(payPreviewEnd);
html=replaceOnce(html,"const p=calcPreview();if(p.net<=0){toast('Calculated net pay must be positive.',true);return}state.paychecks.push({id:uid(),name:$('calc-source-name').value.trim(),date:$('calc-pay-date').value,amount:p.net,status:calcType});log('Paycheck saved');change();toast('Paycheck saved');switchPage('dashboard')",
  "const p=calcPreview(),name=$('calc-source-name').value.trim(),date=$('calc-pay-date').value;if(!name||!date||!Number.isFinite(p.net)||p.net<=0){toast('Enter valid paycheck details and positive estimated net pay.',true);return}const sameName=value=>String(value).trim().replace(/\\s+/g,' ').toLowerCase()===name.replace(/\\s+/g,' ').toLowerCase();if(state.paychecks.some(row=>!row.taxOnly&&row.date===date&&sameName(row.name))||guestMatchingDeposit(state,name,p.net,date)){toast('This paycheck or deposit is already recorded. Review Upcoming Paychecks or Transactions.',true);return}const before=structuredClone(state);state.paychecks.push({id:uid(),name,date,amount:p.net,status:calcType,taxBreakdown:p.taxBreakdown,withholding:p.withholding});log('Paycheck saved');if(!guestPersistPayChange(before))return;render();toast('Paycheck saved');switchPage('dashboard')");
html=replaceOnce(html,'</body>',()=>'<script id="guest-payroll-script">\n'+financialDefinitions+'\n'+payrollPreferences+'\n'+payrollUI+'\n</script>\n</body>');
html=replaceOnce(html,"equation.append(document.createTextNode(') ='));",`if(safeParts.travelTotal)equation.append(document.createTextNode(' − '),term(safeParts.travelTotal,'Planned travel','inherit'));equation.append(document.createTextNode(') ='));`);
for(const [oldValue,newValue] of [
  ['localStorage.setItem(annotationKey, data)','guestRecovery.write(localStorage,annotationKey,data,false,annotationsRaw)'],
  ['localStorage.setItem(key, data)','guestRecovery.write(localStorage,key,data,false,saved)'],
  ['localStorage.setItem(storageKey,data)','guestRecovery.write(localStorage,storageKey,data,false,loaded)'],
  ['localStorage.setItem(key,serialized)','guestRecovery.write(localStorage,key,serialized,false,raw)']
]) html=replaceOnce(html,oldValue,newValue);
html=html.replaceAll('localStorage.setItem(key,value);','guestRecovery.write(localStorage,key,value,false,raw);');
html=replaceOnce(html,'</body>',()=>'<script id="guest-data-recovery-script">\n'+recoveryUI+'\n</script>\n</body>');
html=replaceOnce(html,'>Current Balance</span>','>Available funds</span>');
html=replaceOnce(html,
  '<span class="text-slate-500">Status:</span><span class="font-medium text-amber-600">Manual Entry</span>',
  '<span class="guest-balance-description text-slate-600 dark:text-slate-300">Balance before setting money aside for bills and everyday spending.</span>');
html=replaceOnce(html,'>Next Upcoming Bill</span>','>Next bill due</span>');
html=replaceOnce(html,
  'text-slate-800 dark:text-slate-100 truncate" id="next-bill-name"',
  'text-slate-800 dark:text-slate-100 min-w-0 break-words" id="next-bill-name"');
html=replaceOnce(html,
  'class="text-xl font-bold text-indigo-600" id="next-bill-amount">$0.00',
  'class="shrink-0 text-xl font-bold tabular-nums text-indigo-700 dark:text-indigo-300" id="next-bill-amount">');
html=replaceOnce(html,"$('next-bill-amount').textContent=money(upcoming?.bill.amount);",
  "$('next-bill-amount').textContent=upcoming?money(upcoming.bill.amount):'';");
html=replaceOnce(html,
  '<span class="text-xs text-indigo-500 font-semibold">View <i class="fa-solid fa-chevron-right text-[10px]" aria-hidden="true"></i></span>',
  '<button type="button" class="text-xs text-indigo-700 dark:text-indigo-300 font-semibold underline underline-offset-2" aria-label="View bills for this month">View bills</button>');
for (const [dialog, title, field, label] of [
  ['balance', 'Update Current Balance', 'balance-input', 'Balance ($)'],
  ['buffer', 'Emergency Cash Buffer', 'buffer-input', 'Minimum Buffer ($)'],
  ['savings', 'Set Monthly Savings Goal', 'savings-goal-input', 'Monthly Goal ($)'],
]) {
  const headingId = `guest-${dialog}-heading`;
  html=replaceOnce(html,`id="modal-${dialog}"`,`id="modal-${dialog}" data-guest-form-overlay role="dialog" aria-labelledby="${headingId}"`);
  html=replaceOnce(html,`<span class="font-bold text-sm">${title}</span>`,`<h2 id="${headingId}">${title}</h2>`);
  html=replaceOnce(html,`<label class="block font-medium text-slate-700 dark:text-slate-300 mb-1">${label}</label>`,
    `<label for="${field}" class="block font-medium mb-1">${label}</label>`);
}
html=html.replaceAll('<button type="button" class="close-modal-btn text-slate-400 hover:text-slate-600"><i',
  '<button type="button" aria-label="Close" class="close-modal-btn text-slate-400 hover:text-slate-600"><i');
for (const id of ['widget-safespend','metric-card-balance','metric-card-activebills','metric-card-savings']) {
  html=replaceOnce(html,'id="'+id+'"','id="'+id+'" data-guest-action-card');
}
html=replaceOnce(html,'cursor-pointer hover:ring-2 hover:ring-indigo-500/50 transition relative','cursor-pointer transition relative');
const balanceCard=html.match(/<div id="metric-card-balance"[\s\S]*?(?=\s*<div id="metric-card-nextbill")/)?.[0];
if(!balanceCard) throw new Error('Guest build source marker missing: Available funds');
html=replaceOnce(html,balanceCard,'');
html=replaceOnce(html,'relative z-10 pt-2">','relative z-10 guest-safe-layout">');
html=replaceOnce(html,'<div class="flex flex-wrap gap-2 md:flex-col md:items-end w-full md:w-auto">',
  balanceCard+'<div class="guest-safe-actions flex flex-wrap gap-2 md:flex-col md:items-end w-full md:w-auto">');
const safeHeading=html.match(/<span class="text-xs font-bold uppercase tracking-widest text-indigo-300[^"]*">\s*Available to Spend Safely\s*<\/span>/)?.[0];
if(!safeHeading) throw new Error('Guest build source marker missing: Safe to Spend heading');
html=replaceOnce(html,safeHeading,'<h2 class="guest-safe-heading">Safe to Spend</h2>');
html=replaceOnce(html,
  'Calculated from available balance minus upcoming bills, essentials, and buffer.',
  'Estimated money left after planned expenses and your buffer. Expected income is excluded.');
html=replaceOnce(html,
  'class="text-xs text-indigo-200/80 mt-2 max-w-xl">Estimated money left',
  'class="guest-safe-description mt-2 max-w-xl">Estimated money left');
html=replaceOnce(html,'Expected income is excluded.</p>','Expected income is excluded.</p><p id="guest-safe-status" role="status"></p>');
html=replaceOnce(html,
  '<div class="grid grid-cols-2 md:grid-cols-5 gap-4 mt-6 pt-6 border-t border-indigo-800/40 text-xs text-indigo-200">',
  '<details id="guest-safe-details"><summary>How Safe to Spend is calculated</summary><div class="grid grid-cols-2 md:grid-cols-5 gap-4 py-3 text-indigo-200">');
html=replaceOnce(html,'id="next-bill-status-text">Add a bill to see coverage.</p>',
  'id="next-bill-status-text">Add a bill to see coverage.</p><details id="guest-next-bill-calendar"><summary>Due date calendar</summary><div id="guest-next-mini-calendar"></div></details>');
const safeDetailsEnd=html.match(/<span class="text-sm font-bold text-emerald-300" id="sts-buffer">[^<]*<\/span><\/div>\s*<\/div>/)?.[0];
if(!safeDetailsEnd) throw new Error('Guest build source marker missing: Safe to Spend details end');
html=replaceOnce(html,safeDetailsEnd,safeDetailsEnd+'</details>');
html=replaceOnce(html,
  '<h2 class="font-bold text-slate-900 dark:text-white flex items-center gap-2">\n                                <i class="fa-solid fa-calendar-check text-indigo-500" aria-hidden="true"></i> Recurring Bills Schedule'.replace('\n',html.includes('\r\n')?'\r\n':'\n'),
  match=>match.replace('<h2 ', '<h2 id="guest-bill-schedule-heading" tabindex="-1" '));
html=replaceOnce(html,"if(page==='bills'){switchPage('dashboard');$id('widget-bills')?.scrollIntoView({behavior:'smooth',block:'start'});return}",
  "if(page==='bills'){guestOpenBillSchedule();return}");
html=replaceOnce(html,"const pays=state.paychecks.filter(p=>payOnDate(p)===date&&p.status!=='received');",
  "const pays=state.paychecks.filter(p=>payOnDate(p)===date&&!p.taxOnly&&(guestIncomeProjection(p)||p.status==='potential'&&guestCents(p.amount)>0));");
html=replaceOnce(html,'const spent=bills.filter(o=>!isPaid(o)).reduce((a,o)=>a+num(o.bill.amount),0);',
  'const allocations=guestBillAllocations();const spent=bills.filter(o=>!isPaid(o)).reduce((a,o)=>a+guestBillRemaining(o,allocations),0);');
html=replaceOnce(html,'const income=pays.reduce((a,p)=>a+num(p.amount),0);',
  "const income=pays.filter(guestIncomeProjection).reduce((a,p)=>a+guestCents(p.amount),0);const potential=pays.filter(p=>p.status==='potential').reduce((a,p)=>a+guestCents(p.amount),0);");
html=replaceOnce(html,"[['Expected income',money(income)],['Unpaid bills',money(spent)],['Net change',money(income-spent)]]",
  "[['Expected income',money(income/100)],['Potential income',money(potential/100)],['Bills still due',money(spent/100)],['Projected net change',money((income-spent)/100)]]");
const calendarBillDetail=html.match(/for\(const o of bills\)\{const e=make\('div',[^\r\n]+details\.append\(e\)\}/)?.[0];
const calendarPayDetail=html.match(/for\(const p of pays\)details\.append\(make\('div',[^\r\n]+/ )?.[0];
if(!calendarBillDetail||!calendarPayDetail) throw new Error('Guest build source marker missing: Calendar day rows');
html=replaceOnce(html,calendarBillDetail,
  "for(const o of bills){const paid=isPaid(o);const remaining=guestBillRemaining(o,allocations);details.append(make('div',o.bill.name+' · '+(paid?'Paid ('+money(o.bill.amount)+')':money(remaining/100)+' still due')));}");
html=replaceOnce(html,calendarPayDetail,
  "for(const p of pays)details.append(make('div',p.name+' · '+money(p.amount)+' · '+(p.status==='potential'?'Potential':'Expected')));");
html=replaceOnce(html,'forecast.replaceChildren();',
  "const wasExpanded=forecast.querySelector('details')?.open??false;forecast.replaceChildren();");
html=replaceOnce(html,"document.querySelectorAll('[data-page=\"projection\"]').forEach(btn=>btn.addEventListener('click',()=>queueMicrotask(refresh)));",
  `const switchWithForecast=switchPage;
   switchPage=function(page){const result=switchWithForecast(page);if(page==='projection')queueMicrotask(refresh);return result;};
   document.addEventListener('guest-budget-loaded',()=>queueMicrotask(refresh));`);
html=replaceOnce(html,'const data=projected(day(),plusDays(day(),days)).series;',
  'const start=day(),end=plusDays(start,days);const {series:data,ins}=projected(start,end);');
html=replaceOnce(html,"forecast.append(heading);",`forecast.append(heading);
   const overview=make('div');overview.className='fp3-stat-row';
   for(const [label,value] of [
    ['Starting balance',money(effectiveBalance())],
    ['Expected income',money(ins)],
    ['Potential income',money(potentialIncomeThrough(end))],
    ['Projected ending balance',money(data.at(-1).balance)]
   ]){
    const item=make('span');item.append(document.createTextNode(label+' '),make('strong',value));overview.append(item);
   }
   const description=make('p','The projected balance includes expected income and remaining scheduled bills. Potential income is shown separately. Open daily forecast details for exact values.');
   description.id='guest-forecast-description';
   forecast.append(overview,description);
  `);
html=replaceOnce(html,"const details=make('details');details.style.marginTop='12px';",
  "const details=make('details');details.open=wasExpanded;details.style.marginTop='12px';");
html=replaceOnce(html,"['Date','Income','Bills','Balance']",
  "['Date','Expected income','Bills due','Projected balance']");
html=replaceOnce(html,'table.append(body);details.append(table);forecast.append(details);',
  "table.append(body);const scroll=make('div');scroll.className='overflow-x-auto';scroll.append(table);details.append(scroll);forecast.append(details);");
html=replaceOnce(html,
  '<span class="text-xs font-semibold uppercase tracking-wider text-emerald-600">Target Savings Goal</span>',
  '<h2 id="guest-savings-goal-heading" tabindex="-1" class="text-sm font-semibold text-slate-700 dark:text-slate-200">Savings goal</h2>');
const savingsAmounts=html.match(/<div class="mt-2"><div class="[^"]*" id="required-weekly-income"[^\r\n]+\r?\n[^\r\n]+id="display-savings-goal"[^\r\n]+/)?.[0];
if(!savingsAmounts)throw new Error('Guest build source marker missing: savings goal amounts');
html=replaceOnce(html,savingsAmounts,'<p id="display-savings-goal" class="mt-2 text-3xl font-extrabold tabular-nums text-slate-900 dark:text-white">$0.00/mo</p>');
html=replaceOnce(html,",\'required-weekly-income\':state.savingsGoal","");
html=replaceOnce(html,'>Monthly Goal ($)</label>', ' for="savings-goal-input">Monthly savings target ($)</label>');
const duplicateForecast=html.match(/<div class="grid grid-cols-3 gap-2 text-center pt-3 border-t border-slate-200\/60 dark:border-slate-700\/60 mt-2">\s*<div>[^\r\n]*id="chart-start-bal"[^\r\n]*\s*<div>[^\r\n]*id="chart-total-in"[^\r\n]*\s*<div>[^\r\n]*id="chart-lowest-bal"[^\r\n]*\s*<\/div>/)?.[0];
if(!duplicateForecast)throw new Error('Guest build source marker missing: duplicate forecast metrics');
html=replaceOnce(html,duplicateForecast,'');
html=replaceOnce(html,"$('chart-start-bal').textContent=money(effectiveBalance());$('chart-total-in').textContent=money(p.ins);$('chart-lowest-bal').textContent=money(Math.min(effectiveBalance(),...p.series.map(x=>x.balance)))",'');
html=replaceOnce(html,'chart.parentElement.parentElement.append(forecast);','chart.parentElement.before(forecast);');
html=replaceOnce(html,'<canvas id="cashFlowChart"></canvas>',
  '<canvas id="cashFlowChart" role="img" aria-label="Projected cash flow chart" aria-describedby="guest-forecast-description"></canvas>');
html=replaceOnce(html,'window.flowpayStage2UndoBill?.(b.dataset.key);','');
html=replaceOnce(html,'options:{responsive:true,maintainAspectRatio:false,',
  "options:{responsive:true,maintainAspectRatio:false,animation:window.matchMedia('(prefers-reduced-motion: reduce)').matches?false:undefined,");
html=replaceOnce(html,"window.scrollTo({top:0,behavior:'smooth'});",
  "window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});");
const taxDialogHeadings = [
  ['editor', 'paycheck-tax-breakdown', 'Paycheck tax breakdown'],
  ['history', 'historical-paycheck', 'Historical paycheck (tax only)'],
  ['bulk', 'bulk-historical-paychecks', 'Bulk historical paychecks'],
  ['freelance', 'self-employment-income', 'Self-employment income'],
  ['expenseDialog', 'business-expenses', 'Business expenses'],
  ['seDialog', 'self-employment-tax', '2026 self-employment tax estimate'],
  ['d', 'refund-estimate', '2026 refund estimate (filing in 2027)']
];
for(const [dialog, key, title] of taxDialogHeadings){
  const headingId='guest-'+key+'-title';
  html=replaceOnce(html,`${dialog}.innerHTML='<h2 class="font-bold text-lg">${title}</h2>`,
    `${dialog}.setAttribute('aria-labelledby','${headingId}');${dialog}.innerHTML='<h2 id="${headingId}" class="font-bold text-lg">${title}</h2>`);
}
html=replaceOnce(html,'document.body.append(dialog);const year','guestEnableDialogDismiss(dialog);document.body.append(dialog);const year');
html=replaceOnce(html,'document.body.append(d);const fields','guestEnableDialogDismiss(d);document.body.append(d);const fields');
// Only these guest bill dialogs support backdrop dismissal. Reuse the normal close path.
html=replaceOnce(html,"bind('hamburger-menu-btn','click',",`for(const id of ['modal-safe-spend','modal-bill']){
 const overlay=$(id);
 let startedOnBackdrop=false;
 overlay.addEventListener('pointerdown',e=>{startedOnBackdrop=e.target===overlay&&e.button===0;});
 overlay.addEventListener('pointercancel',()=>{startedOnBackdrop=false;});
 overlay.addEventListener('click',e=>{
  const dismiss=startedOnBackdrop&&e.target===overlay;
  startedOnBackdrop=false;
  if(dismiss){e.preventDefault();e.stopPropagation();closeModal(id);}
 });
}
bind('hamburger-menu-btn','click',`);
const navigationRuntime=readFileSync(new URL('./guest-navigation.txt',import.meta.url),'utf8');
html=replaceOnce(html,'</body>',()=>'<script id="guest-navigation-script">\n'+navigationRuntime+'\n</script>\n</body>');
const cardMouseRuntime=readFileSync(new URL('./guest-card-mouse-actions.txt',import.meta.url),'utf8');
html=replaceOnce(html,'</body>',()=>'<script id="guest-card-mouse-actions-script">\n'+cardMouseRuntime+'\n</script>\n</body>');
const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
html=replaceOnce(html,'<html lang="en" class="h-full">',()=>'<html lang="en" class="h-full" data-guest-version='+JSON.stringify(version)+'>');
// Keep native number validation while requesting a decimal keyboard for core money entry.
const decimalEntryFields = [
  'modal-paycheck-amount', 'receive-paycheck-amount', 'edit-paycheck-amount',
  'calc-hourly-rate', 'calc-standard-hours', 'calc-overtime-hours', 'calc-flat-amount',
  'bill-amount', 'guest-tx-amount', 'balance-input', 'buffer-input', 'savings-goal-input',
  'guest-essentials', 'guest-pending'
];
for(const id of decimalEntryFields){
  html=replaceOnce(html,`id="${id}"`,`id="${id}" inputmode="decimal"`);
}
writeFileSync(new URL('../guest-demo.html',import.meta.url),html);
mkdirSync(new URL('../guest-preview/',import.meta.url),{recursive:true});
copyFileSync(new URL('../guest-fuel-averages.html',import.meta.url),new URL('../guest-preview/guest-fuel-averages.html',import.meta.url));
console.log('Built isolated guest workspace from original FlowPay layout.');

