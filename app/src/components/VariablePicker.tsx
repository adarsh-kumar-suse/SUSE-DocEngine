import TrdSourceLink from './TrdSourceLink';
import React from 'react';
import axios from 'axios';
import { X, BookOpen } from 'lucide-react';
import { exclusion, suggestSource, type Approval, type Comparison, type VariableSource } from '../lib/variableSelection';

type Props = {
  type: string; partner: string; solution: string; structure?: object; jobId?: string;
  disabled?: boolean; staged?: Approval; onStage?: (value?: Approval) => void; onSaved?: (content:string) => void;
};
const toggle = (list:string[], key:string) => list.includes(key) ? list.filter(k => k !== key) : [...list,key];
type CatalogFile = Omit<VariableSource,'rows'> & { source?: string; rows: Array<VariableSource['rows'][number] & {end:number; comments?:string; refs?:string[]}> };

function eligibility(file: VariableSource) {
  const issues = new Map<string,string>();
  const byKey = new Map(file.rows.map(row => [row.key,row]));
  function issue(key:string): string {
    if (issues.has(key)) return issues.get(key)!;
    const row = byKey.get(key);
    if (!row) return 'Missing dependency';
    issues.set(key, 'Cycle');
    const invalid = exclusion(row) || (Array.from(row.value.matchAll(/\{([\w.-]+)\}/g))
      .some(m => issue(m[1].toLowerCase())) ? 'Invalid dependency' : '');
    issues.set(key,invalid);
    return invalid;
  }
  file.rows.forEach(row => issue(row.key));
  return issues;
}

function Presence({ present }: {present:boolean}) {
  return <span className={present ? 'var-present' : 'var-missing'}
    title={present ? 'Declared in the target variables file' : 'No declaration in the target variables file'}>
    {present ? 'Available' : 'Not available'}
  </span>;
}

const endpoint = '/api/pipeline/variables/';

export default function VariablePicker(props: Props) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [files,setFiles] = React.useState<CatalogFile[]>([]);
  const [source,setSource] = React.useState('');
  const [catalogPartner,setCatalogPartner] = React.useState('');
  const [catalogType,setCatalogType] = React.useState('');
  const [keys,setKeys] = React.useState<string[]>([]);
  const [query,setQuery] = React.useState('');
  const [preview,setPreview] = React.useState<{token:string;rows:Comparison[]}>();
  const [replace,setReplace] = React.useState<string[]>([]);
  const [commit,setCommit] = React.useState('');
  const heading = React.useRef<HTMLHeadingElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const [busy,setBusy] = React.useState(false);
  const [error,setError] = React.useState('');
  const [approved,setApproved] = React.useState(false);
  const { type,partner,solution,structure,jobId,staged } = props;
  const suggestion = suggestSource(files,type,partner,solution);
  const file = files.find(f => f.path === source);
  const providers: string[] = [...new Set<string>(files.map((f:CatalogFile) => f.provider))].sort();
  const partnerFiles = files.filter(f => f.provider === catalogPartner);
  const groupFiles = partnerFiles.filter(f => f.type === catalogType);
  const canImport = !!file && file.type === type.toUpperCase();
  const issues = React.useMemo(() => file ? eligibility(file) : new Map<string,string>(), [file]);
  const filtered = file?.rows.filter(row => row.category !== 'Document only' &&
    (row.key+' '+row.value).toLowerCase().includes(query.trim().toLowerCase())) || [];
  const eligible = canImport ? filtered.filter(row => !issues.get(row.key)).map(row => row.key) : [];
  React.useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [query,source,preview]);
  React.useEffect(() => { if (ref.current?.open) heading.current?.focus(); }, [preview]);
  const target = JSON.stringify([jobId,structure]);
  React.useEffect(() => { ref.current?.close(); }, [target]);

  function reset() {
    setPreview(undefined); setError(''); setReplace([]); setApproved(false);
  }
  function selectSource(path:string) {
    setSource(path); setKeys([]); setQuery(''); reset();
  }
  function selectPartner(provider:string) {
    const matching = files.filter(f => f.provider === provider);
    const preferredType = matching.some(f => f.type === type.toUpperCase()) ? type.toUpperCase() : matching[0]?.type || '';
    setCatalogPartner(provider); setCatalogType(preferredType);
    selectSource(matching.find(f => f.type === preferredType)?.path || '');
  }
  function selectType(next:string) {
    setCatalogType(next); selectSource(partnerFiles.find(f => f.type === next)?.path || '');
  }
  async function open() {
    reset(); setQuery(''); setKeys(staged?.keys || []); setSource('');
    setFiles([]); setCatalogPartner(''); setCatalogType('');
    ref.current?.showModal();
    setBusy(true);
    try {
      const {data} = await axios.get('/api/trd-catalog');
      setCommit(data.commit);
      const available = (data.files as CatalogFile[]).filter(f => !f.archived && (jobId || f.type === type.toUpperCase()));
      const selected = available.find(f => f.path === staged?.source) || suggestSource(available,type,partner,solution) || (jobId ? available.find(f => f.type === type.toUpperCase()) : undefined);
      setFiles(available);
      setSource(selected?.path || '');
      setCatalogPartner(selected?.provider || ''); setCatalogType(selected?.type || '');
    } catch { setError('Could not load the variable catalog.'); }
    finally { setBusy(false); }
  }
  async function compare() {
    if (!canImport || !keys.length) return;
    reset(); setBusy(true);
    try {
      const {data} = await axios.post(endpoint+'preview',{jobId,structure,selection:{source,keys}});
      setPreview(data);
      ref.current?.scrollTo(0,0);
    } catch (e:any) { setError(e.response?.data?.error?.message || 'Preview failed.'); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview || !approved) return;
    const reviewed = preview.rows.filter(row => row.review).map(row => row.key);
    const selection: Approval = {source,keys,token:preview.token,reviewed,replace,approved:true};
    setBusy(true);
    try {
      if (jobId) {
        const {data} = await axios.post(endpoint+'save',{jobId,selection});
        props.onSaved?.(data.content);
      } else props.onStage?.(selection);
      ref.current?.close();
    } catch (e:any) { setError(e.response?.data?.error?.message || 'Save failed.'); }
    finally { setBusy(false); }
  }

  return <div className="import-control">
    <button type="button" className="partner-add" disabled={props.disabled} onClick={open}>
      <BookOpen size={15}/>{staged ? 'Review selection' : 'Select variables'}
    </button>
    {staged && <><span>{staged.keys.length} selected · Pending Save Structure</span>
      <button type="button" onClick={() => props.onStage?.()}>Remove selection</button></>}
    <dialog ref={ref} className="variable-picker" aria-label="Select catalog variables" onCancel={e => {if (busy) e.preventDefault();}}>
      <header><div><h2 tabIndex={-1} ref={heading}>{preview ? 'Review variable changes' : 'Select catalog variables'}</h2>
        <p>{partner} · {type.toUpperCase()} · {jobId ? 'Workspace variables' : 'New structure'}{commit && ' · Catalog '+commit.slice(0,12)}</p></div>
        <button type="button" disabled={busy} aria-label="Close variable picker" onClick={() => ref.current?.close()}><X size={20}/></button>
      </header>
      <div className="import-body">
        {!preview ? <>
          {jobId ? <section className="picker-catalog-context" aria-label="Variable Catalog source">
            <p className="picker-catalog-caption"><BookOpen size={16} aria-hidden="true"/> Variable Catalog <span>Official SUSE source</span></p>
            <div className="picker-catalog-controls">
              <label>Partner
                <select aria-label="Catalog partner" disabled={busy} value={catalogPartner} onChange={e => selectPartner(e.target.value)}>
                  <option value="">Choose a partner</option>
                  {providers.map(provider => <option key={provider} value={provider}>{provider.toUpperCase()}</option>)}
                </select>
              </label>
              <fieldset className="picker-document-types">
                <legend>Document type</legend>
                {['RC','GS'].map(docType => <label key={docType}>
                  <input type="radio" name="picker-document-type" value={docType} checked={catalogType === docType}
                    disabled={busy || !partnerFiles.some(f => f.type === docType)} onChange={() => selectType(docType)}/>
                  {docType}
                </label>)}
              </fieldset>
            </div>
            {groupFiles.length > 1 && <label>Source document
              <select aria-label="Source document" disabled={busy} value={source} onChange={e => selectSource(e.target.value)}>
                {groupFiles.map(f => <option key={f.path} value={f.path}>{f.solution}{f === suggestion ? ' (suggested)' : ''}</option>)}
              </select>
            </label>}
            {file && <p className="picker-source-path">{file.provider.toUpperCase()} · {file.type} · {file.path}</p>}
            {file && !canImport && <p role="status">Browse only: this workspace uses {type.toUpperCase()}. Select a {type.toUpperCase()} source to import variables.</p>}
          </section> : <label>Catalog source
            <select disabled={busy} value={source} onChange={e => selectSource(e.target.value)}>
              <option value="">Choose a {type.toUpperCase()} source</option>
              {files.map(f => <option key={f.path} value={f.path}>{f.provider} · {f.solution}{f === suggestion ? ' (suggested)' : ''}</option>)}
            </select>
          </label>}
          {file && <>
            <input type="search" aria-label="Filter variables" placeholder="Filter keys or values" value={query} onChange={e => setQuery(e.target.value)}/>
            <div className="import-bulk">
              <button type="button" disabled={busy || !eligible.some(k => !keys.includes(k))}
                onClick={() => {setKeys([...new Set([...keys,...eligible])]);setError('');}}>Select All</button>
              <button type="button" disabled={busy || !keys.length} onClick={() => {setKeys([]);setError('');}}>Deselect All</button>
              <span role="status">{keys.length} selected · {eligible.length} eligible in view</span>
            </div>
            <div className="import-list" ref={list} tabIndex={0} aria-label="Available variables">
              {!filtered.length && <p className="p-3">No matching variables.</p>}
              {filtered.map(row =>
                <div className="import-option" key={row.line}>
                  <label>
                    <input type="checkbox" disabled={busy || !canImport || !!issues.get(row.key)} checked={keys.includes(row.key)}
                      onChange={() => {setKeys(toggle(keys,row.key));setError('');}}/>
                    <span><b>{row.key}</b>{jobId ? <span className="picker-row-badge-group">
                      <span className={row.category === 'Reusable' ? 'trd-reuse picker-row-badge' : 'picker-row-badge'}>{row.category}</span>
                      {issues.get(row.key) && <span className="picker-row-issue">{issues.get(row.key)}</span>}
                    </span> : ' · '+(issues.get(row.key) || row.category)}<small>{row.value}</small></span>
                  </label>
                  {jobId ? <details className="picker-source-evidence">
                    <summary>Source evidence · line {row.line}</summary>
                    <TrdSourceLink path={source} commit={commit} line={row.line} end={row.end}/>
                    {file.source && <pre>{file.source.split(/\r?\n/).slice(row.line-1,row.end).join('\n')}</pre>}
                    {row.comments && <p>{row.comments}</p>}
                  </details> : <TrdSourceLink path={source} commit={commit} line={row.line} end={row.end}/>}
                </div>)}
            </div>
            <p>Select All adds eligible matches. Deselect All clears the entire selection.</p>
          </>}
        </> : <>
          <div className="import-legend"><Presence present/><Presence present={false}/></div>
          <div className="import-list" ref={list} tabIndex={0} aria-label="Variable comparisons">
            {preview.rows.map(row => {
              const conflict = row.existing !== null && row.existing !== row.incoming;
              const declaration = ':' + row.key + ': ';
              const original = file?.rows.find(r => r.line === row.line);
              const reviewRefs = row.refs.filter(key => preview.rows.some(dep => dep.key === key && dep.review));
              return <article key={row.key}>
                <div className="import-summary">
                  <div className="import-meta">
                    <b>{row.key}</b>
                    <span>{row.dependency ? 'Dependency' : 'Selected'}</span>
                    {row.review && <span className="verify-value" tabIndex={0} aria-describedby={'verify-'+row.key}>Verify value</span>}
                    {conflict && <strong className="text-amber-300">Conflict</strong>}
                  </div>
                  <Presence present={row.existing !== null}/>
                </div>
                {row.review && <div role="tooltip" id={'verify-'+row.key} className="verify-tip">
                  {reviewRefs.length
                    ? 'This value references variables also flagged for review ('+reviewRefs.join(', ')+').'
                    : 'This key does not match the catalog’s reusable naming rules.'}
                  {' '}Check that the value fits this document.
                </div>}
                <div className="import-values">
                  {row.existing !== null && <div><small>Existing</small><code>{declaration + row.existing}</code></div>}
                  <div><small>Proposed</small><code>{declaration + row.incoming}</code></div>
                </div>
                {!!row.refs.length && <p>Requires {row.refs.join(', ')}</p>}
                <div className="import-decisions">
                  <TrdSourceLink path={source} commit={commit} line={row.line} end={original?.end}/>
                  {conflict && (row.locked ? <span>Protected alias · Keep</span> :
                    <select aria-label={'Conflict for '+row.key} disabled={busy} value={replace.includes(row.key) ? 'Replace' : 'Keep'}
                      onChange={() => {setReplace(toggle(replace,row.key));setApproved(false);}}>
                      <option>Keep</option><option>Replace</option>
                    </select>)}
                </div>
              </article>;
            })}
          </div>
          <label><input type="checkbox" disabled={busy} checked={approved} onChange={e => setApproved(e.target.checked)}/>
            I reviewed all {preview.rows.length} variables and approve these changes, including dependencies and replacements.</label>
        </>}
        {error && <p role="alert" className="text-red-300">{error}</p>}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
        {preview && <button type="button" disabled={busy} onClick={reset}>Back</button>}
        {preview ? <button type="button" className="suse-button-primary" onClick={apply}
          disabled={busy || !approved}>
          {jobId ? 'Save variables' : 'Stage for Save Structure'}</button> :
          <button type="button" className="suse-button-primary" disabled={busy || !canImport || !keys.length} onClick={compare}>Preview variables</button>}
      </footer>
    </dialog>
  </div>;
}
