import fs from 'node:fs';
import path from 'node:path';
import { workspaceEntry } from './workspaceExplorer';

type Place = {file:string; line:number};
type Issue = Place & {message:string; level:'Error'|'Warning'};
type Usage = Place & {detail:string};
type Variable = Place & {key:string; declaration:string; uses:Usage[]};
export type ValidationReport = {variables:Variable[]; issues:Issue[]; files:string[]};
type Definition = Place & {key:string; value:string; refs:Edge[]; variable?:Variable};
type Edge = {key:string; target?:Definition; builtin:boolean};
const builtins = new Set(('backend doctype docname docfile docdir docfilesuffix outfilesuffix imagesdir iconsdir '+
  'asciidoctor asciidoctor-version localdate localyear localtime localdatetime docdate docyear doctime docdatetime '+
  'empty blank ldquo rdquo lsquo rsquo quot copy reg trade sp nbsp zwsp brvbar vbar caret asterisk tilde plus backslash cpp pp two-colons two-semicolons '+
  'deg amp lt gt startsb endsb lcub rcub filetype user-home attribute-missing attribute-undefined').split(' '));
const limit = () => { throw new RangeError('Validation limit exceeded'); };

// Static analysis only. Neither DC assignments nor document macros are evaluated.
export function validateVariables(root:string, base:string, draft:string):ValidationReport {
  if (!/^[\w.-]{1,180}$/.test(base) || Buffer.byteLength(draft)>262144 || draft.includes('\0')) limit();
  const dc='DC-'+base, main='adoc/'+base+'.adoc', vars='adoc/'+base+'-vars.adoc', info='adoc/'+base+'-docinfo.xml';
  const issues:Issue[]=[], variables:Variable[]=[];
  const files=new Set<string>(), active=new Set<string>(), unset=new Set<string>();
  const env=new Map<string,Definition>(), first=new Map<string,Definition>();
  const defs:Definition[]=[];
  const used=new Set<Definition>();
  const pending:{edge:Edge; at:Place}[]=[];
  let bytes=0, lines=0, edges=0, visits=0, linked=false, detached=false, work=0;
  function issue(at:Place,message:string,level:Issue['level']='Error') {
    if (issues.length>=300) limit();
    issues.push({file:at.file,line:at.line,message,level});
  }
  function warn(at:Place,message:string) { issue(at,message,'Warning'); }
  function read(file:string) {
    if (++visits>64 || active.size>=12 || file.length>240) limit();
    const {target,item}=workspaceEntry(root,file);
    if (file===vars && !item.editable) limit();
    const size=file===vars ? Buffer.byteLength(draft) : item.size;
    if (size>524288 || (bytes+=size)>2097152) limit();
    files.add(file);
    if (file===vars) return draft;
    const fd=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try {
      const stat=fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink!==1 || stat.size!==size) limit();
      const buf=Buffer.alloc(size);
      if (fs.readSync(fd,buf,0,size,0)!==size || buf.includes(0)) limit();
      return new TextDecoder('utf-8',{fatal:true}).decode(buf);
    } finally { fs.closeSync(fd); }
  }
  function edge(key:string,at:Place,check=true):Edge {
    if (++edges>12000 || key.length>128) limit();
    key=key.toLowerCase();
    const builtin=builtins.has(key) && !unset.has(key);
    const result={key,target:env.get(key),builtin};
    if (check && !result.target && !builtin) pending.push({edge:result,at});
    return result;
  }
  function use(e:Edge,at:Place,detail:string) {
    const def=e.target;
    if (!def || detached) return;
    if (def.variable && def.variable.uses.length<12)
      def.variable.uses.push({file:at.file,line:at.line,detail});
    if (used.has(def)) return;
    used.add(def);
    for (const dep of def.refs) use(dep,def,'Dependency of {'+def.key+'}');
  }
  function refs(text:string,at:Place) {
    const result:Edge[]=[];
    for (const m of text.matchAll(/(?<!\\)\{([\w.-]+)\}/g)) result.push(edge(m[1],at));
    if (/(?<!\\)\{[\w.-]+:/.test(text)) warn(at,'Dynamic attribute expression needs render verification.');
    return result;
  }
  function define(key:string,value:string,at:Place,remove=false,spelling=key) {
    if (defs.length>=1200 || key.length>128) limit();
    const previous=env.get(key);
    if (remove) { env.delete(key); unset.add(key); return; }
    if (at.file===vars && /(?<!\\)\{[\w.-]+(?:$|\s)/.test(value))
      warn(at,'Possible incomplete attribute reference in '+key+'.');
    const def:Definition={...at,key,value,refs:refs(value,at)};
    if (at.file===vars) {
      if (variables.length>=800) limit();
      def.variable={...at,key,declaration:':'+spelling+': '+value,uses:[]};
      variables.push(def.variable);
      if (previous?.file===vars) {
        if (previous.value===value) warn(at,'Repeated declaration of '+key+' from line '+previous.line);
        else if (def.refs.some(r=>r.key===key)) warn(at,'Override uses the previous value of '+key);
        else issue(at,'Conflicting declaration of '+key+' from line '+previous.line);
      } else if (previous) warn(at,'Overrides '+key+' from '+previous.file+':'+previous.line);
    } else if (previous?.variable) warn(at,'Overrides target variable '+key);
    defs.push(def);
    if (!first.has(key)) first.set(key,def);
    unset.delete(key);
    env.set(key,def);
  }
  function include(raw:string,at:Place,options='') {
    if (options && !/^leveloffset=[+-]?\d+$/.test(options)) {
      warn(at,'Include options require render verification. This include was not scanned.'); return;
    }
    const name=raw.replace(/\{([\w.-]+)\}/g,(_,key:string)=>{
      const ref=edge(key,at);
      use(ref,at,'Include path');
      const value=ref.target?.value;
      return value && /^[\w.-]{1,128}$/.test(value) ? value : '?';
    }).replace(/^\.\//,'');
    if (!/^[\w-][\w./-]{0,180}\.(?:adoc|xml)$/.test(name) || name.split('/').some(s=>!s || s.startsWith('.'))) {
      issue(at,'Unsafe, remote or unresolved include path.'); return;
    }
    const next=path.posix.join(path.posix.dirname(at.file),name);
    const sibling=next.replace(/^adoc\//,'').replace(/(?:-vars\.adoc|-docinfo\.xml|\.adoc|\.xml)$/,'');
    if (![vars,info,main].includes(next) && (/(-vars\.adoc|-docinfo\.xml)$/.test(name) ||
        (!sibling.includes('/') && fs.existsSync(path.join(root,'DC-'+sibling))))) {
      issue(at,'Include targets another document.'); return;
    }
    scan(next,at);
  }
  function scan(file:string,from:Place) {
    if (active.has(file)) {issue(from,'Include cycle through '+file); return;}
    if (file===vars && linked) {issue(from,'Variables included more than once.');return;}
    let content:string;
    try {content=read(file);} catch(err) {
      if (err instanceof RangeError) throw err;
      issue(from,'Missing or blocked source: '+file);return;
    }
    if (file===vars) linked=true;
    active.add(file);
    const input=content.split(/\r?\n/);
    const xml=file.endsWith('.xml');
    let block='',comment=false, customSubs=false;
    const conditions:boolean[]=[];
    for (let i=0;i<input.length;i++) {
      if (++lines>30000 || input[i].length>8192) limit();
      const at={file,line:i+1};
      let text=input[i];
      if (xml) {
        let clean='';
        while (text) {
          const index=text.indexOf(comment?'-->':'<!--');
          if (index<0) {if (!comment) clean+=text; break;}
          if (!comment) clean+=text.slice(0,index);
          text=text.slice(index+(comment?3:4));comment=!comment;
        }
        text=clean;
        if (/<!(DOCTYPE|ENTITY)|<!\[CDATA\[/.test(text)) {warn(at,'XML declaration or literal content not evaluated.');continue;}
        if (/<(?:xi:)?include\b/.test(text)) {
          const href=text.match(/\bhref\s*=\s*["']([^"']+)["']/);
          if (href) include(href[1],at); else warn(at,'Unresolved XML include.');
          continue;
        }
      } else {
        const trim=text.trimEnd();
        if (!block && /^\s*(?:ifdef|ifndef|ifeval|endif)::/.test(text) && !text.endsWith(']'))
          warn(at,'Malformed conditional directive. Usage may be incomplete.');
        if (block) {
          if (trim===block) block='';
          else if (trim.startsWith('include::') && block!=='////') warn(at,'Include in a literal block was not evaluated.');
          continue;
        }
        if (/^(?:\/{4,}|-{4,}|\.{4,}|\+{4,}|`{3,})$/.test(trim)) {block=trim;continue;}
        if (/^\s*\/\//.test(text)) continue;
        if (/^endif::/.test(text)) {
          if (!conditions.length) issue(at,'Unmatched endif.'); else conditions.pop();
          continue;
        }
        const cond=text.match(/^(ifdef|ifndef|ifeval)::([^[]*)\[(.*)\]$/);
        if (cond) {
          if (conditions.length>=32) limit();
          const inline=cond[1]!=='ifeval' && !!cond[3];
          let take=false;
          if (!conditions.includes(false)) {
            const names=cond[2].split(/[,+]/);
            if (cond[1]==='ifeval' || !names.every(n=>/^[\w.-]+$/.test(n)) || /,.*\+|\+.*,/.test(cond[2])) {
              warn(at,'Conditional expression not evaluated. Usage may be incomplete.');
            } else {
              const flags=names.map(n=>{
                const ref=edge(n,at,false);
                use(ref,at,'Conditional test');
                if (!ref.target && !ref.builtin && !unset.has(ref.key)) warn(at,'Assuming '+n+' is unset for this conditional.');
                return !!ref.target || ref.builtin;
              });
              take=(cond[2].includes('+')?flags.every(Boolean):flags.some(Boolean))===(cond[1]==='ifdef');
            }
          }
          if (!inline) {conditions.push(take);continue;}
          if (!take) continue;
          text=cond[3];
        }
        if (conditions.includes(false)) continue;
        if (/^\[.*\bsubs=/.test(text)) {customSubs=true;warn(at,'Custom substitutions need render verification.');continue;}
        if (!text.trim()) {customSubs=false;continue;}
        if (customSubs) continue;
        if (/^\s/.test(text) && file!==vars) {
          if (/^\s+include::/.test(text)) warn(at,'Indented include treated as literal text.');
          continue;
        }
        if (text.startsWith('include::')) {
          const m=text.match(/^include::([^[]+)\[([^\]]*)\]\s*$/);
          if (m) include(m[1],at,m[2]); else issue(at,'Malformed include directive.');
          continue;
        }
        if (text.startsWith(':')) {
          const m=text.match(/^:(!?)([\w][\w.-]*)(!?):(?:[ \t]+(.*))?$/);
          if (!m || (m[1] && m[3])) {issue(at,'Invalid attribute declaration. Expected :key: value');continue;}
          let value=m[4]||'';
          while (value.endsWith(' \\')) {
            if (++i>=input.length || !input[i].trim()) {issue(at,'Incomplete continuation.');break;}
            value=value.slice(0,-1)+input[i].trim();
            if (value.length>8192) limit();
          }
          if ((m[1] || m[3]) && value) issue(at,'Unset directive cannot have a value.');
          define(m[2].toLowerCase(),value,at,!!(m[1]||m[3]),m[2]);
          continue;
        }
        if (file===vars) {issue(at,'Expected an attribute, directive or comment.');continue;}
        text=text.replace(/pass:\[[^\]]*\]|\+\+\+.*?\+\+\+|\+[^+\n]+\+/g,'');
      }
      for (const ref of refs(text,at)) use(ref,at,text.trim().slice(0,160));
    }
    if (conditions.length || block || comment) issue({file,line:input.length},'Unclosed conditional, comment or literal block.');
    active.delete(file);
  }
  const start={file:dc,line:1};
  const config=read(dc).split(/\r?\n/);
  let roots=0, rootLine=1;
  config.forEach((line,i)=>{
    const at={file:dc,line:i+1};
    if (line.length>8192) limit();
    if (/^\s*MAIN\s*=/.test(line)) {
      roots++;rootLine=i+1;
      const literal=line.match(/^\s*MAIN\s*=\s*(["']?)([\w./-]+)\1\s*(?:#.*)?$/);
      const name=literal?.[2].replace(/^\.\//,'');
      if (name!==base+'.adoc' && name!==main) issue(at,'DC MAIN does not match the current document.');
    }
    if (/^\s*ADOC_ATTRIBUTES=/.test(line)) {
      const opts=line.slice(line.indexOf('=')+1).replace(/^["']|["']$/g,'');
      for (const opt of opts.matchAll(/(?:--attribute|-a)\s+([\w.-]+)(?:=([^\s]+))?/g))
        define(opt[1].toLowerCase(),opt[2]||'',at);
      if (/[$`]/.test(opts) || opts.replace(/(?:--attribute|-a)\s+[\w.-]+(?:=[^\s]+)?/g,'').trim())
        warn(at,'Some DC options require render verification.');
    }
  });
  start.line=rootLine;
  if (roots!==1) issue(start,'Expected one literal MAIN assignment in the DC.');
  if (!issues.some(i=>i.level==='Error')) {
    scan(main,start);
    if (env.has('docinfo')) {
      const setting=env.get('docinfo')!;
      if (setting.value && setting.value!=='private') warn(setting,'Custom docinfo selection requires render verification.');
      if (!files.has(info)) scan(info,setting);
    }
    else warn(start,'No active docinfo attribute. XML usage was not assumed.');
  }
  if (!linked) {
    issue(start,'Current vars file is not reachable from the DC main document.');
    detached=true;
    scan(vars,start);
  }
  for (const {edge:e,at} of pending) {
    const later=first.get(e.key);
    issue(at,(later?'Forward or unset reference ':'Undefined attribute ')+'{'+e.key+'}');
  }
  const stack=new Set<Definition>(), done=new Set<Definition>();
  function visit(d:Definition) {
    if (stack.has(d)) {issue(d,'Cyclic dependency involving '+d.key);return;}
    if (done.has(d)) return;
    stack.add(d);
    for (const e of d.refs) {
      if (++work>12000) limit();
      const next=e.target || (!e.builtin && first.get(e.key));
      if (next) visit(next);
    }
    stack.delete(d);done.add(d);
  }
  defs.forEach(visit);
  return {variables,issues,files:[...files]};
}
