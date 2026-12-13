'use strict';
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const path = require('node:path');

function configurePrivateBanking(env) {
  if (env.FLOWPAY_FULL_GUEST_STAGING !== 'true') return null;
  const origin = value => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value) throw Error('Invalid private banking origin');
    return url.origin;
  };
  const api = origin(env.FLOWPAY_BANKING_API);
  const frontend = origin(env.FLOWPAY_BANKING_ORIGIN);
  const auth = origin(env.FLOWPAY_BANKING_SUPABASE_URL);
  const publishableKey = env.FLOWPAY_BANKING_SUPABASE_KEY;
  if (frontend === 'https://flowpay-6aay.onrender.com' ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(auth) ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey || '')) {
    throw Error('Invalid private banking frontend configuration');
  }
  const config = JSON.stringify({api, auth, publishableKey}).replace(/</g, '\\u003c');
  const template = readFileSync(path.join(__dirname, 'guest-demo.html'), 'utf8');
  function replace(html, marker, value) {
    if (!html.includes(marker)) throw Error('Private banking template changed: ' + marker);
    return html.replace(marker, () => value);
  }
  let html = template.replaceAll('localStorage', 'privateStorage').replaceAll('sessionStorage', 'privateTabStorage');
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  html = html.replace(/<script src="https:\/\/cdn\.tailwindcss\.com"><\/script>\s*<script>\s*tailwind\.config = \{[\s\S]*?<\/script>/,
    '<link rel="stylesheet" href="/private-assets/css/tailwind.css">');
  html = replace(html, 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
    '/private-assets/css/icons.css');
  html = replace(html, 'https://cdn.jsdelivr.net/npm/chart.js', '/private-assets/chart.js');
  const ticker = html.match(/const frame=node\('iframe',''\);\s*frame\.title='OilPriceAPI[\s\S]*?frame\.style\.cssText=[^;]*;[^\n]*\n/);
  if (!ticker) throw Error('Private banking fuel reference marker is missing');
  html = replace(html, ticker[0], `const frame=node('a','View weekly EIA gasoline and diesel prices','underline');
      frame.href='https://www.eia.gov/petroleum/gasdiesel/';
      frame.target='_blank';
      frame.rel='noopener noreferrer';
`);
  html = replace(html, '</head>', `<link rel="manifest" href="/private-app.webmanifest">
  <meta name="theme-color" content="#172033"><style>
    html:not([data-banking-authorized]) body > :not(#private-banking) {display:none!important}
    #private-banking {max-width:64rem;margin:1rem auto;padding:1rem}
    #private-banking form,#private-banking .bank-actions {display:flex;gap:.65rem;flex-wrap:wrap;align-items:end}
    #private-banking input,#private-banking select {border:1px solid #64748b;border-radius:.5rem;padding:.55rem;color:#172033;background:#fff}
    #private-banking article {border-top:1px solid #94a3b8;padding:1rem 0}
    #private-banking button {min-height:44px}
    #private-banking h1 {font-size:1.5rem;font-weight:700}
    .private-paycheck-shortcut {display:inline-flex;align-items:center;gap:.45rem}
    .private-paycheck-shortcut svg {inline-size:1.4rem;block-size:1.4rem;flex:none}
    .private-paycheck-shortcut .fa-calculator {color:#16866a}
    .dark .private-paycheck-shortcut .fa-calculator {color:#6ee7b7}
    #private-banking h2 {font-size:1.15rem;font-weight:700;margin-top:.7rem}
    #private-banking summary {cursor:pointer;padding:.65rem 0}
    #private-banking [hidden] {display:none!important}
    #guest-sample,#guest-load-full-sample,#guest-restore,[data-page="data-recovery"],
    [data-guest-guide-page="data-recovery"],#guest-settings-recovery {display:none!important}
    </style></head>`);
  html = replace(html, '<head>', `<head><script>
    const privateBankingConfig=${config};
    function privateMemoryStorage(notify) {
      const records = new Map();
      return {getItem: key => records.get(key) ?? null,
        setItem(key,value){records.set(key,String(value));notify?.(key)},
        removeItem(key){records.delete(key);notify?.(key)},
        clear(){records.clear()},
        snapshot(){return Object.fromEntries(records)},
        hydrate(input){records.clear();for(const [key,value] of Object.entries(input)) if(typeof value==='string') records.set(key,value)}
      };
    }
    const privateStorage=privateMemoryStorage(key=>window.privateBudgetChanged?.(key));
    const privateTabStorage=privateMemoryStorage();
    </script>`);
  html = replace(html, '</body>', `<script src="/private-assets/supabase.js"></script>
    <script src="/private-banking-model.js"></script>
    <script src="/private-banking.js"></script></body>`);
  html = replace(html, "||guestSample();state={...defaults", "||guestEmpty();state={...defaults");
  html = replace(html, '<strong>Guest workspace</strong>', '<strong>Private budgeting</strong>');
  html = html.replace(/<title>[^<]+<\/title>/, '<title>FlowPay private banking</title>');
  html = replace(html, "function guestReset(sample){", "function guestReset(sample){if(sample)return;");
  html = replace(html, "async function guestReplaceWorkspace(withSample) {", "async function guestReplaceWorkspace(withSample) {if(withSample)return;");
  html = replace(html, 'First visits use sample data.', 'Private banking workspace.');
  html = html.replaceAll('Saved in this browser only', 'Saving private workspace');
  html = html.replaceAll('Guest workspace — saved only in this browser.', 'Private workspace · saved to your owner account');
  html = html.replaceAll('Guest tools run locally. Bank linking, cloud sync, and sign-in settings are available in the signed-in app.',
    'Budget changes are saved to your private workspace.');
  html = html.replaceAll('This browser profile stores your workspace locally. Anyone with access to this profile can view it. Download a workspace backup to keep a copy elsewhere.',
    'Your private workspace is saved to FlowPay. A downloaded backup contains financial information.');
  html = replace(html, "$('flowpay-balance-source').textContent=cfg.mode==='bank'?", "$('flowpay-balance-source').textContent=window.privateBalanceSource?window.privateBalanceSource():cfg.mode==='bank'?");
  html = replace(html, "$('balance-input').value=state.balance;", "$('balance-input').value=effectiveBalance();");
  html = replace(html, "function effectiveBalance(){", "function effectiveBalance(){if(window.privateEstimatedBalance)return window.privateEstimatedBalance();");
  html = replace(html, "function render(){theme();", "function render(){theme();window.privateUpdateEstimate?.();");
  html = replace(html, "function guestIncomeProjection(p){", "function guestIncomeProjection(p){if(window.privatePaycheckReceived?.(p))return false;");
  html = replace(html, "return {exact,months};", "window.privateBillAllocations?.(exact,months,budget);return {exact,months};");
  html = replace(html, "state.balance=Math.round(balance*100)/100;",
    "state.balance=Math.round(balance*100)/100;window.privateObserveBalance?.();");
  html = replace(html, "state.balance=(balanceCents+(type==='expense'?-cents:cents))/100;",
    "window.privateTagManualTransaction?.(state.manualTransactions.at(-1));state.balance=(balanceCents+(type==='expense'?-cents:cents))/100;");
  html = replace(html, "filter(p=>p.status==='potential'&&!p.taxOnly", "filter(p=>p.status==='potential'&&!window.privatePaycheckReceived?.(p)&&!p.taxOnly");
  html = html.replaceAll("${esc(p.status==='received'?'Received':", "${esc(window.privatePaycheckReceived?.(p)?'Received from bank':p.status==='received'?'Received':");
  html = html.replaceAll("${p.status==='received'?'disabled':''}", "${p.status==='received'||window.privatePaycheckReceived?.(p)?'disabled':''}");
  html = replace(html, '<td class="font-bold">${money(p.amount)}</td><td>${esc(window.privatePaycheckReceived',
    '<td class="font-bold">${window.privateReceivedPaycheck?.(p)?money(-window.privateReceivedPaycheck(p).amount)+\' received · \'+money(p.amount)+\' planned\':money(p.amount)}</td><td>${esc(window.privatePaycheckReceived');
  html = replace(html, "-pending-guestCents(state.essentialSpending)",
    "-pending-(window.privateEstimatedBalance?guestCents(state.savingsGoal):0)-guestCents(state.essentialSpending)");
  if ([...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+)"/gi)]
    .some(([, url]) => !url.startsWith('data:') && !/^\/private-(?:assets\/|banking(?:-model)?\.js$|app\.webmanifest$)/.test(url))) {
    throw Error('Unexpected private banking asset');
  }
  const taxIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#ffd678" d="M3 7l5-5h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path fill="#92510a" d="M3 7l5-5v4a1 1 0 0 1-1 1z"/><path fill="#92510a" d="M5 8h12v6H5z"/><text x="11" y="12.6" text-anchor="middle" font-size="4.6" font-weight="bold" fill="white">TAX</text><circle cx="18" cy="18" r="5" fill="#fff6df" stroke="#92510a" stroke-width="1.5"/><text x="18" y="20.5" text-anchor="middle" font-size="7" font-weight="bold" fill="#92510a">$</text></svg>';
  const refundIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 10a8 8 0 1 1 9 8M3 9l3 3 3-3" fill="none" stroke="#0aa6eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="14" cy="10" r="4.5" fill="#076ce7"/><text x="14" y="12.6" text-anchor="middle" font-size="7" font-weight="bold" fill="white">$</text><path d="M6 17c3-2 5-1 7 0l3 1c1 1 0 2-2 2l-2-.5c4 2 6-1 9-1 2 0 2 1 0 2-4 3-8 3-13 1z" fill="#9fc6f4"/><path d="M2 17l4-.5 2 5-5 1z" fill="#076ce7"/></svg>';
  html = replace(html, 'id="guest-pay-open" class="fp-ui-btn">Manage paychecks',
    'id="guest-pay-open" class="fp-ui-btn">+ Add Paycheck');
  html = replace(html, '<i class="fa-solid fa-calculator" aria-hidden="true"></i>Paycheck',
    '<i class="fa-solid fa-calculator" aria-hidden="true"></i>Calculator');
  const shortcut = (title, icon) => {
    html = replace(html, "button.textContent='"+title+"';",
      'button.innerHTML='+JSON.stringify(icon+'<span>'+title+'</span>')+';button.classList.add("private-paycheck-shortcut");');
  };
  shortcut('Tax Center', taxIcon);
  shortcut('2026 Refund Estimate', refundIcon);
  shortcut('Open Future Paycheck Calculator', '<i class="fa-solid fa-calculator" aria-hidden="true"></i>');
  return {
    frontend,
    html,
    document() {
      const nonce = randomBytes(18).toString('base64');
      return {
        html: html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`),
        csp: [
          "default-src 'none'",
          `script-src 'self' 'nonce-${nonce}' https://cdn.plaid.com/link/v2/stable/link-initialize.js`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data:",
          "manifest-src 'self'",
          "frame-src https://cdn.plaid.com",
          `connect-src ${api} ${auth} https://production.plaid.com`,
          "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'"
        ].join('; ')
      };
    }
  };
}

module.exports = configurePrivateBanking;
