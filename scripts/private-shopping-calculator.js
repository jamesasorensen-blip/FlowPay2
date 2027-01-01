(function(root){
  'use strict';
  // 07/01/2026 statewide general estimates (Tax Foundation midyear table).
  // These are not address-specific and are always editable. No automatic excise rate.
  const states=Object.freeze({
    AL:['Alabama',4],AK:['Alaska',0],AZ:['Arizona',5.6],AR:['Arkansas',6.5],CA:['California',7.25],CO:['Colorado',2.9],CT:['Connecticut',6.35],DE:['Delaware',0],DC:['District of Columbia',6],FL:['Florida',6],GA:['Georgia',4],HI:['Hawaii',4],ID:['Idaho',6],IL:['Illinois',6.25],IN:['Indiana',7],IA:['Iowa',6],KS:['Kansas',6.5],KY:['Kentucky',6],LA:['Louisiana',5],ME:['Maine',5.5],MD:['Maryland',6],MA:['Massachusetts',6.25],MI:['Michigan',6],MN:['Minnesota',6.875],MS:['Mississippi',7],MO:['Missouri',4.225],MT:['Montana',0],NE:['Nebraska',5.5],NV:['Nevada',6.85],NH:['New Hampshire',0],NJ:['New Jersey',6.625],NM:['New Mexico',4.875],NY:['New York',4],NC:['North Carolina',4.75],ND:['North Dakota',5],OH:['Ohio',5.75],OK:['Oklahoma',4.5],OR:['Oregon',0],PA:['Pennsylvania',6],RI:['Rhode Island',7],SC:['South Carolina',6],SD:['South Dakota',4.2],TN:['Tennessee',7],TX:['Texas',6.25],UT:['Utah',6.1],VT:['Vermont',6],VA:['Virginia',5.3],WA:['Washington',6.5],WV:['West Virginia',6],WI:['Wisconsin',5],WY:['Wyoming',4]
  });
  const finite=(v,min,max)=>v!==''&&Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max;
  const norm=v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase();
  const key='flowpay_guest_v2:smart-shopping-v1';
  const cents=v=>Math.round(Number(v)*100);
  function defaultsFor(code){
    if(!Object.hasOwn(states,code))return {state:'',general:'',local:'',food:'',extra:0};
    return {state:code,general:states[code][1],local:'',food:code==='NC'?2:'',extra:0};
  }
  function validRates(r){return Object.hasOwn(states,r.state)&&finite(r.general,0,100)&&['local','food','extra'].every(k=>r[k]===''||finite(r[k],0,100))&&Number(r.general)+Number(r.local||0)<=100;}
  function calculate(rows,rates){
    let subtotal=0, stateLocal=0, additional=0;let incomplete=false,needsTax=false;
    for(const r of rows){
      if(!r.name&&!r.price)continue;
      if(!finite(r.price,0,1000000)||!finite(r.qty,1,1000)||!Number.isInteger(Number(r.qty))){incomplete=true;continue;}
      const c=cents(r.price)*Number(r.qty);subtotal+=c;
      const rateFor=k=>finite(rates[k],0,100)?Number(rates[k]):0;
      const general=Math.min(100,rateFor('general')+rateFor('local'));
      const rate=r.tax==='none'?0:r.tax==='food'?(rates.food===''?general:rateFor('food')):general;
      if(r.tax!=='none'&&(!Object.hasOwn(states,rates.state)||!finite(rates.general,0,100)||!finite(rates.local,0,100)||rateFor('general')+rateFor('local')>100||(r.tax==='food'&&!finite(rates.food,0,100))||(r.tax==='extra'&&!finite(rates.extra,0,100))))needsTax=true;
      stateLocal+=c*rate/100;if(r.tax==='extra')additional+=c*rateFor('extra')/100;
    }
    stateLocal=Math.round(stateLocal);additional=Math.round(additional);
    return {subtotal,stateLocal,additional,total:subtotal+stateLocal+additional,incomplete,needsTax};
  }
  function emptyBook(){return {products:[],quotes:[],lists:[],budgets:{},fuel:[],imports:[],preference:'Affordable package'};}
  function parseBook(raw){
    let b=raw===null?emptyBook():JSON.parse(raw);
    if(!b||!['products','quotes','lists','fuel','imports'].every(k=>Array.isArray(b[k]))||!b.budgets||typeof b.budgets!=='object')throw Error('Smart Shopping records could not be read. Nothing was changed.');
    return b;
  }
  function observations(book,rows,{store,date,id,now}){
    if(!store.trim()||store.length>150||!rows.length||rows.length>100||rows.some(r=>!r.name.trim()||r.name.length>150||!finite(r.price,0,1000000)||!finite(r.qty,1,1000)||!Number.isInteger(Number(r.qty))))throw Error('Enter a store and a valid item name, quantity and price for every row.');
    const products=[...book.products],quotes=[...book.quotes];
    let added=0;
    for(const r of rows){
      const name=r.name.trim(),price=cents(r.price);
      // Match only an unambiguous exact package-name record. Preserve other product sizes.
      const matches=products.filter(p=>norm(p.name)===norm(name)&&p.unit==='each'&&Number(p.size)===1);
      let product=matches.length===1?matches[0]:matches.find(p=>p.calculatorPackage===true);
      if(!product){
        product={id:id(),name,brand:'',variant:'',category:r.tax==='food'?'Groceries':'Other',group:'',quality:'Unrated',retailer:store,url:'',barcode:'',identifier:'',size:1,unit:'each',quantity:1,favorite:'No',recurrence:'once',target:null,discount:null,calculatorPackage:true};
        products.push(product);
      }
      if(quotes.some(q=>q.product===product.id&&norm(q.retailer)===norm(store)&&!q.location&&q.date===date&&q.kind==='Advertised'&&q.price===price&&q.size===1&&q.unit==='each'))continue;
      quotes.push({id:id(),product:product.id,retailer:store,location:'',date,price,size:1,unit:'each',kind:'Advertised',order:now+added++});
    }
    return {book:{...book,products,quotes},added};
  }
  function forecastWarnings({total,balance,safe,projectedRows,nextBill,savings}){
    const after=balance-total,remaining=safe-total;
    const reasons=[];let severity=0;
    if(remaining<0){severity=1;reasons.push('Projected Safe to Spend is below zero by '+moneyCents(-remaining)+'.');}
    if(savings>0&&remaining<0)reasons.push('Your planned savings contribution may be at risk.');
    const future=projectedRows.find(r=>r.out>0&&Math.round(r.balance*100)-total<0);
    if(future){severity=Math.max(severity,2);reasons.push('Bills or scheduled expenses due by '+dateText(future.date)+' may be short '+moneyCents(Math.max(0,total-cents(future.balance)))+' based on logged expected income.');}
    if(nextBill&&future&&future.date<=nextBill.date&&after<nextBill.amount){severity=Math.max(severity,3);reasons.push('Your next bill ('+nextBill.name+') due '+dateText(nextBill.date)+' may not be covered after accounting for logged expected income.');}
    if(after<0){severity=4;reasons.push('Your estimated checkout exceeds available funds by '+moneyCents(-after)+'.');}
    return {after,remaining,severity,reasons};
  }
  function dateText(date){return /^\d{4}-\d{2}-\d{2}$/.test(date)?date.slice(5,7)+'/'+date.slice(8,10)+'/'+date.slice(0,4):String(date??'');}
  const moneyCents=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
  function parsePriceText(s){
    // Reject unqualified integer text, UPCs, percentages, and ambiguous multiple prices.
    const matches=String(s).match(/(?<![\d.,])(?:\$\s*\d{1,5}[.,]\d{2}|\b\d{1,5}\.\d{2})(?![\d.,]|\s*%)/g)||[];
    return [...new Set(matches.map(x=>Number(x.replace(/\$|\s/g,'').replace(',','.'))).filter(x=>Number.isFinite(x)&&x>=0&&x<=1000000))];
  }
  const model={states,defaultsFor,validRates,calculate,parseBook,observations,forecastWarnings,parsePriceText};
  if(typeof module!=='undefined'&&module.exports){module.exports=model;return;}
  root.privateShoppingCalculatorModel=model;
  document.addEventListener('DOMContentLoaded',()=>{
    const settings=document.getElementById('btn-settings'), dashboard=document.getElementById('view-dashboard');
    if(!settings||!dashboard)return;
    const header=settings.parentElement, holder=document.createElement('div');holder.className='private-shop-launch';
    holder.innerHTML='<span>Going shopping? Make sure you\'re within budget:</span><button type="button" class="fp-ui-btn fp-primary" id="private-shop-open"><i class="fa-solid fa-basket-shopping" aria-hidden="true"></i> Shopping Calculator</button>';
    header.classList.add('private-shop-header-controls');header.append(holder);
    const box=document.createElement('section');box.id='private-shop-calculator';box.hidden=true;box.setAttribute('role','dialog');box.setAttribute('aria-labelledby','private-shop-title');
    box.innerHTML=`<div class="ps-head"><div><h2 id="private-shop-title">Shopping Calculator</h2><span class="ps-muted">Plan your cart before checkout</span></div><div class="ps-actions"><button type="button" data-shop="min" class="fp-ui-btn" aria-label="Minimize Shopping Calculator">— Minimize</button><button type="button" data-shop="close" class="fp-ui-btn" aria-label="Close Shopping Calculator">✕</button></div><div class="ps-mobile-live"><div>Available funds <strong data-shop="mobilebalance"></strong></div><div>Safe to Spend after trip <strong data-shop="mobilesafe"></strong></div></div></div>
            <div class="ps-body"><div class="ps-stack">
      <label>Which store are you shopping at?<input data-shop="store" maxlength="150" placeholder="Enter store name" autocomplete="off"></label>
      <div class="ps-row"><h3>Shopping list</h3><button type="button" data-shop="scan" class="fp-ui-btn"><i class="fa-solid fa-camera" aria-hidden="true"></i> Scan price tag</button></div>
      <div data-shop="scanpanel" class="ps-scan" hidden><label>Take a photo or choose a shelf-label image<input data-shop="file" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></label><img data-shop="image" hidden alt="Selected shelf label"><p data-shop="scanstatus" role="status">Photos remain on this device.</p><label>Item name<input data-shop="scanname" maxlength="150" placeholder="Confirm product name"></label><label>Detected or entered price ($)<input data-shop="scanprice" type="number" min="0" max="1000000" step=".01" inputmode="decimal"></label><label data-shop="choiceslabel" hidden>Detected price choices<select data-shop="choices"></select></label><button type="button" data-shop="scanadd" class="fp-ui-btn fp-primary">Confirm &amp; add item</button></div>
      <div class="ps-item ps-labels"><span>Item</span><span>Qty</span><span>Price ($)</span><span>Tax type</span><span></span></div><div data-shop="items"></div><button type="button" data-shop="add" class="fp-ui-btn">＋ Add item</button>
      <details open><summary>Estimated sales tax</summary><label>Shopping state<select data-shop="state"><option value="">Choose state</option></select></label><div class="ps-taxes"><label>General state %<input data-shop="general" type="number" min="0" max="100" step=".001" inputmode="decimal"></label><label>Local surcharge %<input data-shop="local" type="number" min="0" max="100" step=".001" inputmode="decimal" placeholder="Enter local rate"></label><label>Total grocery tax %<input data-shop="food" type="number" min="0" max="100" step=".001" inputmode="decimal" placeholder="Enter food rate"></label><label>Federal / extra %<input data-shop="extra" type="number" min="0" max="100" step=".001" inputmode="decimal" value="0"></label></div><p class="ps-muted">State starting rates: 07/01/2026. Verify store-specific local and grocery rates. Extra tax applies only to Extra tax items; no general federal rate is added.</p><button type="button" data-shop="default" class="fp-ui-btn">Save as default state &amp; rates</button><p data-shop="prefstatus" role="status"></p></details>
      <label class="ps-alert-option"><input data-shop="sound" type="checkbox" checked> Ding and vibration for new warnings</label></div>
      <div class="ps-stack"><div class="ps-summary"><h3>Trip estimate</h3><div class="ps-row">Subtotal <strong data-shop="sub"></strong></div><div class="ps-row">State / local tax <strong data-shop="tax"></strong></div><div class="ps-row">Federal / extra tax <strong data-shop="fed"></strong></div><hr><div class="ps-row"><strong>Estimated checkout</strong><strong class="ps-big" data-shop="total"></strong></div><hr><div class="ps-row">Available funds estimate <strong data-shop="balance"></strong></div><div class="ps-row">After shopping <strong data-shop="after"></strong></div><div><span class="ps-muted">Safe to Spend after trip</span><div class="ps-big ps-safe" data-shop="safe"></div></div><div class="ps-track"><div data-shop="bar"></div></div><p class="ps-muted" data-shop="taxnotice"></p><div class="ps-notice" data-shop="warning" role="status"><strong data-shop="warningtitle"></strong><ul data-shop="reasons"></ul></div></div><p class="ps-muted">Estimates use your current FlowPay balance and scheduled bills, reserves and expected paychecks over the next 90 days. Potential income is not guaranteed.</p></div></div>
      <footer class="ps-footer"><span data-shop="status" role="status">Prices are saved as observations, not purchases.</span><button type="button" data-shop="save" class="fp-ui-btn fp-primary">Finalize &amp; save prices</button></footer>`;
    const dock=document.createElement('button');dock.type='button';dock.id='private-shop-dock';dock.hidden=true;dock.className='fp-ui-btn fp-primary';dock.textContent='Shopping Calculator · $0.00 ⌃';
    document.body.append(box,dock);
    const $=name=>box.querySelector('[data-shop="'+name+'"]'),launch=holder.querySelector('button');
    const ratesNames=['general','local','food','extra'];let active=false,mode='closed',lastLevel=0,scanVersion=0,epoch=0,saving=false,listener=null,audio=null;
    for(const [code,[name]] of Object.entries(states))$('state').add(new Option(name,code));
    function add(name='',price='',tax='other'){
      if($('items').children.length>=100)throw Error('Up to 100 items per trip.');
      const row=document.createElement('div');row.className='ps-item';
      row.innerHTML='<input data-cell="name" aria-label="Item name" maxlength="150" placeholder="Item name"><input data-cell="qty" type="number" aria-label="Quantity" min="1" max="1000" step="1" inputmode="numeric" value="1"><input data-cell="price" type="number" aria-label="Unit price" min="0" max="1000000" step=".01" inputmode="decimal" placeholder="0.00"><select data-cell="tax" aria-label="Tax type"><option value="other">General</option><option value="food">Grocery</option><option value="none">Exempt</option><option value="extra">Extra tax</option></select><button type="button" class="fp-ui-btn ps-remove" aria-label="Remove item">×</button>';
      const fields=row.querySelectorAll('input,select');fields[0].value=name;fields[2].value=price;fields[3].value=tax;row.querySelector('button').onclick=()=>{row.remove();calc();};$('items').append(row);return fields[0];
    }
    function rows(){return [...$('items').children].map(r=>Object.fromEntries([...r.querySelectorAll('[data-cell]')].map(e=>[e.dataset.cell,e.value]))).filter(r=>r.name.trim()||r.price!=='');}
    function rates(){return {state:$('state').value,...Object.fromEntries(ratesNames.map(k=>[k,$(k).value]))};}
    function applyRates(r){$('state').value=r.state;for(const k of ratesNames)$(k).value=r[k]??'';}
    function ding(){if(!$('sound').checked)return;try{audio=audio||new (root.AudioContext||root.webkitAudioContext)();audio.resume().catch(()=>{});const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;o.frequency.setValueAtTime(880,t);o.frequency.setValueAtTime(660,t+.11);g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.08,t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+.24);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.26);}catch{}try{navigator.vibrate?.([100,70,100]);}catch{}}
    function calc(allowAlert=true){
      if(!active||mode==='closed')return;
      const trip=calculate(rows(),rates());
      for(const [k,n] of [['sub',trip.subtotal],['tax',trip.stateLocal],['fed',trip.additional],['total',trip.total]])$(k).textContent=moneyCents(n);
      dock.textContent='Shopping Calculator · '+moneyCents(trip.total)+' ⌃';
      $('taxnotice').textContent=trip.needsTax?'Estimated tax incomplete — verify state, local and grocery rates.':trip.incomplete?'Complete each item’s quantity and price.':'Tax estimates may differ from checkout.';
      try{
        const today=day(),end=plusDays(today,90),available=cents(effectiveBalance()),safe=cents(safeBreakdown().safe);
        if(!Number.isFinite(available)||!Number.isFinite(safe))throw Error('Balance unavailable');
        const schedule=projected(today,end,guestIncomeProjection).series;
        const next=[...guestOpenBills(end)].sort((a,b)=>a.date.localeCompare(b.date)).find(o=>guestBillRemaining(o)>0);
        const result=forecastWarnings({total:trip.total,balance:available,safe,projectedRows:schedule,nextBill:next?{name:next.bill.name||'Scheduled bill',date:next.date<today?today:next.date,amount:guestBillRemaining(next)}:null,savings:cents(state.savingsGoal||0)});
        $('mobilebalance').textContent=$('balance').textContent=moneyCents(available);$('after').textContent=moneyCents(result.after);$('mobilesafe').textContent=$('safe').textContent=moneyCents(result.remaining);$('mobilesafe').classList.toggle('ps-danger',result.severity>0);
        $('safe').classList.toggle('ps-danger',result.severity>0);
        $('warning').classList.toggle('ps-danger',result.severity>0);$('warningtitle').textContent=result.severity?'⚠ Budget at risk':trip.needsTax||trip.incomplete?'Estimate incomplete':'✓ Within budget';
        $('reasons').replaceChildren();for(const reason of result.reasons){const li=document.createElement('li');li.textContent=reason;$('reasons').append(li)}
        $('bar').style.width=Math.max(0,Math.min(100,safe>0?trip.total/safe*100:trip.total>0?100:0))+'%';$('bar').classList.toggle('ps-danger',result.severity>0);
        if(allowAlert&&result.severity>lastLevel){$('safe').classList.remove('ps-shake');void $('safe').offsetWidth;$('safe').classList.add('ps-shake');$('mobilesafe').classList.remove('ps-shake');void $('mobilesafe').offsetWidth;$('mobilesafe').classList.add('ps-shake');ding();}
        lastLevel=result.severity;
      }catch{$('mobilebalance').textContent=$('mobilesafe').textContent=$('balance').textContent=$('after').textContent=$('safe').textContent='Unavailable';$('warningtitle').textContent='Budget forecast unavailable';$('reasons').replaceChildren();$('bar').style.width='0%';}
    }
    function show(next){mode=next;box.hidden=next!=='open';dock.hidden=next!=='min';if(next==='open'){calc(false);$('min').focus()}else if(next==='min')dock.focus();else launch.focus();}
    function clearScan(){scanVersion++;$('file').value='';$('image').removeAttribute('src');$('image').hidden=true;$('scanname').value='';$('scanprice').value='';$('choices').replaceChildren();$('choiceslabel').hidden=true;$('scanstatus').textContent='Photos remain on this device.';$('scanpanel').hidden=true;}
    function clearTrip(){clearScan();$('items').replaceChildren();add();$('store').value='';$('status').textContent='Prices are saved as observations, not purchases.';lastLevel=0;}
    function reset(){epoch++;active=false;saving=false;clearTrip();applyRates(defaultsFor(''));$('prefstatus').textContent='';$('sound').checked=true;box.hidden=dock.hidden=true;holder.hidden=true;$('save').disabled=$('default').disabled=false;mode='closed';for(const k of ['sub','tax','fed','total','balance','after','safe','mobilebalance','mobilesafe','warningtitle','taxnotice'])$(k).textContent='';$('reasons').replaceChildren();dock.textContent='Shopping Calculator · $0.00 ⌃';if(listener)clearInterval(listener);listener=null;try{audio?.close().catch(()=>{});}catch{}audio=null;}
    holder.hidden=true;
    new MutationObserver(()=>{holder.hidden=!active||dashboard.classList.contains('hidden')}).observe(dashboard,{attributes:true,attributeFilter:['class']});
    document.addEventListener('private-banking-authorized',()=>{reset();active=true;holder.hidden=dashboard.classList.contains('hidden');try{const prefs=parseBook(privateStorage.getItem(key)).shoppingCalculator;if(prefs&&validRates(prefs))applyRates(prefs);}catch{}listener=setInterval(()=>calc(false),2500);});
    new MutationObserver(()=>{if(active&&!document.documentElement.hasAttribute('data-banking-authorized'))reset()}).observe(document.documentElement,{attributes:true,attributeFilter:['data-banking-authorized']});
    launch.onclick=()=>{if(active)show('open')};dock.onclick=()=>{if(active)show('open')};$('min').onclick=()=>show('min');$('close').onclick=()=>show('closed');
    box.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();show('min');}});
    $('items').addEventListener('input',()=>calc());$('items').addEventListener('change',()=>calc());
    $('add').onclick=()=>{try{add().focus();calc()}catch(e){$('status').textContent=e.message;}};
    $('state').onchange=()=>{applyRates(defaultsFor($('state').value));$('prefstatus').textContent='';calc();};ratesNames.forEach(k=>$(k).oninput=()=>calc());
    async function persist(change,button,status){
      if(!active||saving)return;const current=epoch;saving=true;button.disabled=true;
      try{
        const raw=privateStorage.getItem(key),b=parseBook(raw),next=change(b);
        if(privateStorage.getItem(key)!==raw)throw Error('Shopping records changed. Try again.');
        const value=JSON.stringify(next.book);if(new TextEncoder().encode(value).byteLength>400*1024)throw Error('Shopping history storage limit reached. Nothing was changed.');
        privateStorage.setItem(key,value);
        const ok=await root.privateConfirmSave?.();if(current!==epoch)return;
        status.textContent=ok?next.message:'Changes are pending. Use Retry saving and check your workspace save status.';
      }catch(e){if(current===epoch)status.textContent=e.message;}
      finally{if(current===epoch){saving=false;button.disabled=false;}}
    }
    $('default').onclick=()=>persist(b=>{const r=rates();if(!validRates(r))throw Error('Choose a state and enter valid rates. Leave unknown local or grocery rates blank; enter 0 when tax does not apply.');return{book:{...b,shoppingCalculator:r},message:'✓ Default tax state and rates saved.'};},$('default'),$('prefstatus'));
    $('save').onclick=()=>persist(b=>{const r=rows();const result=observations(b,r,{store:$('store').value.trim(),date:day(),id:()=>crypto.randomUUID(),now:Date.now()});return{book:result.book,message:result.added?'✓ '+result.added+' price observation(s) saved to Smart Shopping.':'✓ These prices are already recorded.'};},$('save'),$('status'));
    $('scan').onclick=()=>{$('scanpanel').hidden=!$('scanpanel').hidden;};
    $('file').onchange=async()=>{
      const file=$('file').files?.[0],version=++scanVersion,current=epoch;
      $('choiceslabel').hidden=true;$('choices').replaceChildren();$('scanprice').value='';$('scanname').value='';$('image').hidden=true;$('image').removeAttribute('src');
      if(!file)return;if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024){$('scanstatus').textContent='Choose a JPG, PNG or WebP photo under 12 MB.';return;}
      const valid=()=>active&&current===epoch&&version===scanVersion;
      try {
        $('scanstatus').textContent='Reading photo…';
        const url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
        if(!valid())return;const image=$('image');image.src=url;image.hidden=false;await image.decode();if(!valid())return;
        if(typeof root.TextDetector!=='function'){$('scanstatus').textContent='Automatic text recognition is not supported by this browser. Read the label and enter the name and price below.';return;}
        const blocks=await new root.TextDetector().detect(image);if(!valid())return;
        const strings=blocks.map(b=>String(b.rawValue||'')).filter(Boolean), prices=parsePriceText(strings.join('\n'));
        if(prices.length===1)$('scanprice').value=prices[0].toFixed(2);
        if(prices.length>1){$('choices').append(new Option('Choose a price',''));for(const p of prices)$('choices').append(new Option(moneyCents(cents(p)),p));$('choiceslabel').hidden=false;}
        const names=strings.filter(s=>/[a-z]{3}/i.test(s)&&!/[\d$]/.test(s)&&s.length<=150&&!/sale|save|each|price|member/i.test(s));if(names.length===1)$('scanname').value=names[0];
        $('scanstatus').textContent=prices.length?'Review the detected information before adding.':'No clear price found. Enter the price manually.';
      }catch{if(valid())$('scanstatus').textContent='Could not read the photo automatically. Enter the name and price manually.';}
    };
    $('choices').onchange=()=>{$('scanprice').value=$('choices').value;};
    $('scanadd').onclick=()=>{if(!$('scanname').value.trim()||!finite($('scanprice').value,0,1000000)){$('scanstatus').textContent='Confirm a product name and a valid price.';return;}try{const blank=[...$('items').children].find(r=>!r.querySelector('[data-cell=name]').value&&!r.querySelector('[data-cell=price]').value);if(blank)blank.remove();add($('scanname').value.trim(),$('scanprice').value);clearScan();calc();}catch(e){$('scanstatus').textContent=e.message;}};
  });
})(typeof window!=='undefined'?window:globalThis);
