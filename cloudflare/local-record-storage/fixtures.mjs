import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function localD1(restoredPath) {
  const sql=new DatabaseSync(restoredPath??':memory:');
  if(!restoredPath)sql.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const metrics={reads:0,writes:0,batches:0};
  const db={
    prepare(query){
      const statement=sql.prepare(query);
      let values=[];
      return {
        bind(...args){values=args;return this;},
        run(){metrics.writes++;return statement.run(...values);},
        first(){metrics.reads++;return statement.get(...values)??null;},
        batchResult(){return statement.columns().length?{results:this.all().results}:{meta:this.run()};},
        all(){metrics.reads++;return {results:statement.all(...values)};}
      };
    },
    async batch(items){
      metrics.batches++;
      sql.exec('BEGIN');
      try{
        const result=items.map(item=>item.batchResult());
        sql.exec('COMMIT');
        return result;
      }catch(error){sql.exec('ROLLBACK');throw error;}
    }
  };
  return {sql,db,metrics};
}

export function memoryBucket() {
  const objects=new Map();
  return {
    head:key=>objects.get(key)??null,
    get:key=>objects.get(key)??null,
    put(key,bytes,metadata){
      if(objects.has(key)&&metadata.onlyIf?.etagDoesNotMatch==='*')return null;
      const object={key,bytes:bytes.slice(),...metadata};
      objects.set(key,object);
      return object;
    },
    delete:key=>objects.delete(key),
    list:({prefix})=>({objects:[...objects.values()].filter(o=>o.key.startsWith(prefix)).slice(0,100)})
  };
}
