import SourceZipButton from '../components/SourceZipButton';
import SuccessNotice from '../components/SuccessNotice';
import { useLayoutContext } from '../components/Layout';
import StructuredReview, { type FrozenReview } from "../components/StructuredReview";
import type { MetadataCandidateGroups } from "../components/MetadataCandidates";
import ReviewedDraft from "../components/ReviewedDraft";
import VariableValidator from "../components/VariableValidator";
import VariablePicker from '../components/VariablePicker';
import { StudioPreview } from '../components/StudioPreview';
import React from 'react';
import axios from 'axios';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, FileCode, FolderTree, Loader2, Maximize2, Play, RefreshCw, Save, Upload, X } from 'lucide-react';
import { clsx } from 'clsx';

type WorkspaceItem = {
  path: string;
  group: string;
  editable: boolean;
  alias?: string;
  preview: string;
};

type WorkspaceTreeResponse = {
  jobId: string;
  rootPath: string;
  documentbase: string | null;
  dcFileName: string | null;
  items: WorkspaceItem[];
};

type JobRecord = {
  id: string;
  projectId?:string;
  editionNo?:number;
  googleDocTitle?: string;
  status?: string;
  reviewUploadId?:string;
  reviewedSavedCheckpointId?:string;
  reviewedSavedAt?:string;
  sourceExportAvailable?:boolean;
  renderArtifacts?: {htmlBuildDir?:string;htmlFile?:string;html?:string;pdf?:string};
  pipelineWorkspace?: {
    partnerName: string; doctype: string;
    rootPath?: string;
    documentbase?: string;
    dcFileName?: string;
  };
};

type ApiErrorDetails = {
  phase?: string;
  hints?: string[];
  details?: unknown;
};

const formatApiErrorDetails = (value: ApiErrorDetails | unknown) => {
  if (!value || typeof value !== 'object') return [] as string[];
  const details = value as ApiErrorDetails;
  const parts: string[] = [];
  if (details.phase) parts.push(`Phase: ${details.phase}`);
  if (Array.isArray(details.hints) && details.hints.length > 0) {
    parts.push(`Check: ${details.hints.join(', ')}`);
  }
  if (typeof details.details === 'string' && details.details.trim()) {
    parts.push(details.details.trim());
  }
  return parts;
};

const toApiErrorMessage = (err: unknown, fallback: string) => {
  const maybe = err as {
    response?: { data?: { error?: ({ message?: string; details?: ApiErrorDetails | string } & ApiErrorDetails) | string } };
    message?: string;
  };
  const apiError = maybe?.response?.data?.error;
  if (typeof apiError === 'string') return apiError;
  if (typeof apiError === 'object' && apiError?.message) {
    const parts = [apiError.message];
    if (apiError.phase || apiError.hints || typeof apiError.details === 'string') {
      parts.push(...formatApiErrorDetails(apiError));
    } else if (typeof apiError.details === 'object' && apiError.details) {
      parts.push(...formatApiErrorDetails(apiError.details));
    }
    return parts.join('\n');
  }
  return maybe?.message || fallback;
};

export default function PipelineStudio() {
  const { jobId } = useParams();
  const {projects} = useLayoutContext();
  const activeJobId=React.useRef(jobId);activeJobId.current=jobId;

  const [job, setJob] = React.useState<JobRecord | null>(null);
  const currentJob = job?.id === jobId ? job : null;
  const owningProject = projects.find(p => p.id === currentJob?.projectId);
  const [tree, setTree] = React.useState<WorkspaceTreeResponse | null>(null);
  const viewer = React.useRef<HTMLDialogElement>(null);
  const [inspection, setInspection] = React.useState<(WorkspaceItem & { content?: string; image?: string; folder?: boolean }) | null>(null);
  const groups = React.useMemo(() => {
    const items = tree?.items || [];
    return ['Source', 'Shared', 'Media', 'Manifest', 'Generated build', 'Other', 'Unavailable']
      .map(group => ({ group, files: items.filter(item => item.group === group).sort((a,b) => a.path.localeCompare(b.path)) }))
      .filter(section => section.files.length);
  }, [tree]);

  const [treeLoading, setTreeLoading] = React.useState(true);
  const [fileLoading, setFileLoading] = React.useState(false);
  const [saveLoading, setSaveLoading] = React.useState(false);
  const [uploadLoading, setUploadLoading] = React.useState(false);
  const [renderLoading, setRenderLoading] = React.useState(false);

  const [selectedFilePath, setSelectedFilePath] = React.useState('');
  const [selectedDcFile, setSelectedDcFile] = React.useState('');
  const [fileContent, setFileContent] = React.useState('');
  const sourceRevision=React.useRef<string>();
  const [savedContent, setSavedContent] = React.useState('');
  const pickerRef = React.useRef<HTMLInputElement>(null);
  const [reviewFilename, setReviewFilename] = React.useState('');
  const [reviewExtraction, setReviewExtraction] = React.useState<any>(null);
  const [showExtractedView, setShowExtractedView] = React.useState(true);

  const [format, setFormat] = React.useState<'html' | 'pdf'>('html');
  const [renderPreviewUrl, setRenderPreviewUrl] = React.useState('');
  const [renderError, setRenderError] = React.useState('');

  const [error, setError] = React.useState('');
  const [status, setStatus] = React.useState('');

  const gutterRef = React.useRef<HTMLPreElement | null>(null);

  const editorRef = React.useRef<HTMLDivElement>(null);
  const sourceRef = React.useRef<HTMLTextAreaElement>(null);
  const expandRef = React.useRef<HTMLButtonElement>(null);
  const restoreEditor = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => restoreEditor.current?.(), []);

  function expandEditor() {
    const panel = editorRef.current;
    const source = sourceRef.current;
    if (!panel || !source || restoreEditor.current) return;
    const focus = document.activeElement === source ? source : expandRef.current;
    const { scrollTop, scrollLeft } = source;
    const workspace = panel.closest('.workspace');
    const pageTop = workspace?.scrollTop ?? 0;
    const background: HTMLElement[] = [];
    // Keep the textarea and its selection in place while isolating the dialog.
    for (let el = panel; el.parentElement && el !== document.body; el = el.parentElement) {
      for (const sibling of el.parentElement.children) {
        if (sibling !== el && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    source.focus({ preventScroll: true });
    source.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' });
    restoreEditor.current = () => {
      restoreEditor.current = null;
      panel.removeAttribute('aria-modal');
      panel.setAttribute('role', 'region');
      background.forEach(el => { el.inert = false; });
      focus?.focus({ preventScroll: true });
      source.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' });
      if (workspace) workspace.scrollTop = pageTop;
    };
  }

  const loadJob = React.useCallback(async () => {
    if (!jobId) return;
    const response = await axios.get(`/api/jobs/${jobId}`);
    if(activeJobId.current===jobId && response.data?.id===jobId) setJob(response.data as JobRecord);
  }, [jobId]);

  const loadWorkspaceTree = React.useCallback(async () => {
    if (!jobId) return null;
    const response = await axios.get(`/api/pipeline/${jobId}/workspace-tree`);
    const payload = response.data as WorkspaceTreeResponse;
    if(activeJobId.current!==jobId || payload.jobId!==jobId) return null;
    setTree(payload);


    const dcCandidates = (payload.items || [])
      .filter((item) => item.editable && /^DC-/.test(item.path.split('/').pop() || ''))
      .map((item) => item.path.split('/').pop() || '')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    if (dcCandidates.length > 0) {
      setSelectedDcFile((current) => {
        if (current && dcCandidates.includes(current)) return current;
        if (payload.dcFileName && dcCandidates.includes(payload.dcFileName)) return payload.dcFileName;
        return dcCandidates[0];
      });
    } else {
      setSelectedDcFile('');
    }

    return payload;
  }, [jobId]);

  const loadFileContent = React.useCallback(
    async (targetPath: string) => {
      if (!jobId || !targetPath) return;
      setFileLoading(true);
      setError('');
      try {
        const response = await axios.get(`/api/pipeline/${jobId}/workspace-file`, {
          params: { path: targetPath },
        });
        if(activeJobId.current!==jobId) return;
        if (!response.data.editable) throw new Error('Refresh the workspace to open this entry.');
        const content = String(response.data?.content || '');
        sourceRevision.current=response.data.sourceRevision;
        setSelectedFilePath(String(response.data?.path || targetPath));
        setFileContent(content);
        setSavedContent(content);
      } catch (err) {
        setError(toApiErrorMessage(err, 'Failed to load workspace file.'));
      } finally {
        setFileLoading(false);
      }
    },
    [jobId],
  );

  const refreshWorkspace = async () => {
    setTreeLoading(true);
    setError('');
    try {
      const payload = await loadWorkspaceTree();
      if (!payload) return;

      const editableFiles = (payload.items || [])
        .filter((item) => item.editable)
        .map((item) => item.path)
        .sort((a, b) => a.localeCompare(b));

      if (!selectedFilePath || !editableFiles.includes(selectedFilePath)) {
        const preferred = editableFiles.find(path => path === 'adoc/' + payload.documentbase + '.adoc') || editableFiles.find((path) => path.toLowerCase().endsWith('.adoc')) || editableFiles[0] || '';
        if (preferred) {
          await loadFileContent(preferred);
        } else {
          setSelectedFilePath('');
          setFileContent('');
          setSavedContent('');
        }
      }
    } finally {
      setTreeLoading(false);
    }
  };

  React.useEffect(() => {
    const bootstrap = async () => {
      if (!jobId) return;
      setTreeLoading(true);
      setError('');
      setStatus('');
      try {
        await Promise.all([loadJob(), refreshWorkspace()]);
      } catch (err) {
        setError(toApiErrorMessage(err, 'Failed to initialize pipeline studio.'));
      } finally {
        setTreeLoading(false);
      }
    };
    bootstrap();
  }, [jobId, loadJob]);

  const isPipelineVars = !!tree?.documentbase && !!job?.pipelineWorkspace?.doctype && selectedFilePath === 'adoc/' + tree?.documentbase + '-vars.adoc';
  const unsavedChanges = selectedFilePath.length > 0 && fileContent !== savedContent;

  const lineNumbers = React.useMemo(() => {
    const total = Math.max(1, fileContent.split(/\r?\n/).length);
    return Array.from({ length: total }, (_, index) => String(index + 1)).join('\n');
  }, [fileContent]);

  const editableFiles = React.useMemo(
    () =>
      (tree?.items || [])
        .filter((item) => item.editable)
        .map((item) => item.path)
        .sort((a, b) => a.localeCompare(b)),
    [tree],
  );

  const saveFileContent = async () => {
    if (!jobId || !selectedFilePath) return;
    setSaveLoading(true);
    setError('');
    setStatus('');
    try {
      const response = await axios.put(`/api/pipeline/${jobId}/workspace-file`, {
        path: selectedFilePath,
        content: fileContent,sourceRevision:sourceRevision.current,
      });
      sourceRevision.current=response.data.sourceRevision;
      setSavedContent(fileContent);
      const varsRewrite = response.data?.varsRewrite as
        | { rewritten?: boolean; changedKeys?: number; addedKeys?: number; removedKeys?: number }
        | undefined;
      if (selectedFilePath.toLowerCase().endsWith('-vars.adoc') && varsRewrite) {
        const summary = `changed=${varsRewrite.changedKeys || 0}, added=${varsRewrite.addedKeys || 0}, removed=${varsRewrite.removedKeys || 0}`;
        setStatus(
          varsRewrite.rewritten
            ? `Saved ${selectedFilePath} and updated main adoc variable usage (${summary}).`
            : `Saved ${selectedFilePath} (${summary}).`,
        );
      } else {
        setStatus(`Saved ${selectedFilePath}`);
      }
    } catch (err) {
      setError(toApiErrorMessage(err, 'Failed to save file.'));
    } finally {
      setSaveLoading(false);
    }
  };

  const [step,setStep] = React.useState(1);
  const stepIntent=React.useRef(false);
  const [frozenReview,setFrozenReview] = React.useState<FrozenReview>();
  const [checkpointId,setCheckpointId]=React.useState<string>();
  const [workspaceView,setWorkspaceView]=React.useState<'draft'|'saved'>('saved');
  const [stageBusy,setStageBusy]=React.useState(false);
  const [savedRenderStale,setSavedRenderStale]=React.useState(false);
  React.useEffect(()=>{setWorkspaceView(checkpointId?'draft':'saved');setStageBusy(false);},[jobId,checkpointId]);
  const [freezePending,setFreezePending]=React.useState(false);
  const freezeInFlight=React.useRef(false);
  const [savedWorkspaceJob,setSavedWorkspaceJob]=React.useState<string>();
  const [savedPreview,setSavedPreview]=React.useState<{jobId:string;html?:string;pdf?:string}>();
  const [reviewStarted,setReviewStarted]=React.useState(false);
  const reviewStartedRef=React.useRef(false);
  const openedSaved=React.useRef(false);
  const [restoreReady,setRestoreReady]=React.useState(false);
  const savedAccess=!!jobId && savedWorkspaceJob===jobId && !reviewStarted && restoreReady;
  const canOpenWorkspace=!!frozenReview || savedAccess;

  const invalidateReview=React.useCallback(()=>{
    reviewStartedRef.current=true;setReviewStarted(true);
    setFrozenReview(undefined);
    setStep(1);
    setStatus('Review changed. Freeze again before generating a new draft.');
  },[]);
  const reviewSequence = React.useRef(0);
  const [candidateSource,setCandidateSource] = React.useState<{jobId:string; file?:File; sequence:number; sections:any[]; reviewUploadId:string|null; extractionHash?:string; snapshot?:FrozenReview; sourceGroups?:MetadataCandidateGroups}>();
  const [editLoading,setEditLoading]=React.useState(false);
  const editInFlight=React.useRef(false);
  type SaveEntry={snapshot:FrozenReview;groups?:MetadataCandidateGroups};
  type DraftTransport={jobId:string;sequence:number;reviewUploadId:string|null;extractionHash:string;checkpointId:string|null;revision:string|null;groups?:MetadataCandidateGroups;pending?:SaveEntry;inFlight?:Promise<void>;failed:boolean};
  const transport=React.useRef<DraftTransport>();
  const [canDiscard,setCanDiscard]=React.useState(false);
  const [missingOriginal,setMissingOriginal]=React.useState(false);
  const [draftSaveState,setDraftSaveState]=React.useState<'idle'|'saving'|'saved'|'error'>('idle');
  const activeTransport=(t:DraftTransport)=>transport.current===t&&activeJobId.current===t.jobId&&reviewSequence.current===t.sequence;
  const flushDraft=(t:DraftTransport):Promise<void>=>{
    if(t.inFlight)return t.inFlight;
    if(!t.pending)return Promise.resolve();
    t.failed=false;
    if(activeTransport(t))setDraftSaveState('saving');
    const run=async()=>{
      while(t.pending){
        const entry=t.pending;t.pending=undefined;
        try{
          const {data}=await axios.put('/api/pipeline/'+t.jobId+'/review-draft',{expectedRevision:t.revision,expectedCheckpointId:t.checkpointId,expectedExtractionHash:t.extractionHash,reviewUploadId:t.reviewUploadId,snapshot:entry.snapshot,metadataCandidates:entry.groups?{groups:entry.groups}:undefined});
          if(typeof data.draftRevision!=='string'||data.extractionHash!==t.extractionHash||(t.reviewUploadId!==null?data.reviewUploadId!==t.reviewUploadId:typeof data.reviewUploadId!=='string'))throw new Error('Unexpected draft identity returned by server.');
          t.reviewUploadId=data.reviewUploadId;t.revision=data.draftRevision;
        }catch(err){
          // Keep newer queued edits rather than overwriting them with the failed older one.
          if(!t.pending)t.pending=entry;
          t.failed=true;
          if(activeTransport(t)){setDraftSaveState('error');setError(toApiErrorMessage(err,'Draft autosave failed. Retry saving before leaving or freezing.'));}
          throw err;
        }
      }
      if(activeTransport(t)){setDraftSaveState('saved');setError('');}
    };
    const pending=run().finally(()=>{t.inFlight=undefined;});
    t.inFlight=pending;
    return pending;
  };
  const queueDraft=(snapshot:FrozenReview,groups?:MetadataCandidateGroups)=>{
    const t=transport.current;
    if(!t||!activeTransport(t)){setDraftSaveState('error');setError('Draft identity is unavailable. Reopen the pipeline before editing.');return;}
    if(groups)t.groups=structuredClone(groups);
    t.pending={snapshot:structuredClone(snapshot),groups:t.groups};
    setDraftSaveState('saving');
    // One in-flight => subsequent edits coalesce into the latest snapshot.
    void flushDraft(t).catch(()=>{});
  };
  React.useEffect(()=>{
    const beforeUnload=(e:BeforeUnloadEvent)=>{
      const t=transport.current;
      if(t?.pending||t?.inFlight){e.preventDefault();e.returnValue='';}
    };
    let leaving:HTMLAnchorElement|null=null;
    const routeLink=(e:MouseEvent)=>{
      const t=transport.current;
      const link=(e.target as Element|null)?.closest?.('a[href]') as HTMLAnchorElement|null;
      if(!t||(!t.pending&&!t.inFlight)||!link||link.target&&link.target!=='_self'||link.hasAttribute('download')||e.button!==0||e.ctrlKey||e.shiftKey||e.altKey||e.metaKey)return;
      const url=new URL(link.href,location.href);
      if(url.origin!==location.origin||url.pathname===location.pathname)return;
      e.preventDefault();e.stopPropagation();
      leaving=link;
      void flushDraft(t).then(()=>{
        const next=leaving;leaving=null;
        if(next?.isConnected&&!(t.pending||t.inFlight))next.click();
      }).catch(()=>{leaving=null;});
    };
    window.addEventListener('beforeunload',beforeUnload);
    document.addEventListener('click',routeLink,true);
    return ()=>{window.removeEventListener('beforeunload',beforeUnload);document.removeEventListener('click',routeLink,true);};
  },[]);

  React.useLayoutEffect(()=>{
    setStep(1);stepIntent.current=false;initialRestoreJob.current=undefined;
    transport.current=undefined;setDraftSaveState('idle');setRestoreReady(false);
    setSavedRenderStale(false);setWorkspaceView('saved');setStageBusy(false);
    setCheckpointId(undefined);setFreezePending(false);freezeInFlight.current=false;
    setSavedWorkspaceJob(undefined);
    setSavedPreview(undefined);
    setReviewStarted(false);reviewStartedRef.current=false;
    openedSaved.current=false;
    setFrozenReview(undefined);
    setCandidateSource(undefined);
    setReviewExtraction(null);
    setReviewFilename('');
    setUploadLoading(false);setEditLoading(false);editInFlight.current=false;
    return ()=>{ reviewSequence.current++; };
  },[jobId]);

  // Existing saved documents use server-authenticated job state and matching
  // workspace entries, not browser flags or a prior extraction.
  React.useEffect(()=>{
    if(!jobId || job?.id!==jobId || tree?.jobId!==jobId || !tree.documentbase || openedSaved.current) return;
    const base=tree.documentbase;
    const required=['adoc/'+base+'.adoc','adoc/'+base+'-vars.adoc','adoc/'+base+'-docinfo.xml','DC-'+base];
    const present=new Set(tree.items.filter(x=>x.editable).map(x=>x.path));
    if(!required.every(x=>present.has(x))) return;
    let alive=true;
    (async()=>{
      const id=encodeURIComponent(jobId),artifacts=job.renderArtifacts;
      const urls:{jobId:string;html?:string;pdf?:string}={jobId};
      const candidates:Partial<Record<'html'|'pdf',string>>={};
      if(artifacts?.htmlBuildDir&&artifacts.htmlFile&&/^[\w.-]+\.html?$/i.test(artifacts.htmlFile)) candidates.html='/api/rendered-html/'+id+'/'+encodeURIComponent(artifacts.htmlFile);
      if(artifacts?.pdf) candidates.pdf='/api/rendered-file?jobId='+id+'&format=pdf';
      await Promise.all((Object.entries(candidates) as ['html'|'pdf',string][]).map(async([kind,url])=>{
        try { const response=await axios.head(url);const contentType=String(response.headers['content-type']||'');
          if(contentType.includes(kind==='html'?'text/html':'application/pdf')) urls[kind]=url;
        } catch { /* missing saved artifact must not trigger a render */ }
      }));
      if(!alive||activeJobId.current!==jobId||openedSaved.current) return;
      if(job.status==='completed'||urls.html||urls.pdf) {
        openedSaved.current=true;
        setSavedWorkspaceJob(jobId);setSavedPreview(urls);
        if(job.reviewedSavedCheckpointId&&!urls.html&&!urls.pdf)setSavedRenderStale(true);
        if(!reviewStartedRef.current){if(urls.html)setFormat('html');else if(urls.pdf)setFormat('pdf');}
      }
    })();
    return ()=>{alive=false;};
  },[job,tree,jobId]);

  const hydrateReview=async()=>{
    if(!jobId||editInFlight.current||uploadLoading)return;
    editInFlight.current=true;setEditLoading(true);setError('');
    const sequence=++reviewSequence.current;
    try{
      const {data}=await axios.get('/api/pipeline/'+jobId+'/review-edit');
      if(activeJobId.current!==jobId||sequence!==reviewSequence.current)return;
      if(data.jobId!==jobId||!Array.isArray(data.sections)||!Array.isArray(data.snapshot?.items)||!data.metadataCandidates?.groups||typeof data.extractionHash!=='string')
        throw new Error('The saved extraction could not be restored.');
      setCanDiscard(Boolean(data.openStepOne));setMissingOriginal(Boolean(data.sourceUnavailable));
      if(data.openStepOne){stepIntent.current=true;setStep(1);}
      const dirty=data.dirtyDraft===true;
      const restoredFrozen=typeof data.checkpointId==='string'&&!dirty;
      if(data.reviewUploadId!==null&&typeof data.reviewUploadId!=='string')throw new Error('Invalid review source identity.');
      if(dirty&&typeof data.draftRevision!=='string')throw new Error('Invalid editable draft revision.');
      const groups=structuredClone(data.metadataCandidates.groups);
      transport.current={jobId,sequence,reviewUploadId:data.reviewUploadId,extractionHash:data.extractionHash,checkpointId:data.checkpointId||null,revision:dirty?data.draftRevision:null,groups,failed:false};
      setCandidateSource({jobId,sequence,sections:data.sections,reviewUploadId:data.reviewUploadId,extractionHash:data.extractionHash,snapshot:structuredClone(data.snapshot),sourceGroups:groups});
      setReviewExtraction({sections:data.sections});setReviewFilename(restoredFrozen?'Restored reviewed checkpoint':dirty?'Restored editable draft':'Recovered saved extraction');setShowExtractedView(true);
      if(dirty){
        reviewStartedRef.current=true;setReviewStarted(true);setFrozenReview(undefined);setCheckpointId(undefined);setStep(1);setDraftSaveState('saved');
        setStatus('Your latest editable draft was restored. Freeze to generate a new reviewed version.');
      }else if(restoredFrozen){
        setCheckpointId(data.checkpointId);setFrozenReview(structuredClone(data.snapshot));if(!stepIntent.current)setStep(2);
        setStatus('Reviewed content restored. The existing checkpoint stays valid until you edit.');
      }else{
        if(data.legacyRecovery!==true){reviewStartedRef.current=true;setReviewStarted(true);setStep(1);}
        setStatus(data.notice||'Saved extraction restored. Review metadata and freeze before replacing existing content.');
      }
    }catch(err){
      if(activeJobId.current===jobId&&sequence===reviewSequence.current&&err?.response?.status!==404)setError(toApiErrorMessage(err,'Unable to restore saved review. Existing saved workspace is unchanged.'));
      else if(activeJobId.current===jobId&&sequence===reviewSequence.current&&stepIntent.current)setError(toApiErrorMessage(err,'No saved editable extraction is available.'));
    }
    finally{if(activeJobId.current===jobId&&sequence===reviewSequence.current){editInFlight.current=false;setEditLoading(false);setRestoreReady(true);}}
  };
  const initialRestoreJob=React.useRef<string>();
  React.useEffect(()=>{
    if(!jobId||job?.id!==jobId||tree?.jobId!==jobId||initialRestoreJob.current===jobId||reviewStartedRef.current)return;
    initialRestoreJob.current=jobId;void hydrateReview();
  },[jobId,job?.id,tree?.jobId]);
  React.useEffect(()=>{
    if(restoreReady&&savedAccess&&!reviewStartedRef.current&&!stepIntent.current)setStep(2);
  },[restoreReady,savedAccess]);
  const openReview=async()=>{
    if(stageBusy||freezePending||uploadLoading||editInFlight.current)return;
    stepIntent.current=true;setStep(1);
    if(candidateSource?.jobId===jobId&&reviewExtraction){setShowExtractedView(true);return;}
    if(!jobId||(!frozenReview&&!savedAccess))return;
    await hydrateReview();
  };
  const markReviewEdited=React.useCallback(()=>{reviewStartedRef.current=true;setReviewStarted(true);},[]);

  const uploadForReview = async (uploadFile: File) => {
    if (!jobId || uploadLoading || editLoading || freezePending) return;
    if (!uploadFile.name.toLowerCase().endsWith('.docx')) {
      setStatus('');
      setError('Only .docx files are supported.');
      return;
    }
    const previous=transport.current;
    if(previous&&(previous.pending||previous.inFlight)){
      try{await flushDraft(previous);}catch{return;}
    }
    const sequence = ++reviewSequence.current;
    transport.current=undefined;setDraftSaveState('idle');setRestoreReady(true);
    reviewStartedRef.current=true;setReviewStarted(true);
    setFrozenReview(undefined);setCheckpointId(undefined);setStep(1);
    setCandidateSource(undefined);
    setReviewExtraction(null);
    setReviewFilename('');
    setUploadLoading(true);
    setError('');
    setStatus('');
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      const response = await axios.post(`/api/pipeline/${jobId}/upload-for-review`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (sequence !== reviewSequence.current) return;
      const extraction = response.data?.extraction || null;
      if(extraction&&typeof response.data?.reviewUploadId==='string'&&typeof response.data?.extractionHash==='string'){
        transport.current={jobId,sequence,reviewUploadId:response.data.reviewUploadId,extractionHash:response.data.extractionHash,checkpointId:null,revision:null,failed:false};
        setCandidateSource({jobId,file:uploadFile,sequence,sections:extraction.sections||[],reviewUploadId:response.data.reviewUploadId,extractionHash:response.data.extractionHash});
      }
      setStep(1);
      setReviewExtraction(extraction);
      setShowExtractedView(true);
      setReviewFilename(uploadFile.name);
      setMissingOriginal(false);setCanDiscard(Boolean(response.data.canDiscard));
      setStatus('Review the extracted content. Freeze saves only the reviewed checkpoint.');
    } catch (err) {
      if (sequence !== reviewSequence.current) return;
      setError(toApiErrorMessage(err, 'Failed to upload DOCX for review.'));
    } finally {
      if (sequence === reviewSequence.current) setUploadLoading(false);
    }
  };

  React.useEffect(() => {
    setRenderError('');
    setRenderPreviewUrl(savedPreview?.jobId===jobId && selectedDcFile===tree?.dcFileName ? savedPreview[format]||'' : '');
  }, [format, selectedDcFile, jobId, savedPreview, tree?.dcFileName]);

  const runDaps = async () => {
    if (!jobId) return;
    setRenderLoading(true);
    setRenderError('');
    setRenderPreviewUrl('');
    setError('');
    setStatus('');
    try {
      const response = await axios.post(`/api/pipeline/${jobId}/render-${format}`, {
        dcFileName: selectedDcFile || undefined,
      });
      const requestPath = String(response.data?.requestPath || '');
      if (!requestPath) {
        throw new Error('Render output URL not returned by API.');
      }
      // Validate the rendered file is accessible before showing the iframe.
      await axios.head(requestPath);
      setRenderPreviewUrl(requestPath);
      setSavedRenderStale(false);
      if(activeJobId.current===jobId && selectedDcFile===tree?.dcFileName) setSavedPreview(current=>({...current,jobId,[format]:requestPath}));
      setStatus(`DAPS ${format.toUpperCase()} render completed.`);
    } catch (err) {
      const message = toApiErrorMessage(err, 'DAPS render failed.');
      setRenderError(message);
      setError(message);
    } finally {
      setRenderLoading(false);
    }
  };

  const refreshAfterReviewedSave=async()=>{
    if(!jobId||activeJobId.current!==jobId)return;
    // Existing saved preview can describe the old sources. Do not present the
    // isolated draft render as a saved artifact, or automatically run DAPS.
    setSavedRenderStale(true);setSavedPreview(undefined);setRenderPreviewUrl('');
    try {
      await Promise.all([loadJob(),refreshWorkspace()]);
      if(selectedFilePath && !unsavedChanges && activeJobId.current===jobId)await loadFileContent(selectedFilePath);
      if(activeJobId.current===jobId)setStatus('Reviewed draft sources saved. Run DAPS in the saved workspace to refresh its rendered output.');
    }catch(err){
      if(activeJobId.current===jobId)setError(toApiErrorMessage(err,'Sources saved, but refreshing the saved workspace failed. Refresh Tree before editing.'));
    }
  };

  const openEntry = async (item: WorkspaceItem) => {
    if (item.editable) {
      if (item.path === selectedFilePath || fileLoading || saveLoading) return;
      if (unsavedChanges && !window.confirm('Discard unsaved changes and open another source file?')) return;
      return loadFileContent(item.path);
    }
    try {
      const { data } = await axios.get(`/api/pipeline/${jobId}/workspace-file`, { params: { path: item.path } });
      setInspection(data);
      viewer.current?.showModal();
    } catch (err) {
      setError(toApiErrorMessage(err, 'Could not open this workspace entry.'));
    }
  };

  return (
    <div className="page pipelinestudio">
      <div className="page-title flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-suse-pine font-semibold">Pipeline Studio</p>
          <h1 className="text-white">{job?.googleDocTitle || tree?.documentbase || jobId}</h1>
          {currentJob && <p className="studio-project-context"><span>Project: <strong>{owningProject?.name || (currentJob.projectId ? "Project unavailable" : "Legacy workspace")}</strong></span>{currentJob.editionNo ? <span className="studio-version-badge">V{currentJob.editionNo}</span> : null}</p>}
          <p className="text-xs text-gray-500 mt-1">Workspace: {tree?.rootPath || job?.pipelineWorkspace?.rootPath || 'not configured'}</p>
        </div>
        <div className="studio-actions flex flex-wrap items-center gap-2">
          <Link to="/pipelines" className="px-3 py-2 rounded-lg border border-white/10 text-xs text-gray-300 hover:bg-white/5">
            Back to Pipelines
          </Link>
          <input
            ref={pickerRef}
            hidden
            type="file"
            accept=".docx"
            aria-label="Select DOCX file"
            disabled={!jobId || uploadLoading || stageBusy || editLoading || freezePending}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = ''; // Allow selecting the same DOCX again.
              if (file) void uploadForReview(file);
            }}
          />
          <button
            type="button"
            className="studio-upload inline-flex items-center gap-2 rounded-lg px-3 py-2 disabled:opacity-50"
            onClick={() => pickerRef.current?.click()}
            disabled={!jobId || uploadLoading || stageBusy || editLoading || freezePending}
            aria-busy={uploadLoading}
          >
            {uploadLoading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
            {uploadLoading ? 'Uploading…' : 'Upload and Preview DOCX'}
          </button>
          <button
            type="button"
            onClick={refreshWorkspace}
            disabled={treeLoading || stageBusy}
            className="px-3 py-2 rounded-lg border border-suse-pine/30 text-xs text-suse-pine hover:bg-suse-pine/10 inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw size={12} className={clsx(treeLoading && 'animate-spin')} />
            Refresh Tree
          </button>
        </div>
      </div>

      <nav className="studio-steps" aria-label="Studio steps">
        <button type="button" aria-current={step===1?'step':undefined} disabled={stageBusy||editLoading||freezePending} onClick={()=>void openReview()}>
          <span>1</span>Upload &amp; Review</button>
        <button type="button" aria-current={step===2?'step':undefined}
          disabled={!canOpenWorkspace || stageBusy || editLoading} title={canOpenWorkspace?'Open workspace':'Freeze the validated review first'}
          onClick={()=>{if(canOpenWorkspace) setStep(2);}}>
          <span>2</span>Workspace &amp; Render</button>
        {step===2 && <button type="button" className="step-toggle" disabled={stageBusy||editLoading||freezePending} onClick={()=>void openReview()}>← Back</button>}
      </nav>
      {error ? <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{error}</div> : null}
      {status ? (status.startsWith('Review changed.') || status.startsWith('Review the extracted content.')
        ? <div className="rounded-xl border border-suse-pine/30 bg-suse-pine/10 p-3 text-sm text-suse-pine">{status}</div>
        : <SuccessNotice message={status} onDismiss={()=>setStatus('')}/>) : null}

      <section hidden={step!==1} className="studio-review suse-card" aria-labelledby="review-title">
        <div className="review-heading">
          <h2 id="review-title">Extracted Content Review</h2>
          {reviewExtraction && (
            <>
              <span className="text-sm text-gray-500">{reviewFilename}</span>
              <button
                type="button"
                aria-expanded={showExtractedView}
                aria-controls="review-content"
                onClick={() => setShowExtractedView(prev => !prev)}
                className="px-3 py-1 rounded-lg border border-white/10 text-suse-pine hover:bg-white/5"
              >
                {showExtractedView ? 'Hide View' : 'View Extracted'}
              </button>
            </>
          )}
        </div>
        {missingOriginal&&<p role="status">Original DOCX unavailable. This review uses the saved extraction.</p>}
        {draftSaveState!=='idle'&&<div className="flex flex-wrap items-center gap-2 text-xs my-2" role="status">
          <span className={draftSaveState==='error'?'text-red-500':'text-suse-pine'}>{draftSaveState==='saving'?'Saving editable draft…':draftSaveState==='saved'?'Editable draft saved':'Editable draft not saved'}</span>
          {canDiscard&&draftSaveState==='saved'&&<button type="button" className="px-2 py-1 rounded border" disabled={freezePending||uploadLoading} onClick={async()=>{
            const t=transport.current;
            if(!t?.revision||t.pending||t.inFlight||!window.confirm("Discard your editable changes and restore the last frozen review or extraction?"))return;
            try {
              await axios.delete('/api/pipeline/'+t.jobId+'/review-draft',{data:{reviewUploadId:t.reviewUploadId,expectedRevision:t.revision}});
              window.location.reload();
            } catch(err){setError(toApiErrorMessage(err,"The draft changed. Reopen Step 1."));}
          }}>Discard draft</button>}
          {draftSaveState==='error'&&<button type="button" className="px-2 py-1 rounded border" onClick={()=>{const t=transport.current;if(t)void flushDraft(t).catch(()=>{});}}>Retry saving draft</button>}
        </div>}
        {editLoading&&<p role="status" className="text-sm text-gray-500 my-3">Restoring saved content…</p>}
        {!reviewExtraction ? (
          <p className="text-sm text-gray-500">{editLoading?'Loading the editable review…':frozenReview||savedAccess?'Saved workspace is available in Step 2. If saved content could not be restored, try Step 1 again or upload a new DOCX.':'Upload a DOCX, review its sections and metadata, then use Freeze & Next to unlock Workspace & Render.'}</p>
        ) : (
          <div id="review-content" hidden={!showExtractedView}>
            {candidateSource && candidateSource.jobId===jobId &&
              <StructuredReview key={candidateSource.sequence} jobId={jobId} file={candidateSource.file}
                sections={candidateSource.sections} initialSnapshot={candidateSource.snapshot} sourceGroups={candidateSource.sourceGroups} frozen={!!frozenReview} freezePending={freezePending} onReturn={()=>setStep(2)}
                onInvalidate={invalidateReview} onEdit={markReviewEdited} onDraftChange={queueDraft}
                onFreeze={async snapshot=>{
                  if(candidateSource.sequence!==reviewSequence.current||freezeInFlight.current||!jobId) return;
                  freezeInFlight.current=true;setFreezePending(true);setError('');
                  try {
                    const t=transport.current;
                    if(!t||!activeTransport(t))throw new Error('Draft identity is unavailable. Reopen the pipeline.');
                    if(t.revision||t.pending||t.inFlight){
                      // Ensure freeze uses the same latest structural state; strict
                      // resolved metadata may differ from intermediate autosave metadata.
                      t.pending={snapshot:structuredClone(snapshot),groups:t.groups};
                    }
                    await flushDraft(t);
                    let reviewUploadId=t.reviewUploadId;
                    if(!reviewUploadId){
                      const bound=await axios.post('/api/pipeline/'+jobId+'/review-edit',{expectedExtractionHash:t.extractionHash});
                      if(!activeTransport(t))return;
                      if(bound.data.jobId!==jobId||typeof bound.data.reviewUploadId!=='string'||bound.data.checkpointId)throw new Error('Unable to bind the saved extraction safely.');
                      reviewUploadId=bound.data.reviewUploadId;t.reviewUploadId=reviewUploadId;
                      setCandidateSource(current=>current?.sequence===candidateSource.sequence?{...current,reviewUploadId}:current);
                    }
                    const {data}=await axios.post('/api/pipeline/'+jobId+'/review-checkpoint',{reviewUploadId,snapshot,expectedDraftRevision:t.revision,expectedCheckpointId:t.checkpointId});
                    if(!activeTransport(t)||data.jobId!==jobId||data.reviewUploadId!==reviewUploadId||!Array.isArray(data.snapshot?.items)) return;
                    t.checkpointId=data.checkpointId;t.revision=null;setDraftSaveState('idle');
                    setCheckpointId(data.checkpointId);
                    setFrozenReview(structuredClone(data.snapshot));
                    setStep(2);
                    setStatus('Review frozen. Reviewed checkpoint saved; workspace source files were not changed.');
                  }catch(err){if(activeJobId.current===jobId)setError(toApiErrorMessage(err,'Unable to save the reviewed checkpoint.'));}
                  finally{if(activeJobId.current===jobId){freezeInFlight.current=false;setFreezePending(false);}}
                }}/>}
            {frozenReview && <p className="text-xs text-suse-pine mt-2">Review frozen. Further edits require validation and a new freeze.</p>}
          </div>
        )}
      </section>

      {step===2 && frozenReview && <section className="suse-card frozen-review-card" aria-labelledby="frozen-review-title">
        <div className="flex flex-wrap items-center gap-2">
          <CheckCircle2 size={16} className="text-suse-pine"/>
          <h2 id="frozen-review-title">Frozen review snapshot</h2>
          <span className="text-xs text-gray-500">{frozenReview.items.length} blocks · reviewed checkpoint{frozenReview.excluded?.length?' · '+frozenReview.excluded.length+' excluded source blocks':''}</span>
          <button type="button" className="ml-auto px-3 py-1 rounded-lg border border-white/10 text-suse-pine hover:bg-white/5" disabled={stageBusy||editLoading} onClick={()=>void openReview()}>{editLoading?'Restoring review…':'Edit Reviewed Content'}</button>
        </div>
        <p className="text-sm text-gray-500 mt-2">This reviewed checkpoint is saved for secure resume. Generate a separate draft below to inspect the reviewed source and render output. Existing workspace tools remain separate.</p>
        <details className="legacy-review">
          <summary>View frozen review JSON (read only)</summary>
          <pre aria-label="Frozen review JSON" tabIndex={0} className="mt-2 text-xs overflow-auto max-h-56 whitespace-pre-wrap break-words">{JSON.stringify(frozenReview,null,2)}</pre>
        </details>
      </section>}
      {step===2 && savedAccess && !frozenReview && <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-gray-500" role="status">Existing saved workspace · no new review snapshot. Saved render output is shown when available.</p>
        <button type="button" className="px-3 py-1 rounded-lg border border-white/10 text-suse-pine hover:bg-white/5" disabled={stageBusy||editLoading} onClick={()=>void openReview()}>{editLoading?'Recovering extraction…':'Edit Saved Extraction'}</button>
      </div>}
      {step===2 && frozenReview && checkpointId && jobId && <>
        <div className="reviewed-workspace-tabs" role="group" aria-label="Workspace version">
          <button type="button" aria-pressed={workspaceView==='draft'} disabled={stageBusy} onClick={()=>setWorkspaceView('draft')}>Reviewed Draft</button>
          <button type="button" aria-pressed={workspaceView==='saved'} disabled={stageBusy} onClick={()=>setWorkspaceView('saved')}>Saved Workspace</button>
          <p>{workspaceView==='draft'?'Isolated staging · reviewed sources':'Existing files · existing render'}</p>
        </div>
        <div hidden={workspaceView!=='draft'}>
          <ReviewedDraft key={jobId+':'+checkpointId} jobId={jobId} checkpointId={checkpointId} snapshot={frozenReview}
            manualChanges={unsavedChanges||saveLoading||fileLoading||renderLoading} onCommitted={refreshAfterReviewedSave}
            onBusyChange={setStageBusy}/>
        </div>
      </>}
      {step===2 && workspaceView==='saved' && savedRenderStale && <div className="reviewed-stage-warning" role="status">Saved source files changed. Run DAPS again to refresh the saved render; the reviewed draft preview remains separate.</div>}
      <div className="studio-grid" hidden={step!==2 || !canOpenWorkspace || (!!frozenReview && workspaceView==='draft')}>
        <section className="suse-card studio-source">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-white flex items-center gap-2">
              <FolderTree size={14} className="text-suse-pine" />
              Workspace Files
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {jobId && <SourceZipButton key={jobId} jobId={jobId}
                available={job?.sourceExportAvailable===true}
                disabled={unsavedChanges||saveLoading||fileLoading||renderLoading||stageBusy}
                disabledReason={unsavedChanges?'Save the source file before downloading.':undefined}/>}
            {isPipelineVars && job?.pipelineWorkspace ?
              <VariablePicker type={job.pipelineWorkspace.doctype} partner={job.pipelineWorkspace.partnerName}
                solution={tree?.documentbase || ''} jobId={jobId} disabled={unsavedChanges || fileLoading || saveLoading}
                onSaved={content => {if(sourceRevision.current)void loadFileContent(selectedFilePath);setFileContent(content); setSavedContent(content); setStatus('Variables saved.');}}/> :
            <span className="text-xs text-gray-500">{editableFiles.length} editable</span>}
            </div>
          </div>

          <div className="file-tree rounded-xl border border-white/10 bg-suse-dark/70 p-3 max-h-64 overflow-auto custom-scrollbar">
            {treeLoading ? (
              <div className="py-6 text-center text-gray-500 text-xs">
                <Loader2 className="mx-auto mb-2 animate-spin" size={14} />
                Loading workspace tree...
              </div>
            ) : !groups.length ? (
              <div className="py-6 text-center text-gray-500 text-xs">No workspace files found.</div>
            ) : (
              groups.map(({ group, files }) => (
                <details key={group} open={group === 'Source'}>
                  <summary>{group} · {files.length}{group !== 'Source' && group !== 'Unavailable' ? ' · Read only' : ''}</summary>
                  {files.map(item => (
                    <button type="button" key={item.path} disabled={item.preview === 'blocked'}
                      className={clsx('w-full text-left text-xs hover:bg-white/5', item.path === selectedFilePath && 'bg-suse-pine/20')}
                      aria-current={item.path === selectedFilePath ? 'true' : undefined}
                      onClick={() => openEntry(item)}>
                      {item.path}{item.alias && <span className="text-suse-pine"> ↗ {item.alias}</span>}
                      {item.preview === 'blocked' && ' · Unavailable'}
                    </button>
                  ))}
                </details>
              ))
            )}
          </div>
          <dialog className="workspace-inspector" ref={viewer} aria-labelledby="inspected-path" onClose={() => setInspection(null)}>
            <header>
              <div>
                <p className="text-xs text-suse-pine">{inspection?.group} · Read only</p>
                <h3 id="inspected-path">{inspection?.path}</h3>
                {inspection?.alias && <p className="text-sm text-gray-500">Links to {inspection.alias}</p>}
              </div>
              <button type="button" aria-label="Close file preview" onClick={() => viewer.current?.close()}><X size={20}/></button>
            </header>
            {inspection?.folder ? tree?.items.filter(item => item.path.startsWith('media/') && item.preview === 'image').map(item =>
              <button type="button" key={item.path} onClick={() => openEntry(item)}>{item.path}</button>
            ) : inspection?.image ? <img src={inspection.image} alt={inspection.path}/> : <pre>{inspection?.content}</pre>}
          </dialog>

          <div className="studio-editor-slot">
            <div
              ref={editorRef}
              className="studio-editor rounded-xl border border-white/10 flex flex-col overflow-hidden"
              role="region"
              aria-label="Source editor"
              onKeyDown={event => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing && restoreEditor.current) {
                  event.preventDefault();
                  restoreEditor.current();
                }
              }}
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
                <div className="text-xs text-gray-400 flex items-center gap-2">
                  <FileCode size={12} className="text-suse-pine" />
                  {selectedFilePath || 'Select a file to edit'}
                </div>
                <div className="source-actions flex items-center gap-1">
                  <button
                    type="button"
                    onClick={saveFileContent}
                    disabled={!unsavedChanges || saveLoading || !selectedFilePath}
                    className="px-3 py-1 rounded-md border border-suse-pine/30 text-xs text-suse-pine hover:bg-suse-pine/10 inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {saveLoading ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                    Save
                  </button>
                  {jobId && isPipelineVars && <VariableValidator jobId={jobId} path={selectedFilePath}
                    dc={selectedDcFile} draft={fileContent} dirty={unsavedChanges} disabled={fileLoading || saveLoading}
                    source={sourceRef} />}
                  <button
                    ref={expandRef}
                    type="button"
                    className="expand-source"
                    aria-haspopup="dialog"
                    disabled={!selectedFilePath || fileLoading}
                    onMouseDown={event => event.preventDefault()}
                    onClick={expandEditor}
                  >
                    <Maximize2 size={16} /> Expand
                  </button>
                  <button type="button" className="close-source" aria-label="Close fullscreen editor"
                    title="Close (Escape)" onClick={() => restoreEditor.current?.()}>
                    <X size={21} />
                  </button>
                </div>
              </div>

              {fileLoading ? (
                <div className="flex-1 flex items-center justify-center text-xs text-gray-500">
                  <Loader2 className="animate-spin mr-2" size={14} /> Loading file...
                </div>
              ) : (
                <div className="flex-1 min-h-0 flex text-xs">
                  <pre
                    ref={gutterRef}
                    className="editor-gutter w-14 shrink-0 p-3 text-right text-gray-500 bg-black/20 border-r border-white/10 overflow-hidden select-none"
                  >
                    {lineNumbers}
                  </pre>
                  <textarea
                    ref={sourceRef}
                    value={fileContent}
                    onChange={(event) => setFileContent(event.target.value)}
                    onScroll={(event) => {
                      if (!gutterRef.current) return;
                      gutterRef.current.scrollTop = event.currentTarget.scrollTop;
                    }}
                    spellCheck={false}
                    aria-label="Workspace file editor" wrap="off"
                    className="flex-1 bg-transparent text-gray-100 p-3 resize-none outline-none overflow-auto"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="text-xs text-gray-500">
            {unsavedChanges ? 'Unsaved changes detected.' : selectedFilePath ? 'All changes saved.' : 'Select a file to begin editing.'}
          </div>
        </section>

        <section className="suse-card studio-output">
          <div className="rounded-xl border border-white/10 bg-white/5 p-3 space-y-3">
            <div className="render-heading">
              <h2>DAPS Render</h2>
              <div role="group" aria-label="Preview format">
                {(['html','pdf'] as const).map(mode => (
                  <button type="button" key={mode} aria-pressed={mode === format} disabled={renderLoading}
                    onClick={() => setFormat(mode)}>{mode.toUpperCase()}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
              <select aria-label="DAPS document" disabled={renderLoading}
                value={selectedDcFile}
                onChange={(event) => setSelectedDcFile(event.target.value)}
                className="bg-suse-dark/70 border border-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
              >
                {(tree?.items || [])
                  .filter((item) => item.editable && /^DC-/.test(item.path.split('/').pop() || ''))
                  .map((item) => item.path.split('/').pop() || '')
                  .filter(Boolean)
                  .sort((a, b) => a.localeCompare(b))
                  .map((dcName) => (
                    <option key={dcName} value={dcName}>
                      {dcName}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={runDaps}
                disabled={renderLoading || !selectedDcFile}
                className="px-3 py-2 rounded-lg border border-suse-pine/30 text-xs text-suse-pine hover:bg-suse-pine/10 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {renderLoading ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                Run DAPS {format.toUpperCase()}
              </button>
            </div>
            {renderError ? <p className="text-xs text-red-300">{renderError}</p> : null}
          </div>

          <StudioPreview url={renderPreviewUrl} format={format} loading={renderLoading} error={renderError}/>

          <div className="text-xs text-gray-500 flex items-center gap-2">
            <CheckCircle2 size={12} className="text-suse-pine" />
            Build runs inside your selected partner workspace directory.
          </div>
        </section>
      </div>
    </div>
  );
}
