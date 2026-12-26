import React from 'react';
import { Maximize2, X } from 'lucide-react';

const StudioPdf = React.lazy(() => import('./StudioPdf'));

type Props = { format: 'html' | 'pdf'; url: string; loading: boolean; error: string };

// The same viewer stays in the same DOM slot. Expansion changes CSS only,
// without changing src, rebuilding the file, or reinitializing the editor.
export const StudioPreview = React.memo(function StudioPreview({ format, url, loading, error }: Props) {
  const panel = React.useRef<HTMLDivElement>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const dismiss = React.useRef<HTMLButtonElement>(null);
  const restore = React.useRef<(() => void) | null>(null);
  const previous = React.useRef<HTMLElement | null>(null);
  const close = React.useCallback(() => {
    restore.current?.();
    restore.current = null;
  }, []);
  React.useEffect(() => close, [close, url]);

  function expand() {
    const node = panel.current!;
    const focus = previous.current || trigger.current!;
    previous.current = null;
    const scroll = frame.current?.contentDocument?.scrollingElement || node.querySelector('.studio-pdf');
    const top = scroll?.scrollTop ?? 0;
    const left = scroll?.scrollLeft ?? 0;
    const background: HTMLElement[] = [];
    // Make only the viewer interactive. No portals: moving the iframe would reload it.
    for (let el = node; el.parentElement && el !== document.body; el = el.parentElement) {
      for (const sibling of el.parentElement.children) {
        if (sibling !== el && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    node.setAttribute('role','dialog');
    node.setAttribute('aria-modal','true');
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', escape, true);
    const inner = frame.current?.contentDocument;
    inner?.addEventListener('keydown', escape, true);
    restore.current = () => {
      document.removeEventListener('keydown', escape, true);
      inner?.removeEventListener('keydown', escape, true);
      node.removeAttribute('aria-modal');
      node.setAttribute('role','region');
      background.forEach(el => { el.inert = false; });
      focus.focus({ preventScroll: true });
      scroll?.scrollTo({ left, top, behavior: 'instant' });
    };
    dismiss.current?.focus({ preventScroll: true });
  }
  return <div className="studio-preview-slot">
    <div ref={panel} className="studio-viewer" role="region" aria-label="Rendered document">
      <div className="viewer-bar">
        <h3>{format.toUpperCase()} preview</h3>
        <button type="button" className="expand-preview" disabled={!url || loading} ref={trigger}
          onPointerDown={() => { previous.current = document.activeElement as HTMLElement; }}
          onClick={expand}><Maximize2 size={16}/> Expand</button>
        <button type="button" className="close-preview" aria-label="Close fullscreen preview" title="Close (Escape)"
          ref={dismiss} onClick={close}><X size={21}/></button>
      </div>
      {url ? format === 'html' ?
        <iframe ref={frame} title="Pipeline Render Preview" src={url} /> :
        <React.Suspense fallback={<p role="status">Opening PDF…</p>}>
          <StudioPdf key={url} url={url}/>
        </React.Suspense> :
        <p className="preview-message" role="status">{loading ? 'Rendering document…' : error || 'Run DAPS to preview the selected document.'}</p>}
    </div>
  </div>;
});
