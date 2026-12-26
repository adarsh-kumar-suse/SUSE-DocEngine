import type { Candidate, Evidence } from '../lib/reviewDraft';
import React from 'react';
import axios from 'axios';
import { Check, Plus, Undo2 } from 'lucide-react';

const layout = {
  title: {label:'Title', fields:{value:'Title'}},
  subtitle: {label:'Subtitle', fields:{value:'Subtitle'}},
  authors: {label:'Authors', fields:{name:'Name',role:'Role',organization:'Organization'}},
  executive_summary: {label:'Executive summary', fields:{value:'Executive summary'}},
  disclaimer: {label:'Disclaimer', fields:{value:'Disclaimer'}},
  revisions: {label:'Revisions', fields:{revision:'Revision',date:'Revision date',description:'Description',author:'Revision author'}},
  date: {label:'Date', fields:{value:'Date'}},
};
export type Group = keyof typeof layout;
const keys = Object.keys(layout) as Group[];
export type MetadataCandidateGroups = Record<Group,{rows:Candidate[]}>;
type Groups=MetadataCandidateGroups;
// This project uses React without JSX.IntrinsicAttributes declarations.
type Keyed<Props> = Props & {key?:string | number};
type Decision = 'Confirmed'|'Rejected'|'Edited'|'Pending';

type RowDraft = {values:Candidate['fields']; state:Decision; edited:boolean};
export type Decisions = {rows:Record<string,RowDraft>; extra:Record<string,number[]>};
type Review = {draft:Decisions; change:(draft:Decisions)=>void};
export type MetadataReviewStatus = {ready:boolean; pending:number; metadata:Record<string,Record<string,string|null>[]>; conflicts?:Group[]; detectedTitle?:string; detectedSubtitle?:string; detectedTitleEvidence?:Evidence[]; detectedSubtitleEvidence?:Evidence[]};
const rowIdentity=(group:Group,row?:Candidate)=>group+':'+(row?.evidence[0]?.draft
  ? 'draft'+JSON.stringify(row) : row ? 'source'+JSON.stringify(row.evidence)+(row.status==='uncertain'?'|uncertain|'+(row.reason||''):'') : 'empty');

// Only candidates in the current review are considered. Stale decisions from a
// replaced or edited draft cannot satisfy a new candidate; rejected rows never
// enter the frozen metadata. Empty untouched optional fields do not block it.
export function getMetadataReviewStatus(groups:Groups|undefined,draft:Decisions,failed=false):MetadataReviewStatus {
  const metadata:MetadataReviewStatus['metadata']=Object.fromEntries(keys.map(key=>[key,[]]));
  if(!groups || failed) return {ready:false,pending:0,metadata};
  let pending=0;
  const inspect=(group:Group,id:string,original?:Candidate)=>{
    const decision=draft.rows[id];
    const nonEmpty=Object.values(decision?.values||{}).some(value=>!!value?.trim());
    if(decision?.state==='Confirmed' && nonEmpty) {
      metadata[group].push({...decision.values});
    } else if(decision?.state!=='Rejected' && (original || nonEmpty)) pending++;
  };
  for(const group of keys) {
    const rows=groups[group].rows;
    if(rows.length) rows.forEach(row=>inspect(group,rowIdentity(group,row),row));
    else inspect(group,rowIdentity(group));
    for(const id of draft.extra[group]||[]) inspect(group,group+'manual'+id);
  }
  const conflicts=keys.filter(group=>group!=='authors'&&group!=='revisions'&&metadata[group].length>1);
  return {ready:pending===0&&!conflicts.length,pending,metadata,conflicts};
}
function CandidateRow({group,index,original,manual,remove,id,review}:Keyed<{
  group:Group; index:number; original?:Candidate; manual:boolean; remove?:()=>void;
  id:string; review:Review;
}>) {
  const {label,fields} = layout[group];
  const {draft,change} = review;
  const {values,state,edited} = draft.rows[id] || {values:original?.fields||{},state:'Pending',edited:false};
  const update = (row:RowDraft)=>change({...draft,rows:{...draft.rows,[id]:row}});
  const setState = (next:Decision)=>update({values,state:next,edited});
  const number = index+1;
  const dynamic = group==='authors' || group==='revisions';
  const empty = !Object.values<string|null>(values).some(v=>v?.trim());
  const decided = state==='Confirmed' || state==='Rejected';
  const status = original ? original.status==='candidate'?'Detected':'Uncertain' : manual?'Added':'Not found';
  const first = React.useRef<HTMLFieldSetElement>(null);
  React.useEffect(()=>{
    if (manual) first.current?.querySelector('input')?.focus();
  },[manual]);

  function edit(next:typeof values) {
    update({values:next,state:'Edited',edited:true});
  }

  return <fieldset ref={first} className="candidate-row" data-state={state}>
    <legend className="sr-only">{label} {number}</legend>
    <div className="candidate-inputs">
      {Object.entries(fields).map(([field,name],i)=>{
        const props = {
          value:values[field] ?? '', placeholder:'Enter '+name.toLowerCase(),
          onChange:(event:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>
            edit({...values,[field]:event.target.value}),
        };
        return <label key={field}>
          {dynamic && i===0 && <span className="candidate-index">{number}</span>}{name}
          {group==='executive_summary' || group==='disclaimer' || field==='description' || props.value.includes('\n')
            ? <textarea {...props} rows={field==='description'?1:3}/> : <input {...props}/>}
        </label>;
      })}
    </div>
    <div className="candidate-actions">
      <span role="status" className={'candidate-tag '+(state==='Pending'?original?.status||'':state)}>
        {state==='Pending'?status:state}
      </span>
      {decided ? <button type="button" onClick={()=>setState(edited?'Edited':'Pending')}><Undo2 size={14}/>Undo</button> :
        <>
          <button type="button" className="candidate-confirm" disabled={empty}
            onClick={()=>setState('Confirmed')}><Check size={15}/>Confirm</button>
          <button type="button" disabled={!original && empty} onClick={()=>setState('Rejected')}>Reject</button>
        </>}
      <button type="button" disabled={empty} onClick={()=>edit({})}>Clear</button>
      {manual && <button type="button" onClick={remove}>Remove</button>}
    </div>
    {original?.reason && <p className="candidate-reason">Source · {original.reason}</p>}
    {original && <details>
      <summary>{original.evidence[0].draft?'Draft evidence':'Source evidence · Block '+original.evidence[0].source_order}</summary>
      {original.evidence.map((e,i)=><div className="candidate-proof" key={i}>
        <span>{e.draft && 'Draft · '+e.draft+' · '}{e.source_order && 'Block '+e.source_order+' · '}{e.kind==='table'
          ? 'Table · row '+e.row+' · column '+e.column
          : e.kind+(e.line?' · line '+e.line:'')+(e.style?' · '+e.style:'')}</span>
        {e.sourceRow===null ? <span> · Added row</span> : e.sourceRow && e.sourceRow!==e.row ? <span> · Original row {e.sourceRow}</span> : null}
        <blockquote>{e.text || <em>Empty cell</em>}</blockquote>
        {e.original!==undefined && e.original!==e.text && <blockquote>Original · {e.original}</blockquote>}
      </div>)}
    </details>}
  </fieldset>;
}

function CandidateGroup({group,rows,review}:Keyed<{group:Group;rows:Candidate[];review:Review}>) {
  const extra = review.draft.extra[group] || [];
  const setExtra = (list:number[])=>review.change({...review.draft,extra:{...review.draft.extra,[group]:list}});
  const serial = React.useRef(0);
  const nextManual=()=>{
    const prior=Object.keys(review.draft.rows).filter(id=>id.startsWith(group+'manual'))
      .map(id=>Number(id.slice((group+'manual').length))).filter(Number.isFinite);
    serial.current=Math.max(serial.current,0,...extra,...prior)+1;
    return serial.current;
  };
  const add = React.useRef<HTMLButtonElement>(null);
  const dynamic = group==='authors' || group==='revisions';
  const count = Math.max(1,rows.length);
  const identity = (i:number)=>rowIdentity(group,rows[i]);
  return <div className="candidate-group" data-group={group}>
    {dynamic && <h4>{layout[group].label}</h4>}
    {Array.from({length:count},(_,index)=>
      <CandidateRow key={identity(index)} id={identity(index)} review={review} group={group} index={index} original={rows[index]} manual={false}/>)}
    {extra.map((id,i)=><CandidateRow key={'manual'+id} id={group+'manual'+id} review={review} group={group} index={count+i} manual
      remove={()=>{setExtra(extra.filter(key=>key!==id));add.current?.focus();}}/>)}
    {dynamic && <button type="button" className="candidate-add" ref={add}
      onClick={()=>setExtra([...extra,nextManual()])}><Plus size={15}/>Add {group==='authors'?'author':'revision'}</button>}
  </div>;
}

// The parent keys this subtree by upload. No draft or decision flows back to extraction JSON.
export default function MetadataCandidates({jobId,file,sourceGroups,review,derived,claimed,derivedRoles,excludedIds,excludedOrders,onSnapshot,onSourceGroups}:Keyed<{
  jobId:string;file?:File;sourceGroups?:MetadataCandidateGroups;review:Review;derived:Candidate[];claimed:number[];
  excludedIds?:string[];excludedOrders?:number[];
  derivedRoles?:Partial<Record<Group,Candidate[]>>;
  onSnapshot?:(snapshot:MetadataReviewStatus)=>void;
  onSourceGroups?:(groups:MetadataCandidateGroups)=>void;
}>) {
  const [source,setGroups] = React.useState<Groups>();
  const [failed,setFailed] = React.useState(false);
  React.useEffect(()=>{
    setGroups(undefined);setFailed(false);
    if(sourceGroups) {
      if(!keys.every(key=>Array.isArray(sourceGroups?.[key]?.rows))){setFailed(true);return;}
      setGroups(sourceGroups);return;
    }
    if(!file){setFailed(true);return;}
    const request = new AbortController();
    const form = new FormData();
    form.append('file',file);
    axios.post('/api/pipeline/'+jobId+'/upload-for-review/metadata-candidates',form,{signal:request.signal})
      .then(({data})=>{
        if (request.signal.aborted) return;
        const result = data.metadataCandidates?.groups;
        if (data.jobId!==jobId || !keys.filter(key=>key!=='subtitle').every(key=>Array.isArray(result?.[key]?.rows))) {
          setFailed(true);
          return;
        }
        setGroups({...result,subtitle:{rows:Array.isArray(result?.subtitle?.rows)?result.subtitle.rows:[]}});
      }).catch(()=>{if (!request.signal.aborted) setFailed(true);});
    return ()=>request.abort();
  },[jobId,file,sourceGroups]);
  const sourceCallback=React.useRef(onSourceGroups);sourceCallback.current=onSourceGroups;
  React.useEffect(()=>{if(source)sourceCallback.current?.(source);},[source]);
  const groups = React.useMemo(()=>{
    if (!source) return undefined;
    const replaced=new Set(claimed);
    const result={...source};
    const authors=source.authors.rows.filter((row:Candidate)=>!row.evidence.some(
      (e:Evidence)=>e.source_order && replaced.has(e.source_order)));
    result.authors={rows:[...authors,...derived]};
    for(const key of keys) {
      if(key==='authors' || !derivedRoles?.[key]?.length) continue;
      const explicit=derivedRoles[key]!;
      const positions=new Set(explicit.flatMap(row=>row.evidence.map(e=>e.source_order)).filter(Boolean));
      // Replace matching source rows with the explicitly classified draft, but
      // keep unmatched/conflicting source evidence available for review.
      const retained=source[key].rows.filter(row=>!row.evidence.some(e=>e.source_order && (positions.has(e.source_order)||replaced.has(e.source_order))));
      const duplicates=retained.filter(row=>explicit.some(next=>JSON.stringify(row.fields)===JSON.stringify(next.fields)));
      const supplemented=explicit.map(next=>{
        const evidence=duplicates.filter(row=>JSON.stringify(row.fields)===JSON.stringify(next.fields)).flatMap(row=>row.evidence);
        return evidence.length?{...next,evidence:[...next.evidence,...evidence]}:next;
      });
      result[key]={rows:[...retained.filter(row=>!duplicates.includes(row)).map(row=>({...row,status:'uncertain' as const,reason:'A draft role was selected; compare this separate source evidence.'})),...supplemented]};
    }
    // Excluding a body block is distinct from rejecting its reviewed metadata.
    // Preserve exact old candidates whose evidence belongs to an excluded
    // source block. If a changed scope adds a conflicting candidate, the
    // normal explicit confirm/reject gate requires a fresh decision.
    const omittedIds=new Set(excludedIds||[]),omittedOrders=new Set(excludedOrders||[]);
    for(const [id,decision] of Object.entries(review.draft.rows)) {
      const group=keys.find(key=>id.startsWith(key+':draft'));
      if(!group||!['Confirmed','Rejected'].includes(decision.state))continue;
      if(result[group].rows.some(row=>rowIdentity(group,row)===id))continue;
      try {
        const row=JSON.parse(id.slice((group+':draft').length)) as Candidate;
        if(!Array.isArray(row.evidence)||!row.evidence.some(e=>(e.itemId&&omittedIds.has(e.itemId))||(e.source_order&&omittedOrders.has(e.source_order))))continue;
        result[group]={rows:[...result[group].rows,row]};
      } catch { /* Invalid decision keys cannot create candidates. */ }
    }
    return result;
  },[source,derived,claimed,derivedRoles,excludedIds,excludedOrders,review.draft.rows]);
  const snapshot=React.useMemo(()=>{
    const status=getMetadataReviewStatus(groups,review.draft,failed);
    const exact=(key:'title'|'subtitle')=>{
      const rows=source?.[key].rows||[];
      if(rows.length!==1||rows[0].status!=='candidate'||!rows[0].fields.value?.trim()) return undefined;
      return rows[0];
    };
    const title=exact('title'),subtitle=exact('subtitle');
    return {...status,detectedTitle:title?.fields.value?.trim()||undefined,detectedSubtitle:subtitle?.fields.value?.trim()||undefined,
      detectedTitleEvidence:title?.evidence,detectedSubtitleEvidence:subtitle?.evidence};
  },[groups,review.draft,failed,source]);
  // A ref permits an inline callback without repeatedly firing an effect just
  // because the parent rendered. The signature prevents identical reports.
  const snapshotSignature=JSON.stringify(snapshot);
  const callback=React.useRef(onSnapshot);callback.current=onSnapshot;
  React.useEffect(()=>{callback.current?.(snapshot);},[snapshotSignature]);
  const rows = groups ? keys.flatMap(key=>groups[key].rows) : [];
  return <section className="candidates" aria-labelledby="candidate-heading">
    <div className="candidate-head">
      <h3 id="candidate-heading">Metadata Candidates</h3>
      {groups && <div className="candidate-counts" aria-label="Current findings">
        <span>Detected {rows.filter(r=>r.status==='candidate').length}</span>
        <span>Uncertain {rows.filter(r=>r.status==='uncertain').length}</span>
        <span>Not found {keys.filter(k=>!groups[k].rows.length).length}</span>
      </div>}
    </div>
    {failed ? <p role="alert">Metadata preview unavailable. You can still review the extracted content below.</p> :
      !groups ? <p role="status">Loading review metadata…</p> :
      <>
        <p>Review only. Confirm or reject detected candidates before Freeze &amp; Next. Unchanged optional missing values may remain blank.</p>
        {claimed.length>0 && <p role="status">Explicitly classified draft roles replace matching DOCX evidence. Changed rows need fresh review.</p>}
        <p role="status">{snapshot.ready?'All detected metadata reviewed.':snapshot.pending+' metadata candidate(s) need a decision.'}</p>
        {!!snapshot.conflicts?.length && <p role="alert">More than one value confirmed for {snapshot.conflicts.map(group=>layout[group].label).join(', ')}. Keep one confirmed value per role and reject the alternative.</p>}
        {keys.map(group=><CandidateGroup review={review} key={group} group={group} rows={groups[group].rows}/>)}
      </>}
  </section>;
}
