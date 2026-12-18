import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function literal(value) {
  if(value===null)return 'NULL';
  if(typeof value==='number')return Number.isFinite(value)?String(value):'NULL';
  if(typeof value==='boolean')return value?'1':'0';
  if(typeof value==='bigint')return String(value);
  if(typeof value==='string')return `'${value.replaceAll("'", "''")}'`;
  if(Buffer.isBuffer(value))return `X'${value.toString('hex')}'`;
  throw Error('Unsupported D1 parameter');
}

export function sql(query,args) {
  let index=0;
  if(args.length>100)throw Error('D1 parameter limit');
  const text=query.replace(/\?/g,()=>literal(args[index++]));
  if(index!==args.length||text.includes('\0')||Buffer.byteLength(text+';\n')>90000)throw Error('D1 statement exceeds safe limits');
  return text;
}

function parse(output) {
  const start=output.search(/[\[{]/);
  if(start<0)throw Error('Wrangler returned no JSON');
  return JSON.parse(output.slice(start));
}

export function wranglerD1({database,config,local=false,persistTo,cwd=process.cwd()}) {
  if(!local)throw Error('Wrangler adapter is restricted to synthetic local fixtures');
  const command=process.platform==='win32'?'npx.cmd':'npx';
  function execute(args) {
    const npxArgs=['wrangler','d1','execute',database,'--config',config,
      ...(local?['--local','--persist-to',persistTo]:['--remote']),
      '--json','--yes',...args];
    const result=spawnSync(command,npxArgs,{cwd,encoding:'utf8',maxBuffer:32*1024*1024,
      shell:process.platform==='win32'});
    if(result.status!==0)throw Error((result.stderr||result.stdout||'Wrangler D1 execution failed').trim());
    return parse(result.stdout);
  }
  function executeCommand(text) {
    const normalized=text.replace(/\s+/g,' ').trim();
    return execute(['--command',`"${normalized.replaceAll('"','\\"')}"`]);
  }
  function executeFile(text) {
    const directory=mkdtempSync(join(tmpdir(),'flowpay-d1-command-'));
    const file=join(directory,'command.sql');
    try{
      writeFileSync(file,text);
      return execute(['--file',file]);
    }finally{rmSync(directory,{recursive:true,force:true});}
  }
  function statement(query,args) {
    const text=sql(query,args);
    return {text, batchSql(){return text;}};
  }
  return {
    prepare(query){
      let values=[];
      const item={
        bind(...args){values=args;return item;},
        run(){const output=executeFile(sql(query,values));const result=Array.isArray(output)?output[0]:output;
          return {meta:result?.meta??{changes:0}};},
        first(){const output=executeCommand(sql(query,values));const result=Array.isArray(output)?output[0]:output;
          return result?.results?.[0]??null;},
        all(){const output=executeCommand(sql(query,values));const result=Array.isArray(output)?output[0]:output;
          return {results:result?.results??[]};},
        batchResult(){return item.all();},
        batchSql(){return sql(query,values);}
      };
      return item;
    },
    async batch(items){
      const directory=mkdtempSync(join(tmpdir(),'flowpay-d1-'));
      const file=join(directory,'batch.sql');
      try{
        writeFileSync(file,'BEGIN TRANSACTION;\n'+items.map(item=>item.batchSql()).join(';\n')+';\nCOMMIT;\n');
        const output=execute(['--file',file]);
        const rows=Array.isArray(output)?output:[output];
        return rows.map(row=>row.results?{results:row.results}:{meta:row.meta??{changes:0}});
      }finally{rmSync(directory,{recursive:true,force:true});}
    }
  };
}
