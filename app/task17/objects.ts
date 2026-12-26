import {request,bucket} from "./minio";
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import mime from "mime-types";
import {digest,copyMode,stageMode,reviewMode,portableMode} from "./db";
import type {Repository} from "./repository";

export function relative(name:string){
  if(name.split("/").some(part=>!part||part==="."||part==="..")||/[\\:\x00-\x1f]/.test(name))throw Error("Invalid object path");
  return name;
}
type Key={Bucket:string,Key:string,VersionId?:string};
export interface ObjectTransport {
  putObject(input:Key & {Body:Buffer,ContentType:string,IfNoneMatch:"*"}):{VersionId?:string};
  getObject(input:Key):{Body:Buffer};
}
export class LocalObjects implements ObjectTransport {
  constructor(readonly root=path.resolve("local-data/objects")){}
  file(k:Key){return path.join(this.root,relative(k.Bucket),relative(k.Key))}
  putObject(k:Key & {Body:Buffer}){
    const file=this.file(k);
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    fs.writeFileSync(file,k.Body,{mode:0o600,flag:"wx"});
    return {VersionId:digest(k.Body)};
  }
  getObject(k:Key){
    const file=this.file(k);
    if(fs.realpathSync(file)!==file)throw Error("Unsafe local object");
    const Body=fs.readFileSync(file);
    if(k.VersionId&&digest(Body)!==k.VersionId)throw Error("Object version mismatch");
    return {Body};
  }
}
export class Artifacts {
  constructor(readonly db:Repository,readonly client:ObjectTransport=(stageMode||portableMode)?new S3Objects(request):new LocalObjects()){}
  fixtureHash(job:any){
    if(!reviewMode||!/^job-[0-9]+$/.test(job.id))return null;
    const file=path.resolve("local-data/s3-fixture-"+job.id);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return null;
    if(!stat.isFile()||stat.mode&0o077)throw Error("Unsafe fixture authorization");
    const hash=fs.readFileSync(file,"utf8").trim();
    if(!/^[a-f0-9]{64}$/.test(hash))throw Error("Invalid fixture authorization");
    return hash;
  }
  usesS3(job:any){return portableMode||stageMode||Boolean(this.fixtureHash(job));}
  private transport(Bucket:string){return reviewMode&&Bucket===bucket?new S3Objects(request):this.client;}
  put(job:any,name:string,bytes:Buffer){
    const s3=this.usesS3(job)&&!(reviewMode&&name.startsWith("source/")&&name!=="source/media/src/svg/suse.svg");
    const id=randomUUID(), Bucket=s3?bucket:copyMode?"task17-snapshot":"task17-synthetic";
    const slug=s3?this.db.query("SELECT slug FROM project_pipelines WHERE id=$1",job.pipelineId).rows[0].slug:"";
    const edition=portableMode?this.db.query(`SELECT e.logical_pipeline_id,e.edition_no,p.slug FROM personal_pipeline_editions e JOIN project_pipelines p ON p.id=e.logical_pipeline_id WHERE e.job_id=$1`,job.id).rows[0]:null;
    const prefix=edition?["pipelines",relative(edition.logical_pipeline_id+"-"+edition.slug),"versions","v"+edition.edition_no]:["pipelines",relative(job.pipelineId+"-"+slug)];
    const Key=s3?[...prefix,relative(name).slice(0,name.length-path.extname(name).length)+"-"+id+path.extname(name)].join("/"):["projects",job.projectId,"pipelines",job.pipelineId,id,relative(name)].join("/");
    const hash=digest(bytes), ContentType=mime.lookup(name)||"application/octet-stream";
    this.db.query(`INSERT INTO object_refs(id,job_id,bucket,object_key,digest,size_bytes,mime,state)
      VALUES($1,$2,$3,$4,$5,$6,$7,'pending')`,id,job.id,Bucket,Key,hash,bytes.length,ContentType);
    const {VersionId}=this.transport(Bucket).putObject({Bucket,Key,Body:bytes,ContentType,IfNoneMatch:"*"});
    const verified=this.transport(Bucket).getObject({Bucket,Key,VersionId}).Body;
    if(!verified.equals(bytes))throw Error("Object verification failed");
    this.db.query("UPDATE object_refs SET state='available',version_id=$2 WHERE id=$1",id,VersionId??null);
    return id;
  }
  read(jobId:string,id:string){
    const r=this.db.query("SELECT * FROM object_refs WHERE job_id=$1 AND id=$2 AND state='available'",jobId,id).rows[0];
    if(!r)throw Error("Object unavailable");
    const {Body}=this.transport(r.bucket).getObject({Bucket:r.bucket,Key:r.object_key,VersionId:r.version_id});
    if(digest(Body)!==r.digest||Body.length!==Number(r.size_bytes))throw Error("Object integrity failure");
    return Body;
  }
}

// Path-style S3 REST. The deployment supplies an authenticated transport.
// No endpoint, credentials, signing service or bucket are selected by the app.
type ObjectRequest={method:"PUT"|"GET",path:string,headers:Record<string,string>,body?:Buffer};
type ObjectResponse={status:number,headers:Record<string,string>,body:Buffer};
export class S3Objects implements ObjectTransport {
  constructor(private readonly request:(r:ObjectRequest)=>ObjectResponse){}
  private path(key:Key){
    const escape=(s:string)=>encodeURIComponent(s).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase());
    const location="/"+[key.Bucket,...relative(key.Key).split("/")].map(escape).join("/");
    return key.VersionId?location+"?versionId="+escape(key.VersionId):location;
  }
  putObject(input:Key & {Body:Buffer,ContentType:string,IfNoneMatch:"*"}){
    const response=this.request({method:"PUT",path:this.path(input),body:input.Body,headers:{
      "content-type":input.ContentType,"content-length":String(input.Body.length),"if-none-match":input.IfNoneMatch,
      "x-amz-content-sha256":digest(input.Body)}});
    if(response.status!==200)throw Error("S3 PUT failed");
    return {VersionId:response.headers["x-amz-version-id"]};
  }
  getObject(input:Key){
    const response=this.request({method:"GET",path:this.path(input),headers:{}});
    if(response.status!==200||input.VersionId&&response.headers["x-amz-version-id"]!==input.VersionId)throw Error("S3 GET failed");
    return {Body:response.body};
  }
}
