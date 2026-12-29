import React from 'react';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import './PipelineTable.css';
import SourceZipButton from './SourceZipButton';

export type JobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export type JobRecord = {
  id: string;
  googleDocTitle?: string;
  googleDocId?: string;
  projectId?: string;
  pipelineId?: string;
  logicalPipelineId?: string;
  editionNo?: number;
  latestEditionNo?: number;
  changeSummary?: string;
  creationMode?: string;
  outputFolderPath?: string;
  pipelineWorkspace?: {
    rootPath?: string;
    documentbase?: string;
    dcFileName?: string;
    partnerName?: string;
    doctype?: string;
  };
  createdAt?: string;
  updatedAt?: string;
  status?: JobStatus;
  reviewedSavedCheckpointId?: string;
  reviewedSavedAt?: string;
  sourceExportAvailable?: boolean;
};

const statusBadgeClass = (status: JobStatus | undefined) => {
  if (status === 'completed') return 'text-suse-pine bg-suse-pine/10';
  if (status === 'processing') return 'text-suse-water bg-suse-water/10';
  if (status === 'failed') return 'text-red-400 bg-red-400/10';
  return 'text-gray-400 bg-gray-400/10';
};

const displayStatus = (status: JobStatus | undefined) => {
  if (status === 'processing') return 'inprogress';
  return status || 'pending';
};


export default function PipelineTable({jobs,projectNameById,onEdit,onDelete,onNewVersion,busy=false}:{
  jobs:JobRecord[]; projectNameById:ReadonlyMap<string,string>;onEdit:(job:JobRecord)=>void;onDelete:(job:JobRecord)=>void|Promise<void>;busy?:boolean;onNewVersion?:(job:JobRecord)=>void;
}) {
  const [target,setTarget]=React.useState<JobRecord|null>(null);
  const dialog=React.useRef<HTMLDialogElement>(null);
  const trigger=React.useRef<HTMLButtonElement|null>(null);
  const tableRegion=React.useRef<HTMLDivElement>(null);
  const cancelButton=React.useRef<HTMLButtonElement>(null);
  const titleId=React.useId(),descId=React.useId();
  React.useLayoutEffect(()=>{
    const node=dialog.current;
    if(target&&node&&!node.open){node.showModal();cancelButton.current?.focus();}
  },[target]);
  function requestDelete(job:JobRecord,button:HTMLButtonElement) {
    if(busy)return;
    trigger.current=button;setTarget(job);
  }
  function close() {
    dialog.current?.close();setTarget(null);
    if(trigger.current?.isConnected)trigger.current.focus();
    trigger.current=null;
  }
  function confirmDelete() {
    if(!target||busy)return;
    const job=target;close();tableRegion.current?.focus();void onDelete(job);
  }
  return <>
<div className="overflow-x-auto" ref={tableRegion} tabIndex={-1}>
            <table className="w-full text-left">
              <thead>
                <tr className="bg-white/5 text-gray-400 text-xs uppercase tracking-wide">
                  <th className="px-6 py-4 font-semibold">Title</th>
                  <th className="px-4 py-4 font-semibold">Version</th>
                  <th className="px-4 py-4 font-semibold">Partner</th>
                  <th className="px-6 py-4 font-semibold">Status</th>
                  <th className="px-6 py-4 font-semibold">Project</th>
                  <th className="px-6 py-4 font-semibold">Created On</th>
                  <th className="px-6 py-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-white/5 transition-colors">
                    <td data-label="Title" className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="font-medium text-gray-200">{job.googleDocTitle || 'Untitled pipeline'}</span>
                        <span className="text-xs text-gray-500 uppercase">{job.googleDocId || job.id}</span>
                      </div>
                    </td>
                    <td data-label="Version" className="px-4 py-4 text-sm">
                      <span className="text-suse-pine font-semibold">{job.editionNo ? `V${job.editionNo}` : 'Legacy'}</span>
                      {job.changeSummary && <span className="block max-w-48 text-xs break-words text-gray-400">{job.changeSummary}</span>}
                    </td>
                    <td data-label="Partner" className="px-4 py-4 text-sm">{job.pipelineWorkspace?.partnerName || '—'}</td>
                    <td data-label="Status" className="px-6 py-4">
                      <span className={clsx('pipeline-status-badge text-xs font-semibold px-2 py-0.5 rounded uppercase tracking-wide', statusBadgeClass(job.status))}>
                        {displayStatus(job.status)}
                      </span>
                    </td>
                    <td data-label="Project" className="px-6 py-4 text-sm text-gray-400">
                      {job.projectId ? projectNameById.get(job.projectId) || job.projectId : 'Unassigned'}
                    </td>
                    <td data-label="Created on" className="px-6 py-4 text-sm text-gray-400">
                      {job.createdAt ? new Date(job.createdAt).toLocaleString() : 'N/A'}
                    </td>
                    <td data-label="Action" className="px-6 py-4">
                      <div className="flex items-center justify-end gap-2">
                        <Link
                          to={job.pipelineWorkspace?.rootPath ? `/pipeline-studio/${job.id}` : `/job/${job.id}`}
                          className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs inline-flex items-center gap-1"
                        >
                          <Eye size={12} /> {job.pipelineWorkspace?.rootPath ? 'Studio' : 'View'}
                        </Link>
                        {onNewVersion && job.logicalPipelineId && <button type="button" onClick={() => onNewVersion(job)} className="px-3 py-1.5 rounded-lg border border-suse-pine/40 text-suse-pine text-xs whitespace-nowrap">+ New Version</button>}
                        <button onClick={() => onEdit(job)} className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs inline-flex items-center gap-1">
                          <Pencil size={12} /> Edit
                        </button>
                        {job.pipelineWorkspace?.rootPath && <SourceZipButton compact jobId={job.id} available={job.sourceExportAvailable===true} disabled={busy}/>}
                        <button type="button" disabled={busy} onClick={(event) => requestDelete(job,event.currentTarget)} className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs inline-flex items-center gap-1">
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
    <dialog ref={dialog} className="pipeline-delete-dialog" aria-labelledby={titleId} aria-describedby={descId}
      role="alertdialog" aria-modal="true" onCancel={event=>{event.preventDefault();close();}}>
      <div className="pipeline-delete-title">
        <span className="pipeline-delete-icon" aria-hidden="true"><Trash2 size={20}/></span>
        <h2 id={titleId}>{target?.editionNo ? `Delete V${target.editionNo}?` : "Delete pipeline?"}</h2>
      </div>
      <p className="pipeline-delete-name">{target?.googleDocTitle||target?.id}</p>
      <p id={descId}>This removes only the selected record from your pipeline list and Recent Activity. Other versions, workspace files and previously generated documents are not deleted.</p>
      <div className="pipeline-delete-actions">
        <button ref={cancelButton} type="button" className="suse-button-outline" onClick={close}>Cancel</button>
        <button type="button" className="pipeline-delete-confirm" disabled={busy} onClick={confirmDelete}>Delete</button>
      </div>
    </dialog>
  </>;
}
