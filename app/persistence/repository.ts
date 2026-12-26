import {Worker,MessageChannel,receiveMessageOnPort} from "node:worker_threads";
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import {readFileSync,statSync,writeFileSync} from "node:fs";
import {digest} from "./db";
import type {DatabaseSync} from "node:sqlite";

const keyFile=".task17-integration.key";
function key(){
  if(!statSync(keyFile,{throwIfNoEntry:false})) writeFileSync(keyFile,randomBytes(32),{mode:0o600,flag:"wx"});
  if(statSync(keyFile).mode & 0o077) throw Error("Unsafe key permissions");
  return readFileSync(keyFile);
}
export function seal(id:string,value:string){
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(id));
  return "v1."+Buffer.concat([iv,cipher.update(value,"utf8"),cipher.final(),cipher.getAuthTag()]).toString("base64");
}
export function unseal(id:string,value:string){
  if(!value.startsWith("v1.")) throw Error("Unknown key version");
  const bytes=Buffer.from(value.slice(3),"base64");
  const decipher=createDecipheriv("aes-256-gcm",key(),bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString();
}

type Job={id:string,userId:string,projectId?:string,pipelineId?:string,[key:string]:unknown};
type User={id:string,email:string,username:string,provider:string,displayName:string,passwordHash:string,passwordSalt:string,createdAt:string};
export const conflict=()=>Object.assign(Error("Record changed. Reload and retry."),{status:409,payload:{code:"CONFLICT",message:"Record changed. Reload and retry."}});

// Existing collaboration callbacks are synchronous. A dedicated worker owns the
// pool and pins one connection for each non-yielding transaction.
export class Repository {
  private channel=new MessageChannel();
  private worker=new Worker(new URL("./worker.ts",import.meta.url),{
    workerData:this.channel.port2,transferList:[this.channel.port2],execArgv:[]});
  private depth=0;
  private originals=new WeakMap<Job[],Map<string,{revision:string,json:string}>>();
  constructor(){this.query("init")}
  close(){this.channel.port1.close();return this.worker.terminate()}
  query(sql:string,...args:unknown[]){
    const signal=new Int32Array(new SharedArrayBuffer(4));
    this.channel.port1.postMessage({sql,args,signal});
    if(Atomics.wait(signal,0,0,30000)==="timed-out"){
      this.close();
      throw Error("PostgreSQL worker timed out");
    }
    const result=receiveMessageOnPort(this.channel.port1)!.message;
    if(result.error){
      if(["23505","40001","40P01"].includes(result.error))throw conflict();
      console.error("Task17 SQL",result.error,result.position);
      throw Error("PostgreSQL operation failed");
    }
    return result as {rows:any[],changes:number};
  }
  exec(statement:string){
    const command=statement.split(" ")[0].replace(";","");
    if(command==="BEGIN"){
      this.query(this.depth?"SAVEPOINT nested"+this.depth:"BEGIN");
      this.depth++;
    } else if(command==="COMMIT"||command==="ROLLBACK"){
      if(!this.depth)return;
      this.depth--;
      this.query(this.depth?(command==="COMMIT"?"RELEASE SAVEPOINT ":"ROLLBACK TO SAVEPOINT ")+"nested"+this.depth:command);
    } else throw Error("Unexpected transaction command");
  }
  atomic<T>(fn:()=>T){
    this.exec("BEGIN");
    try {const value=fn();this.exec("COMMIT");return value}
    catch(e){this.exec("ROLLBACK");throw e}
  }
  prepare(sql:string){
    let n=0;
    const statement=sql.replace(/\?/g,()=>"$"+(++n))
      .replace(/ IS NOT excluded\./g," IS DISTINCT FROM excluded.")
      .replace(/INSERT OR IGNORE INTO ([\s\S]*)/,"INSERT INTO $1 ON CONFLICT DO NOTHING")
      .replace(/\btoken\b/g,"token_hash");
    return {get:(...args:unknown[])=>this.query(statement,...args).rows[0],
      all:(...args:unknown[])=>this.query(statement,...args).rows,
      run:(...args:unknown[])=>this.query(statement,...args)};
  }
  // Narrow interface used by the legacy query helpers.
  get collaboration(){return this as unknown as DatabaseSync}
  users(){
    return this.query(`SELECT id,email,username,display_name AS "displayName",provider,created_at AS "createdAt",
      password_hash AS "passwordHash",password_salt AS "passwordSalt"
      FROM user_profiles JOIN auth_identities ON user_id=id`).rows;
  }
  register(u:User){
    this.query("INSERT INTO user_profiles VALUES($1,$2,$3,$4,$5,$6,$6)",u.id,u.email,u.displayName,u.provider,u.username,u.createdAt);
    this.query("INSERT INTO auth_identities(user_id,password_salt,password_hash) VALUES($1,$2,$3)",u.id,u.passwordSalt,u.passwordHash);
  }
  session(token:string){
    return this.query(`SELECT id,email,display_name AS "displayName",provider FROM sessions JOIN user_profiles ON id=user_id
      WHERE token_hash=$1 AND expires_at>now() AND revoked_at IS NULL`,digest(token)).rows[0]??null;
  }
  jobs():Job[]{
    const rows=this.query(`SELECT record,revision FROM jobs j JOIN project_members m
      ON j.owner_id=m.user_id AND m.project_id=j.project_id AND m.status='active'
      WHERE removed_at IS NULL ORDER BY record->>'createdAt',j.id`).rows;
    const jobs=rows.map(r=>JSON.parse(r.record));
    this.originals.set(jobs,new Map(jobs.map((j,i)=>[j.id,{revision:rows[i].revision,json:JSON.stringify(j)}])));
    return jobs;
  }
  save(jobs:Job[],create:(j:Job)=>string|null){
    const originals=this.originals.get(jobs);
    if(!originals)throw conflict();
    this.atomic(()=>{
      for(const j of jobs){
        const prior=originals.get(j.id);
        if(prior?.json===JSON.stringify(j))continue;
        if(!this.query(`SELECT 1 FROM project_members WHERE project_id=$1 AND user_id=$2
          AND role IN ('owner','editor') AND status='active' FOR SHARE`,j.projectId,j.userId).changes)throw conflict();
        if(!prior)j.pipelineId=create(j)??undefined;
        const json=JSON.stringify(j);
        const result=prior?this.query(`UPDATE jobs SET record=$1,revision=revision+1
          WHERE id=$2 AND revision=$3 AND removed_at IS NULL RETURNING revision`,json,j.id,prior.revision)
          :this.query("INSERT INTO jobs(id,owner_id,project_id,pipeline_id,record) VALUES($1,$2,$3,$4,$5) RETURNING revision",
            j.id,j.userId,j.projectId,j.pipelineId,json);
        if(!result.changes)throw conflict();
        originals.set(j.id,{json,revision:result.rows[0].revision});
      }
    });
  }
}
