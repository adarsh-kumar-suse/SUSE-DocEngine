import {readFileSync, readdirSync, statSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseEnv} from "node:util";
import {Pool, type PoolClient} from "pg";

import {fileURLToPath} from "node:url";
import path from "node:path";
const projectRoot=fileURLToPath(new URL("../",import.meta.url));
export const portableMode=process.env.DOCENGINE_RUNTIME==="container";
export const reviewMode=process.cwd()===path.join(projectRoot,".task17-review");
export const copyMode=reviewMode||process.cwd()===path.join(projectRoot,".task17-copy");
export const stageMode=process.cwd()===path.join(projectRoot,".task17-stage");
export function pool(schema=portableMode?"docengine":stageMode?"task17_stage":copyMode?"task17_copy":"task17") {
  if(portableMode){
    const url=new URL(process.env.DATABASE_URL||"");
    if(schema!=="docengine"||url.protocol!=="postgresql:"||url.hostname!=="postgres"||url.search||!url.username||!url.password)throw Error("Invalid portable database configuration");
    return new Pool({connectionString:url.href,max:6,connectionTimeoutMillis:5000,options:"-c search_path=docengine -c statement_timeout=15000"});
  }
  if(stageMode && schema!=="task17_stage")throw Error("Wrong schema for staging");
  if(copyMode && schema!=="task17_copy")throw Error("Wrong schema for snapshot");

  const file=path.join(projectRoot,reviewMode?".task17-review-db.env":".task17-db.env");
  if(statSync(file).mode & 0o077) throw Error("Unsafe database config permissions");
  const url=new URL(parseEnv(readFileSync(file,"utf8")).DATABASE_URL!);
  if(url.hostname!=="127.0.0.1" || url.port!=="15432" || url.pathname!==(reviewMode?"/docengine_task17_review":"/docengine_task17") || url.search || !/^task17(_[a-z0-9]+)?$/.test(schema))
    throw Error("Only the isolated Task 1.7 database is allowed");
  return new Pool({connectionString:url.href, max:6,connectionTimeoutMillis:4000,
    options:"-c search_path="+schema+" -c statement_timeout=15000"});
}
export const digest=(data:string|Buffer)=>createHash("sha256").update(data).digest("hex");
export function matchesMigrationChecksum(sql:string,checksum:string) {
  // Windows checkouts historically used CRLF. Accept only equal SQL bytes apart from line endings.
  const lf=sql.replace(/\r\n/g,"\n");
  return checksum===digest(sql)||checksum===digest(lf)||checksum===digest(lf.replace(/\n/g,"\r\n"));
}
export async function transaction<T>(db:Pool, run:(c:PoolClient)=>Promise<T>) {
  const c=await db.connect();
  try {
    await c.query("BEGIN");
    const result=await run(c);
    await c.query("COMMIT");
    return result;
  } catch(e) {
    await c.query("ROLLBACK");
    throw e;
  } finally { c.release(); }
}
export function migrate(db:Pool) {
  return transaction(db, async c=>{
    await c.query("SELECT pg_advisory_xact_lock(171701)");
    const name=(await c.query("show search_path")).rows[0].search_path;
    if(!(portableMode?name==="docengine":/^task17(_[a-z0-9]+)?$/.test(name))) throw Error("Invalid schema");
    await c.query(`CREATE SCHEMA IF NOT EXISTS ${name};
      CREATE TABLE IF NOT EXISTS schema_journal(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())`);
    const applied=[];
    for(const file of readdirSync(path.join(projectRoot,"persistence/sql")).filter(f=>/^\d{3}\.sql$/.test(f)).sort()){
      const sql=readFileSync(path.join(projectRoot,"persistence/sql",file),"utf8");
      const prior=await c.query("SELECT checksum FROM schema_journal WHERE version=$1",[file]);
      if(prior.rowCount){
        if(!matchesMigrationChecksum(sql,prior.rows[0].checksum)) throw Error("Migration checksum mismatch "+file);
        continue;
      }
      await c.query(sql);
      await c.query("INSERT INTO schema_journal(version,checksum) VALUES($1,$2)",[file,digest(sql)]);
      applied.push(file);
    }
    return applied;
  });
}
