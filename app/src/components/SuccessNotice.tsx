import React from 'react';
import { X } from 'lucide-react';

export default function SuccessNotice({message,onDismiss,compact=false}:{message:string;onDismiss:()=>void;compact?:boolean}) {
  if (!message) return null;
  return <div className={'border border-suse-pine/30 bg-suse-pine/10 text-suse-pine flex items-center justify-between gap-3 '+(compact?'rounded-lg px-2 py-1.5 text-xs':'rounded-xl px-3 py-2 text-sm')}>
    <span role="status" className="min-w-0 flex-1">{message}</span>
    <button type="button" aria-label="Dismiss notice" title="Dismiss notice" onClick={onDismiss}
      className="shrink-0 rounded-md p-1.5 inline-flex items-center justify-center hover:bg-suse-pine/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-suse-pine">
      <X size={15} aria-hidden="true"/>
    </button>
  </div>;
}
