#!/usr/bin/env python3
import json,os,sys,uuid,shutil,urllib.request,urllib.error
from pathlib import Path
root=Path('/render-spool'); endpoint=os.environ['DAPS_RENDER_URL'].rstrip('/'); token=os.environ['DAPS_RENDER_TOKEN']; assert endpoint=='http://daps-renderer:8080'
def request(path,data=None):
 req=urllib.request.Request(endpoint+path,data=json.dumps(data).encode() if data else None,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'}); return json.loads(urllib.request.urlopen(req,timeout=305).read())
if sys.argv[1]=='--version':print(request('/health')['version']); sys.exit(0)
source=Path(sys.argv[1]).resolve(); dc,fmt,stage=sys.argv[2:5]; assert any(source.is_relative_to(Path(x)) for x in ('/app/local-data','/app/references')); assert fmt in ('html','pdf')
ident=uuid.uuid4().hex; target=root/ident; target.mkdir(mode=0o700); total=0
allowed=[source,Path('/app/common')]
def copy(src,dest):
 global total
 real=src.resolve(strict=True); assert any(real.is_relative_to(a) for a in allowed),'Unsafe render source path'
 if real.is_dir():
  dest.mkdir(parents=True,exist_ok=True)
  for child in src.iterdir():copy(child,dest/child.name)
 else:
  assert real.is_file(); total+=real.stat().st_size; assert total<=128*1024*1024,'Render input exceeds 128 MiB'; dest.parent.mkdir(parents=True,exist_ok=True); shutil.copyfile(real,dest)
try:
 copy(source/dc,target/dc); copy(source/'adoc',target/'adoc');
 if (source/'media/src').is_dir():copy(source/'media/src',target/'media/src'); (target/'images').symlink_to('media')
 if stage:copy(source/stage,target/stage)
 result=request('/v1/render',{'id':ident,'dc':dc,'format':fmt,'stage':stage}); status=int(result['status']);
 if status==0:
  build=target/'build/docengine'/dc; assert build.is_dir() and build.resolve().is_relative_to(target)
  candidates=[Path(line.strip()).resolve() for line in result.get('stdout','').splitlines() if line.strip().startswith(str(target)+'/')]
  artifact=next((p for p in reversed(candidates) if p.is_relative_to(build) and ((fmt=='html' and p.is_dir() and (p/'index.html').is_file()) or (fmt=='pdf' and p.is_file() and p.suffix=='.pdf'))),None)
  assert artifact is not None,'DAPS did not report a verified artifact'
  # Transfer only the reported render. Resolve links only inside this private spool, never tool caches or host paths.
  allowed=[target]; copy(artifact,source/artifact.relative_to(target))

 print(result.get('stdout','').replace(str(target),str(source)),end=''); print(result.get('stderr','').replace(str(target),str(source)),end='',file=sys.stderr); sys.exit(status)
finally:shutil.rmtree(target)
