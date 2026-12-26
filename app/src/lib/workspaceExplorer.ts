import fs from 'node:fs';
import path from 'node:path';

const commonFiles = new Set([
  'adoc/common_docinfo_vars.adoc', 'adoc/common_gfdl1.2_i.adoc',
  'adoc/common_sbp_legal_notice.adoc', 'adoc/common_trd_legal_notice.adoc',
]);
const logo = 'media/src/svg/suse.svg';
const imageTypes = new Map(Object.entries({
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png', '.svg':'image/svg+xml',
  '.gif':'image/gif', '.webp':'image/webp',
}));
const text = /\.(adoc|xml|json|txt|md|log|html?|css|fo|out|csv|dtd)$/i;
const blocked = () => ({ status:403, payload:{ code:'FORBIDDEN', message:'Workspace entry unavailable or read-only.' } });

export function explorerRoot(root: string) {
  const parent = path.resolve('references');
  if (path.dirname(root) !== parent || fs.realpathSync(root) !== root ||
      fs.lstatSync(parent).isSymbolicLink() || !fs.lstatSync(root).isDirectory()) throw blocked();
  return root;
}

// Reject intermediate links, including links that eventually point back inside.
function regular(base: string, relative: string, directory = false) {
  let target = base;
  for (const part of relative.split('/')) {
    target = path.join(target, part);
    if (fs.lstatSync(target).isSymbolicLink()) throw blocked();
  }
  const stat = fs.lstatSync(target);
  if (fs.realpathSync(target) !== target || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw blocked();
  return target;
}

function classify(root: string, name: string) {
  if (!name || /[\\\x00-\x1f]/.test(name) || name.split('/').some(part => !part || part.startsWith('.'))) throw blocked();
  const file = path.join(root,name);
  const parent = path.dirname(name);
  if (parent !== '.') regular(root, parent, true);
  const link = fs.lstatSync(file).isSymbolicLink();
  const generated = name.startsWith('build/');
  const mime = imageTypes.get(path.extname(name).toLowerCase());
  let target = file;
  let alias = '';
  if (link) {
    const expected = name === 'images' ? path.join(root,'media')
      : commonFiles.has(name) ? path.resolve('common',name)
      : name === logo ? path.resolve('common/images/src/svg/suse.svg') : '';
    if (!expected) throw blocked();
    const raw = fs.readlinkSync(file);
    if (raw !== expected && raw !== path.relative(path.dirname(file),expected)) throw blocked();
    target = regular(process.cwd(), path.relative(process.cwd(),expected), name === 'images');
    if (fs.realpathSync(file) !== target) throw blocked();
    alias = name === 'images' ? 'media' : path.relative(process.cwd(),expected);
  } else {
    regular(root,name);
  }
  const dc = /^DC-[^/]+$/.test(name);
  const group = generated ? 'Generated build' : link || commonFiles.has(name) || name === logo ? 'Shared'
    : /^manifest(?:-[^/]+)?\.json$/i.test(name) ? 'Manifest'
    : mime || /^(media|images)\//.test(name) ? 'Media'
    : dc || /^(?:adoc\/)?[^/]+\.(adoc|xml|txt|json|md)$/i.test(name) ? 'Source' : 'Other';
  const size = fs.statSync(target).size;
  const preview = alias === 'media' ? 'folder' : mime ? 'image' : text.test(name) || dc ? 'text' : 'info';
  return { target, mime, item:{ path:name, type:'file', group, alias, preview, size, editable:group === 'Source' } };
}

export function workspaceEntry(root: string, name: string, write = false) {
  try {
    const entry = classify(explorerRoot(root),name);
    if (write && !entry.item.editable) throw blocked();
    return entry;
  } catch { throw blocked(); }
}

export function workspaceItems(root: string) {
  explorerRoot(root);
  const items = [];
  function walk(dir: string) {
    for (const e of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
      if (e.name.startsWith('.') || e.name.includes('\\')) continue;
      const name = dir ? dir+'/'+e.name : e.name;
      if (e.isDirectory()) {
        regular(root,name,true);
        walk(name);
      } else if (e.isFile() || e.isSymbolicLink()) {
        try { items.push(classify(root,name).item); }
        catch { items.push({path:name,type:'file',group: name.startsWith('build/') ? 'Generated build' : 'Unavailable',editable:false,preview:'blocked'}); }
      }
    }
  }
  walk('');
  return items;
}

export function previewContent(entry: ReturnType<typeof workspaceEntry>) {
  const {item,target,mime} = entry;
  if (item.preview === 'folder') return { content:'images → media', folder:true };
  if (item.preview === 'info' || (!item.editable && item.size > (mime ? 16 : 2)*1024*1024))
    return { content:`Read-only file · ${item.size.toLocaleString()} bytes. Inline preview unavailable.` };
  const fd = fs.openSync(target,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return mime ? { image:'data:'+mime+';base64,'+fs.readFileSync(fd).toString('base64') }
      : { content:fs.readFileSync(fd,'utf8') };
  } finally { fs.closeSync(fd); }
}
