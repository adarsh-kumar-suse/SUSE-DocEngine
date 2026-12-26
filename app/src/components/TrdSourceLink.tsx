import React from 'react';
import { ExternalLink } from 'lucide-react';

export default function TrdSourceLink({ path, commit, line, end = line }: {
  path:string; commit:string; line:number; end?:number;
}) {
  const range = 'L' + line + (end > line ? '-L' + end : '');
  const href = 'https://github.com/SUSE/technical-reference-documentation/blob/' +
    commit + '/' + path.split('/').map(encodeURIComponent).join('/') + '#' + range;
  return <a className="trd-source-link" href={href} target="_blank" rel="noopener noreferrer"
    title={path + ' · Open pinned SUSE source in a new tab'}>
    {path.split('/').pop()}#{range} <ExternalLink size={13} aria-hidden="true"/>
    <span className="sr-only">Open pinned SUSE source in a new tab</span>
  </a>;
}
