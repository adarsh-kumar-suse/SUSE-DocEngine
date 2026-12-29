import React from 'react';
import axios from 'axios';
import { Download, Loader2 } from 'lucide-react';
import './SourceZipButton.css';

export default function SourceZipButton({jobId,available,compact=false,disabled=false,disabledReason}:{
  key?:string;jobId:string;available:boolean;compact?:boolean;disabled?:boolean;disabledReason?:string;
}) {
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const inFlight=React.useRef(false);
  const label='Download final saved source ZIP';
  const reason=!available?'Save the reviewed workspace before downloading.':disabled?disabledReason||'Wait until the current operation finishes.':label;
  const errorId=React.useId();
  async function download() {
    if(inFlight.current||!available||disabled)return;
    inFlight.current=true;setBusy(true);setError('');
    try {
      const r=await axios.get('/api/pipeline/'+encodeURIComponent(jobId)+'/source.zip',{responseType:'blob'});
      if(!String(r.headers['content-type']||'').toLowerCase().startsWith('application/zip')||!(r.data instanceof Blob))throw new Error('Unexpected download response.');
      const name=/filename="?([A-Za-z0-9_.-]+\.zip)"?/i.exec(String(r.headers['content-disposition']||''))?.[1]||'saved-source.zip';
      const url=URL.createObjectURL(r.data);
      const anchor=document.createElement('a');
      anchor.href=url;anchor.download=name;document.body.appendChild(anchor);
      anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(err) {
      let message='Unable to download the final saved source. Please retry.';
      if(axios.isAxiosError(err)&&err.response?.data instanceof Blob) {
        try {const data=JSON.parse(await err.response.data.text());if(typeof data?.error?.message==='string')message=data.error.message;}catch{/* unchanged */}
      }
      setError(message);
    } finally {inFlight.current=false;setBusy(false);}
  }
  return <span className={compact?'source-zip-control source-zip-compact':'source-zip-control'}>
    <span title={reason} className="source-zip-trigger">
      <button type="button" className="source-zip-button" aria-label={compact?label:busy?"Preparing ZIP":"Download Source ZIP"}
        aria-describedby={error?errorId:undefined} title={reason} disabled={!available||disabled||busy}
        onClick={()=>void download()}>
        {busy?<Loader2 size={15} className="animate-spin" aria-hidden="true"/>:<Download size={15} aria-hidden="true"/>}
        {!compact&&<span>{busy?'Preparing ZIP…':'Download Source ZIP'}</span>}
      </button>
    </span>
    {error&&<span id={errorId} role="alert" className="source-zip-error">{error}</span>}
  </span>;
}
