import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fromSections, kinds, outline, validateStructure, type Item, type Candidate, type Evidence } from "./reviewDraft";

const MAX_BYTES = 16 * 1024 * 1024;
const fields: Record<string, string[]> = {
  title:["value"], subtitle:["value"], authors:["name","role","organization"],
  executive_summary:["value"], disclaimer:["value"],
  revisions:["revision","date","description","author"], date:["value"],
};
const groups=Object.keys(fields);
type RowValues = Record<string,string|null>;
type Decision = {values:RowValues;state:"Confirmed"|"Rejected"|"Edited"|"Pending";edited:boolean};
export type ReviewSnapshot = {
  items:Item[]; decisions:{rows:Record<string,Decision>;extra:Record<string,number[]>};
  claimed:number[]; metadata:Record<string,RowValues[]>; excluded?:string[];
};
type ReviewJob = {id:string;userId:string;projectId?:string;status?:unknown;metadata?:unknown;localExtractionPath?:unknown;reviewUploadId?:unknown;reviewExtractionSha256?:unknown};
type StoredReview = {version:1;jobId:string;ownerId:string;projectId:string;reviewUploadId:string;extractionSha256:string;checkpointId:string;snapshotSha256:string;snapshot:ReviewSnapshot};
export class ReviewCheckpointError extends Error {
  constructor(public status:number, message:string) {super(message);}
}
const fail=(status:number,message:string):never=>{throw new ReviewCheckpointError(status,message)};
const sha=(value:Buffer|string)=>createHash("sha256").update(value).digest("hex");
const record=(value:unknown):value is Record<string, any>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const text=(value:unknown):value is string=>typeof value==="string";
const safeInt=(value:unknown,min=0):value is number=>Number.isSafeInteger(value)&&Number(value)>=min;
const validUpload=(value:unknown):value is string=>text(value)&&/^[a-f0-9]{48}$/.test(value);
const hash=(value:unknown):value is string=>text(value)&&/^[a-f0-9]{64}$/.test(value);

function extraction(dataDir:string, relative:unknown) {
  if(!text(relative)||path.isAbsolute(relative)) fail(409,"The reviewed extraction is unavailable.");
  try {
    const root=fs.realpathSync(path.join(dataDir,"extractions"));
    const candidate=path.resolve(dataDir,relative as string);
    const real=fs.realpathSync(candidate);
    if(!real.startsWith(root+path.sep)||!fs.lstatSync(candidate).isFile()) fail(409,"The reviewed extraction is unavailable.");
    const data=fs.readFileSync(real);
    return {data,digest:sha(data)};
  } catch(e) {
    if(e instanceof ReviewCheckpointError) throw e;
    return fail(409,"The reviewed extraction is unavailable.");
  }
}

export function bindUploadedReview(dataDir:string, localExtractionPath:string) {
  return {reviewUploadId:randomBytes(24).toString("hex"),reviewExtractionSha256:extraction(dataDir,localExtractionPath).digest};
}

function currentBinding(dataDir:string,job:ReviewJob,requested?:unknown) {
  if(!validUpload(job.reviewUploadId)||!hash(job.reviewExtractionSha256)) fail(404,"No reviewed upload is available.");
  if(requested!==undefined&&(!validUpload(requested)||requested!==job.reviewUploadId)) fail(409,"This review belongs to a different upload. Review the current DOCX.");
  const found=extraction(dataDir,job.localExtractionPath);
  if(found.digest!==job.reviewExtractionSha256) fail(409,"The extraction has changed. Review the current DOCX.");
  let sections:unknown;
  try {sections=JSON.parse(found.data.toString("utf8")).sections;} catch {fail(409,"The reviewed extraction is unavailable.");}
  if(!Array.isArray(sections)) fail(409,"The reviewed extraction is unavailable.");
  return {uploadId:job.reviewUploadId as string,sha256:found.digest,sections:sections as Parameters<typeof fromSections>[0],source:fromSections(sections as Parameters<typeof fromSections>[0])};
}

function validateValues(value:unknown,group:string):value is RowValues {
  return record(value)&&Object.keys(value).every(k=>fields[group].includes(k)&&(value[k]===null||text(value[k])));
}
const nonEmpty=(values:RowValues)=>Object.values(values).some(v=>typeof v==="string"&&v.trim().length>0);
const decisionGroup=(key:string)=>groups.find(group=>key.startsWith(group+":")||new RegExp("^"+group+"manual[1-9][0-9]*$").test(key));
const compareValues=(a:RowValues,b:RowValues)=>isDeepStrictEqual(a,b);

export function validateReviewSnapshot(value:unknown,source:Item[],dirty=false):ReviewSnapshot {
  if(!record(value)||!Array.isArray(value.items)||(!dirty&&!value.items.length)||value.items.length>20000
    ||!Array.isArray(value.claimed)||value.claimed.length>20000
    ||!record(value.decisions)||!record(value.decisions.rows)||!record(value.decisions.extra)||!record(value.metadata)) {
    return fail(400,"Invalid reviewed snapshot shape.");
  }
  if(Buffer.byteLength(JSON.stringify(value))>MAX_BYTES) fail(413,"Reviewed snapshot exceeds 16 MiB.");
  if(!Object.keys(value).every(k=>["items","decisions","claimed","metadata","excluded"].includes(k))||
     !Object.keys(value.decisions).every(k=>["rows","extra"].includes(k))) fail(400,"Invalid reviewed snapshot fields.");
  const sourceById=new Map(source.map(item=>[item.id,item]));
  const positions=new Set(source.flatMap(item=>item.original?.position?.source_order?[item.original.position.source_order]:[]));
  for(const item of value.items) {
    if(!record(item)||!text(item.id)||item.id.length>80||!text(item.kind)||!Object.prototype.hasOwnProperty.call(kinds,item.kind)
      ||!safeInt(item.level)||!text(item.text)||!Object.keys(item).every(k=>["id","kind","level","text","original","rows","rowOrigins","depth","sourceSection","group"].includes(k))) fail(400,"Invalid reviewed block.");
    const original=sourceById.get(item.id);
    if(original) {
      if(!isDeepStrictEqual(item.original,original.original?JSON.parse(JSON.stringify(original.original)):undefined)||item.sourceSection!==original.sourceSection) fail(400,"Original block evidence does not match the current upload.");
    } else if(!/^new[1-9][0-9]*$/.test(item.id)||item.original!==undefined||item.sourceSection!==undefined) fail(400,"Invalid added block evidence.");
    if(item.depth!==undefined&&(!safeInt(item.depth)||item.depth>100)) fail(400,"Invalid list depth.");
    if(item.group!==undefined&&typeof item.group!=="boolean") fail(400,"Invalid metadata scope.");
    if(item.rows!==undefined&&(!Array.isArray(item.rows)||item.rows.length>20000||!item.rows.every((row:unknown)=>Array.isArray(row)&&row.length<=1000&&row.every(text)))) fail(400,"Invalid table rows.");
    if(item.rowOrigins!==undefined&&(!Array.isArray(item.rowOrigins)||!Array.isArray(item.rows)||item.rowOrigins.length!==item.rows.length||
      !item.rowOrigins.every((v:unknown)=>v===null||(safeInt(v)&&!!original?.rows&&v<original.rows.length)))) fail(400,"Invalid table row origins.");
  }
  if(value.claimed.some((v:unknown)=>!safeInt(v,1)||!positions.has(v))||new Set(value.claimed).size!==value.claimed.length) fail(400,"Invalid metadata evidence positions.");
  const items=value.items as Item[];
  const reviewedIds=new Set(items.map(item=>item.id));
  if(reviewedIds.size!==items.length)fail(400,"Duplicate reviewed block IDs.");
  const excluded=value.excluded===undefined?[]:value.excluded;
  if(!Array.isArray(excluded)||excluded.length>source.length||!excluded.every(id=>text(id)&&sourceById.has(id))||
    new Set(excluded).size!==excluded.length||excluded.some(id=>reviewedIds.has(id)))
    fail(400,"Invalid excluded source block IDs.");
  const excludedIds=new Set(excluded);
  if(source.some(item=>!reviewedIds.has(item.id)&&!excludedIds.has(item.id)))
    fail(400,"Reviewed source blocks must be retained or explicitly excluded.");
  // The raw source remains intact. Exclusion is an explicit omission in this
  // checkpoint, rather than deletion of extraction evidence or workspace data.
  if(!dirty&&excludedIds.size&&(!items.some(item=>item.kind==="heading")||
    !outline(items).some(entry=>!entry.scope&&["paragraph","list-item","numbered-item","code","table","image"].includes(entry.item.kind))))
    fail(400,"Keep at least one body section and body block.");
  if(!dirty&&validateStructure(items).length) fail(400,"The reviewed document structure is invalid.");
  const decisions=value.decisions.rows as Record<string,Decision>;
  const extras=value.decisions.extra;
  for(const [group,ids] of Object.entries(extras)) {
    if(!["authors","revisions"].includes(group)||!Array.isArray(ids)||ids.length>1000||
       !ids.every(v=>safeInt(v,1))||new Set(ids).size!==ids.length) fail(400,"Invalid manual metadata rows.");
  }
  if(Object.keys(decisions).length>20000) fail(400,"Too many metadata decisions.");
  const confirmed=new Map<string,{key:string;values:RowValues}[]>(groups.map(g=>[g,[]]));
  for(const [id,row] of Object.entries(decisions)) {
    const group=decisionGroup(id);
    if(!group||!record(row)||!Object.keys(row).every(k=>["values","state","edited"].includes(k))
      ||!["Confirmed","Rejected","Edited","Pending"].includes(row.state)||typeof row.edited!=="boolean"||!validateValues(row.values,group)) fail(400,"Invalid metadata decision.");
    if(row.state==="Confirmed") {
      if(!dirty&&!nonEmpty(row.values)) fail(400,"A confirmed metadata row is empty.");
      confirmed.get(group)!.push({key:id,values:row.values});
    }
  }
  if(Object.keys(value.metadata).length!==groups.length||!groups.every(g=>Object.prototype.hasOwnProperty.call(value.metadata,g))) fail(400,"Invalid reviewed metadata groups.");
  for(const group of groups) {
    const rows=value.metadata[group];
    if(!Array.isArray(rows)||rows.length>1000||(!["authors","revisions"].includes(group)&&rows.length>1)) fail(400,"Invalid confirmed metadata rows.");
    const candidates=confirmed.get(group)!;
    for(const row of rows) {
      if(!validateValues(row,group)||(!dirty&&!nonEmpty(row))) fail(400,"Invalid confirmed metadata values.");
      const index=candidates.findIndex(candidate=>compareValues(row,candidate.values));
      if(!dirty&&index<0) fail(400,"Reviewed metadata does not match confirmed decisions.");
      if(index>=0)candidates.splice(index,1);
    }
    for(const id of extras[group]||[]) {
      const decision=decisions[group+"manual"+id];
      if(!dirty&&decision&&nonEmpty(decision.values)&&!["Confirmed","Rejected"].includes(decision.state)) fail(400,"Review all manual metadata values.");
      if(!dirty&&decision?.state==="Confirmed"&&candidates.some(c=>c.key===group+"manual"+id)) fail(400,"A confirmed manual value is absent from the snapshot.");
    }
  }
  return value as ReviewSnapshot;
}

// Files are private and per owner/job (never caller-selected paths). Atomic
// rename makes partial writes inaccessible. This checkpoint is NOT permission
// to generate, apply, save or push workspace source.
function checkpointPath(dataDir:string,job:ReviewJob,create=false) {
  const root=path.join(dataDir,"review-checkpoints");
  if(create) {
    try {fs.mkdirSync(root,{mode:0o700});} catch(e:any) {if(e?.code!=="EEXIST") throw e;}
  }
  const st=fs.lstatSync(root,{throwIfNoEntry:false});
  if(!st) return undefined;
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)!==0) fail(409,"Review checkpoint storage is unavailable.");
  const key=sha(JSON.stringify([job.userId,job.id]));
  return path.join(root,key+".json");
}
const publicReview=(stored:StoredReview)=>({jobId:stored.jobId,reviewUploadId:stored.reviewUploadId,checkpointId:stored.checkpointId,snapshot:stored.snapshot});
function readStored(dataDir:string,job:ReviewJob,binding:ReturnType<typeof currentBinding>,allowPrevious=false):StoredReview|undefined {
  const target=checkpointPath(dataDir,job);
  if(!target) return;
  const st=fs.lstatSync(target,{throwIfNoEntry:false});
  if(!st) return;
  if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.size>MAX_BYTES+8192) fail(409,"Review checkpoint storage is invalid.");
  let stored:StoredReview;
  try {stored=JSON.parse(fs.readFileSync(target,"utf8"));} catch {return fail(409,"Review checkpoint storage is invalid.");}
  if(!record(stored)||stored.version!==1||stored.jobId!==job.id||stored.ownerId!==job.userId||stored.projectId!==job.projectId||
    !validUpload(stored.reviewUploadId)||!hash(stored.extractionSha256)||!hash(stored.checkpointId)||
    !hash(stored.snapshotSha256)||sha(JSON.stringify(stored.snapshot))!==stored.snapshotSha256) fail(409,"The review checkpoint is stale or invalid.");
  if(stored.reviewUploadId!==binding.uploadId&&allowPrevious)return;
  if(stored.reviewUploadId!==binding.uploadId||stored.extractionSha256!==binding.sha256)fail(409,"The review checkpoint is stale or invalid.");
  try {validateReviewSnapshot(stored.snapshot,binding.source);} catch {fail(409,"The review checkpoint is invalid.");}
  return stored;
}


type DraftCandidates=Record<string,{rows:Candidate[]}>;
type StoredDraft={version:1;jobId:string;ownerId:string;projectId:string;reviewUploadId:string;extractionSha256:string;draftRevision:string;baseCheckpointId:string|null;snapshotSha256:string;snapshot:ReviewSnapshot;candidates:DraftCandidates};
const candidateGroups=(value:unknown,source:Item[]):DraftCandidates=>{
  if(!record(value)||Object.keys(value).length!==groups.length||!groups.every(g=>record(value[g])&&Array.isArray(value[g].rows)))fail(400,"Invalid draft candidate groups.");
  const normalize=(v:string)=>v.replace(/(^|\n)\s*(?:[-*"]|\d+[.)])\s+/g,"$1").replace(/\s+/g," ").trim();
  const originalText=(item:Item)=>[item.original?.text??"",...(item.original?.rows??[]).flat()].map(normalize);
  const evidenceMatches=(e:unknown)=>{
    if(!record(e)||!text(e.kind)||!text(e.text)||e.kind.length>80||e.text.length>65536||
       !Object.keys(e).every(k=>["source_order","kind","text","style","line","row","sourceRow","column","draft","original","itemId"].includes(k))||
       ["style","draft","original","itemId"].some(k=>e[k]!==undefined&&!text(e[k]))||
       ["source_order","line","row","column"].some(k=>e[k]!==undefined&&!safeInt(e[k],1))||
       (e.sourceRow!==undefined&&e.sourceRow!==null&&!safeInt(e.sourceRow)))return false;
    // The independent DOCX metadata parser and extraction share source-order
    // coordinates. Only raw evidence originating in this bound source may
    // be persisted as source candidates. Decisions remain user-editable.
    const targets=e.source_order===undefined?source:source.filter(item=>item.original?.position?.source_order===e.source_order);
    const observed=normalize(e.text);
    return targets.length>0&&(!observed||targets.some(item=>originalText(item).some(t=>t===observed||t.includes(observed))));
  };
  for(const group of groups){
    const data=(value as Record<string,any>)[group],rows=data.rows;
    if(!Object.keys(data).every(k=>["rows","status"].includes(k))||
       (data.status!==undefined&&!["candidate","uncertain","unknown"].includes(data.status))||
       rows.length>2000||!rows.every((row:unknown)=>record(row)&&Object.keys(row).every(k=>["fields","evidence","status","reason"].includes(k))&&
       validateValues(row.fields,group)&&["candidate","uncertain"].includes(row.status)&&
       (row.reason===undefined||(text(row.reason)&&row.reason.length<=65536))&&Array.isArray(row.evidence)&&row.evidence.length<=2000&&
       row.evidence.every(evidenceMatches)))fail(400,"Invalid draft candidate evidence.");
  }
  return value as DraftCandidates;
};
function draftPath(dataDir:string,job:ReviewJob,create=false){
  const root=path.join(dataDir,"review-drafts");
  if(create)try{fs.mkdirSync(root,{mode:0o700});}catch(e:any){if(e?.code!=="EEXIST")throw e;}
  const st=fs.lstatSync(root,{throwIfNoEntry:false});if(!st)return;
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)!==0)fail(409,"Review draft storage is unavailable.");
  return path.join(root,sha(JSON.stringify([job.userId,job.id]))+".json");
}
function readDraft(dataDir:string,job:ReviewJob,binding:ReturnType<typeof currentBinding>,base:StoredReview|undefined):StoredDraft|undefined{
  const target=draftPath(dataDir,job);if(!target)return;
  const st=fs.lstatSync(target,{throwIfNoEntry:false});if(!st)return;
  if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.size>MAX_BYTES*2+8192)fail(409,"Review draft storage is invalid.");
  let stored:StoredDraft;
  try{stored=JSON.parse(fs.readFileSync(target,"utf8"));}catch{return fail(409,"Review draft storage is invalid.");}
  if(!record(stored)||stored.version!==1||stored.jobId!==job.id||stored.ownerId!==job.userId||stored.projectId!==job.projectId||
     !validUpload(stored.reviewUploadId)||!hash(stored.extractionSha256)||!hash(stored.draftRevision)||!hash(stored.snapshotSha256)||
     (stored.baseCheckpointId!==null&&!hash(stored.baseCheckpointId))||sha(JSON.stringify([stored.snapshot,stored.candidates]))!==stored.snapshotSha256)
     fail(409,"Review draft is stale or invalid.");
  // Explicit new upload or successful refreeze retires the old dirty sidecar.
  // A failed interrupted freeze leaves dirty active, blocking stale generation.
  if(stored.reviewUploadId!==binding.uploadId||stored.baseCheckpointId!==(base?.checkpointId??null))return;
  if(stored.extractionSha256!==binding.sha256)fail(409,"Review draft source changed.");
  try{validateReviewSnapshot(stored.snapshot,binding.source,true);candidateGroups(stored.candidates,binding.source);}catch{fail(409,"Review draft is invalid.");}
  return stored;
}
function atomicDraft(target:string,stored:StoredDraft){
  const old=fs.lstatSync(target,{throwIfNoEntry:false});
  if(old&&(!old.isFile()||old.isSymbolicLink()||(old.mode&0o077)!==0))fail(409,"Review draft storage is invalid.");
  const tmp=target+"."+randomBytes(12).toString("hex")+".tmp";
  try{fs.writeFileSync(tmp,JSON.stringify(stored),{flag:"wx",mode:0o600});fs.renameSync(tmp,target);}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
export function saveReviewDraft(dataDir:string,job:ReviewJob,request:unknown){
  if(!record(request))return fail(400,"Invalid review draft revision/source.");
  if(!hash(request.expectedExtractionHash)||!validUpload(request.reviewUploadId)||
     (request.expectedRevision!==null&&!hash(request.expectedRevision))||
     (request.expectedCheckpointId!==null&&!hash(request.expectedCheckpointId)))fail(400,"Invalid review draft revision/source.");
  const binding=currentBinding(dataDir,job,request.reviewUploadId);
  if(binding.sha256!==request.expectedExtractionHash)fail(409,"Review draft extraction changed.");
  const base=readStored(dataDir,job,binding,true);
  const prior=readDraft(dataDir,job,binding,base);
  if((prior?.draftRevision??null)!==request.expectedRevision||(base?.checkpointId??null)!==request.expectedCheckpointId)
    fail(409,"A newer review draft or checkpoint exists. Reopen Step 1.");
  const snapshot=validateReviewSnapshot(request.snapshot,binding.source,true);
  const candidates=request.metadataCandidates===undefined?(prior?.candidates??restoreCandidateGroups(base?.snapshot??snapshot)):
    candidateGroups(request.metadataCandidates?.groups,binding.source);
  candidateGroups(candidates,binding.source);
  const payload=JSON.stringify([snapshot,candidates]);
  if(Buffer.byteLength(payload)>MAX_BYTES*2)fail(413,"Review draft exceeds the size limit.");
  const digest=sha(payload);
  if(prior?.snapshotSha256===digest)return {draftRevision:prior.draftRevision,checkpointId:prior.baseCheckpointId,extractionHash:binding.sha256,reviewUploadId:binding.uploadId};
  const draft:StoredDraft={version:1,jobId:job.id,ownerId:job.userId,projectId:job.projectId!,reviewUploadId:binding.uploadId,
    extractionSha256:binding.sha256,baseCheckpointId:base?.checkpointId??null,draftRevision:sha(digest+randomBytes(24).toString("hex")),snapshotSha256:digest,snapshot,candidates};
  atomicDraft(draftPath(dataDir,job,true)!,draft);
  return {draftRevision:draft.draftRevision,checkpointId:draft.baseCheckpointId,extractionHash:binding.sha256,reviewUploadId:binding.uploadId};
}

export function saveReviewCheckpoint(dataDir:string,job:ReviewJob,reviewUploadId:unknown,snapshot:unknown,expectedDraftRevision?:unknown,expectedCheckpointId?:unknown) {
  if(!validUpload(reviewUploadId)) fail(400,"A current reviewUploadId is required.");
  const binding=currentBinding(dataDir,job,reviewUploadId);
  const checked=validateReviewSnapshot(snapshot,binding.source);
  const base=readStored(dataDir,job,binding,true);
  const draft=readDraft(dataDir,job,binding,base);
  if((draft?.draftRevision??null)!==(expectedDraftRevision??null)||
    (expectedCheckpointId!==undefined&&(base?.checkpointId??null)!==expectedCheckpointId))
    fail(409,"A newer review draft or checkpoint exists. Reopen Step 1.");
  if(draft&&!isDeepStrictEqual([draft.snapshot.items,draft.snapshot.decisions,draft.snapshot.claimed,draft.snapshot.excluded??[]],
    [checked.items,checked.decisions,checked.claimed,checked.excluded??[]]))fail(409,"Save the latest review draft before freezing.");
  const target=checkpointPath(dataDir,job,true)!;
  const existing=fs.lstatSync(target,{throwIfNoEntry:false});
  if(existing&&(!existing.isFile()||existing.isSymbolicLink()||(existing.mode&0o077)!==0)) fail(409,"Review checkpoint storage is invalid.");
  const snapshotSha256=sha(JSON.stringify(checked));
  const stored:StoredReview={version:1,jobId:job.id,ownerId:job.userId,projectId:job.projectId!,
    reviewUploadId:binding.uploadId,extractionSha256:binding.sha256,
    checkpointId:sha(snapshotSha256+randomBytes(24).toString("hex")),snapshotSha256,snapshot:checked};
  const tmp=target+"."+randomBytes(12).toString("hex")+".tmp";
  try {
    fs.writeFileSync(tmp,JSON.stringify(stored),{flag:"wx",mode:0o600});
    fs.renameSync(tmp,target);
  } finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
  return publicReview(stored);
}
export function getReviewCheckpoint(dataDir:string,job:ReviewJob) {
  const binding=currentBinding(dataDir,job);
  const stored=readStored(dataDir,job,binding);
  if(readDraft(dataDir,job,binding,stored))fail(409,"The review has un-frozen edits. Freeze the current draft again.");
  if(!stored) fail(404,"No frozen review checkpoint exists.");
  return publicReview(stored!);
}
// The original DOCX is not kept. The frozen decision IDs contain the precise
// source evidence used by the UI at review time; restore only what is recorded.
// Draft-role candidates are rebuilt from retained items by the editor.
function restoreCandidateGroups(snapshot:ReviewSnapshot) {
  const result:Record<string,{rows:Candidate[]}>=Object.fromEntries(groups.map(group=>[group,{rows:[]}]));
  const evidence=(value:unknown):Evidence[]|undefined=>{
    if(!Array.isArray(value)||!value.length||!value.every(e=>record(e)&&text(e.kind)&&text(e.text)))return;
    return value as Evidence[];
  };
  const add=(group:string,row:Candidate)=>{
    const identity=JSON.stringify(row.evidence)+"|"+row.status+"|"+(row.reason||"");
    if(!result[group].rows.some(r=>JSON.stringify(r.evidence)+"|"+r.status+"|"+(r.reason||"")===identity))
      result[group].rows.push(row);
  };
  // Source row identity includes evidence and, only when uncertain, reason.
  // Values come from the recorded decision, never guessed from prose.
  for(const [id,decision] of Object.entries(snapshot.decisions.rows)) {
    const group=decisionGroup(id);
    if(!group||!id.startsWith(group+":source"))continue;
    const raw=id.slice((group+":source").length);
    let decoded:unknown,reason:string|undefined;
    try {decoded=JSON.parse(raw);} catch {
      for(let offset=raw.lastIndexOf("|uncertain|");offset>=0;offset=raw.lastIndexOf("|uncertain|",offset-1)){
        try {decoded=JSON.parse(raw.slice(0,offset));reason=raw.slice(offset+11);break;}catch{}
        if(offset===0)break;
      }
    }
    const observed=evidence(decoded);
    if(observed) add(group,{fields:{...decision.values},evidence:observed,status:reason===undefined?"candidate":"uncertain",...(reason!==undefined?{reason}:{})});
  }
  // A derived role may have absorbed duplicate source rows. Its identity records
  // their original evidence appended after the draft evidence. Recover that
  // exact suffix with the original candidate fields encoded in the identity.
  for(const id of Object.keys(snapshot.decisions.rows)) {
    const group=decisionGroup(id);
    if(!group||!id.startsWith(group+":draft"))continue;
    let draft:unknown;
    try {draft=JSON.parse(id.slice((group+":draft").length));}catch{continue;}
    if(!record(draft)||!validateValues(draft.fields,group))continue;
    const observed=evidence(draft.evidence);
    if(!observed||!observed[0].draft)continue;
    const supplemental=observed.filter(e=>!e.draft);
    if(!supplemental.length)continue;
    // If already explicitly recorded, don't recreate a competing source row.
    if(result[group].rows.some(row=>row.evidence.some(e=>supplemental.some(s=>isDeepStrictEqual(e,s)))))continue;
    add(group,{fields:{...draft.fields},evidence:supplemental,status:"candidate"});
  }
  // Source ordering is document ordering, not the order confirmation buttons
  // were clicked. Keep ties stable (different cells may share one block).
  const order=(row:Candidate)=>row.evidence.find(e=>typeof e.source_order==="number")?.source_order??Number.MAX_SAFE_INTEGER;
  for(const group of groups) result[group].rows.sort((a,b)=>order(a)-order(b));
  return result;
}

export function getReviewEditContext(dataDir:string,job:ReviewJob) {
  const binding=currentBinding(dataDir,job);
  const stored=readStored(dataDir,job,binding);
  if(!stored)fail(404,"No frozen review checkpoint exists.");
  return {...publicReview(stored!),sections:binding.sections,metadataCandidates:{groups:restoreCandidateGroups(stored!.snapshot)}};
}
// Older completed jobs can recover their saved extraction only when the
// persisted extraction actually matches the saved job's section evidence.
export function getAutomaticReviewEditContext(dataDir:string,job:ReviewJob) {
  let binding:ReturnType<typeof currentBinding>|undefined;
  try{binding=currentBinding(dataDir,job);}catch(error){
    if(!(error instanceof ReviewCheckpointError)||error.status!==404)throw error;
  }
  if(binding){
    const base=readStored(dataDir,job,binding,true);
    const draft=readDraft(dataDir,job,binding,base);
    if(draft)return {jobId:job.id,reviewUploadId:binding.uploadId,checkpointId:draft.baseCheckpointId,dirtyDraft:true as const,
      draftRevision:draft.draftRevision,extractionHash:binding.sha256,snapshot:draft.snapshot,sections:binding.sections,
      metadataCandidates:{groups:draft.candidates}};
    if(base)return {...publicReview(base),extractionHash:binding.sha256,sections:binding.sections,metadataCandidates:{groups:restoreCandidateGroups(base.snapshot)}};
    // For a hash-bound legacy job, recover source candidates conservatively
    // while the draft has not yet been saved. New uploaded drafts behave the same.
    try{
      const source=prepareSavedReview(dataDir,job,binding.sha256,true,true);
      return {...source.context,reviewUploadId:binding.uploadId,checkpointId:null,extractionHash:binding.sha256};
    }catch(error){if(!(error instanceof ReviewCheckpointError))throw error;}

    // An authenticated explicit upload is already hash-bound, so its raw
    // extraction may reopen without another upload or invented review approval.
    return {jobId:job.id,reviewUploadId:binding.uploadId,checkpointId:null,extractionHash:binding.sha256,
      snapshot:{items:binding.source,decisions:{rows:{},extra:{}},claimed:[],metadata:Object.fromEntries(groups.map(g=>[g,[]]))},
      sections:binding.sections,metadataCandidates:{groups:Object.fromEntries(groups.map(g=>[g,{rows:[]}]))}};
  }
  const recovered=prepareSavedReview(dataDir,job,undefined,true);
  return {...recovered.context,reviewUploadId:null,legacyRecovery:true as const,extractionHash:recovered.extractionHash};
}
export function recoverSavedReview(dataDir:string,job:ReviewJob,expectedExtractionHash?:unknown) {
  const recovered=prepareSavedReview(dataDir,job,expectedExtractionHash,false);
  return {...recovered,binding:recovered.binding!};
}
function prepareSavedReview(dataDir:string,job:ReviewJob,expectedExtractionHash:unknown,readOnly:boolean,allowUploaded=false) {
  if(expectedExtractionHash!==undefined&&!hash(expectedExtractionHash))fail(400,"Invalid expected extraction hash.");
  if((job.status!=="completed"&&!allowUploaded)||!text(job.localExtractionPath))fail(404,"No completed saved extraction is available for review.");
  const found=extraction(dataDir,job.localExtractionPath);
  if(expectedExtractionHash!==undefined&&found.digest!==expectedExtractionHash)
    fail(409,"The saved extraction has changed. Reopen Step 1 before freezing.");
  if(found.data.length>MAX_BYTES)fail(413,"Saved extraction exceeds the review size limit.");
  let sections:unknown;
  try {sections=JSON.parse(found.data.toString("utf8")).sections;}catch{fail(409,"Saved extraction is invalid.");}
  if(!Array.isArray(sections)||!sections.length||!record(job.metadata)||!Array.isArray(job.metadata.sections)||
    !isDeepStrictEqual(sections,job.metadata.sections))fail(409,"Saved job and extraction sections do not match. Re-upload the original DOCX to review it safely.");
  if(!(sections as unknown[]).every(s=>record(s)&&text(s.heading)&&Array.isArray(s.blocks)&&
    s.blocks.every((b:unknown)=>record(b)&&text(b.type)&&Object.prototype.hasOwnProperty.call(kinds,b.type))))
    fail(409,"Saved extraction structure is unavailable for review.");
  const source=fromSections(sections as Parameters<typeof fromSections>[0]);
  if(!source.length||source.length>20000||validateStructure(source).length)
    fail(409,"Saved extraction cannot be restored as a valid review.");
  let binding:{reviewUploadId:string;reviewExtractionSha256:string}|undefined;
  if(job.reviewUploadId!==undefined||job.reviewExtractionSha256!==undefined){
    const current=currentBinding(dataDir,job);
    binding={reviewUploadId:current.uploadId,reviewExtractionSha256:current.sha256};
    if(readStored(dataDir,job,current,allowUploaded))fail(409,"A frozen review exists. Open it with Edit Reviewed Content.");
  }else{
    // A pre-existing sidecar is inconsistent with an unbound older job. Do
    // not create a new token over it or silently discard that review.
    const target=checkpointPath(dataDir,job);
    if(target&&fs.lstatSync(target,{throwIfNoEntry:false}))fail(409,"A prior reviewed checkpoint is inconsistent with this saved extraction.");
    if(!readOnly)binding={reviewUploadId:randomBytes(24).toString("hex"),reviewExtractionSha256:found.digest};
  }
  const metadata:Record<string,RowValues[]>=Object.fromEntries(groups.map(group=>[group,[]]));
  const candidates:Record<string,{rows:Candidate[]}>=Object.fromEntries(groups.map(group=>[group,{rows:[]}]));
  const proof=(item:Item):Evidence=>({kind:item.kind,text:item.text, ...(item.original?.position?.source_order?{source_order:item.original.position.source_order}:{})});
  const candidate=(group:string,values:RowValues,items:Item[])=>{
    // Preserve exact observed text; no unverified guesses or automatic confirmations.
    candidates[group].rows.push({fields:values,evidence:items.map(proof),status:"uncertain",reason:"Recovered from saved extraction; confirm against the original content."});
  };
  let scope:{group:string;label:Item}|undefined;
  for(const item of source){
    const label=item.text.trim();
    const named=/^(title|subtitle|date)\s*:\s*(.+)$/i.exec(label);
    if(named&&item.kind!=="code"&&item.kind!=="image"&&item.kind!=="table"){
      const group=named[1].toLowerCase();
      candidate(group,{value:named[2]},[item]);
      scope=undefined;continue;
    }
    const group=/^authors?\s*:?$/i.test(label)?"authors":/^revision(?: history|s)?\s*:?$/i.test(label)?"revisions":undefined;
    if(group&&item.kind!=="code"&&item.kind!=="image"&&item.kind!=="table"){
      scope={group,label:item};continue;
    }
    if(!scope||!["list-item","numbered-item"].includes(item.kind)){scope=undefined;continue;}
    if(scope.group==="authors"){
      const parts=label.split(",").map(p=>p.trim());
      if(parts.length===3&&parts.every(Boolean))candidate("authors",{name:parts[0],role:parts[1],organization:parts[2]},[scope.label,item]);
      else candidate("authors",{name:null,role:null,organization:null},[scope.label,item]);
    }else{
      const match=/^(\d{4}-\d{2}-\d{2})(?:\s*[:\-–—]\s*|\s+)(.+)$/.exec(label);
      if(match)candidate("revisions",{date:match[1],description:match[2]},[scope.label,item]);
      else candidate("revisions",{revision:null,date:null,description:null,author:null},[scope.label,item]);
    }
  }
  return {binding,extractionHash:found.digest,context:{jobId:job.id,reviewUploadId:binding?.reviewUploadId??null,sections,
    snapshot:{items:source,decisions:{rows:{},extra:{}},claimed:[],metadata},
    metadataCandidates:{groups:candidates},
    notice:"Original DOCX is not available. Recovered only saved extraction evidence; review every candidate and classify any missing metadata before Freeze."}};
}
export function deleteReviewCheckpoint(dataDir:string,job:ReviewJob,reviewUploadId:unknown,checkpointId?:unknown) {
  if(!validUpload(reviewUploadId)) fail(400,"A current reviewUploadId is required.");
  if(checkpointId!==undefined&&!hash(checkpointId)) fail(400,"Invalid checkpointId.");
  const binding=currentBinding(dataDir,job,reviewUploadId);
  const target=checkpointPath(dataDir,job);
  if(!target) return {jobId:job.id,reviewUploadId:binding.uploadId,deleted:false};
  // A stale previous-upload sidecar must not be deleted as a current one.
  let stored:StoredReview|undefined;
  try {stored=readStored(dataDir,job,binding);} catch(e) {if(e instanceof ReviewCheckpointError&&e.status===409) throw e;throw e;}
  if(!stored) return {jobId:job.id,reviewUploadId:binding.uploadId,deleted:false};
  if(readDraft(dataDir,job,binding,stored))fail(409,"Dirty review draft must be preserved.");
  if(checkpointId!==undefined&&checkpointId!==stored.checkpointId) fail(409,"A newer checkpoint exists.");
  fs.unlinkSync(target);
  return {jobId:job.id,reviewUploadId:binding.uploadId,deleted:true};
}
