import React from 'react';
import axios from 'axios';
import {ArrowUp,ArrowDown,Maximize2,Undo2} from 'lucide-react';
import MetadataCandidates, {type Decisions,type MetadataReviewStatus,type MetadataCandidateGroups} from './MetadataCandidates';
import {fromSections,outline,scopedAuthors,kinds,isHeading,isMetadata,validateStructure,isList,canMove,canNest,moveTableRow,move,nest,changeKind,type Kind,type Item,type Candidate} from '../lib/reviewDraft';

type Draft = {items:Item[]; decisions:Decisions; claimed:number[]; excluded:string[]};
type Session = {present:Draft; past:Draft[]};
export type FrozenReview = {items:Item[]; decisions:Decisions; claimed:number[]; metadata:MetadataReviewStatus['metadata']; excluded?:string[]};
const panes=['Outline','Content','Candidates'];
const blank=()=>({rows:{},extra:{}});
// Original file metadata evidence, not a confirmed/edited review value,
// drives initial role assignment and recoverable original source copies.
function sourceRoleOptions(status?:MetadataReviewStatus,groups?:MetadataCandidateGroups):Parameters<typeof fromSections>[1] {
  const exact=(key:'title'|'subtitle')=>{
    const rows=groups?.[key].rows||[];
    return rows.length===1&&rows[0].status==='candidate'&&rows[0].fields.value?.trim()?rows[0]:undefined;
  };
  const title=exact('title'),subtitle=exact('subtitle');
  return {title:status?.detectedTitle||title?.fields.value?.trim()||undefined,
    subtitle:status?.detectedSubtitle||subtitle?.fields.value?.trim()||undefined,
    titleEvidence:status?.detectedTitleEvidence||title?.evidence,
    subtitleEvidence:status?.detectedSubtitleEvidence||subtitle?.evidence};
}
function ReviewImage({jobId,item}:{jobId:string;item:Item}) {
  const path=item.original?.asset_path||item.original?.media_target_path;
  const [image,setImage]=React.useState('');
  const [failed,setFailed]=React.useState(false);
  async function preview() {
    if(image || failed || !path) return;
    try {
      const {data}=await axios.get('/api/pipeline/'+jobId+'/workspace-file',{params:{path}});
      if (typeof data.image==='string' && data.image.startsWith('data:image/')) setImage(data.image);
      else setFailed(true);
    } catch { setFailed(true); }
  }
  return <details onToggle={e=>{if(e.currentTarget.open) void preview();}}>
    <summary>Preview image · {path}</summary>
    {failed ? <p>Preview unavailable. The image reference is preserved.</p> :
      image ? <img src={image} alt={item.text} onError={()=>setFailed(true)}/> : <p role="status">Loading image…</p>}
  </details>;
}

export default function StructuredReview({jobId,file,sections,initialSnapshot,sourceGroups,onFreeze,onInvalidate,onReturn,onEdit,onDraftChange,frozen,freezePending}:{
  key?:number;jobId:string;file?:File;sections:Parameters<typeof fromSections>[0]; initialSnapshot?:FrozenReview; sourceGroups?:MetadataCandidateGroups; onFreeze:(snapshot:FrozenReview)=>void; onInvalidate:()=>void; onReturn?:()=>void; onEdit?:()=>void; onDraftChange?:(snapshot:FrozenReview,sourceGroups?:MetadataCandidateGroups)=>void; frozen?:boolean; freezePending?:boolean;
}) {
  const [session,setSession]=React.useState<Session>(()=>({
    present:initialSnapshot?{items:structuredClone(initialSnapshot.items),claimed:[...initialSnapshot.claimed],decisions:structuredClone(initialSnapshot.decisions),excluded:[...(initialSnapshot.excluded||[])]}:{items:fromSections(sections),claimed:[],decisions:blank(),excluded:[]},past:[],
  }));
  const {present,past}=session;
  const {items}=present;
  const entries=React.useMemo(()=>outline(items),[items]);
  const authors=React.useMemo(()=>scopedAuthors(entries),[entries]);
  const [expanded,setExpanded]=React.useState(false);
  const [pane,setPane]=React.useState(1);
  const [selected,setSelected]=React.useState(items[0]?.id);
  const [inspector,setInspector]=React.useState<'selected'|'metadata'>('selected');
  const [json,setJson]=React.useState(false);
  const [metadataStatus,setMetadataStatus]=React.useState<MetadataReviewStatus>();
  const [planned,setPlanned]=React.useState<{items:Item[];id:string;label:string}|null>(null);
  const [exclusionPlan,setExclusionPlan]=React.useState<{items:Item[];excluded:string[];count:number;label?:string;restore?:boolean;nextId?:string}|null>(null);
  const [exclusionError,setExclusionError]=React.useState('');
  const sourceItems=React.useMemo(()=>fromSections(sections,sourceRoleOptions(metadataStatus,sourceGroups)),[sections,metadataStatus?.detectedTitle,metadataStatus?.detectedSubtitle,metadataStatus?.detectedTitleEvidence,metadataStatus?.detectedSubtitleEvidence,sourceGroups]);
  const sourceById=React.useMemo(()=>new Map(sourceItems.map(item=>[item.id,item])),[sourceItems]);
  const excludedOrders=React.useMemo(()=>present.excluded.flatMap(id=>{const order=sourceById.get(id)?.original?.position?.source_order;return order?[order]:[]}),[present.excluded,sourceById]);
  const structureErrors=React.useMemo(()=>[...validateStructure(items),...(items.some(item=>item.kind==='heading')?[]:['Keep at least one body section.'])],[items]);
  const selectedEntry=entries.find(e=>e.item.id===selected);
  const selectedIndex=items.findIndex(x=>x.id===selected);
  const selectedParent=entries.find(e=>e.item.id===selectedEntry?.parent);
  const selectedRole=selectedEntry?.item.kind;
  const derivedRoles=React.useMemo(()=>{
    const groups:Record<string,Candidate[]>={};
    const labels:Partial<Record<Kind,string>>={title:'title',subtitle:'subtitle',summary:'executive_summary',disclaimer:'disclaimer',revision:'revisions'};
    for(const entry of entries) {
      const {item,scope}=entry;
      const kind=scope?.kind||item.kind;
      const group=labels[kind]; if(!group || !item.text.trim()) continue;
      if(item.kind===kind && ['summary','disclaimer','revision'].includes(kind) && /^(summary|executive summary|disclaimer|revision history|revisions?)$/i.test(item.text.trim())) continue;
      const evidence=[{kind:'role',text:item.text,source_order:item.original?.position?.source_order,draft:'Explicit '+kinds[kind],itemId:item.id}];
      if(kind==='revision'){
        const m=item.text.match(/^(\d{4}-\d{2}-\d{2})\s*:\s*(.+)$/);
        const valid=m && !Number.isNaN(Date.parse(m[1])) && new Date(m[1]).toISOString().slice(0,10)===m[1];
        if(valid) (groups[group]||=[]).push({fields:{date:m![1],description:m![2],revision:null,author:null},status:'candidate',evidence});
        else if(!item.rows) (groups[group]||=[]).push({fields:{date:null,description:item.text,revision:null,author:null},status:'uncertain',reason:'Review revision details from evidence.',evidence});
      } else if(kind==='summary'||kind==='disclaimer'){
        const found=groups[group]?.[0];
        if(found){found.fields.value=(found.fields.value||'')+'\n'+item.text;found.evidence.push(...evidence);}
        else groups[group]=[{fields:{value:item.text},status:'candidate',evidence}];
      } else (groups[group]||=[]).push({fields:{value:item.text},status:'candidate',evidence});
    }
    return groups;
  },[entries]);
  const listMarkers=React.useMemo(()=>{
    const counters:number[]=[];const result:Record<string,string>={};
    for(const item of items){
      if(!isList(item.kind)){counters.length=0;continue;}
      const depth=Math.max(0,Math.min(8,item.depth||0));
      counters.length=depth+1;
      if(item.kind==='numbered-item'){counters[depth]=(counters[depth]||0)+1;result[item.id]=counters[depth]+'.';}
      else{counters[depth]=0;result[item.id]=depth%2===0?'•':'◦';}
    }
    return result;
  },[items]);
  const metadataClaimed=React.useMemo(()=>Array.from(new Set([...present.claimed,...entries.flatMap(e=>(e.scope||isMetadata(e.item.kind))&&e.item.original?.position?.source_order?[e.item.original.position.source_order]:[])])),[present.claimed,entries]);
  function freeze() {
    if(freezePending||planned||exclusionPlan)return;
    if(frozen){onReturn?.();return;}
    if(structureErrors.length || !metadataStatus?.ready) return;
    onFreeze(JSON.parse(JSON.stringify({items,decisions:present.decisions,claimed:metadataClaimed,metadata:metadataStatus.metadata,excluded:present.excluded})));
  }
  const panel=React.useRef<HTMLDivElement>(null);
  const trigger=React.useRef<HTMLButtonElement>(null);
  const content=React.useRef<HTMLDivElement>(null);
  const inspectorBody=React.useRef<HTMLDivElement>(null);
  const selectBlock=(id:string)=>{setSelected(id);setInspector('selected');};
  function chooseInspector(tab:'selected'|'metadata'){setInspector(tab); if(inspectorBody.current) inspectorBody.current.scrollTop=0;}
  const checkpoint=React.useRef<Session|null>(null);
  const editing=React.useRef<Element|null>(null);
  const serial=React.useRef(Math.max(0,...items.filter(i=>/^new\d+$/.test(i.id)).map(i=>Number(i.id.slice(3)))));
  React.useEffect(()=>{const root=panel.current;if(!root||!freezePending)return;root.inert=true;return()=>{root.inert=false;};},[freezePending]);
  const initialRoles=React.useRef(!!initialSnapshot);
  React.useEffect(()=>{
    if(initialRoles.current || !metadataStatus || (!metadataStatus.detectedTitle && !metadataStatus.detectedSubtitle)) return;
    initialRoles.current=true;
    if(past.length) return;
    const classified=fromSections(sections,sourceRoleOptions(metadataStatus,sourceGroups));
    // Exact initial metadata matches can remove a leading title heading.
    // Reuse the model's normalized body levels as well as the roles.
    if(classified.some((item,i)=>item.kind!==items[i]?.kind||item.level!==items[i]?.level)) {
      setSession({present:{...present,items:classified},past:[]});
    }
  },[metadataStatus,items,past.length,sections,present]);

  // The parent persists only actual edits. Initial metadata discovery and
  // restored role hydration must never make a clean checkpoint dirty.
  const actualEdit=React.useRef(false);
  const loadedSource=React.useRef<MetadataCandidateGroups|undefined>(sourceGroups);
  const lastEmission=React.useRef('');
  const liveDraft=React.useRef(present);liveDraft.current=present;
  const liveStatus=React.useRef(metadataStatus);liveStatus.current=metadataStatus;
  const emitDraft=(next:Draft,status=liveStatus.current)=>{
    if(!actualEdit.current||!onDraftChange)return;
    const base:MetadataReviewStatus["metadata"]=status?.metadata||initialSnapshot?.metadata||{title:[],subtitle:[],authors:[],executive_summary:[],disclaimer:[],revisions:[],date:[]};
    // A decision may have changed before the metadata child has recomputed
    // its candidate projection. Persist the exact decisions now, and never
    // claim that a stale confirmed metadata value is still reviewed.
    const metadata=Object.fromEntries(Object.entries(base).map(([group,rows])=>[group,rows.filter(row=>Object.entries(next.decisions.rows).some(([id,d])=>
      (id.startsWith(group+':')||id.startsWith(group+'manual'))&&d.state==='Confirmed'&&JSON.stringify(d.values)===JSON.stringify(row)))]));
    const claimed=Array.from(new Set([...next.claimed,...outline(next.items).flatMap(e=>(e.scope||isMetadata(e.item.kind))&&e.item.original?.position?.source_order?[e.item.original.position.source_order]:[])]));
    const snapshot:FrozenReview=JSON.parse(JSON.stringify({items:next.items,decisions:next.decisions,claimed,excluded:next.excluded,metadata}));
    const signature=JSON.stringify([snapshot,!!loadedSource.current]);
    if(signature===lastEmission.current)return;
    lastEmission.current=signature;
    onDraftChange(snapshot,loadedSource.current);
  };
  React.useEffect(()=>{if(actualEdit.current)emitDraft(liveDraft.current,metadataStatus);},[metadataStatus]);
  function captureSource(groups:MetadataCandidateGroups){
    loadedSource.current=groups;
    if(actualEdit.current)emitDraft(liveDraft.current);
  }
  function commit(next:Draft) {
    if(next.items===present.items&&next.claimed===present.claimed&&next.excluded===present.excluded&&JSON.stringify(next.decisions)===JSON.stringify(present.decisions))return;
    setPlanned(null);setExclusionPlan(null);setExclusionError('');
    if(frozen) onInvalidate();else onEdit?.();
    const active=document.activeElement;
    const field=active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active:null;
    const merge=field && editing.current===field && past.length>0;
    editing.current=field;
    actualEdit.current=true;
    liveDraft.current=next;
    setSession({present:next,past:merge?past:[...past.slice(-59),present]});
    emitDraft(next);
  }
  function change(next:Item[],excluded=present.excluded) {
    if (items===next&&excluded===present.excluded) return;
    const updated=scopedAuthors(outline(next));
    const claimed=Array.from(new Set([...present.claimed,...updated.claimed]));
    const active=new Set(updated.rows.map(row=>'authors:draft'+JSON.stringify(row)));
    const omittedIds=new Set(excluded),omittedOrders=new Set(excluded.flatMap(id=>{const order=sourceById.get(id)?.original?.position?.source_order;return order?[order]:[]}));
    const rows=Object.fromEntries(Object.entries(present.decisions.rows).filter(([id])=>{
      if(!id.startsWith('authors:draft')||active.has(id))return true;
      try{const row=JSON.parse(id.slice('authors:draft'.length)) as Candidate;return row.evidence.some(e=>(e.itemId&&omittedIds.has(e.itemId))||(e.source_order&&omittedOrders.has(e.source_order)));}catch{return false;}
    }));
    commit({...present,items:next,claimed,excluded,decisions:{...present.decisions,rows}});
  }
  function update(i:number,patch:Partial<Item>) {
    if(Object.entries(patch).every(([key,value])=>JSON.stringify((items[i] as any)[key])===JSON.stringify(value)))return;
    const next=items.slice();
    next[i]={...items[i],...patch};
    change(next);
  }
  function undo() {
    setPlanned(null);setExclusionPlan(null);setExclusionError('');
    if(!past.length)return;
    if(frozen) onInvalidate();else onEdit?.();
    editing.current=null;
    const next=past[past.length-1];
    if(!next.items.some(item=>item.id===selected))setSelected(next.items[0]?.id);
    actualEdit.current=true;
    liveDraft.current=next;
    setSession({present:next,past:past.slice(0,-1)});
    emitDraft(next);
  }
  function jump(id:string,focus=false) {
    setPane(1); selectBlock(id); setJson(false);
    requestAnimationFrame(()=>{
      const el=content.current?.querySelector<HTMLElement>('[data-item="'+id+'"]');
      if(el && content.current) {
        content.current.scrollTop+=el.getBoundingClientRect().top-content.current.getBoundingClientRect().top-6;
        if(focus) el.focus({preventScroll:true});
      }
    });
  }
  function open() {
    checkpoint.current=session;
    setPane(1); setExpanded(true); setJson(false);
  }
  function finish(cancel:boolean) {
    if(cancel && checkpoint.current && JSON.stringify(checkpoint.current.present)!==JSON.stringify(session.present)) {
      const restored=checkpoint.current;
      if(frozen)onInvalidate();else onEdit?.();
      actualEdit.current=true; liveDraft.current=restored.present;
      setSession(restored);emitDraft(restored.present);
      if(!restored.present.items.some(item=>item.id===selected))setSelected(restored.present.items[0]?.id);
    }
    checkpoint.current=null;
    setPlanned(null);setExclusionPlan(null);setExclusionError('');
    setExpanded(false); setPane(1);setJson(false);
  }
  React.useLayoutEffect(()=>{
    const root=panel.current;
    if(!expanded || !root) return;
    const hidden:HTMLElement[]=[];
    for(let node=root;node.parentElement && node!==document.body;node=node.parentElement) {
      for(const sibling of node.parentElement.children) {
        if(sibling!==node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert=true;
          hidden.push(sibling);
        }
      }
    }
    root.focus({preventScroll:true});
    return ()=>{
      hidden.forEach(s=>s.inert=false);
      requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
    };
  },[expanded]);

  // Exclusion never overwrites the original extraction. A heading is excluded
  // together with its current descendants; other block types are explicit
  // single-block exclusions. New insertions can simply be undone/removed.
  function proposeExclusion(section:boolean,targetId=selected) {
    const targetIndex=items.findIndex(item=>item.id===targetId);
    if(targetIndex<0)return;
    const current=items[targetIndex];
    if(section!==(current.kind==='heading'))return;
    let end=targetIndex+1;
    if(section)while(end<items.length&&(items[end].kind!=='heading'||items[end].level>current.level))end++;
    const omitted=items.slice(targetIndex,end);
    const next=[...items.slice(0,targetIndex),...items.slice(end)];
    const excluded=Array.from(new Set([...present.excluded,...omitted.filter(item=>sourceById.has(item.id)).map(item=>item.id)]));
    setInspector('selected');setPlanned(null);setExclusionError('');
    setExclusionPlan({items:next,excluded,count:omitted.length,label:current.text.trim().slice(0,100)||(section?'Untitled heading':kinds[current.kind]),nextId:next[Math.min(targetIndex,next.length-1)]?.id});
  }
  function proposeRestore() {
    chooseInspector('selected');
    const omitted=new Set(present.excluded);
    const next=items.slice();
    for(let i=0;i<sourceItems.length;i++){
      const item=sourceItems[i];if(!omitted.has(item.id))continue;
      let index=-1;
      // Nearest surviving original neighbor anchors an explicit restoration.
      for(let j=i+1;j<sourceItems.length&&index<0;j++)index=next.findIndex(x=>x.id===sourceItems[j].id);
      if(index<0){for(let j=i-1;j>=0&&index<0;j--){const old=next.findIndex(x=>x.id===sourceItems[j].id);if(old>=0)index=old+1;}}
      next.splice(index<0?next.length:index,0,structuredClone(item));
    }
    setPlanned(null);setExclusionError('');
    setExclusionPlan({items:next,excluded:[],count:omitted.size,restore:true,nextId:sourceItems.find(item=>omitted.has(item.id))?.id});
  }
  function reviewStructure() {
    chooseInspector('selected');setPane(1);setJson(false);
    const invalid=items.find(item=>item.kind==='heading'&&!item.text.trim())
      ||items.find(item=>['title','subtitle'].includes(item.kind)&&(!item.text.trim()||items.filter(i=>i.kind===item.kind).length>1))
      ||items.find(item=>validateStructure(items).some(error=>error.endsWith(item.id)||error.endsWith(item.text||item.id)))
      ||items.find(item=>item.kind==='heading')||items[0];
    if(invalid)jump(invalid.id,true);
    else if(present.excluded.length)proposeRestore();
  }
  function reposition(next:Item[],item:Item) {
    change(next);
    jump(item.id);
  }
  function propose(next:Item[],item:Item,label:string) { if(next!==items){setExclusionPlan(null);setExclusionError('');setPlanned({items:next,id:item.id,label});} }
  const previewChanges=planned?outline(planned.items).filter(e=>e.item.kind==='heading').map(e=>({entry:e,old:entries.find(o=>o.item.id===e.item.id)})).filter(({entry,old})=>entry.number!==old?.number||entry.parent!==old?.parent):[];

  function add(i:number,kind:Kind) {
    const next=items.slice();
    const id='new'+(++serial.current);
    next.splice(i+1,0,{id,kind,level:0,text:'',rows:kind==='table'?[['','','']]:undefined});
    change(next); jump(id,true);
  }
  return <div ref={panel} className={'draft-review'+(expanded?' draft-full':'')} tabIndex={-1}
    aria-label="Structured review" role={expanded?'dialog':'region'} aria-modal={expanded||undefined}
    onKeyDown={e=>{
      if(expanded && e.key==='Escape' && !e.nativeEvent.isComposing) {e.preventDefault();finish(true);}
    }}>
    <div className="draft-bar">
      <div><h3>{expanded?'Edit review draft':'Review draft'}</h3>
        <p>Local draft · {entries.filter(e=>!!e.scope||isMetadata(e.item.kind)).length} front matter items excluded from body · {present.excluded.length} explicitly excluded source blocks</p>
        {!frozen&&(structureErrors.length>0||!metadataStatus?.ready)&&<div className="draft-freeze-blockers" role="status">
          <strong>Before freezing:</strong>
          {structureErrors.length>0&&<button type="button" onClick={reviewStructure}>Review structure ({structureErrors.length})</button>}
          {!metadataStatus?.ready&&<button type="button" onClick={()=>{setPane(2);chooseInspector('metadata');}}>Review metadata{metadataStatus?.pending?' ('+metadataStatus.pending+')':''}</button>}
        </div>}</div>
      <button type="button" disabled={!past.length} onClick={undo}><Undo2 size={15}/>Undo change</button>
      {!expanded && <button type="button" className="draft-primary" disabled={(!frozen&&(structureErrors.length>0||!metadataStatus?.ready))||!!planned||!!exclusionPlan||freezePending} onClick={freeze} title="Review candidates and resolve structure warnings before freezing">{freezePending?'Saving review…':frozen?'Return to workspace':'Freeze & Next'}</button>}
      {expanded ? <>
        <button type="button" onClick={()=>finish(true)} title="Discard this editing session (Escape)">Cancel</button>
        <button type="button" className="draft-primary" onClick={()=>finish(false)}>Done</button>
      </> : <button type="button" ref={trigger} aria-haspopup="dialog" className="draft-primary" onClick={open}>
        <Maximize2 size={15}/>Expand</button>}
    </div>
    <div className="draft-tabs" role="group" aria-label="Review pane">
      {panes.map((name,i)=><button type="button" key={name}
        aria-pressed={i===pane} onClick={()=>setPane(i)}>{name}</button>)}
    </div>
    <div className="draft-panes" data-pane={pane}>
      {<nav aria-label="Document outline" className="draft-outline">
        <h4>Outline</h4>
        {present.excluded.length>0&&<details className="excluded-source-list">
          <summary>Excluded source blocks ({present.excluded.length})</summary>
          <p>Original extraction preserved. Restore uses the original source text.</p>
          <ul>{sourceItems.filter(item=>present.excluded.includes(item.id)).slice(0,30).map(item=><li key={item.id}>{kinds[item.kind]} · {item.text.slice(0,60)||item.id}</li>)}</ul>
          {present.excluded.length>30&&<p>…and {present.excluded.length-30} more.</p>}
          <button type="button" onClick={proposeRestore}>Restore excluded source blocks</button>
        </details>}
        {entries.filter(e=>e.item.kind==='heading'||isMetadata(e.item.kind)).map(({item,level,number,scope})=>
          <button type="button" key={item.id} aria-current={item.id===selected?'location':undefined}
            style={{paddingLeft:8+12*Math.max(0,level-1)}} onClick={()=>jump(item.id,true)}>
            {isMetadata(item.kind)?kinds[item.kind]+' · ':number+' '}{item.text||'Untitled'}</button>)}
      </nav>}
      <div className="draft-center">
        <div className="draft-subhead"><h4>Extracted content</h4>
          <button type="button" aria-pressed={json} onClick={()=>setJson(!json)}>{json?'Show content':'Draft JSON'}</button>
        </div>
        <div className="draft-content" ref={content} role="region" aria-label="Extracted blocks" tabIndex={0}>
          {json ? <pre aria-label="Read-only draft JSON">{JSON.stringify(entries.map(({item,number,scope})=>({
            id:item.id,type:item.kind,section:number,level:item.level||undefined,usage:scope?.kind||'body',
            text:item.text,rows:item.kind==='table'?item.rows:undefined,list_level:isList(item.kind)?item.depth:undefined,
            asset_path:item.original?.asset_path,source:item.original?.position,originalRows:item.rowOrigins?.map(n=>n===null?null:n+1),
          })),null,2)}</pre> : <>
          {!items.length && <p>No structured blocks found.</p>}
          {entries.map(({item,scope,number},i)=>{
            const heading=item.kind==='heading';
            const table=item.kind==='table',image=item.kind==='image';
            const label=heading?'Heading '+item.level:isMetadata(item.kind)?kinds[item.kind]:kinds[item.kind]||item.kind;
            const rows=item.rows||[];
            const insertRow=(index:number)=>{
              const next=rows.slice();
              next.splice(index,0,Array(rows[0]?.length||1).fill(''));
              const origins=item.rowOrigins?.slice()||rows.map((_,n)=>item.original?n:null);
              origins.splice(index,0,null);
              update(i,{rows:next,rowOrigins:origins});
            };
            const moveRow=(index:number,delta:number)=>update(i,moveTableRow(item,index,delta));
            return <article key={item.id} data-item={item.id} data-scope={scope?.kind||'body'}
              tabIndex={-1} aria-label={label} data-selected={item.id===selected} data-kind={item.kind} onClick={()=>selectBlock(item.id)} onFocus={()=>selectBlock(item.id)}>
              <div className="compact-block-label">
                {heading && <strong>{number}</strong>}<span>{label}</span>
                {scope && <span>{scope.id===item.id?'Front matter':' · '+kinds[scope.kind]+' (front matter)'}</span>}
              </div>
              {item.kind==='authors' && <p>Child lists and table rows supply author candidates until the next peer heading. Check each draft change.</p>}
              {scope?.kind==='authors' && !heading && !table && !isList(item.kind) &&
                <p className="draft-warning">Outside the body. Only list items and table rows supply authors.</p>}
              {table ? <div className="draft-table" tabIndex={0}><table><tbody>{rows.map((row,r)=>
                <tr key={r}>{row.map((cell,c)=><td key={c}>{
                  <textarea rows={2} aria-label={'Row '+(r+1)+' column '+(c+1)} value={cell}
                    onChange={e=>update(i,{rows:rows.map((line,n)=>n===r?line.map((v,m)=>m===c?e.target.value:v):line)})}/>}</td>)}
                  {item.id===selected && <td>
                    <button type="button" disabled={!r} aria-label="Move row up" onClick={()=>moveRow(r,-1)}><ArrowUp size={15}/></button>
                    <button type="button" disabled={r===rows.length-1} aria-label="Move row down" onClick={()=>moveRow(r,1)}><ArrowDown size={15}/></button>
                  </td>}</tr>)}</tbody></table>
                  {item.id===selected && <button type="button" onClick={()=>insertRow(rows.length)}>Add row</button>}
                </div> : <>
                  {image && <ReviewImage jobId={jobId} item={item}/>}
                  {<div className={'document-block'+(isList(item.kind)?' document-list':'')} style={isList(item.kind)?{paddingInlineStart:Math.min(item.depth||0,8)*16}:undefined}>{isList(item.kind)&&<span className="list-marker" aria-hidden="true">{listMarkers[item.id]}</span>}<textarea aria-label={heading?'Heading text':image?'Image caption':'Block text'}
                    value={item.text} rows={heading||image||isList(item.kind)?1:Math.min(6,Math.max(1,Math.ceil(item.text.length/85)))}
                    onChange={e=>update(i,{text:e.target.value})}/></div>}
                  {item.id===selected && isList(item.kind) && <label>List depth <input type="number" min="0" max="8" value={item.depth||0}
                    onChange={e=>update(i,{depth:Math.max(0,Math.min(8,Number(e.target.value)))})}/></label>}
                </>}
              {item.id===selected && <select className="insert-block" aria-label="Insert after" value="" onChange={e=>add(i,e.target.value as Kind)}>
                <option disabled value="">+ Insert after</option>
                <option value="paragraph">Paragraph</option><option value="list-item">List item</option><option value="table">Table</option>
              </select>}
            </article>;
          })}</>}
        </div>
      </div>
      <div className="draft-meta" role="region" aria-label="Review inspector">
        <div className="inspector-heading"><h4>Editor</h4></div>
        <div className="inspector-tabs" role="group" aria-label="Inspector view">
          <button type="button" aria-pressed={inspector==='selected'} onClick={()=>chooseInspector('selected')}>Selected Block</button>
          <button type="button" aria-pressed={inspector==='metadata'} onClick={()=>chooseInspector('metadata')}>Metadata {metadataStatus?.pending ? <span className="inspector-count">{metadataStatus.pending}</span>:null}</button>
        </div>
        <div className="inspector-body" ref={inspectorBody}>
        <div className="selected-inspector" hidden={inspector!=='selected'}>
          <h4>Selected block</h4>
          <p className="selected-block-name">{selectedEntry?(selectedEntry.item.text.trim().slice(0,130)||(selectedRole==='heading'?'Untitled heading':kinds[selectedEntry.item.kind]+' (empty)')):'Select a block'}</p>
          <p>Parent: {selectedParent?(selectedParent.item.text.trim()||'Untitled heading'):'Document root'}</p>
          {selectedEntry && selectedIndex>=0 && <>
            {!['image','table'].includes(selectedRole||'') && <label>Role / block type <select className="studio-role-select" aria-label="Selected block role" value={selectedRole} onChange={e=>reposition(changeKind(items,selectedIndex,e.target.value as Kind),selectedEntry.item)}>
              {Object.entries(kinds).filter(([k])=>k!=='image'&&k!=='table').map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>}
            <div className="inspector-actions">
              {selectedRole==='heading'
                ?<button type="button" className="draft-delete suse-button-outline" onClick={()=>proposeExclusion(true)} title="Delete from reviewed output only; original remains recoverable">Delete Section</button>
                :<button type="button" className="draft-delete suse-button-outline" onClick={()=>proposeExclusion(false)} title="Delete only this block from reviewed output; original remains recoverable">Delete Block</button>}
              {selectedRole!=='heading'&&selectedParent?.item.kind==='heading'&&<button type="button" className="draft-delete suse-button-outline" onClick={()=>proposeExclusion(true,selectedParent.item.id)} title="Delete the parent heading and its complete current subtree from reviewed output">Delete Parent Section</button>}
              {([-1,1] as const).map(d=><button type="button" className="suse-button-outline" key={d} disabled={!canMove(items,selectedIndex,d)} title="Move this block or entire sibling subtree" onClick={()=>propose(move(items,selectedIndex,d),selectedEntry.item,d<0?'Move up':'Move down')}>{d<0?'Move up':'Move down'}</button>)}
              {selectedRole==='heading' && <>
                <button type="button" title="Promote this heading and its descendants to the previous hierarchy level" disabled={!canNest(items,selectedIndex,-1)} onClick={()=>propose(nest(items,selectedIndex,-1),selectedEntry.item,'Make parent-level section')}>Make parent-level section</button>
                <button type="button" title="Demote this heading and its descendants under the preceding peer" disabled={!canNest(items,selectedIndex,1)} onClick={()=>propose(nest(items,selectedIndex,1),selectedEntry.item,'Make subsection')}>Make subsection</button>
              </>}
            </div>
          </>}
          {exclusionError&&<p className="draft-warning" role="alert">{exclusionError}</p>}
          {exclusionPlan&&<div className="change-preview" role="status"><b>{exclusionPlan.restore?'Restore original source':'Delete from reviewed output'} · {exclusionPlan.count} block{exclusionPlan.count===1?'':'s'}</b>
            {exclusionPlan.label&&<p><strong>{exclusionPlan.label}</strong></p>}
            <p>{exclusionPlan.restore?'Restores original source copies at nearby source positions.':'The original extraction remains intact. Undo restores the current edit; Restore excluded source blocks retrieves the original text.'}</p>
            <button type="button" onClick={()=>{const next=exclusionPlan;editing.current=null;change(next.items,next.excluded);if(next.nextId)jump(next.nextId);else setSelected(undefined);setExclusionPlan(null);}}>{exclusionPlan.restore?'Confirm restore':'Confirm deletion'}</button> <button type="button" onClick={()=>setExclusionPlan(null)}>Cancel exclusion</button>
          </div>}
          {planned && <div className="change-preview" role="status"><b>{planned.label} · Preview</b>
            {previewChanges.length?previewChanges.map(({entry,old})=><p key={entry.item.id}>{old?.number||'—'} → {entry.number||'—'} {entry.item.text}</p>):<p>Block order changes; heading numbering unchanged.</p>}
            <button type="button" onClick={()=>{change(planned.items);jump(planned.id);setPlanned(null);}}>Apply change</button> <button type="button" onClick={()=>setPlanned(null)}>Cancel change</button>
          </div>}
          {(structureErrors.length>0||!metadataStatus?.ready) && <div className="draft-warning" role="status">{structureErrors.map(e=><p key={e}>{e}</p>)}{!metadataStatus?.ready&&<button type="button" className="review-metadata-link" onClick={()=>chooseInspector('metadata')}>Review Metadata{metadataStatus?.pending?' ('+metadataStatus.pending+' pending)':''}</button>}</div>}
        </div>
        <div className="inspector-metadata" hidden={inspector!=='metadata'}><MetadataCandidates file={file} sourceGroups={sourceGroups} jobId={jobId} derived={authors.rows} claimed={metadataClaimed} derivedRoles={derivedRoles} excludedIds={present.excluded} excludedOrders={excludedOrders} onSnapshot={setMetadataStatus} onSourceGroups={captureSource}
          review={{draft:present.decisions,change:decisions=>commit({...present,decisions})}}/></div>
        </div>
      </div>
    </div>
  </div>;
}
