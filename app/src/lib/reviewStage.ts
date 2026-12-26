import fs from "node:fs";
import path from "node:path";
import {createHash,randomBytes} from "node:crypto";
import {DOMParser} from "@xmldom/xmldom";
import {workspaceEntry,explorerRoot} from "./workspaceExplorer";
import {getReviewCheckpoint, type ReviewSnapshot} from "./reviewCheckpoint";
import {generateReviewedSources} from "./reviewedGeneration";
import {fitReviewedPdfImages} from "./reviewPdfImages";

// Bump when reviewed-source generation or render semantics change. Older
// isolated artifacts must never be mistaken for newly reviewed output.
export const REVIEWED_MAPPER_VERSION="1.6-correction-1";

export class ReviewStageError extends Error {
  constructor(public status:number,message:string){super(message)}
}
const fail=(status:number,msg:string):never=>{throw new ReviewStageError(status,msg)};
const sha=(v:Buffer|string)=>createHash("sha256").update(v).digest("hex");
const hex=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{48}$/.test(v);
const commonFiles=["adoc/common_docinfo_vars.adoc","adoc/common_gfdl1.2_i.adoc","adoc/common_sbp_legal_notice.adoc","adoc/common_trd_legal_notice.adoc"];
const safeName=(name:string)=>!!name&&!path.isAbsolute(name)&&!/[\\:\x00-\x1f]/.test(name)&&name.split("/").every(p=>!!p&&!p.startsWith("."));
const within=(target:string,base:string)=>target.startsWith(base+path.sep);
type Job={id:string;userId:string;projectId?:string;pipelineWorkspace?:unknown;localExtractionPath?:unknown;reviewUploadId?:unknown;reviewExtractionSha256?:unknown};
type Checkpoint=ReturnType<typeof getReviewCheckpoint>;
type Names={firstName:string;surname:string}[];
type StageRecord={version:1;mapperVersion:string;jobId:string;ownerId:string;projectId:string;stageId:string;checkpointId:string;createdAt:string;root:string;baseName:string;names?:Names;sourcePaths:string[];baseline:Record<string,string>;dependencies:Record<string,string>;stagedHashes:Record<string,string>;warnings:string[];artifacts:Partial<Record<"html"|"pdf", {path:string;hash:string}>>;committed:boolean;commitStarted?:boolean};
type Render=(root:string,dc:string,format:"html"|"pdf")=>{ok:boolean;artifact?:string;message?:string;details?:string};
const checked=(fn:()=>any)=>{try{return fn()}catch(e){if(e instanceof ReviewStageError)throw e;return fail(409,"A saved workspace entry is unavailable or unsafe.")}};
function privateDir(dir:string,create=false){
 if(create){try{fs.mkdirSync(dir,{mode:0o700})}catch(e:any){if(e.code!=="EEXIST")throw e}}
 const stat=fs.lstatSync(dir,{throwIfNoEntry:false});if(!stat)return false;
 if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||fs.realpathSync(dir)!==dir)fail(409,"Private review stage storage is invalid.");
 return true;
}
function store(dataDir:string,job:Job,create=false){
 const root=path.resolve(dataDir,"review-stages");
 if(!privateDir(root,create))return undefined;
 const key=path.join(root,sha(JSON.stringify([job.userId,job.id])));
 if(!privateDir(key,create))return undefined;
 return key;
}
function atomicWrite(target:string,buf:Buffer|string,mode=0o600){
 const tmp=target+"."+randomBytes(10).toString("hex")+".tmp";
 try{fs.writeFileSync(tmp,buf,{mode,flag:"wx"});fs.renameSync(tmp,target);}
 finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
function regular(dir:string,name:string,max=128*1024*1024){
 if(!safeName(name))fail(403,"Invalid stage path.");
 const target=path.join(dir,name);const real=fs.realpathSync(target);
 // Generated HTML assets may use links only if their resolved target stays inside the isolated stage.
 const stat=fs.statSync(real);if(!within(real,dir)||!stat.isFile()||stat.size>max||stat.nlink!==1)fail(403,"Stage file is unavailable.");
 return real;
}
function readPrivateJson(file:string){
 const st=fs.lstatSync(file,{throwIfNoEntry:false});if(!st)return null;
 if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.size>4*1024*1024)fail(409,"Stage metadata is invalid.");
 try{return JSON.parse(fs.readFileSync(file,"utf8"))}catch{return fail(409,"Stage metadata is invalid.")}
}
function writeManifest(dir:string,manifest:StageRecord){atomicWrite(path.join(dir,"manifest.json"),JSON.stringify(manifest));}
function resolveStage(dataDir:string,job:Job,stageId:string,checkpoint:Checkpoint){
 if(!hex(stageId))fail(400,"Invalid stage identifier.");
 const root=store(dataDir,job);if(!root)fail(404,"No reviewed draft exists.");
 const dir=path.join(root!,stageId);
 if(!privateDir(dir))fail(404,"No reviewed draft exists.");
 const manifest=readPrivateJson(path.join(dir,"manifest.json")) as StageRecord|null;
 if(!manifest||manifest.version!==1||manifest.jobId!==job.id||manifest.ownerId!==job.userId||manifest.projectId!==job.projectId||manifest.stageId!==stageId)fail(409,"Invalid stage metadata.");
 if(manifest!.checkpointId!==checkpoint.checkpointId)fail(409,"The reviewed draft belongs to a stale checkpoint.");
 if(manifest!.commitStarted&&!manifest!.committed)fail(409,"An interrupted Save requires recovery. Do not overwrite these source files.");
 if(manifest!.mapperVersion!==REVIEWED_MAPPER_VERSION)fail(409,manifest!.committed?
  "This historical saved draft used an older mapper. Your saved workspace is unchanged; generate a fresh reviewed draft to use the corrected mapper.":
  "This staged draft used an older mapper. Regenerate and review both formats before saving. Your saved workspace is unchanged.");
 return {dir,manifest:manifest!};
}
function sourcePlan(root:string,job:Job){
 checked(()=>explorerRoot(root));
 const w=job.pipelineWorkspace as any;
 const base=w?.documentbase;
 if(typeof base!=="string"||!/^[-A-Za-z0-9_.]+$/.test(base)||base.startsWith(".")||w.dcFileName!=="DC-"+base)fail(409,"Invalid workspace document configuration.");
 const names=[ "adoc/"+base+".adoc", "adoc/"+base+"-vars.adoc", "adoc/"+base+"-docinfo.xml", "DC-"+base ];
 const configured=[w.mainAdocPath,w.varsPath,w.docinfoPath];
 for(let i=0;i<configured.length;i++){if(typeof configured[i]!=="string"||path.resolve(configured[i])!==path.join(root,names[i]))fail(409,"Configured source does not match the selected document.")}
 return {base,names};
}
export function liveRead(root:string,name:string,write=false){
 const entry=checked(()=>workspaceEntry(root,name,write)) as ReturnType<typeof workspaceEntry>;
 const fd=fs.openSync(entry.target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.nlink!==1||stat.size>128*1024*1024)fail(413,"Workspace file exceeds stage safety limits.");return fs.readFileSync(fd)}
 finally{fs.closeSync(fd)}
}
function mediaPaths(root:string){
 const files:string[]=[];
 function walk(relative:string){
   const dir=path.join(root,relative);
   const stat=fs.lstatSync(dir,{throwIfNoEntry:false});if(!stat)return;
   if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(dir)!==dir)fail(403,"Unsafe media directory.");
   for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      const name=relative+"/"+e.name;
      if(!safeName(name))fail(403,"Invalid media path.");
      if(e.isDirectory())walk(name);
      else if((e.isFile()||e.isSymbolicLink())&&/\.(png|jpe?g|gif|svg|webp|bmp|tiff?|eps|pdf)$/i.test(name)){files.push(name);if(files.length>1500)fail(413,"Too many staged media files.");}
      else if(e.isSymbolicLink())fail(403,"Unsafe media alias.");
   }
 }
 walk("media/src");return files.sort();
}
export function dependencies(root:string){
 const names=[...commonFiles.filter(n=>fs.existsSync(path.join(root,n))),...mediaPaths(root)];
 return names;
}
export function safeDC(content:string,base:string){
 const allowed:Record<string,string[]>={DRAFT:["yes"],ROLE:["trd"],PROFROLE:["trd"],MAIN:[base+".adoc"],ADOC_TYPE:["article"],STYLEROOT:["/usr/share/xml/docbook/stylesheet/trd"],ADOC_POST:["yes"],DOCBOOK5_RNG_URI:["http://docbook.org/xml/5.2/rng/docbookxi.rnc"],ADOC_ATTRIBUTES:["--attribute env-daps=1"],ADOC_FAILURE_LEVEL:["ERROR"],XSLTPARAM:["--stringparam publishing.series=sbp"]};
 let main=false;
 for(const raw of content.split(/\r?\n/)){
  const line=raw.trim();if(!line||line.startsWith("#"))continue;
  const m=/^([A-Z][A-Z0-9_]*)=(?:"([^"]*)"|'([^']*)'|([^\s]+))$/.exec(line);
  if(!m)fail(400,"The DC contains an unsupported or executable directive.");
  const k=m![1],v=m![2]??m![3]??m![4];
  if(!allowed[k]?.includes(v))fail(400,"The DC contains an unsupported directive: "+k+".");
  if(k==="MAIN")main=true;
 }
 if(!main)fail(400,"The DC does not reference this document.");
}
// DAPS may parse SVG while converting PDF, before browser CSP can help.
// Accept only UTF-8 static SVG with local fragment references; the parser
// never receives a DTD, external entity declaration or stylesheet PI.
export function assertSafeReviewedSvg(bytes:Buffer){
 const reject=():never=>fail(400,"Unsafe SVG media: remove active content or external references before staging.");
 if(bytes.length>16*1024*1024)reject();
 let xml:string;
 try{xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{return reject()}
 if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml)||/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml))reject();
 const declaration=xml.match(/^\s*<\?xml\s+[^?]*\?>/i);
 if(declaration&&/encoding\s*=/i.test(declaration[0])&&!/encoding\s*=\s*(['"])UTF-8\1/i.test(declaration[0]))reject();
 const body=declaration?xml.slice(declaration[0].length):xml;
 if(/<\?/.test(body)||/<!\[CDATA\[/i.test(body))reject();
 // Reject unknown entities before parsing. Predefined and numeric XML
 // escapes are decoded by the strict parser and checked again as values.
 if(/&(?!amp;|lt;|gt;|apos;|quot;|#[0-9]+;|#x[0-9a-fA-F]+;)/.test(xml))reject();
 let errors=false;
 const document=new DOMParser({errorHandler:{warning:()=>{errors=true},error:()=>{errors=true},fatalError:()=>{errors=true}}}).parseFromString(xml,"application/xml");
 const root=document.documentElement;
 const NS="http://www.w3.org/2000/svg";
 if(errors||!root||root.namespaceURI!==NS||root.localName!=="svg")reject();
 const fragment=/^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
 const harmless=new Set(["svg","g","defs","symbol","use","path","rect","circle","ellipse","line","polyline","polygon","text","tspan","textPath","title","desc","metadata","linearGradient","radialGradient","stop","pattern","clipPath","mask","marker","filter","feBlend","feColorMatrix","feComponentTransfer","feComposite","feConvolveMatrix","feDiffuseLighting","feDisplacementMap","feDistantLight","feDropShadow","feFlood","feFuncA","feFuncB","feFuncG","feFuncR","feGaussianBlur","feImage","feMerge","feMergeNode","feMorphology","feOffset","fePointLight","feSpecularLighting","feSpotLight","feTile","feTurbulence","image"]);
 const checkCss=(value:string)=>{
  // Disallow CSS backslash escaping, comments or @ rules which can
  // obfuscate URL functions, and only allow url(#local-id).
  if(/[\\@]|\/\*/.test(value)||/expression\s*\(|(?:-moz-binding|behavior)\s*:/i.test(value))reject();
  const values=value.matchAll(/url\s*\(\s*([^)]*)\)/gi);
  for(const match of values){
    const target=match[1].trim().replace(/^(["'])([\s\S]*)\1$/,"$2");if(!fragment.test(target))reject();
  }
  if(/url\s*\(/i.test(value.replace(/url\s*\(\s*[^)]*\)/gi,"")))reject();
 };
 let count=0;
 for(const element of Array.from(document.getElementsByTagName("*"))){
  if(++count>100000)reject();
  // Inkscape's inert named view is present in the repository's official
  // logo. Other foreign elements are not valid static SVG content.
  const namedView=element.namespaceURI==="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"&&element.localName==="namedview";
  if(!namedView&&!(element.namespaceURI===NS&&harmless.has(element.localName)))reject();
  for(const attr of Array.from(element.attributes||[])){
    const key=(attr.localName||attr.name).toLowerCase(), value=attr.value.trim();
    if(attr.namespaceURI==="http://www.w3.org/2000/xmlns/"||attr.name==="xmlns"||attr.name.startsWith("xmlns:"))continue;
    if(key.startsWith("on")||key==="base"||key==="srcdoc")reject();
    if(key==="href"||key==="src"){if(!fragment.test(value))reject();continue;}
    // XML whitespace can conceal protocol strings; reject external URI
    // values on all attributes (namespace declarations excepted above).
    const compact=value.replace(/[\s\x00-\x1f]/g,"");
    if(/(?:https?|ftp|file|data|javascript|vbscript):|^\/\//i.test(compact))reject();
    if(/[\\]/.test(value)||/\/\*/.test(value))reject();
    if(key==="style"||/url\s*\(/i.test(value))checkCss(value);
  }
 }
}
function putStage(root:string,name:string,content:Buffer|string){
 const target=path.join(root,name);fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});fs.writeFileSync(target,content,{mode:0o600,flag:"wx"});
}
function sourceBytes(root:string,manifest:StageRecord){
 const result=manifest.sourcePaths.map(name=>{
  const r=regular(root,name,32*1024*1024);const bytes=fs.readFileSync(r);
  if(sha(bytes)!==manifest.stagedHashes[name])fail(409,"Staged generated source was modified.");
  return {path:name,content:bytes.toString("utf8")};
 });
 return result;
}
function assertStageDependencies(root:string,manifest:StageRecord){
 for(const [name,digest] of Object.entries(manifest.dependencies)){
  if(sha(fs.readFileSync(regular(root,name)))!==digest)fail(409,"Staged render inputs were modified.");
 }
}
function assertLive(root:string,manifest:StageRecord){
 if(root!==manifest.root)fail(409,"The workspace moved. Regenerate the reviewed draft.");
 const expected=manifest.committed?manifest.stagedHashes:manifest.baseline;
 for(const name of manifest.sourcePaths)if(sha(liveRead(root,name,true))!==expected[name])fail(409,"Saved workspace changed since draft generation. Generate a new reviewed draft before saving.");
 const deps=dependencies(root);if(deps.length!==Object.keys(manifest.dependencies).length)fail(409,"Workspace assets changed since draft generation.");
 for(const name of deps)if(sha(liveRead(root,name))!==manifest.dependencies[name])fail(409,"Workspace assets changed since draft generation.");
}
function artifactUrl(jobId:string,stageId:string,format:"html"|"pdf",file:string){
 return "/api/pipeline/"+encodeURIComponent(jobId)+"/review-stage/"+stageId+"/artifacts/"+format+"/"+encodeURIComponent(file);
}
function publicStage(dir:string,m:StageRecord){
 const root=path.join(dir,"workspace");
 const previews:Partial<Record<"html"|"pdf",string>>={};
 for(const format of ["html","pdf"] as const){
  const a=m.artifacts[format];if(!a)continue;
  const file=regular(root,a.path);if(sha(fs.readFileSync(file))!==a.hash)fail(409,"Draft artifact was changed.");
  previews[format]=artifactUrl(m.jobId,m.stageId,format,path.basename(file));
 }
 return {stageId:m.stageId,checkpointId:m.checkpointId,mapperVersion:m.mapperVersion,sources:sourceBytes(root,m),warnings:m.warnings,previews,committed:m.committed,authorNames:m.names};
}
export function getStage(dataDir:string,job:Job,checkpoint:Checkpoint,root:string){
 const owner=store(dataDir,job);if(!owner)return null;
 const pointer=readPrivateJson(path.join(owner,"current.json"));if(!pointer||pointer.checkpointId!==checkpoint.checkpointId)return null;
 const {dir,manifest}=resolveStage(dataDir,job,pointer.stageId,checkpoint);
 assertLive(root,manifest);
 return publicStage(dir,manifest);
}
export function makeStage(dataDir:string,job:Job,checkpoint:Checkpoint,root:string,authorNames?:unknown){
 const {base,names}=sourcePlan(root,job);
 const originals=names.map(n=>liveRead(root,n,true));
 if(authorNames!==undefined&&(!Array.isArray(authorNames)||authorNames.length>200||!authorNames.every(n=>n&&typeof n.firstName==="string"&&typeof n.surname==="string"&&n.firstName.length<300&&n.surname.length<300)))fail(400,"Invalid reviewed author split.");
 let generated:ReturnType<typeof generateReviewedSources>;
 try{generated=generateReviewedSources(checkpoint.snapshot,{main:originals[0].toString(),vars:originals[1].toString(),docinfo:originals[2].toString(),dc:originals[3].toString(),baseName:base},{authorNames:authorNames as Names|undefined})}
 catch(e){return fail(400,e instanceof Error?e.message:"Unable to map reviewed document.")}
 const output=[generated.main,generated.vars,generated.docinfo,generated.dc];safeDC(output[3],base);
 // The generated source must remain in our isolated four-file layout: reject
 // any include path not statically scoped to approved local filenames.
 const incs=new Set([base+"-vars.adoc",...commonFiles.map(n=>path.basename(n))]);
 for(const source of output.slice(0,2)){
  for(const match of source.matchAll(/(?:^|\n)\s*include::([^\[]+)\[/g)){
   const target=match[1].trim().replace(/^\.\//,"");if(!incs.has(target))fail(400,"Unsafe include in reviewed source.");
  }
 }
 const owner=store(dataDir,job,true)!;const stageId=randomBytes(24).toString("hex");const dir=path.join(owner,stageId),workspace=path.join(dir,"workspace");
 fs.mkdirSync(dir,{mode:0o700});fs.mkdirSync(workspace,{mode:0o700});
 const manifest:StageRecord={version:1,mapperVersion:REVIEWED_MAPPER_VERSION,jobId:job.id,ownerId:job.userId,projectId:job.projectId!,stageId,checkpointId:checkpoint.checkpointId,createdAt:new Date().toISOString(),root,baseName:base,names:authorNames as Names|undefined,sourcePaths:names,baseline:{},dependencies:{},stagedHashes:{},warnings:generated.warnings,artifacts:{},committed:false};
 try{
  let total=0;
  names.forEach((n,i)=>{manifest.baseline[n]=sha(originals[i]);manifest.stagedHashes[n]=sha(output[i]);putStage(workspace,n,output[i]);total+=Buffer.byteLength(output[i]);});
  for(const n of dependencies(root)){const bytes=liveRead(root,n);total+=bytes.length;if(total>192*1024*1024)fail(413,"Stage exceeds 192 MiB.");if(/\.svg$/i.test(n))assertSafeReviewedSvg(bytes);putStage(workspace,n,bytes);manifest.dependencies[n]=sha(bytes);}
  fs.mkdirSync(path.join(workspace,"media/src"),{recursive:true,mode:0o700});
  fs.symlinkSync("media",path.join(workspace,"images"));
  assertLive(root,manifest);writeManifest(dir,manifest);atomicWrite(path.join(owner,"current.json"),JSON.stringify({stageId,checkpointId:checkpoint.checkpointId}));
  return publicStage(dir,manifest);
 }catch(e){ // The only recursive delete is the just-created, verified private stage.
  if(within(dir,owner)&&hex(path.basename(dir))&&fs.realpathSync(dir)===dir)fs.rmSync(dir,{recursive:true,force:true});
  throw e;
 }
}
// PDF layout is a render-only adaptation. Never rewrite the staged four
// proposed Save sources, and never apply it to the HTML workspace.
function renderFittedPdf(dir:string,workspace:string,manifest:StageRecord,render:Render):ReturnType<Render>{
 const clone=fs.mkdtempSync(path.join(dir,"pdf-render-"));
 try{
  for(const name of [...manifest.sourcePaths,...Object.keys(manifest.dependencies)])
   putStage(clone,name,fs.readFileSync(regular(workspace,name)));
  fs.mkdirSync(path.join(clone,"media/src"),{recursive:true,mode:0o700});
  fs.symlinkSync("media",path.join(clone,"images"));
  const main=regular(clone,"adoc/"+manifest.baseName+".adoc",32*1024*1024);
  let source:string;
  try{source=fitReviewedPdfImages(fs.readFileSync(main,"utf8"),clone);}
  catch{return fail(422,"Unable to safely size reviewed PDF images. Check the reviewed media before rendering.");}
  fs.writeFileSync(main,source,{mode:0o600});
  const result=render(clone,"DC-"+manifest.baseName,"pdf");
  if(!result.ok||!result.artifact)return result;
  const relative=path.relative(clone,result.artifact).split(path.sep).join("/");
  if(!relative.startsWith("build/")||!relative.endsWith(".pdf"))fail(409,"DAPS output was outside the isolated PDF build.");
  const artifact=regular(clone,relative);
  const bytes=fs.readFileSync(artifact);
  if(!bytes.subarray(0,5).equals(Buffer.from("%PDF-")))fail(422,"DAPS output was not a valid PDF.");
  // Retain only the verified PDF, not the render-specific source clone.
  const build=path.join(workspace,"build");
  if(!fs.existsSync(build))fs.mkdirSync(build,{mode:0o700});
  const stat=fs.lstatSync(build);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(build)!==build)fail(409,"The staged build directory is unsafe.");
  const targetDir=fs.mkdtempSync(path.join(build,"pdf-fit-"));
  const target=path.join(targetDir,path.basename(artifact));
  fs.writeFileSync(target,bytes,{mode:0o600,flag:"wx"});
  return {...result,artifact:target};
 }finally{
  // The clone is private, created above, and never a user workspace.
  if(within(clone,dir)&&path.basename(clone).startsWith("pdf-render-")&&fs.realpathSync(clone)===clone)
   fs.rmSync(clone,{recursive:true,force:true});
 }
}
export function renderStage(dataDir:string,job:Job,checkpoint:Checkpoint,root:string,stageId:string,format:"html"|"pdf",render:Render){
 const {dir,manifest}=resolveStage(dataDir,job,stageId,checkpoint),workspace=path.join(dir,"workspace");
 assertLive(root,manifest);sourceBytes(workspace,manifest);assertStageDependencies(workspace,manifest);
 if(format!=="html"&&format!=="pdf")fail(400,"Invalid draft render format.");
 if(manifest.artifacts[format])return {stage:publicStage(dir,manifest),requestPath:publicStage(dir,manifest).previews[format]};
 const result=format==="pdf"?renderFittedPdf(dir,workspace,manifest,render):render(workspace,"DC-"+manifest.baseName,format);
 if(!result.ok||!result.artifact)fail(422,("Draft DAPS "+format.toUpperCase()+" render failed: "+(result.message||"artifact unavailable")).slice(0,500));
 const relative=path.relative(workspace,result.artifact!).split(path.sep).join("/");
 if(!relative.startsWith("build/")||!relative.endsWith("."+format))fail(409,"DAPS output was outside the staged build.");
 const file=regular(workspace,relative);
 const bytes=fs.readFileSync(file);if(format==="pdf"&&!bytes.subarray(0,5).equals(Buffer.from("%PDF-")))fail(422,"DAPS output was not a valid PDF.");
 if(format==="html"&&!/<(?:html|!DOCTYPE html)\b/i.test(bytes.toString("utf8",0,1024)))fail(422,"DAPS output was not HTML.");
 sourceBytes(workspace,manifest);assertStageDependencies(workspace,manifest);assertLive(root,manifest);
 manifest.artifacts[format]={path:relative,hash:sha(bytes)};writeManifest(dir,manifest);
 const stage=publicStage(dir,manifest);return {stage,requestPath:stage.previews[format]};
}
export function stageArtifact(dataDir:string,job:Job,checkpoint:Checkpoint,root:string,stageId:string,format:"html"|"pdf",relative:string){
 const {dir,manifest}=resolveStage(dataDir,job,stageId,checkpoint),workspace=path.join(dir,"workspace");
 assertLive(root,manifest);
 const a=manifest.artifacts[format];if(!a)fail(404,"No staged render for this format.");
 const artifact=regular(workspace,a!.path);
 if(sha(fs.readFileSync(artifact))!==a!.hash)fail(409,"Draft artifact changed.");
 if(format==="pdf"){if(relative!==path.basename(artifact))fail(404,"Draft artifact not found.");return artifact;}
 if(format!=="html"||!safeName(relative))fail(403,"Invalid staged artifact path.");
 const target=regular(path.dirname(artifact),relative);
 if(!/\.(html?|css|js|png|jpe?g|svg|gif|webp|woff2?|ttf)$/i.test(target))fail(403,"Unsupported staged HTML asset.");
 return target;
}
export function saveStage(dataDir:string,job:Job,checkpoint:Checkpoint,root:string,stageId:string,confirm:unknown, afterCommit?: (index:number)=>void, commitJob?: (main:string)=>()=>void){
 if(confirm!=="SAVE_REVIEWED_DRAFT")fail(400,"Explicit reviewed draft Save confirmation is required.");
 const {dir,manifest}=resolveStage(dataDir,job,stageId,checkpoint),workspace=path.join(dir,"workspace");
 assertLive(root,manifest);
 if(manifest.committed)return publicStage(dir,manifest);
 if(!manifest.artifacts.html||!manifest.artifacts.pdf)fail(409,"Render and inspect both reviewed HTML and PDF before Save.");
 publicStage(dir,manifest);assertStageDependencies(workspace,manifest);
 const originals=manifest.sourcePaths.map(n=>liveRead(root,n,true));
 const backup=path.join(dir,"rollback");fs.mkdirSync(backup,{mode:0o700});
 const next=manifest.sourcePaths.map(n=>fs.readFileSync(regular(workspace,n,32*1024*1024)));
 const modes=manifest.sourcePaths.map(n=>fs.statSync(path.join(root,n)).mode&0o777);
 const done:number[]=[];let rollbackJob:(()=>void)|undefined;
 // Prepared private journal contains all previous bytes before touching any source.
 manifest.sourcePaths.forEach((n,i)=>putStage(backup,n,originals[i]));
 assertLive(root,manifest);manifest.commitStarted=true;writeManifest(dir,manifest);
 try{
   manifest.sourcePaths.forEach((n,i)=>{
     const target=checked(()=>workspaceEntry(root,n,true).target) as string;
     if(sha(liveRead(root,n,true))!==manifest.baseline[n])fail(409,"Workspace changed during Save.");
     atomicWrite(target,next[i],modes[i]);done.push(i);afterCommit?.(i);
   });
   manifest.sourcePaths.forEach((n,i)=>{if(sha(liveRead(root,n,true))!==sha(next[i]))fail(409,"Unable to verify saved source.");});
   if(commitJob)rollbackJob=commitJob(next[0].toString("utf8"));
   manifest.committed=true;manifest.commitStarted=false;writeManifest(dir,manifest);
 }catch(e){
  // Restore only our own committed files, never overwrite a concurrent external edit.
  let failed=false;if(rollbackJob)try{rollbackJob()}catch{failed=true;}for(const i of done.reverse()){
   const n=manifest.sourcePaths[i];try{if(sha(liveRead(root,n,true))!==sha(next[i])){failed=true;continue;}atomicWrite(path.join(root,n),originals[i],modes[i]);}catch{failed=true;}
  }
  if(!failed){manifest.commitStarted=false;manifest.committed=false;writeManifest(dir,manifest);}
  fail(409,failed?"Save interrupted by a concurrent change; private rollback retained for recovery.":"Save failed and previous workspace source was restored. Generate a new draft.");
 }
 return publicStage(dir,manifest);
}
