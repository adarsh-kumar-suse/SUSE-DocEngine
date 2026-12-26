import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {digest,stageMode,portableMode} from "./db";
import {Repository,conflict} from "./repository";
import {Artifacts,relative} from "./objects";
import {getReviewCheckpoint,getAutomaticReviewEditContext,saveReviewCheckpoint,saveReviewDraft,deleteReviewCheckpoint,ReviewCheckpointError} from "../src/lib/reviewCheckpoint";
import {dependencies,liveRead,safeDC,getStage,makeStage,renderStage,saveStage,stageArtifact,ReviewStageError} from "../src/lib/reviewStage";

type Job={id:string,userId:string,projectId?:string,pipelineId?:string,[key:string]:unknown};
type Renderer=Parameters<typeof renderStage>[6];
function write(dir:string,name:string,data:string|Buffer){
  const file=path.join(dir,relative(name));
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  fs.writeFileSync(file,data,{mode:0o600,flag:"wx"});
}
function files(root:string,dir=root):string[]{
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(dir,entry.name);
    if(entry.isDirectory())return files(root,file);
    if(!fs.realpathSync(file).startsWith(root+path.sep)||!fs.statSync(file).isFile())throw Error("Unsafe bundle");
    return [relative(path.relative(root,file))];
  });
}
export class Reviews {
  constructor(readonly db:Repository,readonly objects=new Artifacts(db)){}
  row(sql:string,...args:unknown[]){return this.db.query(sql,...args).rows[0]}
  audit(j:Job,event:string){
    this.db.query(`INSERT INTO project_activity VALUES($1,$2,$3,$4,$5,now())`,randomUUID(),j.projectId,j.userId,event,JSON.stringify({jobId:j.id,pipelineId:j.pipelineId}));
  }
  lock(j:Job){
    const row=this.row(`SELECT p.head_version_id,p.latest_version_no,j.revision FROM jobs j
      JOIN project_pipelines p ON p.id=j.pipeline_id JOIN project_members m ON m.project_id=j.project_id AND m.user_id=j.owner_id
      WHERE j.id=$1 AND j.owner_id=$2 AND j.project_id=$3 AND j.pipeline_id=$4 AND j.removed_at IS NULL
      AND m.status='active' AND m.role IN ('owner','editor') FOR UPDATE`,j.id,j.userId,j.projectId,j.pipelineId);
    if(!row)throw conflict();
    return row;
  }
  capture(j:Job,root:string,version:string){
    const base=(j.pipelineWorkspace as any).documentbase;
    if(!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(base)||path.dirname(root)!==path.resolve("references"))throw conflict();
    for(const name of ["DC-"+base,...[".adoc","-vars.adoc","-docinfo.xml"].map(ext=>"adoc/"+base+ext)]){
      const file=path.join(root,name);
      if(fs.realpathSync(file)!==file)throw conflict();
      const bytes=fs.readFileSync(file);
      this.db.query("INSERT INTO saved_sources VALUES($1,$2,$3,$4,$5,$6)",j.id,j.pipelineId,version,name,bytes.toString(),digest(bytes));
    }
    this.db.query("INSERT INTO workspace_heads VALUES($1,$2,$3) ON CONFLICT(job_id) DO UPDATE SET version_id=excluded.version_id",j.id,version,j.pipelineId);
  }
  materialize(j:Job,root:string){
    if(path.dirname(root)!==path.resolve("references")||fs.realpathSync(path.dirname(root))!==path.dirname(root))throw conflict();
    const rows=this.db.query("SELECT path,content,digest FROM saved_sources JOIN workspace_heads USING(job_id,pipeline_id,version_id) WHERE job_id=$1",j.id).rows;
    if(!rows.length)return;
    const restore=(name:string,bytes:Buffer|string)=>{
      const file=path.join(root,relative(name));
      if(fs.existsSync(file))return;
      fs.mkdirSync(path.dirname(file),{recursive:true});
      if(fs.realpathSync(path.dirname(file))!==path.dirname(file))throw conflict();
      write(root,name,bytes);
    };
    for(const r of rows){
      const file=path.join(root,relative(r.path));
      if(fs.existsSync(file))continue;
      if(digest(r.content)!==r.digest)throw conflict();
      restore(r.path,r.content);
    }
    if(fs.realpathSync(root)!==root)throw conflict();
    const media=path.join(root,"media/src/svg");
    fs.mkdirSync(media,{recursive:true});
    if(fs.realpathSync(media)!==media)throw conflict();
    for(const name of ["common_docinfo_vars.adoc","common_gfdl1.2_i.adoc","common_sbp_legal_notice.adoc","common_trd_legal_notice.adoc"]){
      const dest=path.join(root,"adoc",name);
      if(!fs.lstatSync(dest,{throwIfNoEntry:false}))fs.symlinkSync("../../../common/adoc/"+name,dest);
    }
    if(!fs.lstatSync(media+"/suse.svg",{throwIfNoEntry:false}))fs.symlinkSync("../../../../../common/images/src/svg/suse.svg",media+"/suse.svg");
    if(!fs.lstatSync(root+"/images",{throwIfNoEntry:false}))fs.symlinkSync("media",root+"/images");
    const assets=this.db.query(`SELECT path,object_id FROM extraction_assets JOIN review_state USING(job_id,extraction_id) WHERE job_id=$1`,j.id).rows;
    for(const row of assets)if(!fs.existsSync(path.join(root,relative(row.path))))restore(row.path,this.objects.read(j.id,row.object_id));
  }
  assertHead(j:Job,root:string){
    const files=this.db.query("SELECT path,digest FROM saved_sources JOIN workspace_heads USING(job_id,pipeline_id,version_id) WHERE job_id=$1",j.id).rows;
    if(files.length!==4||files.some(r=>digest(liveRead(root,r.path,true))!==r.digest))throw conflict();
  }
  manual<T>(j:Job,root:string,expected:string,edit:()=>T){
    const backups=new Map<string,Buffer>();
    try {
      return this.db.atomic(()=>{
        const head=this.lock(j);
        const rows=this.db.query("SELECT path,digest,version_id FROM saved_sources JOIN workspace_heads USING(job_id,pipeline_id,version_id) WHERE job_id=$1",j.id).rows;
        if(rows.length!==4||rows[0].version_id!==expected)throw conflict();
        for(const row of rows){
          const file=path.join(root,relative(row.path));
          if(fs.realpathSync(file)!==file)throw conflict();
          const bytes=fs.readFileSync(file);
          if(digest(bytes)!==row.digest)throw conflict();
          backups.set(file,bytes);
        }
        const result=edit();
        const version=randomUUID();
        const main=fs.readFileSync(path.resolve((j.pipelineWorkspace as any).mainAdocPath),"utf8");
        this.db.query(`INSERT INTO pipeline_versions(id,pipeline_id,version_no,created_by_user_id,parent_version_id,source_job_id,content_json,status,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,'published',now(),now())`,version,j.pipelineId,head.latest_version_no+1,j.userId,head.head_version_id,j.id,JSON.stringify({asciiDocContent:main}));
        this.capture(j,root,version);
        this.db.query("UPDATE jobs SET record=record-'renderArtifacts',revision=revision+1 WHERE id=$1",j.id);
        this.db.query("UPDATE project_pipelines SET head_version_id=$2,latest_version_no=latest_version_no+1,updated_at=now() WHERE id=$1",j.pipelineId,version);
        this.audit(j,"workspace.saved");
        return {...result,sourceRevision:version};
      });
    } catch(e){
      for(const [file,bytes] of backups)if(!fs.readFileSync(file).equals(bytes))fs.writeFileSync(file,bytes);
      throw e;
    }
  }
  upload(j:Job,raw:string,doc?:{buffer:Buffer,originalname:string},media?:string){
    const current=this.row("SELECT * FROM review_state WHERE job_id=$1 FOR UPDATE",j.id);
    if(current?.draft)throw conflict();
    let version=null;
    if(doc){
      if(stageMode&&!fs.existsSync("local-data/fixture-"+digest(doc.buffer)))throw Error("Only generated fixtures are enabled");
      const fixture=this.objects.fixtureHash(j);
      if(fixture&&fixture!==digest(doc.buffer))throw Error("Only the authorized synthetic fixture is enabled for this MinIO job");
      this.audit(j,"review.uploaded");
      version=this.row("SELECT coalesce(max(version_no),0)+1 AS n FROM document_uploads WHERE job_id=$1",j.id).n;
      const object=this.objects.put(j,"original.docx",doc.buffer);
      this.db.query("INSERT INTO document_uploads(job_id,version_no,object_id,original_filename) VALUES($1,$2,$3,$4)",j.id,version,object,doc.originalname);
    }
    if(digest(raw)!==j.reviewExtractionSha256)throw conflict();
    this.db.query("INSERT INTO extraction_runs(job_id,id,upload_version,digest,extracted,original_json) VALUES($1,$2,$3,$4,$5::jsonb,$6)",j.id,j.reviewUploadId,version,digest(raw),raw,raw);
    if(media)for(const name of files(media)){
      const object=this.objects.put(j,this.objects.usesS3(j)?"images/"+name:name,fs.readFileSync(path.join(media,name)));
      this.db.query("INSERT INTO extraction_assets VALUES($1,$2,$3,$4)",j.id,j.reviewUploadId,"media/src/"+name,object);
    }
    this.db.query(`INSERT INTO review_state(job_id,extraction_id) VALUES($1,$2)
      ON CONFLICT(job_id) DO UPDATE SET extraction_id=$2,revision=review_state.revision+1,checkpoint_id=NULL,stage_id=NULL`,j.id,j.reviewUploadId);
  }
  storeRender(j:Job,format:string,artifact:string,stage:string|null,version:string|null,historical=false){
    const base=path.dirname(artifact),entry=path.basename(artifact),runId=randomUUID();
    const bytes=fs.readFileSync(artifact);
    if(format==="pdf"?!bytes.subarray(0,5).equals(Buffer.from("%PDF-")):!/<html\b/i.test(bytes.toString("utf8",0,4096)))throw conflict();
    this.db.query("INSERT INTO render_runs(job_id,id,stage_id,format,entrypoint,pipeline_id,source_version) VALUES($1,$2,$3,$4,$5,$6,$7)",j.id,runId,stage,format,entry,version?j.pipelineId:null,version);
    for(const name of format==="pdf"?[entry]:files(base)){
      const object=this.objects.put(j,this.objects.usesS3(j)?format+"/"+name:name,fs.readFileSync(path.join(base,name)));
      this.db.query("INSERT INTO render_artifacts VALUES($1,$2,$3,$4)",j.id,runId,name,object);
    }
    if(!historical)this.audit(j,"render."+format);
    return runId;
  }
  savedArtifact(j:Job,format:string,name?:string){
    const row=this.row(`SELECT a.path,a.object_id FROM render_runs r
      JOIN workspace_heads w ON w.job_id=r.job_id
      LEFT JOIN generation_runs g ON (g.job_id,g.id)=(r.job_id,r.stage_id)
      JOIN render_artifacts a ON (a.job_id,a.run_id)=(r.job_id,r.id)
      WHERE r.job_id=$1 AND r.format=$2 AND r.id=$3 AND a.path=coalesce($4,r.entrypoint)
        AND coalesce(g.saved_version,r.source_version)=w.version_id`,j.id,format,(j.renderArtifacts as any)?.[format]??null,name??null);
    if(row)return {file:row.path,bytes:this.objects.read(j.id,row.object_id)};
  }
  renderSaved(j:Job,root:string,format:string,dc:string,render:Renderer){
    const dir=fs.mkdtempSync(path.resolve("local-data/task17-run-"));
    try {
      return this.db.atomic(()=>{
        this.lock(j);
        const sources=this.db.query("SELECT path,content,digest,version_id FROM saved_sources JOIN workspace_heads USING(job_id,pipeline_id,version_id) WHERE job_id=$1",j.id).rows;
        if(sources.length!==4||!sources.some(r=>r.path===dc))throw conflict();
        for(const row of sources){
          if(digest(liveRead(root,row.path,true))!==row.digest)throw conflict();
          if(row.path===dc)safeDC(row.content,dc.slice(3));
          write(dir,row.path,row.content);
        }
        for(const file of dependencies(root))write(dir,file,liveRead(root,file));
        fs.mkdirSync(path.join(dir,"media/src"),{recursive:true});
        fs.symlinkSync("media",path.join(dir,"images"));
        const result=render(dir,dc,format as "html"|"pdf");
        if(!result.ok||!result.artifact||!fs.realpathSync(result.artifact).startsWith(dir+"/build/"))throw new ReviewStageError(422,"Saved source rendering failed.");
        const id=this.storeRender(j,format,result.artifact,null,sources[0].version_id);
        const entry=path.basename(result.artifact);
        const patch={...(j.renderArtifacts as object),[format]:id,...(format==="html"?{htmlFile:entry,htmlBuildDir:id}:{})};
        this.db.query("UPDATE jobs SET revision=revision+1,record=record||$2::jsonb WHERE id=$1",j.id,JSON.stringify({renderArtifacts:patch,updatedAt:new Date().toISOString()}));
        const key=encodeURIComponent(j.id);
        return {success:true,format,path:entry,requestPath:format==="html"?"/api/rendered-html/"+key+"/"+encodeURIComponent(entry):"/api/rendered-file?jobId="+key+"&format=pdf"};
      });
    } finally {fs.rmSync(dir,{recursive:true,force:true})}
  }
  execute(j:Job,root:string,method:string,route:string,body:any,render:Renderer){
    const dir=fs.mkdtempSync(path.resolve("local-data/task17-run-"));
    try {
      return this.db.atomic(()=>{
        const head=this.lock(j);
        const state=this.row(`SELECT s.*,e.source_unavailable,e.original_json,e.digest,r.serialized FROM review_state s
          JOIN extraction_runs e ON (s.job_id,s.extraction_id)=(e.job_id,e.id)
          LEFT JOIN review_snapshots r ON (s.job_id,s.checkpoint_id)=(r.job_id,r.id) WHERE s.job_id=$1 FOR UPDATE OF s`,j.id);
        if(!state)throw new ReviewCheckpointError(404,"No uploaded review.");
        if(state.extraction_id!==j.reviewUploadId||state.digest!==j.reviewExtractionSha256)throw conflict();
        const key=digest(JSON.stringify([j.userId,j.id]));
        const checkpoint="review-checkpoints/"+key+".json",draft="review-drafts/"+key+".json";
        write(dir,String(j.localExtractionPath),state.original_json);
        if(state.serialized)write(dir,checkpoint,state.serialized);
        if(state.draft_text)write(dir,draft,state.draft_text);
        const update=(sql:string,...args:any[])=>{
          const changed=this.db.query("UPDATE review_state SET revision=revision+1,"+sql+" WHERE job_id=$1 AND revision=$2 AND extraction_id=$3",j.id,state.revision,state.extraction_id,...args);
          if(!changed.changes)throw conflict();
          this.audit(j,route+"."+method.toLowerCase());
        };
        if(route==="review-edit")return {...getAutomaticReviewEditContext(dir,j),openStepOne:true,sourceUnavailable:state.source_unavailable};
        if(route==="review-draft"&&method==="PUT"){
          const result=saveReviewDraft(dir,j,body);
          const raw=fs.readFileSync(path.join(dir,draft),"utf8");
          update("draft_text=$4,draft=$4::text::jsonb,draft_revision=$5,stage_id=NULL",raw,result.draftRevision);
          return result;
        }
        if(route==="review-draft"&&method==="DELETE"){
          if(!state.draft_revision||body.expectedRevision!==state.draft_revision||body.reviewUploadId!==state.extraction_id)throw conflict();
          update("draft_text=NULL,draft=NULL,draft_revision=NULL");
          return {discarded:true};
        }
        if(route==="review-checkpoint"){
          if(method==="GET")return getReviewCheckpoint(dir,j);
          if(method==="DELETE"){
            const result=deleteReviewCheckpoint(dir,j,body.reviewUploadId,body.checkpointId);
            if(result.deleted)update("checkpoint_id=NULL,stage_id=NULL");
            return result;
          }
          if(method!=="POST"||body.expectedCheckpointId!==state.checkpoint_id)throw conflict();
          const result=saveReviewCheckpoint(dir,j,body.reviewUploadId,body.snapshot,body.expectedDraftRevision,body.expectedCheckpointId);
          const raw=fs.readFileSync(path.join(dir,checkpoint),"utf8");
          this.db.query("INSERT INTO review_snapshots(job_id,id,extraction_id,snapshot,serialized) VALUES($1,$2,$3,$4,$5)",j.id,result.checkpointId,state.extraction_id,raw,raw);
          update("checkpoint_id=$4,draft=NULL,draft_text=NULL,draft_revision=NULL,stage_id=NULL",result.checkpointId);
          return result;
        }
        const frozen=getReviewCheckpoint(dir,j);
        if(method==="POST"&&body.checkpointId!==frozen.checkpointId)throw conflict();
        const owner=path.join(dir,"review-stages",key);
        if(route==="review-stage"&&method==="POST"){
          this.assertHead(j,root);
          const stage=makeStage(dir,j,frozen,root,body.authorNames);
          const folder=path.join(owner,stage.stageId);
          const raw=fs.readFileSync(path.join(folder,"manifest.json"),"utf8"),m=JSON.parse(raw);
          this.db.query("INSERT INTO generation_runs(job_id,id,checkpoint_id,manifest,base_version,pipeline_id) VALUES($1,$2,$3,$4,$5,$6)",
            j.id,m.stageId,m.checkpointId,raw,head.head_version_id,j.pipelineId);
          for(const name of [...m.sourcePaths,...Object.keys(m.dependencies)]){
            const bytes=fs.readFileSync(path.join(folder,"workspace",relative(name)));
            const object=(stageMode||portableMode||name.startsWith("media/"))?this.objects.put(j,this.objects.usesS3(j)?"source/"+name:name,bytes):null;
            this.db.query("INSERT INTO source_files VALUES($1,$2,$3,$4,$5,$6)",j.id,m.stageId,name,object?null:bytes.toString(),object,digest(bytes));
          }
          update("stage_id=$4",m.stageId);
          return {stage};
        }
        const [,id,action,format,...rest]=route.split("/");
        if(!state.stage_id&&route==="review-stage"&&method==="GET")return {stage:null};
        if((id??state.stage_id)!==state.stage_id||!state.stage_id)throw conflict();
        const run=this.row("SELECT * FROM generation_runs WHERE job_id=$1 AND id=$2",j.id,state.stage_id);
        if(run.saved_version){
          if(run.saved_version!==this.row("SELECT version_id FROM workspace_heads WHERE job_id=$1",j.id)?.version_id)throw conflict();
        }else if(run.base_version!==head.head_version_id)throw conflict();
        const m=JSON.parse(run.manifest),folder=path.join(owner,m.stageId),workspace=path.join(folder,"workspace");
        write(owner,"current.json",JSON.stringify({stageId:m.stageId,checkpointId:m.checkpointId}));
        write(folder,"manifest.json",run.manifest);
        for(const row of this.db.query("SELECT * FROM source_files WHERE job_id=$1 AND stage_id=$2",j.id,m.stageId).rows){
          const bytes=row.object_id?this.objects.read(j.id,row.object_id):Buffer.from(row.content);
          if(digest(bytes)!==row.digest)throw conflict();
          write(workspace,row.path,bytes);
        }
        fs.mkdirSync(path.join(workspace,"media/src"),{recursive:true});
        fs.symlinkSync("media",path.join(workspace,"images"));
        for(const row of this.db.query(`SELECT format,path,object_id FROM render_runs r JOIN render_artifacts a
          ON r.id=a.run_id AND r.job_id=a.job_id WHERE r.job_id=$1 AND r.stage_id=$2`,j.id,m.stageId).rows){
          write(workspace,path.join(path.dirname(m.artifacts[row.format].path),relative(row.path)),this.objects.read(j.id,row.object_id));
        }
        if(route==="review-stage"&&method==="GET")return {stage:getStage(dir,j,frozen,root)};
        if(action==="artifacts"&&method==="GET"&&(format==="pdf"||format==="html")){
          const file=stageArtifact(dir,j,frozen,root,id,format,rest.join("/"));
          return {bytes:fs.readFileSync(file),file:path.basename(file)};
        }
        if(method!=="POST")throw conflict();
        if(action==="render"&&["html","pdf"].includes(body.format)){
          const result=renderStage(dir,j,frozen,root,id,body.format,render);
          if(!m.artifacts[body.format]){
            const raw=fs.readFileSync(path.join(folder,"manifest.json"),"utf8");
            const artifact=JSON.parse(raw).artifacts[body.format];
            this.storeRender(j,body.format,path.join(workspace,artifact.path),id,null);
            this.db.query("UPDATE generation_runs SET manifest=$3 WHERE job_id=$1 AND id=$2",j.id,id,raw);
          }
          return result;
        }
        if(action!=="save")throw conflict();
        this.assertHead(j,root);
        const stage=saveStage(dir,j,frozen,root,id,body.confirm,undefined,main=>{
          const version=randomUUID(),now=new Date().toISOString();
          this.db.query(`INSERT INTO pipeline_versions(id,pipeline_id,version_no,created_by_user_id,parent_version_id,source_job_id,content_json,status,created_at,updated_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,'published',now(),now())`,version,j.pipelineId,head.latest_version_no+1,j.userId,run.base_version,j.id,JSON.stringify({asciiDocContent:main}));
          this.capture(j,root,version);
          this.db.query("UPDATE project_pipelines SET head_version_id=$2,latest_version_no=latest_version_no+1,updated_at=now() WHERE id=$1",j.pipelineId,version);
          this.db.query("UPDATE generation_runs SET saved_version=$3,manifest=manifest||'{\"committed\":true}'::jsonb WHERE job_id=$1 AND id=$2",j.id,id,version);
          const renderArtifacts:Record<string,string>={};
          for(const row of this.db.query("SELECT format,id,entrypoint FROM render_runs WHERE job_id=$1 AND stage_id=$2",j.id,id).rows){
            renderArtifacts[row.format]=row.id;
            if(row.format==="html"){renderArtifacts.htmlFile=row.entrypoint;renderArtifacts.htmlBuildDir=row.id}
          }
          const patch={renderArtifacts,asciiDocContent:main,reviewedMetadata:frozen.snapshot.metadata,reviewedSavedCheckpointId:frozen.checkpointId,reviewedSavedAt:now,updatedAt:now,status:"completed"};
          if(!this.db.query("UPDATE jobs SET revision=revision+1,record=(record-'renderArtifacts')||$3::jsonb WHERE id=$1 AND revision=$2",j.id,head.revision,JSON.stringify(patch)).changes)throw conflict();
          this.audit(j,"review.saved");
          return ()=>{}; // atomic() rolls back all relational changes together.
        });
        return {stage};
      });
    } finally {fs.rmSync(dir,{recursive:true,force:true})}
  }
}
