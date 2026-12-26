import TrdSourceLink from '../components/TrdSourceLink';
import React from 'react';
import axios from 'axios';
import { AlertTriangle, BookOpen, Github, Loader2, Search } from 'lucide-react';

type Declaration = {
  key: string; name: string; value: string; category: string; line: number; end: number;
  refs: string[]; missing: string[]; duplicates: number[]; conflict: boolean; comments: string;
};
type Source = {
  provider: string; solution: string; type: string; path: string; sha256: string;
  blob: string; archived: boolean; rows: Declaration[]; source: string;
};
type Catalog = { repository: string; commit: string; files: Source[] };

function renderEntry(row: Declaration, file: Source, commit: string) {
  return <details key={row.line} className="trd-entry">
    <summary>
      <span className="trd-key">{row.name}</span>
      <span className="trd-value">{row.value || <em>Blank</em>}</span>
      <span className="trd-tags">
        {row.conflict && <strong><AlertTriangle size={14}/> Conflict</strong>}
        {row.refs.length > 0 && <span>{row.refs.length} ref{row.refs.length > 1 ? 's' : ''}</span>}
        <span className={row.category === 'Reusable' ? 'trd-reuse' : ''}>{row.category}</span>
      </span>
    </summary>
    <div className="trd-detail">
      <TrdSourceLink commit={commit} path={file.path} line={row.line} end={row.end}/>
      {!!row.duplicates.length && <p className="text-amber-300">{row.conflict ? 'Conflicting value' : 'Duplicate declaration'} on line {row.duplicates.join(', ')}</p>}
      {row.refs.map(ref => <p key={ref}>References <b>{ref}</b> · {row.missing.includes(ref) ? 'Not defined in this file' :
        file.rows.filter(r => r.key === ref).map(r => 'L' + r.line + ' · ' + (r.value || 'Blank')).join(' / ')}</p>)}
      {row.comments && <pre className="text-gray-500">{row.comments}</pre>}
      <pre>{file.source.split(/\r?\n/).slice(row.line - 1, row.end).join('\n')}</pre>
    </div>
  </details>;
}

export default function VariableCatalog() {
  const [data, setData] = React.useState<Catalog>();
  const [failed, setFailed] = React.useState(false);
  const [syncing,setSyncing] = React.useState(false);
  const [syncMessage,setSyncMessage] = React.useState('');
  const [syncError,setSyncError] = React.useState(false);
  const syncGuard = React.useRef(false);
  const [archive, setArchive] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [type, setType] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [path, setPath] = React.useState('');
  React.useEffect(() => {
    const controller = new AbortController();
    axios.get<Catalog>('/api/trd-catalog', { signal:controller.signal })
      .then(r => setData(r.data)).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  async function syncCatalog() {
    if (syncGuard.current) return;
    syncGuard.current = true; setSyncing(true); setSyncError(false); setSyncMessage('Checking official GitHub repository…');
    try {
      const {data:result} = await axios.post('/api/trd-catalog/sync', {}, {timeout:130000});
      const latest = await axios.get<Catalog>('/api/trd-catalog');
      setData(latest.data); setFailed(false);
      setSyncMessage(result.status === 'updated'
        ? `Catalog updated · ${result.files} sources · ${result.declarations} declarations · ${result.commit.slice(0,12)}`
        : `Already up to date · ${result.commit.slice(0,12)}`);
    } catch (e:any) {
      setSyncError(true); setSyncMessage(e?.response?.data?.error?.message || 'Sync could not be confirmed. Existing catalog retained.');
    } finally { syncGuard.current=false; setSyncing(false); }
  }
  if (failed) return <p role="alert">The local variable catalog could not be loaded.</p>;
  if (!data) return <p role="status">Loading variable catalog…</p>;

  const term = query.trim().toLowerCase();
  const files = data.files.filter(f => f.archived === archive && (!type || f.type === type))
    .map(file => {
      const match = file.path.toLowerCase().includes(term);
      const rows = file.rows.filter(r => (!filter || r.category === filter ||
        (filter === 'Conflicts' && r.conflict) || (filter === 'References' && r.refs.length > 0)) &&
        (match || [r.name,r.value,r.comments].some(s => s.toLowerCase().includes(term))));
      return { file, rows };
    }).filter(f => f.rows.length);
  const providers = [...new Set(files.map(x => x.file.provider))].sort();
  const active = files.find(x => x.file.path === path) || files[0];
  const count = files.reduce((total,x) => total + x.rows.length,0);

  return <div className="page trd">
    <header className="catalog-header">
      <div><p className="text-suse-pine font-semibold text-xs uppercase tracking-wide">SUSE Technical Reference Documentation</p>
      <h1>Variable Catalog</h1>
      <p className="text-gray-500 text-sm">Official source snapshot · {data.repository} · {data.commit.slice(0,12)}</p></div>
      <button type="button" title="Check and refresh from the official SUSE GitHub repository" className="suse-button-outline catalog-sync-button" onClick={()=>void syncCatalog()} disabled={syncing} aria-busy={syncing}>
        {syncing ? <Loader2 size={18} className="animate-spin" aria-hidden="true"/> : <Github size={18} aria-hidden="true"/>}{syncing?'Syncing…':'Auto-Sync'}
      </button>
    </header>
    {syncMessage && <p className={syncError ? 'catalog-sync-status text-red-300' : 'catalog-sync-status text-suse-pine'} role={syncError?'alert':'status'}>{syncMessage}</p>}
    <div className="trd-tools suse-card">
      <div role="group" aria-label="Collection">
        {['Current','Archive'].map((label,i) => <button key={label} aria-pressed={archive === Boolean(i)}
          onClick={() => {setArchive(Boolean(i)); setPath(''); setQuery(''); setFilter(''); setType('');}}>
          {label} · {data.files.filter(f => f.archived === Boolean(i)).length}</button>)}
      </div>
      <label><Search size={18}/><input aria-label="Search catalog" type="search" placeholder="Search providers, keys or values" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <select aria-label="Document type" value={type} onChange={e => setType(e.target.value)}>
        <option value="">All types</option><option>GS</option><option>RC</option>
      </select>
      <select aria-label="Variable filter" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All variables</option>
        {['Reusable','Document only','Review','Conflicts','References'].map(x => <option key={x}>{x}</option>)}
      </select>
    </div>
    <p role="status" className="text-sm text-gray-500">{count.toLocaleString()} declarations · {files.length} files · {providers.length} providers</p>
    {!active ? <p>No matches. Try a different search or filter.</p> :
      <div className="trd-grid">
        <nav tabIndex={0} className="suse-card" aria-label="Catalog sources">
          {providers.map(provider => <div key={provider}>
            <h3>{provider}</h3>
            {files.filter(x => x.file.provider === provider).map(({file,rows}) =>
              <button key={file.path} aria-current={file === active.file ? 'true' : undefined} onClick={() => setPath(file.path)}>
                <b>{file.type}</b><span>{file.solution}</span><small>{rows.length}</small>
              </button>)}
          </div>)}
        </nav>
        <section tabIndex={0} aria-label="Catalog variables" className="suse-card" key={JSON.stringify([active.file.path,term,type,filter])}>
          <div className="trd-heading">
            <h2>{active.file.provider} · {active.file.type}</h2>
            <p className="text-gray-500 text-sm">{active.file.path}</p>
            <details>
              <summary><BookOpen size={16}/> Source and provenance</summary>
              <p>{data.repository}</p><p>Commit {data.commit}</p><p>Git blob {active.file.blob}</p><p>SHA-256 {active.file.sha256}</p>
              <pre tabIndex={0}>{active.file.source}</pre>
            </details>
          </div>
          {active.rows.map(row => renderEntry(row, active.file, data.commit))}
        </section>
      </div>}
  </div>;
}
