import React from 'react';
import axios from 'axios';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { FolderGit2, Plus, Pencil, RefreshCw, FileText } from 'lucide-react';
import PipelineTable, {type JobRecord,type JobStatus} from '../components/PipelineTable';
import SuccessNotice from '../components/SuccessNotice';
import {type ProjectSummary,setActiveProjectId} from '../lib/projects';

const apiError=(e:any)=>e?.response?.data?.error?.message || e?.message || 'Action failed.';
const sorted=(jobs:JobRecord[])=>jobs.slice().sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)));
const rootId=(j:JobRecord)=>j.logicalPipelineId||j.pipelineId||j.id;
function useProjectData(){
  const [jobs,setJobs]=React.useState<JobRecord[]>([]);
  const [projects,setProjects]=React.useState<ProjectSummary[]>([]);
  const [error,setError]=React.useState('');
  const [loading,setLoading]=React.useState(true);
  const [status,setStatus]=React.useState('');
  const [busy,setBusy]=React.useState(false);
  const load=React.useCallback(async()=>{try{
    const [p,j]=await Promise.all([axios.get('/api/projects'),axios.get('/api/jobs')]);
    setProjects(Array.isArray(p.data)?p.data:[]);setJobs(Array.isArray(j.data)?j.data:[]);setError('');
  }catch(e){setError(apiError(e));}finally{setLoading(false)}},[]);
  React.useEffect(()=>{void load();const n=setInterval(load,10000);return()=>clearInterval(n)},[load]);
  async function run(action:()=>Promise<unknown>,message:string){
    setBusy(true);setError('');setStatus('');
    try{const result=await action();setStatus(message);await load();return result;}
    catch(e){setError(apiError(e));return undefined;}finally{setBusy(false)}
  }
  return {jobs,projects,error,loading,status,setStatus,busy,load,run};
}
type Data=ReturnType<typeof useProjectData>;
function ProjectTable({data}:{data:Data}){
 const visible=data.projects.filter(p=>p.role==='owner'&&(p.fixedPartnerKey||data.jobs.some(j=>j.projectId===p.id)||!p.isPersonal));
 return <section className="suse-card overflow-hidden">
   <div className="p-5 flex items-center justify-between border-b border-white/10"><h2 className="flex items-center gap-2"><FolderGit2 size={20}/>My Projects</h2><span className="text-xs text-gray-400">{visible.length} projects</span></div>
   {!visible.length?<div className="p-10 text-center"><p className="text-gray-400 mb-4">No personal projects yet. Start a project to choose its partner and create the first pipeline.</p><Link className="suse-button-primary inline-flex items-center gap-2" to="/new?project=new"><Plus size={18}/>Start a Project</Link></div>:
   <div className="overflow-x-auto"><table className="w-full text-left"><thead className="text-gray-400 text-xs uppercase bg-white/5"><tr>{['Project','Partner','Pipelines','Versions','Updated','Action'].map(h=><th key={h} className="p-4">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/10">{visible.map(p=>{const jobs=data.jobs.filter(j=>j.projectId===p.id);return <tr key={p.id}><td className="p-4 font-semibold">{p.name}<div className="text-xs text-gray-400">{p.description}</div></td><td className="p-4">{p.fixedPartnerKey||'Legacy workspace'}</td><td className="p-4">{new Set(jobs.map(rootId)).size}</td><td className="p-4">{jobs.length}</td><td className="p-4 text-sm text-gray-400">{new Date(p.updatedAt).toLocaleDateString()}</td><td className="p-4"><Link to={`/projects/${p.id}`} onClick={()=>setActiveProjectId(p.id)} className="suse-button-outline whitespace-nowrap">Open Project</Link></td></tr>})}</tbody></table></div>}
 </section>
}
function JobsPanel({data,jobs,title}:{data:Data,jobs:JobRecord[],title:string}){
 const navigate=useNavigate();
 const [editing,setEditing]=React.useState<JobRecord|null>(null);
 const [editTitle,setEditTitle]=React.useState('');
 const [editStatus,setEditStatus]=React.useState<JobStatus>('pending');
 const [version,setVersion]=React.useState<JobRecord|null>(null);
 const [mode,setMode]=React.useState<'copy'|'fresh'>('copy');
 const [summary,setSummary]=React.useState('');
 const openEdit=(j:JobRecord)=>{setEditing(j);setEditTitle(j.googleDocTitle||'');setEditStatus(j.status||'pending')};
 const dialog=React.useRef<HTMLDialogElement>(null);
 React.useEffect(()=>{if(version&&!dialog.current?.open)dialog.current?.showModal();if(!version&&dialog.current?.open)dialog.current.close()},[version]);
 const projectNameById=new Map<string,string>(data.projects.map(p=>[p.id,p.name] as [string,string]));
 return <>
 {editing&&<section className="suse-card p-5 space-y-3"><h2 className="flex gap-2 items-center"><Pencil size={16}/>Edit {editing.editionNo?`V${editing.editionNo}`:'Pipeline'}</h2>
 <div className="flex gap-2"><input aria-label="Pipeline title" className="w-full bg-suse-dark/70 border border-white/10 rounded-lg p-2" value={editTitle} onChange={e=>setEditTitle(e.target.value)}/><select aria-label="Pipeline status" className="bg-suse-dark/70 border border-white/10 rounded-lg p-2" value={editStatus} onChange={e=>setEditStatus(e.target.value as JobStatus)}>{['pending','processing','completed','failed'].map(x=><option key={x}>{x}</option>)}</select></div>
 <button className="suse-button-primary mr-2" disabled={data.busy||!editTitle.trim()} onClick={()=>void data.run(async()=>{await axios.patch(`/api/jobs/${editing.id}`,{googleDocTitle:editTitle.trim(),status:editStatus});setEditing(null)},'Pipeline updated.')}>Save</button><button className="suse-button-outline" onClick={()=>setEditing(null)}>Cancel</button></section>}
 <section className="suse-card overflow-hidden"><div className="p-5 border-b border-white/10 flex items-center justify-between"><h2>{title}</h2><span className="text-xs text-gray-400">{jobs.length} records</span></div>
 {data.loading&&!jobs.length?<div className="p-12 text-center">Loading…</div>:!jobs.length?<div className="p-12 text-center text-gray-400"><FileText className="mx-auto mb-3" size={32}/>No pipelines yet.</div>:<PipelineTable jobs={sorted(jobs)} projectNameById={projectNameById} onEdit={openEdit} onDelete={async j=>{await data.run(()=>axios.delete(`/api/jobs/${j.id}`),'Selected record removed.')}} onNewVersion={j=>{setVersion(j);setMode('copy');setSummary('')}} busy={data.busy}/>}
 </section>
 <dialog ref={dialog} className="pipeline-delete-dialog" aria-labelledby="new-version-title" onCancel={e=>{e.preventDefault();setVersion(null)}}><div className="space-y-4">
 <h2 id="new-version-title">Create New Version</h2>
 <p>From V{version?.editionNo} to V{(version?.latestEditionNo||version?.editionNo||0)+1}. Your existing version stays unchanged.</p>
 <label className="flex gap-2"><input type="radio" checked={mode==='copy'} onChange={()=>setMode('copy')}/>Copy previous version (content, variables and assets)</label>
 <label className="flex gap-2"><input type="radio" checked={mode==='fresh'} onChange={()=>setMode('fresh')}/>Start fresh with the same project and partner</label>
 <label className="block">Change summary / description<textarea value={summary} maxLength={2000} onChange={e=>setSummary(e.target.value)} className="mt-2 w-full bg-suse-dark/70 border border-white/10 rounded-lg p-3" rows={4} placeholder="What are you changing?"/></label>
 <div className="flex justify-end gap-2"><button className="suse-button-outline" onClick={()=>setVersion(null)} disabled={data.busy}>Cancel</button><button className="suse-button-primary" disabled={data.busy||!version} onClick={()=>void data.run(async()=>{if(!version)return;const r=await axios.post(`/api/jobs/${version.id}/new-version`,{mode,changeSummary:summary});setVersion(null);navigate(`/pipeline-studio/${r.data.job.id}`)},'Version created.')}>Create Version</button></div></div></dialog>
 </>
}
function Notice({data}:{data:Data}){return <>{data.error&&<p role="alert" className="p-3 rounded-lg border border-red-500/40 text-red-300">{data.error}</p>}{data.status&&<SuccessNotice message={data.status} onDismiss={()=>data.setStatus('')}/>}</>}
const Create=()=> <Link to="/new?project=new" className="suse-button-primary inline-flex gap-2 items-center"><Plus size={18}/>Start a Project</Link>;
export function ProjectDashboard(){
 const data=useProjectData();
 const personal=data.projects.filter(p=>p.fixedPartnerKey||data.jobs.some(j=>j.projectId===p.id));
 return <div className="page dashboard"><div className="page-title flex justify-between items-center"><div><h1>Documentation Projects</h1><p className="text-gray-400">Your personal workspaces and version history</p></div><Create/></div>
 <div className="metrics project-metrics">{[['Projects',personal.length],['Pipelines',new Set(data.jobs.map(rootId)).size],['Versions',data.jobs.filter(j=>j.editionNo).length],['Jobs',data.jobs.length]].map(([name,value])=><div key={name} className="suse-card p-5"><p className="text-gray-400 text-sm uppercase">{name}</p><strong className="project-metric-value">{value}</strong></div>)}</div>
 <Notice data={data}/><ProjectTable data={data}/><JobsPanel data={data} jobs={sorted(data.jobs).slice(0,8)} title="Recent Pipeline Activity"/></div>
}
export function OwnedProjects(){const data=useProjectData();return <div className="page"><div className="page-title flex justify-between items-center"><h1>Project Owned</h1><Create/></div><Notice data={data}/><ProjectTable data={data}/><Link to="/collaboration-workspace" className="text-suse-pine text-sm">Existing collaboration tools</Link></div>}
export function ProjectDetail(){
 const {projectId}=useParams();const data=useProjectData();const project=data.projects.find(p=>p.id===projectId);
 const [selected,setSelected]=React.useState('');
 const jobs=data.jobs.filter(j=>j.projectId===projectId);const groups=[...new Map(sorted(jobs).reverse().map(j=>[rootId(j),j])).values()];
 React.useEffect(()=>{if(projectId)setActiveProjectId(projectId)},[projectId]);
 return <div className="page"><Link to="/projects-owned" className="text-suse-pine">← All Projects</Link>
 <div className="page-title flex items-center justify-between"><div><h1>{project?.name||'Project'}</h1><p>Partner: <strong className="text-suse-pine">{project?.fixedPartnerKey||'Legacy workspace'}</strong></p></div>{project&&<Link className="suse-button-primary inline-flex gap-2 items-center" to={`/new?project=${project.id}`}><Plus size={18}/>New Pipeline</Link>}</div>
 <Notice data={data}/><section className="project-filter-bar" aria-label="Project pipeline filter"><div className="project-filter-control"><label htmlFor="pipeline-filter">Pipeline</label><select id="pipeline-filter" value={selected} onChange={e=>setSelected(e.target.value)} className="bg-suse-dark/70 rounded-lg border border-white/10 p-2"><option value="">All pipelines</option>{groups.map(j=><option key={rootId(j)} value={rootId(j)}>{j.googleDocTitle||rootId(j)}</option>)}</select></div><div className="project-filter-counts"><span>{groups.length} {groups.length === 1 ? "pipeline" : "pipelines"}</span><span>{jobs.length} {jobs.length === 1 ? "version" : "versions"}</span></div>
 <div className="project-filter-chips">{groups.map(j=><button key={rootId(j)} type="button" aria-pressed={selected===rootId(j)} onClick={()=>setSelected(rootId(j))} className={"rounded-lg px-3 py-2 border text-sm "+(selected===rootId(j)?"border-suse-pine bg-suse-pine/10":"border-white/10")}>{j.googleDocTitle||rootId(j)} · {jobs.filter(k=>rootId(k)===rootId(j)).length} versions</button>)}</div></section>
 <JobsPanel data={data} jobs={selected?jobs.filter(j=>rootId(j)===selected):jobs} title="Pipeline Versions"/></div>
}
export function AllPipelines(){const data=useProjectData();return <div className="page pipelines"><div className="page-title flex items-center justify-between"><div><h1>Pipelines</h1><p className="text-gray-400">All projects, versions and job activity</p></div><div className="flex gap-2"><button className="suse-button-outline inline-flex items-center gap-2" onClick={data.load}><RefreshCw size={16}/>Refresh</button><Link to="/projects-owned" className="suse-button-primary">Open Projects</Link></div></div><Notice data={data}/><JobsPanel data={data} jobs={data.jobs} title="Pipelines"/></div>}
