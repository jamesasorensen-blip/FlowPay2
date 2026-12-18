import {sql} from '../local-record-storage/wrangler-d1.mjs';

// The same escaped statements run against isolated SQLite and the D1 query API.
// No remote SQL files, shell expansion or credentials in command arguments.
export function cutoverDb(execute,metrics={}) {
  metrics.maxStatementBytes=0;
  metrics.maxRequestBytes=0;
  function prepare(query){
    let values=[];
    return {
      bind(...args){values=args;return this;},
      compile(){
        const text=sql(query,values);
        const bytes=Buffer.byteLength(JSON.stringify({sql:text}));
        if(bytes>180000)throw Error('D1 request too large');
        metrics.maxStatementBytes=Math.max(metrics.maxStatementBytes,Buffer.byteLength(text+';\n'));
        metrics.maxRequestBytes=Math.max(metrics.maxRequestBytes,bytes);
        return text;
      },
      async all(){return execute(this.compile());},
      async first(){return (await this.all()).results[0]??null;},
      async run(){return this.all();}
    };
  }
  return {prepare,metrics,async batch(items){
    if(items.length>40)throw Error('D1 staging batch limit');
    const statements=items.map(item=>item.compile());
    const results=[];
    // Only idempotent staging, reads and gated rollback use this path.
    // A failed prefix remains invisible. Publication is one separate INSERT.
    for(const text of statements)results.push(await execute(text));
    return results;
  }};
}

export function sqliteTransport(db,metrics){
  return cutoverDb(text=>{
    const stmt=db.prepare(text);
    return stmt.columns().length?{results:stmt.all()}:{meta:stmt.run()};
  },metrics);
}

export function remoteTransport(config,options){
  const account=process.env.CLOUDFLARE_ACCOUNT_ID, token=process.env.CLOUDFLARE_API_TOKEN;
  const ids=[...config.matchAll(/^\s*database_id\s*=\s*"([^"]+)"/gm)];
  if(!/^[a-f0-9]{32}$/i.test(account||'')||!token||ids.length!==1||
    ids[0][1]!=='2541d171-bfaf-4094-b7d0-13490a778b5c'||options.database!=='flowpay-full-guest-staging-banking')
    throw Error('Configuration requires the confirmed Private Banking D1 identity and scoped API credentials');
  return queryTransport(account,ids[0][1],token);
}

// Both entry points share serialization, rate limiting and response handling.
// The synthetic caller pins newly created UUIDs and checks them before writes.
export function syntheticTransport(account,{uuid,name},token,hooks){
  if(!/^[a-f0-9]{32}$/i.test(account)||!token||!/^fp-sim-[a-f0-9]{16}-(source|restore)$/.test(name)||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(uuid)||uuid==='2541d171-bfaf-4094-b7d0-13490a778b5c'||
    typeof hooks?.before!=='function'||typeof hooks?.after!=='function')throw Error('Synthetic target invalid');
  return queryTransport(account,uuid,token,hooks);
}

function queryTransport(account,id,token,{before,after}={}){
  const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+id+'/query';
  // Stay below the shared API rate ceiling. Do not auto-retry uncertain writes.
  let next=0;
  return cutoverDb(async text=>{
    if(next>Date.now())await new Promise(resolve=>setTimeout(resolve,next-Date.now()));
    next=Date.now()+350;
    await before?.(text);
    const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({sql:text})});
    if(!response.ok){
      const failure=await response.json().catch(()=>null);
      if(before&&failure?.errors?.some(e=>e.message?.includes('FP_LEGACY_FROZEN')))throw Error('FP_LEGACY_FROZEN');
      throw Error('D1 request failed, check committed state before retry',{cause:response.status});
    }
    const body=await response.json();
    if(!body.success||body.result?.length!==1||!body.result[0].success)throw Error('D1 statement failed');
    await after?.(text,body.result[0]);
    return body.result[0];
  });
}
