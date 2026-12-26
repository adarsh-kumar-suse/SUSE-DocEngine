import { createHmac, randomBytes } from 'node:crypto';
import { exclusion, type VariableSource, type Comparison } from './variableSelection';

const secret = randomBytes(32);
function reject(message: string, status = 400): never {
  throw { status, payload: { code: status === 409 ? 'STALE_PREVIEW' : 'INVALID_IMPORT', message } };
}
const references = (value: string) => Array.from(value.matchAll(/\{([\w.-]+)\}/g), m => m[1].toLowerCase());

function declarations(lines: string[]) {
  const existing = new Map<string, { start:number; end:number; value:string; locked:boolean }[]>();
  let block = false, aliases = false;
  for (let i=0; i<lines.length; i++) {
    const line = lines[i].replace(/^\uFEFF/,'');
    if (line.trim() === '////') block = !block;
    if (block) continue;
    if (line === '// stage3-auto-compat-aliases-start') aliases = true;
    if (line === '// stage3-auto-compat-aliases-end') aliases = false;
    const match = /^:([\w.-]+):[ \t]*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const start = i;
    let value = match[2];
    while (value.trimEnd().endsWith(' \\') && i+1<lines.length) {
      value = value.trimEnd().slice(0,-2)+' '+lines[++i].trimStart();
    }
    const group = existing.get(key) || [];
    group.push({start,end:i,value,locked:aliases || references(value).length>0});
    existing.set(key,group);
  }
  return existing;
}

function keys(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 500 || value.some(k => typeof k !== 'string') ||
      new Set(value).size !== value.length) reject('Invalid or duplicate '+label);
  return value;
}

// Only the pinned server catalog supplies values. The client supplies decisions, never text or paths to write.
export function planImport(files: VariableSource[], type: string, raw: string, binding: unknown,
  request: Record<string,unknown>, save = false) {
  const source = files.find(f => !f.archived && f.path === request?.source && f.type === type.toUpperCase());
  if (!source) reject('Choose a current source matching the document type.');
  const selected = keys(request.keys,'keys');
  if (!selected.length) reject('Select at least one variable.');
  const token = createHmac('sha256',secret).update(JSON.stringify([binding,type,raw,source.path,source.sha256,selected])).digest('hex');
  if (save && (request.token !== token || request.approved !== true)) reject('Preview expired or changed. Review again.',409);
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  const existing = declarations(lines);
  const visiting = new Set<string>();
  const ordered = new Map<string,Comparison>();
  function visit(key: string) {
    if (ordered.has(key)) return;
    if (visiting.has(key)) reject('Cyclic reference: '+key);
    const matches = source!.rows.filter(r => r.key === key);
    if (matches.length !== 1) reject('Unresolved or duplicate key: '+key);
    const row = matches[0];
    const reason = exclusion(row);
    if (reason) reject(reason+' variable: '+key);
    const prior = existing.get(key);
    if (prior && prior.length > 1) reject('Duplicate target key: '+key);
    visiting.add(key);
    const refs = references(row.value);
    refs.forEach(visit);
    visiting.delete(key);
    ordered.set(key,{ key, incoming:row.value, existing:prior?.[0].value ?? null, refs,
      dependency:!selected.includes(key), review:row.category === 'Review', line:row.line, locked:!!prior?.[0].locked });
  }
  selected.forEach(visit);
  const rows = [...ordered.values()];
  const preview = { token, rows };
  if (!save) return {preview,content:raw};
  const replace = keys(request.replace,'replacements');
  const reviewed = keys(request.reviewed,'review acknowledgments');
  if (replace.some(k => !ordered.has(k) || ordered.get(k)!.existing === null || ordered.get(k)!.locked))
    reject('Invalid replacement or protected alias.');
  if (reviewed.some(k => !ordered.get(k)?.review) || rows.some(r => r.review && !reviewed.includes(r.key)))
    reject('Confirm each variable marked Review.');
  const changed = rows.filter(r => r.existing === null || replace.includes(r.key));
  // Check retained manual dependencies too. Never silently replace a blank or broken local dependency.
  const done = new Set<string>();
  function check(key: string) {
    if (done.has(key)) return;
    if (visiting.has(key)) reject('Cyclic target reference: '+key);
    const local = existing.get(key);
    const value = changed.find(r => r.key === key)?.incoming ?? local?.[0].value;
    if (!value?.trim() || (local && local.length > 1)) reject('Blank, missing or ambiguous target: '+key);
    visiting.add(key);
    references(value).forEach(check);
    visiting.delete(key);
    done.add(key);
  }
  changed.forEach(r => check(r.key));
  const pending: string[] = [];
  for (const row of changed) {
    const declaration = ':'+row.key+': '+row.incoming;
    const prior = existing.get(row.key)?.[0];
    if (!prior) pending.push(declaration);
    else {
      lines[prior.start] = [...pending.splice(0),declaration].join(newline);
      for (let i=prior.start+1; i<=prior.end; i++) delete lines[i];
    }
  }
  if (pending.length) {
    const marker = lines.indexOf('// stage3-auto-compat-aliases-start');
    if (marker >= 0) lines.splice(marker,0,...pending);
    else lines.push(...pending,'');
  }
  return { preview, content:lines.filter(line => line !== undefined).join(newline) };
}
