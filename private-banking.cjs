'use strict';
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const path = require('node:path');

function configurePrivateBanking(env) {
  const preview = env.FLOWPAY_DEVELOPER_PREVIEW === 'true';
  if (env.FLOWPAY_FULL_GUEST_STAGING !== 'true' && !preview) return null;
  const origin = value => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value) throw Error('Invalid private banking origin');
    return url.origin;
  };
  const frontend = origin(env.FLOWPAY_BANKING_ORIGIN);
  const api = preview ? '/preview-api' : origin(env.FLOWPAY_BANKING_API);
  const auth = preview ? null : origin(env.FLOWPAY_BANKING_SUPABASE_URL);
  const publishableKey = env.FLOWPAY_BANKING_SUPABASE_KEY;
  if (frontend === 'https://flowpay-6aay.onrender.com' ||
      (!preview && (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(auth) ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey || '')))) {
    throw Error('Invalid private banking frontend configuration');
  }
  const billLogos = [["google", "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIwLjk4ZW0iIGhlaWdodD0iMWVtIiB2aWV3Qm94PSIwIDAgMjU2IDI2MiI+PHBhdGggZmlsbD0iIzQyODVmNCIgZD0iTTI1NS44NzggMTMzLjQ1MWMwLTEwLjczNC0uODcxLTE4LjU2Ny0yLjc1Ni0yNi42OUgxMzAuNTV2NDguNDQ4aDcxLjk0N2MtMS40NSAxMi4wNC05LjI4MyAzMC4xNzItMjYuNjkgNDIuMzU2bC0uMjQ0IDEuNjIybDM4Ljc1NSAzMC4wMjNsMi42ODUuMjY4YzI0LjY1OS0yMi43NzQgMzguODc1LTU2LjI4MiAzOC44NzUtOTYuMDI3Ii8+PHBhdGggZmlsbD0iIzM0YTg1MyIgZD0iTTEzMC41NSAyNjEuMWMzNS4yNDggMCA2NC44MzktMTEuNjA1IDg2LjQ1My0zMS42MjJsLTQxLjE5Ni0zMS45MTNjLTExLjAyNCA3LjY4OC0yNS44MiAxMy4wNTUtNDUuMjU3IDEzLjA1NWMtMzQuNTIzIDAtNjMuODI0LTIyLjc3My03NC4yNjktNTQuMjVsLTEuNTMxLjEzbC00MC4yOTggMzEuMTg3bC0uNTI3IDEuNDY1QzM1LjM5MyAyMzEuNzk4IDc5LjQ5IDI2MS4xIDEzMC41NSAyNjEuMSIvPjxwYXRoIGZpbGw9IiNmYmJjMDUiIGQ9Ik01Ni4yODEgMTU2LjM3Yy0yLjc1Ni04LjEyMy00LjM1MS0xNi44MjctNC4zNTEtMjUuODJjMC04Ljk5NCAxLjU5NS0xNy42OTcgNC4yMDYtMjUuODJsLS4wNzMtMS43M0wxNS4yNiA3MS4zMTJsLTEuMzM1LjYzNUM1LjA3NyA4OS42NDQgMCAxMDkuNTE3IDAgMTMwLjU1czUuMDc3IDQwLjkwNSAxMy45MjUgNTguNjAyeiIvPjxwYXRoIGZpbGw9IiNlYjQzMzUiIGQ9Ik0xMzAuNTUgNTAuNDc5YzI0LjUxNCAwIDQxLjA1IDEwLjU4OSA1MC40NzkgMTkuNDM4bDM2Ljg0NC0zNS45NzRDMTk1LjI0NSAxMi45MSAxNjUuNzk4IDAgMTMwLjU1IDBDNzkuNDkgMCAzNS4zOTMgMjkuMzAxIDEzLjkyNSA3MS45NDdsNDIuMjExIDMyLjc4M2MxMC41OS0zMS40NzcgMzkuODkxLTU0LjI1MSA3NC40MTQtNTQuMjUxIi8+PC9zdmc+", "Google"], ["xbox", "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MTIgNTEyIj48IS0tISBGb250IEF3ZXNvbWUgRnJlZSA2LjQuMCBieSBAZm9udGF3ZXNvbWUgLSBodHRwczovL2ZvbnRhd2Vzb21lLmNvbSBMaWNlbnNlIC0gaHR0cHM6Ly9mb250YXdlc29tZS5jb20vbGljZW5zZS9mcmVlIChJY29uczogQ0MgQlkgNC4wLCBGb250czogU0lMIE9GTCAxLjEsIENvZGU6IE1JVCBMaWNlbnNlKSBDb3B5cmlnaHQgMjAyMyBGb250aWNvbnMsIEluYy4gLS0+PHBhdGggZmlsbD0iIzEwN2MxMCIgZD0iTTM2OS45IDMxOC4yYzQ0LjMgNTQuMyA2NC43IDk4LjggNTQuNCAxMTguNy03LjkgMTUuMS01Ni43IDQ0LjYtOTIuNiA1NS45LTI5LjYgOS4zLTY4LjQgMTMuMy0xMDAuNCAxMC4yLTM4LjItMy43LTc2LjktMTcuNC0xMTAuMS0zOUM5My4zIDQ0NS44IDg3IDQzOC4zIDg3IDQyMy40YzAtMjkuOSAzMi45LTgyLjMgODkuMi0xNDIuMSAzMi0zMy45IDc2LjUtNzMuNyA4MS40LTcyLjYgOS40IDIuMSA4NC4zIDc1LjEgMTEyLjMgMTA5LjV6TTE4OC42IDE0My44Yy0yOS43LTI2LjktNTguMS01My45LTg2LjQtNjMuNC0xNS4yLTUuMS0xNi4zLTQuOC0yOC43IDguMS0yOS4yIDMwLjQtNTMuNSA3OS43LTYwLjMgMTIyLjQtNS40IDM0LjItNi4xIDQzLjgtNC4yIDYwLjUgNS42IDUwLjUgMTcuMyA4NS40IDQwLjUgMTIwLjkgOS41IDE0LjYgMTIuMSAxNy4zIDkuMyA5LjktNC4yLTExLS4zLTM3LjUgOS41LTY0IDE0LjMtMzkgNTMuOS0xMTIuOSAxMjAuMy0xOTQuNHptMzExLjYgNjMuNUM0ODMuMyAxMjcuMyA0MzIuNyA3NyA0MjUuNiA3N2MtNy4zIDAtMjQuMiA2LjUtMzYgMTMuOS0yMy4zIDE0LjUtNDEgMzEuNC02NC4zIDUyLjhDMzY3LjcgMTk3IDQyNy41IDI4My4xIDQ0OC4yIDM0NmM2LjggMjAuNyA5LjcgNDEuMSA3LjQgNTIuMy0xLjcgOC41LTEuNyA4LjUgMS40IDQuNiA2LjEtNy43IDE5LjktMzEuMyAyNS40LTQzLjUgNy40LTE2LjIgMTUtNDAuMiAxOC42LTU4LjcgNC4zLTIyLjUgMy45LTcwLjgtLjgtOTMuNHpNMTQxLjMgNDNDMTg5IDQwLjUgMjUxIDc3LjUgMjU1LjYgNzguNGMuNy4xIDEwLjQtNC4yIDIxLjYtOS43IDYzLjktMzEuMSA5NC0yNS44IDEwNy40LTI1LjItNjMuOS0zOS4zLTE1Mi43LTUwLTIzMy45LTExLjctMjMuNCAxMS4xLTI0IDExLjktOS40IDExLjJ6Ii8+PC9zdmc+", "Xbox"], ["affirm", "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA3MCAzMyI+PHJlY3Qgd2lkdGg9IjcwIiBoZWlnaHQ9IjMzIiByeD0iNSIgZmlsbD0id2hpdGUiLz48cGF0aCBkPSJNMzMgMTNhMTUgMTUgMCAwIDEgMzAgMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNTA0NmVkIiBzdHJva2Utd2lkdGg9IjMiLz48dGV4dCB4PSI1IiB5PSIyNiIgZmlsbD0iIzE1MTUxNSIgZm9udC1mYW1pbHk9IkFyaWFsLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjIiIGZvbnQtd2VpZ2h0PSJib2xkIj5hZmZpcm08L3RleHQ+PC9zdmc+", "Affirm"], ["klarna", "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA3MiAzOCI+PHJlY3Qgd2lkdGg9IjcyIiBoZWlnaHQ9IjM4IiByeD0iOCIgZmlsbD0iI2ZmYjNjNyIvPjx0ZXh0IHg9IjYiIHk9IjI2IiBmaWxsPSIjMTcxNzE3IiBmb250LWZhbWlseT0iQXJpYWwsc2Fucy1zZXJpZiIgZm9udC1zaXplPSIyMCIgZm9udC13ZWlnaHQ9ImJvbGQiPktsYXJuYS48L3RleHQ+PC9zdmc+", "Klarna"]];
  const config = JSON.stringify({api, auth, publishableKey: preview ? undefined : publishableKey, billLogos, preview}).replace(/</g, '\\u003c');
  const template = readFileSync(path.join(__dirname, 'guest-demo.html'), 'utf8');
  function replace(html, marker, value) {
    if (!html.includes(marker)) throw Error('Private banking template changed: ' + marker);
    return html.replace(marker, () => value);
  }
  let html = template.replaceAll('localStorage', 'privateStorage').replaceAll('sessionStorage', 'privateTabStorage');
  html = replace(html, "const guestLocationKey = 'flowpay_guest_v2:current-view';",
    "const guestLocationKey = 'flowpay-private-banking:current-view';");
  html = replace(html, 'privateTabStorage.getItem(guestLocationKey)', 'sessionStorage.getItem(guestLocationKey)');
  html = replace(html, 'privateTabStorage.setItem(guestLocationKey,', 'sessionStorage.setItem(guestLocationKey,');
  html = html.replace(/\r\n/g, '\n');
  html = replace(html, '// Allow every feature to mount its view and register its page switch handler.\n    setTimeout(() => {',
    "// Restore the page after the private workspace has loaded.\n    document.addEventListener('private-banking-authorized', () => {");
  html = replace(html, 'guestFinishRestoringLocation();\n      }\n    }, 0);',
    'guestFinishRestoringLocation();\n      }\n    });');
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
    .private-paycheck-total {margin:.5rem 0 0;text-align:end;font-size:1.375rem;font-weight:700;font-variant-numeric:tabular-nums;color:#166534}
    .dark .private-paycheck-total {color:#6ee7b7}
    .private-credit-summary {
      display:grid;gap:1.25rem;padding:clamp(1rem,3vw,1.5rem);border:1px solid #667585;
      border-radius:1rem;color:#f8fafc;font-family:system-ui,"Segoe UI",sans-serif;
    }
    .private-credit-quicksilver {background:linear-gradient(125deg,#3e4a55,#2e3946)}
    .private-credit-platinum {background:linear-gradient(125deg,#14243e,#243c5d)}
    .private-credit-upstart {background:linear-gradient(125deg,#222929,#00807b);border-color:#00b1ac}
    .private-credit-brand {display:block;width:auto;height:2rem;margin-bottom:.35rem;object-fit:contain}
    .private-credit-brand-capital {background:#fff;padding:.2rem .45rem;border-radius:.3rem}
    .private-credit-identity {display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem}
    .private-credit-title {min-width:0}
    .private-credit-title p,.private-credit-balance p {font-size:.875rem;color:#e2e8f0}
    .private-credit-title h3 {font-size:clamp(1.15rem,2.5vw,1.55rem);font-weight:600;letter-spacing:.06em}
    .private-credit-mask {
      padding:.15rem .55rem;border:1px solid #9caebf;border-radius:.45rem;
      font-size:.75rem;color:#f1f5f9;font-variant-numeric:tabular-nums;
    }
    .private-credit-amounts {display:flex;align-items:start;flex-wrap:wrap;gap:1rem 2rem}
    .private-credit-details {
      display:grid;flex:1 1 19rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));
      gap:.65rem 1.25rem;margin:0;font-size:1rem;color:#fff;
    }
    .private-credit-detail dd {margin:0;font-weight:700;font-variant-numeric:tabular-nums}
    .private-credit-balance p {font-size:1rem;color:#fff}
    .private-credit-balance strong {
      display:block;font-size:clamp(1.65rem,4vw,2.5rem);font-weight:600;
      line-height:1.15;font-variant-numeric:tabular-nums;
    }
    .private-paycheck-shortcut {display:inline-flex;align-items:center;gap:.45rem}
    .private-paycheck-shortcut svg {inline-size:1.4rem;block-size:1.4rem;flex:none}
    .private-paycheck-shortcut .fa-calculator {color:#16866a}
    .dark .private-paycheck-shortcut .fa-calculator {color:#6ee7b7}
    #private-banking h2 {font-size:1.15rem;font-weight:700;margin-top:.7rem}
    #private-banking summary {cursor:pointer;padding:.65rem 0}
    #private-banking-tools > summary,#private-budgeting-tools > summary {cursor:pointer;font-weight:700}
    #private-budgeting-tools > summary {padding:.25rem 0}
    #beta-bank-navigation details {padding:.45rem 0}
    #beta-bank-navigation summary {cursor:pointer;font-weight:700}
    #beta-bank-navigation button {display:block;margin:.35rem 0 .35rem 1rem}
    #beta-bank-navigation [aria-current=page] {background:var(--guest-action-surface);color:var(--guest-primary)}
    .beta-bank-page {display:grid;gap:1rem}
    .beta-bank-page.hidden {display:none}
    .beta-bank-page h1 {font-size:var(--guest-heading);font-weight:750;color:var(--guest-ink)}
    .beta-bank-page article {padding:.8rem 0;border-block-end:1px solid var(--guest-divider)}
    .beta-bank-page article p:first-child,.beta-bank-page h2 {font-weight:700}
    .beta-bank-controls {display:flex;flex-wrap:wrap;gap:.75rem;padding:1rem;background:var(--guest-action-surface);border-radius:var(--guest-radius)}
    html[data-banking-authorized] :is(#private-banking > header,#private-content,#guest-banner) {display:none}
    #private-status:empty {display:none}
    html[data-banking-authorized] #private-banking:has(> #private-status:empty) {padding:0;margin:0}
    .beta-balance-pair {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:.75rem;margin-block:.65rem}
    .beta-balance-card {padding:1rem;border-radius:var(--guest-radius);color:#fff}
    .beta-balance-auto {background:#135b47}
    .beta-balance-manual {background:#4b3283}
    .beta-balance-card strong {display:block;font-size:clamp(1.3rem,3vw,2rem);font-variant-numeric:tabular-nums}
    .beta-bank-controls label {display:grid;gap:.3rem;min-width:0}
    .beta-bank-controls input,.beta-bank-controls select {min-height:44px;padding:.4rem .65rem;border:1px solid var(--guest-field-border);border-radius:.5rem;background:var(--guest-surface)}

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
  html = replace(html, "async function guestReset(sample){", "async function guestReset(sample){if(sample)return;");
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
  if (preview) html = html.replace(/<script src="[^"]*(?:plaid\.com|supabase\.js)[^"]*"><\/script>/g, '');
  return {
    frontend, preview,
    html,
    document() {
      const nonce = randomBytes(18).toString('base64');
      return {
        html: html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`),
        csp: [
          "default-src 'none'",
          `script-src 'self' 'nonce-${nonce}' ${preview ? '' : 'https://cdn.plaid.com/link/v2/stable/link-initialize.js'}`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data:",
          "manifest-src 'self'",
          preview ? "frame-src 'none'" : "frame-src https://cdn.plaid.com",
          preview ? "connect-src 'self'" : `connect-src ${api} ${auth} https://production.plaid.com`,
          "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'"
        ].join('; ')
      };
    }
  };
}

module.exports = configurePrivateBanking;
