import React from 'react';
import axios from 'axios';
import { ListChecks, X } from 'lucide-react';
import type { ValidationReport } from '../lib/variableValidator';

type Props = {
  jobId:string; path:string; dc:string; draft:string; dirty:boolean; disabled:boolean;
  source:React.RefObject<HTMLTextAreaElement | null>;
};
const tabs = ['Total','Used','Unused','Warnings','Errors'] as const;

export default function VariableValidator({jobId,path,dc,draft,dirty,disabled,source}:Props) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const request = React.useRef<AbortController | null>(null);
  const [report,setReport] = React.useState<ValidationReport>();
  const [error,setError] = React.useState('');
  const [tab,setTab] = React.useState<typeof tabs[number]>('Total');
  const [query,setQuery] = React.useState('');
  const title = React.useId();

  // Invalidate even if an aborted response resolves after another request.
  React.useLayoutEffect(() => {
    const modal = dialog.current;
    return () => { request.current?.abort(); modal?.close(); };
  },[draft,jobId,path,dc]);

  async function validate() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(''); setReport(undefined); setQuery(''); setTab('Total');
    dialog.current?.showModal();
    try {
      const response = await axios.post<ValidationReport>('/api/pipeline/'+jobId+'/validate-variables',
        {path,dcFileName:dc,draft},{signal:controller.signal});
      if (!controller.signal.aborted) setReport(response.data);
    } catch (e) {
      if (!controller.signal.aborted) setError(axios.isAxiosError(e) && e.response?.data?.error?.message ||
        'Validation unavailable. Check access and the current DC.');
    }
  }

  function goTo(line:number) {
    dialog.current?.close();
    const editor = source.current;
    if (!editor) return;
    const lines = editor.value.split('\n');
    const start = lines.slice(0,line-1).reduce((n,s)=>n+s.length+1,0);
    editor.focus({preventScroll:true});
    editor.setSelectionRange(start,start+(lines[line-1]?.length || 0));
    editor.scrollTop = Math.max(0,(line-3)*parseFloat(getComputedStyle(editor).lineHeight));
  }

  const vars = report?.variables || [];
  const used = vars.filter(v=>v.uses.length).length;
  const issues = [...(report?.issues || []), ...vars.filter(v=>!v.uses.length).map(v=>({
    level:'Warning' as const, file:v.file, line:v.line, message:'Unused declaration · '+v.declaration
  }))];
  const warnings = issues.filter(i=>i.level==='Warning').length;
  const counts = [vars.length,used,vars.length-used,warnings,issues.length-warnings];
  const matches = (text:string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const rows = tab==='Errors' || tab==='Warnings'
    ? issues.filter(i=>i.level+'s'===tab && matches(i.message+' '+i.file+':'+i.line))
    : vars.filter(v=>(tab==='Total' || (tab==='Used')===!!v.uses.length) &&
        matches(v.declaration+' '+v.file+':'+v.line+' '+v.uses.map(u=>u.file+':'+u.line+' '+u.detail).join(' ')));

  return <>
    <button type="button" className="validate-vars" aria-haspopup="dialog" title="Validate variables without saving"
      disabled={disabled} onClick={validate}><ListChecks size={16}/>Validate</button>
    <dialog className="validation" ref={dialog} aria-labelledby={title} onClose={()=>request.current?.abort()}
      onKeyDown={e=>{
        e.stopPropagation();
        if (e.key==='Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); dialog.current?.close(); }
      }}>
      <header><div><h2 id={title}>Variable validation</h2>
        <p>{dirty?'Unsaved draft':'Saved source'} · {path}</p></div>
        <button type="button" aria-label="Close validation" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      </header>
      {error ? <p role="alert">{error}</p> : !report ? <p role="status">Checking declarations and document references…</p> :
        <>
          <div className="validation-counts" role="group" aria-label="Filter validation results">
            {tabs.map((name,i)=><button type="button" key={name} aria-pressed={tab===name}
              title={name==='Unused'?'Unused declarations are warnings, not errors':name+' results'}
              onClick={()=>setTab(name)}>{name}<strong>{counts[i]}</strong></button>)}
          </div>
          <input type="search" aria-label="Filter validation evidence" placeholder="Filter by variable, file or detail"
            value={query} onChange={e=>setQuery(e.target.value)}/>
          <p role="status">{rows.length} shown · {report.files.length} files checked · Warnings include unused declarations</p>
          <section key={tab+query} tabIndex={0} aria-label="Validation evidence">
            {!rows.length && <p>No matching results.</p>}
            {rows.map((row,i)=><article key={i}>
              {'uses' in row ? <>
                <div><code>{row.declaration}</code><b className={row.uses.length?'used':'unused'}>{row.uses.length?'Used':'Unused'}</b></div>
                {row.uses.length>0 && <details><summary>Usage · {row.uses[0].file}:{row.uses[0].line}</summary>
                  {row.uses.map((u,j)=><p key={j}>{u.file}:{u.line} · {u.detail}</p>)}
                  {row.uses.length===12 && <p>Showing up to 12 references.</p>}
                </details>}
              </> : <strong className={row.level==='Error'?'invalid':'unused'}>{row.level} · {row.message}</strong>}
              {row.file===path ? <button type="button" title="Go to declaration in the editor"
                onClick={()=>goTo(row.line)}>{row.file}:{row.line}</button> : <p>{row.file}:{row.line}</p>}
            </article>)}
          </section>
        </>}
      <footer>Static check · No save or render<button type="button" onClick={()=>dialog.current?.close()}>Close</button></footer>
    </dialog>
  </>;
}
