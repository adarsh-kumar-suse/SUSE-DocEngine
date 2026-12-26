import {spawnSync} from "node:child_process";
import {parseEnv} from "node:util";
import fs from "node:fs";
import {randomUUID} from "node:crypto";
import {stageMode,reviewMode,portableMode,digest} from "./db";
export const bucket=portableMode?(process.env.S3_BUCKET||""):"task17-studio";
if(portableMode&&!/^[a-z0-9][a-z0-9-]{2,61}$/.test(bucket))throw Error("Invalid S3 bucket");
export function request({method,path,headers,body}:{method:string,path:string,headers:Record<string,string>,body?:Buffer}){
  if(!(stageMode||reviewMode||portableMode)||!new RegExp("^/"+bucket+"(?:/|[?]|$)").test(path)||path.includes(".."))throw Error("Not a synthetic request");
  const file=process.env.DOCENGINE_LEGACY_MINIO_ENV_FILE || "";
  if(!portableMode&&!file)throw Error("Set DOCENGINE_LEGACY_MINIO_ENV_FILE for legacy local tests");
  if(!portableMode&&fs.statSync(file).mode&0o077)throw Error("Unsafe configuration");
  const env=portableMode?process.env:parseEnv(fs.readFileSync(file,"utf8"));
  const user=portableMode?env.S3_ACCESS_KEY+":"+env.S3_SECRET_KEY:env.MINIO_ROOT_USER+":"+env.MINIO_ROOT_PASSWORD;
  const endpoint=portableMode?new URL(env.S3_ENDPOINT||""):new URL("http://127.0.0.1:19000");
  if(portableMode&&(endpoint.protocol!=="http:"||endpoint.hostname!=="minio"||endpoint.pathname!=="/"||endpoint.search||!env.S3_ACCESS_KEY||!env.S3_SECRET_KEY))throw Error("Invalid S3 configuration");
  if(portableMode){
    const tmp="local-data/"+randomUUID();
    try{
      if(body)fs.writeFileSync(tmp,body,{mode:0o600,flag:"wx"});
      const r=spawnSync("python3",["container/s3-client.py"],{input:JSON.stringify({method,path,headers,file:body?tmp:null}),maxBuffer:128*1024*1024,timeout:40000});
      if(r.status!==0)throw Error("Private S3 SDK transport failed: "+r.stderr.toString().slice(0,500));
      const i=r.stdout.indexOf("\r\n\r\n"); if(i<0)throw Error("Malformed SDK response");
      const [status,...lines]=r.stdout.subarray(0,i).toString().split("\r\n"); const result:Record<string,string>={};
      for(const line of lines)result[line.split(":")[0].toLowerCase()]=line.slice(line.indexOf(":")+1).trim();
      if(method==="PUT"&&(!result["x-amz-version-id"]||result["x-amz-version-id"]==="null"))throw Error("Versioned SDK PUT failed "+status.split(" ")[1]);
      return {status:Number(status.split(" ")[1]),headers:result,body:r.stdout.subarray(i+4)};
    }finally{if(body)fs.rmSync(tmp,{force:true})}
  }
  const tmp="local-data/"+randomUUID();
  try{
    const args=["-q","--config","-","--noproxy","*","-gsSi","--max-time","20","--aws-sigv4","aws:amz:us-east-1:s3","-X",method,"-H","Expect:"];
    if(body){
      fs.writeFileSync(tmp,body,{mode:0o600,flag:"wx"});
      args.push("-T",tmp,"-H","x-amz-content-sha256: "+digest(body));
    }
    for(const [k,v] of Object.entries(headers))if(k!=="x-amz-content-sha256")args.push("-H",k+": "+v);
    const r=spawnSync("curl",[...args,endpoint.origin+path],{input:"user = "+JSON.stringify(user)+"\n",maxBuffer:128*1024*1024});
    if(r.status!==0)throw Error("Private object transport failed");
    const i=r.stdout.indexOf("\r\n\r\n");
    const [status,...lines]=r.stdout.subarray(0,i).toString().split("\r\n");
    const result:Record<string,string>={};
    for(const line of lines)result[line.split(":")[0].toLowerCase()]=line.slice(line.indexOf(":")+1).trim();
    if(method==="PUT"&&path.startsWith("/"+bucket+"/")&&(!result["x-amz-version-id"]||result["x-amz-version-id"]==="null"))throw Error("Versioned PUT failed "+status.split(" ")[1]);
    return {status:Number(status.split(" ")[1]),headers:result,body:r.stdout.subarray(i+4)};
  }finally{if(body)fs.rmSync(tmp,{force:true})}
}
