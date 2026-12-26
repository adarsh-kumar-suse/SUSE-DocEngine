import React from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;

// Keep pages mounted across layout changes. Bound backing pixel memory for
// long documents by releasing canvases far outside the viewport.
export default function StudioPdf({ url }: { url: string }) {
  const root = React.useRef<HTMLDivElement>(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    const host = root.current!;
    const task = getDocument({ url, withCredentials: true });
    let disposed = false;
    const rendered = new Map<Element, () => void>();
    const fail = () => { if (!disposed) setError('Unable to display this PDF.'); };
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) {
          rendered.get(target)?.();
          rendered.delete(target);
          continue;
        }
        if (rendered.has(target)) continue;
        const canvas = target as HTMLCanvasElement;
        let cancelled = false;
        let cancelRender: (() => void) | undefined;
        rendered.set(canvas, () => {
          cancelled = true;
          cancelRender?.();
          canvas.width = canvas.height = 0;
        });
        task.promise.then(pdf => pdf.getPage(Number(canvas.dataset.page))).then(page => {
          if (cancelled || disposed) return;
          const viewport = page.getViewport({ scale: 1500 / page.getViewport({scale:1}).width });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          canvas.style.aspectRatio = viewport.width + ' / ' + viewport.height;
          const render = page.render({ canvas, viewport });
          cancelRender = () => render.cancel();
          return render.promise;
        }).catch(() => { if (!cancelled) fail(); });
      }
    }, { root: host, rootMargin: '150% 0px' });
    task.promise.then(pdf => {
      if (disposed) return;
      for (let n = 1; n <= pdf.numPages; n++) {
        const canvas = document.createElement('canvas');
        canvas.dataset.page = String(n);
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label','PDF page ' + n + ' of ' + pdf.numPages);
        host.append(canvas);
        observer.observe(canvas);
      }
    }).catch(fail);
    return () => {
      disposed = true;
      observer.disconnect();
      rendered.forEach(cancel => cancel());
      void task.destroy();
      host.replaceChildren();
    };
  }, [url]);
  return <div ref={root} tabIndex={0} role="region" aria-label="PDF preview" className="studio-pdf">
    {error && <p role="alert">{error}</p>}
  </div>;
}
