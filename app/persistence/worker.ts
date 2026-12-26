import {workerData} from "node:worker_threads";
import {pool,migrate} from "./db.ts";
import {types,type PoolClient} from "pg";

// Keep the application's existing JSON.parse and ISO timestamp contracts.
types.setTypeParser(3802, value=>value);
types.setTypeParser(1184, value=>new Date(value).toISOString());
const db=pool();
let client:PoolClient|undefined;
workerData.on("message",async ({sql,args,signal})=>{
  try {
    let response={rows:[],changes:0};
    if(sql==="init") await migrate(db);
    else {
      if(sql==="BEGIN") client=await db.connect();
      const result=await (client??db).query(sql,args);
      response={rows:result.rows,changes:result.rowCount};
    }
    workerData.postMessage(response);
  } catch(e:any) {
    workerData.postMessage({error:e.code??"DB_ERROR",position:e.position});
  } finally {
    if(sql==="COMMIT"||sql==="ROLLBACK"){client?.release(); client=undefined}
    Atomics.store(signal,0,1);
    Atomics.notify(signal,0);
  }
});
