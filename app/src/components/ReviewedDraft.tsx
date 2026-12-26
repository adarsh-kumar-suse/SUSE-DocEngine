
import React from 'react';
import axios from 'axios';
import { AlertTriangle, CheckCircle2, FileCode, Loader2, Play, Save } from 'lucide-react';
import { StudioPreview } from './StudioPreview';
import type { FrozenReview } from './StructuredReview';
import './ReviewedDraft.css';

type Mode='html'|'pdf';
type Source={path:string;content:string};
type AuthorName={firstName:string;surname:string};
type Stage={stageId:string;checkpointId:string;sources:Source[];warnings:string[];previews:Partial<Record<Mode,string>>;committed:boolean;authorNames?:AuthorName[]};
type Props={key?:string;jobId:string;checkpointId:string;snapshot:FrozenReview;manualChanges:boolean;onCommitted:()=>Promise<void>|void;onBusyChange?:(busy:boolean)=>void};
const normalized=(s:string)=>s.trim().replace(/\s+/g,' ');
const errorText=(error:unknown)=>{
  const e=error as {response?:{data?:{error?:string|{message?:string;details?:unknown}}};message?:string};
  const value=e?.response?.data?.error;
  if(typeof value==='string')return value;
  const message=value?.message||e?.message||'Review draft operation failed.';
  const details=value?.details;
  if(typeof details==='string'&&details.trim()) return message+'\n'+details;
  if(details&&typeof details==='object'){
    const d=details as {phase?:string;hints?:unknown;details?:unknown};
    const parts:string[]=[];
    if(d.phase)parts.push('Phase: '+d.phase);
    if(typeof d.details==='string')parts.push(d.details);
    if(Array.isArray(d.hints))parts.push(...d.hints.filter(x=>typeof x==='string'));
    if(parts.length)return [message,...parts].join('\n');
  }
  return message;
};
const isConflict=(error:unknown)=>{
  const e=error as {response?:{status?:number}};
  return [404,409,412].includes(e?.response?.status||0);
};
const namesFor=(names:string[])=>names.map(name=>{
  const pieces=normalized(name).split(' ');
  return pieces.length===2?{firstName:pieces[0],surname:pieces[1]}:{firstName:'',surname:''};
});
function authorMatches(original:string,name?:AuthorName){
  if(!name || !normalized(original))return false;
  return normalized([name.firstName,name.surname].join(' '))===normalized(original);
}

function verifiedStage(value:unknown,checkpointId:string):Stage{
  const result=value as {stage?:Stage|null};
  const stage=result?.stage;
  if(!stage||typeof stage.stageId!=='string'||stage.checkpointId!==checkpointId||
     !Array.isArray(stage.sources)||!stage.sources.every(source=>typeof source.path==='string'&&typeof source.content==='string')||
     !Array.isArray(stage.warnings)||!stage.warnings.every(w=>typeof w==='string')||typeof stage.committed!=='boolean'){
    throw new Error('The draft response did not match this reviewed checkpoint. Reload before trying again.');
  }
  return {...stage,previews:stage.previews||{}};
}
function previewPath(path:unknown,jobId:string,stageId:string):string{
  if(typeof path!=='string')return '';
  const base='/api/pipeline/'+encodeURIComponent(jobId)+'/review-stage/'+encodeURIComponent(stageId)+'/';
  return path.startsWith(base) ? path : '';
}

export default function ReviewedDraft({jobId,checkpointId,snapshot,manualChanges,onCommitted,onBusyChange}:Props){
  const [stage,setStage]=React.useState<Stage|null>(null);
  const [loading,setLoading]=React.useState(true);
  const [busy,setBusy]=React.useState<'generate'|'html'|'pdf'|'save'|null>(null);
  const clickGuard=React.useRef(false);
  const mounted=React.useRef(true);
  const [error,setError]=React.useState('');
  const [stale,setStale]=React.useState(false);
  const [selectedPath,setSelectedPath]=React.useState('');
  const [format,setFormat]=React.useState<Mode>('html');
  const [approveSave,setApproveSave]=React.useState(false);
  const confirmation=React.useRef<HTMLDialogElement>(null);
  const endpoint='/api/pipeline/'+encodeURIComponent(jobId)+'/review-stage';
  const authors=React.useMemo(()=>Array.isArray(snapshot.metadata?.authors)?snapshot.metadata.authors.map(row=>({
    name:String(row.name||''),role:String(row.role||''),organization:String(row.organization||''),
  })):[],[snapshot.metadata]);
  const [names,setNames]=React.useState<AuthorName[]>(()=>namesFor(authors.map(a=>a.name)));
  const [confirmedNames,setConfirmedNames]=React.useState(false);
  const allNamesValid=authors.every((a,i)=>authorMatches(a.name,names[i]));
  const canGenerate=!busy&&!loading&&!manualChanges&&(!authors.length||allNamesValid&&confirmedNames);
  const currentSource=stage?.sources.find(source=>source.path===selectedPath)||stage?.sources[0];
  const htmlUrl=previewPath(stage?.previews?.html,jobId,stage?.stageId||'');
  const pdfUrl=previewPath(stage?.previews?.pdf,jobId,stage?.stageId||'');
  const previewUrl=format==='html'?htmlUrl:pdfUrl;
  const stageNames=stage?.authorNames||namesFor(authors.map(a=>a.name));
  const mappingMatchesStage=!authors.length || (confirmedNames && authors.every((_,i)=>
    normalized(stageNames[i]?.firstName||'')===normalized(names[i]?.firstName||'') &&
    normalized(stageNames[i]?.surname||'')===normalized(names[i]?.surname||'')));
  const canSave=!!stage&&!stage.committed&&!stale&&!busy&&!manualChanges&&mappingMatchesStage&&!!htmlUrl&&!!pdfUrl;

  React.useEffect(()=>{
    mounted.current=true;
    let alive=true;
    setLoading(true);
    axios.get(endpoint,{params:{checkpointId}}).then(({data})=>{
      if(!alive)return;
      if(data?.stage==null)return;
      const found=verifiedStage(data,checkpointId);
      setStage(found);
      setSelectedPath(found.sources[0]?.path||'');
      if(found.authorNames&&authors.every((a,i)=>authorMatches(a.name,found.authorNames?.[i]))){
        setNames(found.authorNames);setConfirmedNames(true);
      }
    }).catch(err=>{
      if(!alive)return;
      setError(errorText(err));setStale(isConflict(err));
    }).finally(()=>{if(alive)setLoading(false);});
    return()=>{mounted.current=false;alive=false;};
  },[endpoint,checkpointId]);

  React.useEffect(()=>{
    onBusyChange?.(!!busy||loading);
    return ()=>onBusyChange?.(false);
  },[busy,loading,onBusyChange]);

  function fail(err:unknown){
    setError(errorText(err));
    if(isConflict(err))setStale(true);
  }
  function begin(kind:'generate'|'html'|'pdf'|'save'){
    if(clickGuard.current)return false;
    clickGuard.current=true;setBusy(kind);setError('');
    return true;
  }
  function end(){
    clickGuard.current=false;
    if(mounted.current)setBusy(null);
  }
  function updateStage(next:Stage){
    setStage(next);
    setSelectedPath(current=>next.sources.some(f=>f.path===current)?current:next.sources[0]?.path||'');
    setStale(false);
  }
  async function generate(){
    if(!canGenerate||!begin('generate'))return;
    try{
      const {data}=await axios.post(endpoint,{checkpointId,authorNames:names.map(n=>({firstName:normalized(n.firstName),surname:normalized(n.surname)}))});
      if(!mounted.current)return;
      updateStage(verifiedStage(data,checkpointId));
      setFormat('html');
    }catch(err){if(mounted.current)fail(err);}
    finally{end();}
  }
  async function render(kind:Mode){
    if(!stage||stage.committed||stale||!mappingMatchesStage||!begin(kind))return;
    setFormat(kind);
    try{
      const {data}=await axios.post(endpoint+'/'+encodeURIComponent(stage.stageId)+'/render',{checkpointId,format:kind});
      if(!mounted.current)return;
      const next=verifiedStage(data,checkpointId);
      if(next.stageId!==stage.stageId)throw new Error('Draft stage changed while rendering.');
      const url=previewPath(next.previews?.[kind]||data.requestPath,jobId,stage.stageId);
      if(!url)throw new Error('No verified draft preview returned. Saved output is not used.');
      updateStage({...next,previews:{...next.previews,[kind]:url}});
    }catch(err){if(mounted.current)fail(err);}
    finally{end();}
  }
  async function save(){
    if(!canSave||!approveSave||!stage||!begin('save'))return;
    confirmation.current?.close();setApproveSave(false);
    try{
      const {data}=await axios.post(endpoint+'/'+encodeURIComponent(stage.stageId)+'/save',{checkpointId,confirm:'SAVE_REVIEWED_DRAFT'});
      if(!mounted.current)return;
      const next=verifiedStage(data,checkpointId);
      if(next.stageId!==stage.stageId||!next.committed)throw new Error('Save was not confirmed by the server. Reopen the draft before retrying.');
      updateStage(next);
      await onCommitted();
    }catch(err){if(mounted.current)fail(err);}
    finally{end();}
  }
  const labelStage=stage?.committed?'Saved to workspace':stale?'Draft is stale':stage?'Staged · not saved':'Not generated';
  return <section className="suse-card reviewed-stage" aria-labelledby="reviewed-stage-title">
    <header className="reviewed-stage-header">
      <div>
        <h2 id="reviewed-stage-title">Reviewed draft</h2>
        <p>Generate and inspect isolated DAPS sources from the frozen review. Nothing replaces your saved workspace until you explicitly confirm Save.</p>
      </div>
      <span className={'reviewed-stage-status'+(stale?' is-stale':'')+(stage?.committed?' is-saved':'')} role="status">{labelStage}</span>
    </header>
    <p className="reviewed-stage-provenance">Reviewed checkpoint <code>{checkpointId.slice(0,12)}…</code> {stage&&<>· Draft <code>{stage.stageId.slice(0,12)}…</code></>}</p>
    {manualChanges&&<p className="reviewed-stage-warning" role="status"><AlertTriangle size={16}/> An unsaved change exists in the saved-workspace editor. Save or discard it before generating or saving a reviewed draft.</p>}
    {error&&<div className="reviewed-stage-error" role="alert"><AlertTriangle size={17}/><p>{error}{stale?' Return to the current reviewed checkpoint or regenerate from the saved workspace to continue.':''}</p></div>}
    {loading?<p role="status" className="reviewed-stage-progress"><Loader2 size={16} className="animate-spin"/> Checking for a persisted reviewed draft…</p>:<>
      {!stage?.committed&&<div className="reviewed-stage-actions">
        {authors.length>0&&<details className="reviewed-author-map" open={!stage||!confirmedNames}>
          <summary>Confirm author name mapping ({authors.length})</summary>
          <p>Use the exact confirmed author name. Enter the given name(s) and surname without inventing or removing any part of the original.</p>
          <div className="reviewed-author-grid">
            {authors.map((author,i)=><fieldset key={i} disabled={!!busy}>
              <legend>{author.name||'Unnamed author'}</legend>
              {(author.role||author.organization)&&<p>{[author.role,author.organization].filter(Boolean).join(' · ')}</p>}
              <label>Given name(s)<input type="text" value={names[i]?.firstName||''} onChange={e=>{const value=e.currentTarget.value;setNames(current=>current.map((n,j)=>i===j?{...n,firstName:value}:n));setConfirmedNames(false);}} aria-label={'Author '+(i+1)+' given name(s)'}/></label>
              <label>Surname<input type="text" value={names[i]?.surname||''} onChange={e=>{const value=e.currentTarget.value;setNames(current=>current.map((n,j)=>i===j?{...n,surname:value}:n));setConfirmedNames(false);}} aria-label={'Author '+(i+1)+' surname'}/></label>
              {!authorMatches(author.name,names[i])&&<p className="reviewed-author-validation">Enter exactly the confirmed name.</p>}
            </fieldset>)}
          </div>
          <label className="reviewed-checkbox"><input type="checkbox" checked={confirmedNames} disabled={!allNamesValid||!!busy} onChange={e=>setConfirmedNames(e.currentTarget.checked)}/> I have checked the exact author name mapping.</label>
        </details>}
        <button type="button" className="suse-button-primary" disabled={!canGenerate} onClick={generate}>{busy==='generate'?<Loader2 size={16} className="animate-spin"/>:<FileCode size={16}/>} {stage?'Regenerate Draft':'Generate Draft'}</button>
        {busy==='generate'&&<p role="status" className="reviewed-stage-progress">Preparing staged source files. The saved workspace is unchanged.</p>}
      </div>}
      {stage&&<>
        {!mappingMatchesStage&&!stage.committed&&<p role="status" className="reviewed-stage-warning">Confirm the exact author names. If the mapping changed, regenerate the draft before rendering or saving.</p>}
        {stage.warnings.length>0&&<details className="reviewed-stage-notes"><summary>Generation notes ({stage.warnings.length})</summary><ul>{stage.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul></details>}
        <div className="reviewed-stage-grid">
          <section className="reviewed-stage-source" aria-label="Reviewed draft source files">
            <div className="reviewed-stage-subhead"><h3>Draft source files</h3><span>Read only · {stage.sources.length} files</span></div>
            <label className="sr-only" htmlFor="reviewed-stage-source-file">Draft source file</label>
            <select id="reviewed-stage-source-file" value={currentSource?.path||''} onChange={event=>setSelectedPath(event.currentTarget.value)}>
              {stage.sources.map(source=><option key={source.path} value={source.path}>{source.path}</option>)}
            </select>
            <pre aria-label="Generated draft source" tabIndex={0}>{currentSource?.content||''}</pre>
          </section>
          <section className="reviewed-stage-render" aria-label="Reviewed draft render">
            <div className="reviewed-stage-subhead"><h3>Draft render</h3><span>Isolated output only</span></div>
            <div className="reviewed-stage-formats" role="group" aria-label="Draft preview format">
              {(['html','pdf'] as const).map(mode=><button type="button" key={mode} aria-pressed={mode===format} onClick={()=>setFormat(mode)}>{mode.toUpperCase()} {stage.previews?.[mode]&&<CheckCircle2 size={14}/>}</button>)}
              <button type="button" className="suse-button-outline" disabled={!!busy||stale||stage.committed||!mappingMatchesStage} onClick={()=>render(format)}>{busy===format?<Loader2 size={15} className="animate-spin"/>:<Play size={15}/>} Render Draft {format.toUpperCase()}</button>
            </div>
            {stale?<p className="preview-message">This draft is stale. Generate a fresh draft before previewing or saving.</p>:<StudioPreview format={format} url={previewUrl} loading={busy===format} error={error}/>}
          </section>
        </div>
        <footer className="reviewed-stage-footer">
          <p>{stage.committed?<><CheckCircle2 size={17}/> Draft sources saved to the workspace. Existing saved render output is separate; render the saved workspace to update it.</>:<>Render and review both HTML and PDF before final Save. Only the listed source files will replace the saved workspace; Git is not pushed.</>}</p>
          {!stage.committed&&<button type="button" className="suse-button-primary" disabled={!canSave} onClick={()=>{setApproveSave(false);confirmation.current?.showModal();}}><Save size={16}/> Save Reviewed Draft</button>}
        </footer>
      </>}
    </>}
    <dialog ref={confirmation} className="reviewed-stage-confirm" aria-labelledby="reviewed-save-title" onClose={()=>setApproveSave(false)}>
      <form method="dialog" onSubmit={e=>e.preventDefault()}>
        <h3 id="reviewed-save-title">Confirm final Save</h3>
        <p>This replaces the listed source files in the saved workspace using the reviewed checkpoint. Existing saved contents are checked for conflicts. No Git push.</p>
        <ul>{stage?.sources.map(source=><li key={source.path}>{source.path}</li>)}</ul>
        <label className="reviewed-checkbox"><input type="checkbox" checked={approveSave} onChange={e=>setApproveSave(e.currentTarget.checked)}/> I have reviewed the generated sources, HTML and PDF and want to save these changes.</label>
        <div className="reviewed-confirm-actions"><button type="button" className="suse-button-outline" onClick={()=>confirmation.current?.close()}>Cancel</button><button type="button" className="suse-button-primary" disabled={!approveSave||!canSave} onClick={save}>Confirm &amp; Save</button></div>
      </form>
    </dialog>
  </section>;
}
