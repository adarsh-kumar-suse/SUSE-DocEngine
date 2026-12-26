import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fromSections} from "../src/lib/reviewDraft";
import {bindUploadedReview,saveReviewCheckpoint,getReviewCheckpoint,getReviewEditContext,getAutomaticReviewEditContext,saveReviewDraft,recoverSavedReview,deleteReviewCheckpoint,ReviewCheckpointError} from "../src/lib/reviewCheckpoint";

function fixture() {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"docengine-checkpoint-"));
  fs.mkdirSync(path.join(dir,"extractions"));
  const extractionPath="extractions/synthetic-source.json";
  const absolute=path.join(dir,extractionPath);
  const sections=[{heading:"Overview",level:1,section_id:1,blocks:[{type:"paragraph" as const,text:"Example paragraph",position:{source_order:1}}]}];
  fs.writeFileSync(absolute,JSON.stringify({sections}));
  const job={id:"synthetic-job",userId:"synthetic-user",projectId:"synthetic-project",localExtractionPath:extractionPath,...bindUploadedReview(dir,extractionPath)};
  const snapshot={items:fromSections(sections),claimed:[],decisions:{rows:{
    "title:empty":{state:"Confirmed",edited:true,values:{value:"Synthetic title"}},
  },extra:{}},metadata:{title:[{value:"Synthetic title"}],subtitle:[],authors:[],executive_summary:[],disclaimer:[],revisions:[],date:[]}};
  return {dir,absolute,job,snapshot:JSON.parse(JSON.stringify(snapshot)),close:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
const rejects=(fn:()=>unknown,status:number)=>assert.throws(fn,(e:unknown)=>e instanceof ReviewCheckpointError&&e.status===status);

test("review freeze roundtrips via private atomic checkpoint; neither extraction nor job changed",()=>{
  const f=fixture();
  try {
    const before=fs.readFileSync(f.absolute,"utf8");
    rejects(()=>getReviewCheckpoint(f.dir,f.job),404);
    const saved=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    assert.deepEqual(saved.snapshot,f.snapshot);
    assert.deepEqual(getReviewCheckpoint(f.dir,f.job),saved);
    assert.equal(fs.readFileSync(f.absolute,"utf8"),before);
    const root=path.join(f.dir,"review-checkpoints");
    assert.equal(fs.statSync(root).mode&0o077,0);
    const names=fs.readdirSync(root);
    assert.equal(names.length,1);
    assert.match(names[0],/^[a-f0-9]{64}\.json$/);
    assert.equal(fs.statSync(path.join(root,names[0])).mode&0o077,0);
    rejects(()=>getReviewCheckpoint(f.dir,{...f.job,userId:"other-owner"}),404);
    rejects(()=>getReviewCheckpoint(f.dir,{...f.job,id:"other-job"}),404);
    rejects(()=>getReviewCheckpoint(f.dir,{...f.job,projectId:"other-project"}),409);
  } finally {f.close();}
});
test("reupload and changed extraction invalidate old token and checkpoint",()=>{
  const f=fixture();
  try {
    saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    const next={...f.job,...bindUploadedReview(f.dir,f.job.localExtractionPath)};
    rejects(()=>getReviewCheckpoint(f.dir,next),409);
    rejects(()=>saveReviewCheckpoint(f.dir,next,f.job.reviewUploadId,f.snapshot),409);
    rejects(()=>deleteReviewCheckpoint(f.dir,next,f.job.reviewUploadId),409);
    const saved=saveReviewCheckpoint(f.dir,next,next.reviewUploadId,f.snapshot);
    assert.deepEqual(getReviewCheckpoint(f.dir,next),saved);
    fs.appendFileSync(f.absolute," ");
    rejects(()=>getReviewCheckpoint(f.dir,next),409);
  } finally {f.close();}
});
test("delete idempotent and stale checkpointId cannot remove refrozen same upload",()=>{
  const f=fixture();
  try {
    const first=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    const second=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    assert.notEqual(first.checkpointId,second.checkpointId);
    rejects(()=>deleteReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,first.checkpointId),409);
    assert.deepEqual(getReviewCheckpoint(f.dir,f.job),second);
    assert.equal(deleteReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,second.checkpointId).deleted,true);
    assert.equal(deleteReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,second.checkpointId).deleted,false);
    rejects(()=>getReviewCheckpoint(f.dir,f.job),404);
  } finally {f.close();}
});
test("reject changed original evidence, malformed hierarchy, unconfirmed values and unreviewed manual values",()=>{
  const f=fixture();
  try {
    const changed=structuredClone(f.snapshot);changed.items[1].original.text="forged";
    rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,changed),400);
    const level=structuredClone(f.snapshot);level.items[0].level=2;
    rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,level),400);
    const unconfirmed=structuredClone(f.snapshot);unconfirmed.metadata.title[0].value="not confirmed";
    rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,unconfirmed),400);
    const manual=structuredClone(f.snapshot);manual.decisions.extra.authors=[1];
    manual.decisions.rows.authorsmanual1={state:"Edited",edited:true,values:{name:"Synthetic name"}};
    rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,manual),400);
    rejects(()=>getReviewCheckpoint(f.dir,f.job),404);
    const edited=structuredClone(f.snapshot);edited.items[1].text="Reviewed edit";
    assert.equal(saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,edited).snapshot.items[1].text,"Reviewed edit");
  } finally {f.close();}
});
test("checkpoint hash verification rejects tampered files and unsafe symlinks",()=>{
  const f=fixture();
  try {
    const saved=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    const root=path.join(f.dir,"review-checkpoints"),file=path.join(root,fs.readdirSync(root)[0]);
    const tampered=JSON.parse(fs.readFileSync(file,"utf8"));tampered.snapshot.items[1].text="tampered";
    fs.writeFileSync(file,JSON.stringify(tampered));
    rejects(()=>getReviewCheckpoint(f.dir,f.job),409);
    fs.unlinkSync(file);fs.symlinkSync(f.absolute,file);
    rejects(()=>getReviewCheckpoint(f.dir,f.job),409);
    rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,saved.snapshot),409);
  } finally {f.close();}
});

test("authorized edit context returns exact source sections and recorded metadata identities, without writes",()=>{
  const f=fixture();
  try {
    const evidence=[{source_order:1,kind:"paragraph",text:"Original author evidence",line:1}];
    const id="authors:source"+JSON.stringify(evidence)+"|uncertain|Review original";
    const extra=[{source_order:1,kind:"paragraph",text:"Original title evidence",line:1}];
    const draftEvidence=[{draft:"Draft title",itemId:"s0",kind:"heading",text:"Synthetic title"},...extra];
    const draftRow={fields:{value:"Synthetic title"},evidence:draftEvidence,status:"candidate"};
    const draftId="title:draft"+JSON.stringify(draftRow);
    f.snapshot.decisions.rows[id]={state:"Confirmed",edited:true,values:{name:"Reviewed author",role:"Role"}};
    f.snapshot.metadata.authors=[{name:"Reviewed author",role:"Role"}];
    delete f.snapshot.decisions.rows["title:empty"];
    f.snapshot.decisions.rows[draftId]={state:"Confirmed",edited:false,values:{value:"Synthetic title"}};
    const saved=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
    const before=fs.readFileSync(f.absolute);
    const restored=getReviewEditContext(f.dir,f.job);
    assert.deepEqual(restored.snapshot,saved.snapshot);
    assert.deepEqual(restored.sections,JSON.parse(before.toString()).sections);
    assert.deepEqual(restored.metadataCandidates.groups.authors.rows,[{fields:{name:"Reviewed author",role:"Role"},evidence,status:"uncertain",reason:"Review original"}]);
    assert.deepEqual(restored.metadataCandidates.groups.title.rows,[{fields:{value:"Synthetic title"},evidence:extra,status:"candidate"}]);
    assert.deepEqual(restored.metadataCandidates.groups.revisions.rows,[]);
    assert.deepEqual(fs.readFileSync(f.absolute),before);
    assert.deepEqual(getReviewCheckpoint(f.dir,f.job),saved);
    rejects(()=>getReviewEditContext(f.dir,{...f.job,userId:"other-owner"}),404);
    rejects(()=>getReviewEditContext(f.dir,{...f.job,...bindUploadedReview(f.dir,f.job.localExtractionPath)}),409);
  } finally {f.close();}
});
test("explicit original exclusions roundtrip, union cannot overlap or contain forged IDs, no raw source deletion",()=>{
  const f=fixture();
  try {
    const sections=[
      {heading:"Overview",level:1,section_id:1,blocks:[{type:"paragraph" as const,text:"Keep this",position:{source_order:1}}]},
      {heading:"Extra section",level:1,section_id:2,blocks:[{type:"paragraph" as const,text:"Omit explicitly",position:{source_order:2}}]},
    ];
    fs.writeFileSync(f.absolute,JSON.stringify({sections}));
    const job={...f.job,...bindUploadedReview(f.dir,f.job.localExtractionPath)};
    const full=JSON.parse(JSON.stringify(fromSections(sections)));
    const omitted={...f.snapshot,items:full.slice(0,2),excluded:["s1","s1b0"]};
    const original=fs.readFileSync(f.absolute);
    assert.deepEqual(saveReviewCheckpoint(f.dir,job,job.reviewUploadId,omitted).snapshot.excluded,omitted.excluded);
    assert.deepEqual(getReviewEditContext(f.dir,job).sections,sections);
    const invalid=[
      {...omitted,excluded:["s1"]},
      {...omitted,excluded:["s1","s1b0","s0"]},
      {...omitted,excluded:["s1","s1b0","new1"]},
      {...omitted,excluded:["s1","s1b0","s1"]},
      {...omitted,items:[full[0]],excluded:["s0b0","s1","s1b0"]},
    ];
    for(const value of invalid) rejects(()=>saveReviewCheckpoint(f.dir,job,job.reviewUploadId,value),400);
    const restored={...omitted,items:full,excluded:[]};
    assert.deepEqual(saveReviewCheckpoint(f.dir,job,job.reviewUploadId,restored).snapshot.items,full);
    assert.deepEqual(fs.readFileSync(f.absolute),original);
  } finally {f.close();}
});

test("older completed recovery uses exact saved job sections, unconfirmed candidates, no source/checkpoint writes",()=>{
 const f=fixture();
 try {
  const sections=[{heading:"Overview",level:1,section_id:1,blocks:[
   {type:"paragraph" as const,text:"Authors",position:{source_order:1}},
   {type:"list-item" as const,text:"Example Person, Engineer, Example Org",position:{source_order:2}},
   {type:"paragraph" as const,text:"Revision History",position:{source_order:3}},
   {type:"list-item" as const,text:"2026-01-01: Initial version",position:{source_order:4}},
   {type:"paragraph" as const,text:"Body text",position:{source_order:5}},
  ]}];
  fs.writeFileSync(f.absolute,JSON.stringify({sections,source_name:"synthetic.docx"}));
  const job={id:f.job.id,userId:f.job.userId,projectId:f.job.projectId,status:"completed",localExtractionPath:f.job.localExtractionPath,metadata:{sections}};
  const before=fs.readFileSync(f.absolute);
  const recovered=recoverSavedReview(f.dir,job);
  assert.match(recovered.binding.reviewUploadId,/^[a-f0-9]{48}$/);
  assert.deepEqual(recovered.context.sections,sections);
  assert.deepEqual(recovered.context.snapshot.items,fromSections(sections));
  assert.deepEqual(recovered.context.snapshot.decisions,{rows:{},extra:{}});
  assert.equal(recovered.context.metadataCandidates.groups.authors.rows[0].fields.name,"Example Person");
  assert.equal(recovered.context.metadataCandidates.groups.authors.rows[0].status,"uncertain");
  assert.equal(recovered.context.metadataCandidates.groups.revisions.rows[0].fields.date,"2026-01-01");
  assert.equal(recovered.context.metadataCandidates.groups.title.rows.length,0);
  assert.deepEqual(fs.readFileSync(f.absolute),before);
  assert.equal(fs.existsSync(path.join(f.dir,"review-checkpoints")),false);
  const bound={...job,...recovered.binding};
  assert.equal(recoverSavedReview(f.dir,bound).binding.reviewUploadId,recovered.binding.reviewUploadId);
  rejects(()=>recoverSavedReview(f.dir,{...job,metadata:{sections:[{...sections[0],heading:"Changed"}]}}),409);
  rejects(()=>recoverSavedReview(f.dir,{...job,status:"pending"}),404);
  rejects(()=>recoverSavedReview(f.dir,{...job,localExtractionPath:undefined}),404);
  saveReviewCheckpoint(f.dir,bound,recovered.binding.reviewUploadId,JSON.parse(JSON.stringify(recovered.context.snapshot)));
  rejects(()=>recoverSavedReview(f.dir,bound),409);
  fs.appendFileSync(f.absolute," ");
  rejects(()=>recoverSavedReview(f.dir,bound),409);
 }finally{f.close();}
});

test("automatic legacy edit is read-only and explicit freeze binds only the expected hash",()=>{
 const f=fixture();
 try {
  const sections=JSON.parse(fs.readFileSync(f.absolute,"utf8")).sections;
  const job={id:f.job.id,userId:f.job.userId,projectId:f.job.projectId,status:"completed",localExtractionPath:f.job.localExtractionPath,metadata:{sections}};
  const before=fs.readFileSync(f.absolute);
  const legacy=getAutomaticReviewEditContext(f.dir,job);
  assert.ok("legacyRecovery" in legacy);
  assert.equal(legacy.legacyRecovery,true);
  assert.equal(legacy.reviewUploadId,null);
  assert.match(legacy.extractionHash,/^[a-f0-9]{64}$/);
  assert.deepEqual(legacy,getAutomaticReviewEditContext(f.dir,job));
  assert.deepEqual(fs.readFileSync(f.absolute),before);
  assert.equal(fs.existsSync(path.join(f.dir,"review-checkpoints")),false);
  assert.equal("reviewUploadId" in job,false);
  rejects(()=>recoverSavedReview(f.dir,job,"x"),400);
  rejects(()=>recoverSavedReview(f.dir,job,"0".repeat(64)),409);
  const bind=recoverSavedReview(f.dir,job,legacy.extractionHash);
  const bound={...job,...bind.binding};
  assert.equal(bind.binding.reviewExtractionSha256,legacy.extractionHash);
  const boundContext=getAutomaticReviewEditContext(f.dir,bound);
  assert.equal(boundContext.reviewUploadId,bound.reviewUploadId);
  assert.deepEqual(boundContext.snapshot,legacy.snapshot);
  const saved=saveReviewCheckpoint(f.dir,bound,bound.reviewUploadId,f.snapshot);
  const frozen=getAutomaticReviewEditContext(f.dir,bound);
  assert.ok("checkpointId" in frozen);
  assert.equal(frozen.checkpointId,saved.checkpointId);
  fs.appendFileSync(f.absolute," ");
  rejects(()=>getAutomaticReviewEditContext(f.dir,bound),409);
  rejects(()=>recoverSavedReview(f.dir,job,legacy.extractionHash),409);
  rejects(()=>getAutomaticReviewEditContext(f.dir,{...job,status:"pending"}),404);
 } finally {f.close();}
});

test("dirty autosave is exact, CAS-bound, blocks old frozen access, refreeze retires dirty sidecar",()=>{
 const f=fixture();
 try {
  const base=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot);
  const before=fs.readFileSync(f.absolute);
  const changed=structuredClone(f.snapshot);
  changed.items[0].text="";
  const input={expectedExtractionHash:f.job.reviewExtractionSha256,reviewUploadId:f.job.reviewUploadId,expectedRevision:null,expectedCheckpointId:base.checkpointId,snapshot:changed};
  const saved=saveReviewDraft(f.dir,f.job,input);
  assert.match(saved.draftRevision,/^[a-f0-9]{64}$/);
  const reopened=getAutomaticReviewEditContext(f.dir,f.job);
  assert.ok("dirtyDraft" in reopened);
  assert.equal(reopened.draftRevision,saved.draftRevision);
  assert.deepEqual(reopened.snapshot,changed);
  rejects(()=>getReviewCheckpoint(f.dir,f.job),409);
  rejects(()=>deleteReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,base.checkpointId),409);
  rejects(()=>saveReviewDraft(f.dir,f.job,input),409);
  rejects(()=>saveReviewDraft(f.dir,f.job,{...input,expectedRevision:saved.draftRevision,expectedExtractionHash:"0".repeat(64)}),409);
  rejects(()=>saveReviewDraft(f.dir,f.job,{...input,expectedRevision:saved.draftRevision,snapshot:{...changed,items:[changed.items[0],changed.items[0]]}}),400);
  rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot),409);
  rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,changed,saved.draftRevision,base.checkpointId),400);
  const fixed=structuredClone(f.snapshot);fixed.items[0].text="Revised heading";
  const latest=saveReviewDraft(f.dir,f.job,{...input,expectedRevision:saved.draftRevision,snapshot:fixed});
  rejects(()=>saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,f.snapshot,latest.draftRevision,base.checkpointId),409);
  const frozen=saveReviewCheckpoint(f.dir,f.job,f.job.reviewUploadId,fixed,latest.draftRevision,base.checkpointId);
  assert.notEqual(frozen.checkpointId,base.checkpointId);
  assert.deepEqual(getReviewCheckpoint(f.dir,f.job),frozen);
  rejects(()=>saveReviewDraft(f.dir,f.job,{...input,expectedRevision:null}),409);
  const newer={...f.job,...bindUploadedReview(f.dir,f.job.localExtractionPath)};
  const fresh=getAutomaticReviewEditContext(f.dir,newer);
  assert.equal(fresh.reviewUploadId,newer.reviewUploadId);
  assert.ok(!("dirtyDraft" in fresh));
  rejects(()=>saveReviewDraft(f.dir,newer,{...input,expectedRevision:null}),409);
  const newDraft=saveReviewDraft(f.dir,newer,{...input,reviewUploadId:newer.reviewUploadId,expectedCheckpointId:null,expectedRevision:null,snapshot:fixed});
  assert.notEqual(newDraft.draftRevision,latest.draftRevision);
  assert.deepEqual(fs.readFileSync(f.absolute),before);
 } finally {f.close();}
});

test("durable source candidate groups and confirmed metadata decision evidence survive exact dirty reopen",()=>{
 const f=fixture();
 try {
  const sections=[{heading:"Overview",level:1,section_id:1,blocks:[
    {type:"paragraph",text:"Authors",position:{source_order:1}},
    {type:"list-item",text:"Example Person, Engineer, Example Org",position:{source_order:2}},
    {type:"paragraph",text:"Body content",position:{source_order:3}}
  ]}];
  fs.writeFileSync(f.absolute,JSON.stringify({sections}));
  const job={...f.job,...bindUploadedReview(f.dir,f.job.localExtractionPath),status:"completed",metadata:{sections}};
  const context=getAutomaticReviewEditContext(f.dir,job);
  const groups=context.metadataCandidates.groups;
  const candidate=groups.authors.rows[0];
  const id="authors:source"+JSON.stringify(candidate.evidence)+"|uncertain|"+candidate.reason;
  const snapshot=JSON.parse(JSON.stringify(context.snapshot));
  snapshot.decisions.rows[id]={state:"Confirmed",edited:false,values:candidate.fields};
  snapshot.metadata.authors=[candidate.fields];
  const req={expectedExtractionHash:job.reviewExtractionSha256,reviewUploadId:job.reviewUploadId,expectedRevision:null,expectedCheckpointId:null,snapshot,metadataCandidates:{groups}};
  const saved=saveReviewDraft(f.dir,job,req);
  const reopened=getAutomaticReviewEditContext(f.dir,job);
  assert.ok("dirtyDraft" in reopened);
  assert.equal(reopened.draftRevision,saved.draftRevision);
  assert.deepEqual(reopened.metadataCandidates.groups,groups);
  assert.deepEqual(reopened.snapshot.decisions.rows[id],snapshot.decisions.rows[id]);
 } finally {f.close();}
});
