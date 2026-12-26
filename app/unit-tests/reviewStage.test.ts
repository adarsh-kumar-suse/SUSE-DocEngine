import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {fromSections} from "../src/lib/reviewDraft";
import {getStage, makeStage, renderStage, saveStage, stageArtifact, ReviewStageError, assertSafeReviewedSvg, REVIEWED_MAPPER_VERSION} from "../src/lib/reviewStage";

const repo=process.cwd(), sample=path.join(repo,"unit-tests/fixtures/meadow-lab");
const base="gs_suse-rancher_meadow-lab";
const names=["adoc/"+base+".adoc","adoc/"+base+"-vars.adoc","adoc/"+base+"-docinfo.xml","DC-"+base];
const check=(fn:()=>any,status:number)=>assert.throws(fn,(e:any)=>e instanceof ReviewStageError&&e.status===status);
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"docengine-stage-"));const root=path.join(dir,"references/meadow-lab"),data=path.join(dir,"data");
 fs.mkdirSync(path.join(root,"adoc"),{recursive:true});fs.mkdirSync(data);fs.mkdirSync(path.join(root,"media/src"),{recursive:true});
 for(const n of names)fs.copyFileSync(path.join(sample,n),path.join(root,n));
 for(const n of ["common_docinfo_vars.adoc","common_gfdl1.2_i.adoc","common_trd_legal_notice.adoc","common_sbp_legal_notice.adoc"]){
  fs.mkdirSync(path.join(dir,"common/adoc"),{recursive:true});
  fs.copyFileSync(path.join(repo,"common/adoc",n),path.join(dir,"common/adoc",n));
  fs.symlinkSync("../../../common/adoc/"+n,path.join(root,"adoc",n));
 }
 fs.writeFileSync(path.join(root,"media/src/synthetic.png"),"fixture image bytes");
 const job={id:"job1",userId:"owner1",projectId:"p1",pipelineWorkspace:{documentbase:base,dcFileName:"DC-"+base,mainAdocPath:path.join(root,names[0]),varsPath:path.join(root,names[1]),docinfoPath:path.join(root,names[2])}};
 const metadata={title:[{value:"Reviewed synthetic title"}],subtitle:[{value:"Reviewed synthetic subtitle"}],authors:[{name:"Test Author",role:"Engineer",organization:"Company"}],executive_summary:[],disclaimer:[],revisions:[],date:[]};
 const items=fromSections([{heading:"Introduction",level:1,blocks:[{type:"paragraph",text:"Reviewed body only."}]}]);
 const snapshot:any={items,metadata,claimed:[],decisions:{rows:{},extra:{}}};
 const checkpoint={jobId:job.id,reviewUploadId:"a".repeat(48),checkpointId:"b".repeat(64),snapshot};
 const before=names.map(n=>fs.readFileSync(path.join(root,n)));
 process.chdir(dir);
 return {dir,root,data,job,checkpoint,before,close:()=>{process.chdir(repo);assert(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith("docengine-stage-"));fs.rmSync(dir,{recursive:true,force:true})}};
}
const render=(root:string,dc:string,format:"html"|"pdf")=>{
 const folder=path.join(root,"build","docengine",dc,format);fs.mkdirSync(folder,{recursive:true});
 const artifact=path.join(folder,format==="html"?"index.html":"draft.pdf");fs.writeFileSync(artifact,format==="html"?"<!DOCTYPE html><html>Reviewed</html>":"%PDF-synthetic");
 return {ok:true,artifact};
};
const unchanged=(f:ReturnType<typeof fixture>)=>names.forEach((n,i)=>assert.deepEqual(fs.readFileSync(path.join(f.root,n)),f.before[i]));
test("staged source generation and two preview gate do not change saved workspace",()=>{
 const f=fixture();
 try{
  const stage=makeStage(f.data,f.job,f.checkpoint,f.root);assert.equal(stage.sources.length,4);assert.equal(stage.committed,false);unchanged(f);
  assert.deepEqual(getStage(f.data,f.job,f.checkpoint,f.root),stage);
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"SAVE_REVIEWED_DRAFT"),409);
  const html=renderStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"html",render);assert(html.requestPath?.endsWith("index.html"));
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"SAVE_REVIEWED_DRAFT"),409);
  const pdf=renderStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"pdf",render);assert(pdf.requestPath?.endsWith("draft.pdf"));
  const actual=stageArtifact(f.data,f.job,f.checkpoint,f.root,stage.stageId,"pdf","draft.pdf");assert(fs.readFileSync(actual).toString().startsWith("%PDF"));
  check(()=>stageArtifact(f.data,f.job,f.checkpoint,f.root,stage.stageId,"html","../secret"),403);
  unchanged(f);check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"bad"),400);
  const saved=saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"SAVE_REVIEWED_DRAFT");assert(saved.committed);
  for(const file of saved.sources)assert.equal(fs.readFileSync(path.join(f.root,file.path),"utf8"),file.content);
 }finally{f.close();}
});
test("injected partial Save failure restores original source bytes",()=>{
 const f=fixture();
 try{
  const s=makeStage(f.data,f.job,f.checkpoint,f.root);renderStage(f.data,f.job,f.checkpoint,f.root,s.stageId,"html",render);renderStage(f.data,f.job,f.checkpoint,f.root,s.stageId,"pdf",render);
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,s.stageId,"SAVE_REVIEWED_DRAFT",i=>{if(i===1)throw Error("test injected failure")}),409);
  unchanged(f);assert.equal(getStage(f.data,f.job,f.checkpoint,f.root)?.committed,false);
 }finally{f.close();}
});
test("checkpoint, media, workspace and stage ownership are checked before Save or render",()=>{
 const f=fixture();
 try{
  const s=makeStage(f.data,f.job,f.checkpoint,f.root);
  check(()=>renderStage(f.data,f.job,{...f.checkpoint,checkpointId:"c".repeat(64)},f.root,s.stageId,"html",render),409);
  check(()=>renderStage(f.data,{...f.job,userId:"different"},f.checkpoint,f.root,s.stageId,"html",render),404);
  fs.appendFileSync(path.join(f.root,"media/src/synthetic.png"),"change");
  check(()=>renderStage(f.data,f.job,f.checkpoint,f.root,s.stageId,"html",render),409);
  fs.writeFileSync(path.join(f.root,"media/src/synthetic.png"),"fixture image bytes");
  fs.appendFileSync(path.join(f.root,names[0]),"manual change");
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,s.stageId,"SAVE_REVIEWED_DRAFT"),409);
 }finally{f.close();}
});

test("official SUSE SVG and static internal SVG refs pass, external or active SVG is rejected",()=>{
 const logo=path.join(repo,"common/images/src/svg/suse.svg");
 assert.doesNotThrow(()=>assertSafeReviewedSvg(fs.readFileSync(logo)));
 const svg=(content:string)=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'+content+'</svg>');
 assert.doesNotThrow(()=>assertSafeReviewedSvg(svg('<defs><linearGradient id="g"><stop offset="0"/></linearGradient><path id="p" d="M0 0 L1 1"/></defs><use xlink:href="#p" fill="url(#g)"/>')));
 const rejected=[
  '<script>alert(1)</script>',
  '<foreignObject><div>content</div></foreignObject>',
  '<image href="https://example.com/image.png"/>',
  '<use xlink:href="file:///etc/passwd"/>',
  '<image href="&#x68;ttp://example.com/pixel"/>',
  '<image href="//example.com/pixel"/>',
  '<path onload="alert(1)" d="M0 0"/>',
  '<path style="fill:url(https://example.com/x)" d="M0 0"/>',
  '<path style="fill:u\\72l(//example.com/x)" d="M0 0"/>',
  '<path fill="u\\72l(\\68ttps://example.com/x)" d="M0 0"/>',
  '<g xml:base="https://example.com/"><use href="#p"/></g>',
  '<style>@import "https://example.com/font";</style>',
  '<?xml-stylesheet href="https://example.com/css"?>',
  '<text>&unknown;</text>',
 ];
 for(const content of rejected)check(()=>assertSafeReviewedSvg(svg(content)),400);
 check(()=>assertSafeReviewedSvg(Buffer.from('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>')),400);
 const f=fixture();
 try{fs.writeFileSync(path.join(f.root,"media/src/unsafe.svg"),svg('<image href="file:///etc/passwd"/>'));check(()=>makeStage(f.data,f.job,f.checkpoint,f.root),400);unchanged(f);}
 finally{f.close();}
});

test("legacy and mismatched mapper stages fail closed; regeneration does not overwrite saved source",()=>{
 const f=fixture();
 try{
  const old=makeStage(f.data,f.job,f.checkpoint,f.root);
  assert.equal(old.mapperVersion,REVIEWED_MAPPER_VERSION);
  renderStage(f.data,f.job,f.checkpoint,f.root,old.stageId,"html",render);
  renderStage(f.data,f.job,f.checkpoint,f.root,old.stageId,"pdf",render);
  const key=createHash("sha256").update(JSON.stringify([f.job.userId,f.job.id])).digest("hex");
  const manifestPath=path.join(f.data,"review-stages",key,old.stageId,"manifest.json");
  const original=JSON.parse(fs.readFileSync(manifestPath,"utf8"));
  for(const mapper of [undefined,"older-mapper"]){
   const changed={...original,mapperVersion:mapper};
   fs.writeFileSync(manifestPath,JSON.stringify(changed));
   check(()=>getStage(f.data,f.job,f.checkpoint,f.root),409);
   check(()=>renderStage(f.data,f.job,f.checkpoint,f.root,old.stageId,"html",render),409);
   check(()=>stageArtifact(f.data,f.job,f.checkpoint,f.root,old.stageId,"pdf","draft.pdf"),409);
   check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,old.stageId,"SAVE_REVIEWED_DRAFT"),409);
   unchanged(f);
  }
  const next=makeStage(f.data,f.job,f.checkpoint,f.root);
  assert.notEqual(next.stageId,old.stageId);assert.equal(next.mapperVersion,REVIEWED_MAPPER_VERSION);
  assert.deepEqual(getStage(f.data,f.job,f.checkpoint,f.root),next);
  assert.equal(Object.keys(next.previews).length,0);
  check(()=>stageArtifact(f.data,f.job,f.checkpoint,f.root,old.stageId,"pdf","draft.pdf"),409);
  unchanged(f);
  renderStage(f.data,f.job,f.checkpoint,f.root,next.stageId,"html",render);
  renderStage(f.data,f.job,f.checkpoint,f.root,next.stageId,"pdf",render);
  const saved=saveStage(f.data,f.job,f.checkpoint,f.root,next.stageId,"SAVE_REVIEWED_DRAFT");
  assert(saved.committed);
  const savedPath=path.join(f.data,"review-stages",key,next.stageId,"manifest.json");
  const savedManifest=JSON.parse(fs.readFileSync(savedPath,"utf8"));
  fs.writeFileSync(savedPath,JSON.stringify({...savedManifest,mapperVersion:"old-committed-mapper"}));
  check(()=>getStage(f.data,f.job,f.checkpoint,f.root),409);
  check(()=>stageArtifact(f.data,f.job,f.checkpoint,f.root,next.stageId,"pdf","draft.pdf"),409);
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,next.stageId,"SAVE_REVIEWED_DRAFT"),409);
  for(const file of saved.sources)assert.equal(fs.readFileSync(path.join(f.root,file.path),"utf8"),file.content);
 }finally{f.close();}
});

// Valid synthetic grayscale PNG; no user media or external dependencies.
function syntheticPng(width:number,height:number){
 const chunk=(type:string,data:Buffer)=>{
  const contents=Buffer.concat([Buffer.from(type),data]);
  let crc=0xffffffff;for(const byte of contents){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([len,contents,sum]);
 };
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(Buffer.alloc((width+1)*height))),chunk("IEND",Buffer.alloc(0))]);
}
test("PDF fitting uses only a private render clone, leaving HTML and explicit Save bytes unchanged",()=>{
 const f=fixture();
 try{
  fs.writeFileSync(path.join(f.root,"media/src/wide.png"),syntheticPng(2400,400));
  fs.writeFileSync(path.join(f.root,"media/src/tall.png"),syntheticPng(400,2400));
  f.checkpoint.snapshot.items=fromSections([{heading:"Introduction",level:1,blocks:[
   {type:"image",asset_path:"media/src/wide.png",caption:"Wide architecture"},
   {type:"image",asset_path:"media/src/tall.png",caption:"Tall architecture"},
  ]}]);
  const stage=makeStage(f.data,f.job,f.checkpoint,f.root);
  const source=stage.sources.find(s=>s.path===names[0])!.content;
  assert.match(source,/image::wide\.png\[\]/);assert.match(source,/image::tall\.png\[\]/);
  let originalWorkspace="",pdfClone="";
  const spy=(root:string,dc:string,format:"html"|"pdf")=>{
   const main=fs.readFileSync(path.join(root,names[0]),"utf8");
   if(format==="html"){originalWorkspace=root;assert.equal(main,source);}
   else{
    pdfClone=root;assert.notEqual(root,originalWorkspace);
    assert.equal(path.dirname(root),path.dirname(originalWorkspace));
    assert.match(path.basename(root),/^pdf-render-/);
    assert.match(main,/image::wide\.png\[width=150mm,height=25mm\]/);
    assert.match(main,/image::tall\.png\[width=35mm,height=210mm\]/);
    assert.equal(fs.readFileSync(path.join(originalWorkspace,names[0]),"utf8"),source);
    assert.deepEqual(fs.readFileSync(path.join(root,"media/src/wide.png")),fs.readFileSync(path.join(originalWorkspace,"media/src/wide.png")));
   }
   return render(root,dc,format);
  };
  renderStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"html",spy);
  // Failed render must clean its clone and leave Save gated.
  let failedClone="";
  check(()=>renderStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"pdf",(root)=>{
    failedClone=root;return {ok:false,message:"test failure"};
  }),422);
  assert(failedClone&&!fs.existsSync(failedClone));
  assert.deepEqual(getStage(f.data,f.job,f.checkpoint,f.root)?.sources,stage.sources);
  check(()=>saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"SAVE_REVIEWED_DRAFT"),409);
  renderStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"pdf",spy);
  assert(pdfClone&&!fs.existsSync(pdfClone));
  const current=getStage(f.data,f.job,f.checkpoint,f.root)!;
  assert.deepEqual(current.sources,stage.sources);assert(current.previews.html&&current.previews.pdf);
  assert.equal(fs.readFileSync(stageArtifact(f.data,f.job,f.checkpoint,f.root,stage.stageId,"html","index.html"),"utf8"),"<!DOCTYPE html><html>Reviewed</html>");
  unchanged(f);
  const saved=saveStage(f.data,f.job,f.checkpoint,f.root,stage.stageId,"SAVE_REVIEWED_DRAFT");
  assert(saved.committed);assert.equal(fs.readFileSync(path.join(f.root,names[0]),"utf8"),source);
 }finally{f.close();}
});
