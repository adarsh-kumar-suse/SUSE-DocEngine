// Stable ids and original source positions are independent of draft order.
export const kinds = {
  heading:'Heading', metadata:'Metadata', title:'Title', subtitle:'Subtitle', authors:'Authors', summary:'Summary', disclaimer:'Disclaimer', revision:'Revision History',
  paragraph:'Paragraph', 'list-item':'Bullet list item', 'numbered-item':'Numbered list item', code:'Code',
  table:'Table', image:'Image',
};
export type Kind = keyof typeof kinds;
type Block = { type:Kind; text?:string; rows?:string[][]; caption?:string; asset_path?:string;
  media_target_path?:string; position?:{source_order:number}; list_level?:number };
type Section = {heading:string;level:number;blocks:Block[];section_id?:number;order?:number;position?:{source_order:number};source_style?:string};
export type Item = {id:string; kind:Kind; level:number; text:string; original?:Block; rows?:string[][]; rowOrigins?:(number|null)[]; depth?:number; sourceSection?:number; group?:boolean};
export type Evidence = {source_order?:number; kind:string; text:string; style?:string; line?:number; row?:number; sourceRow?:number|null; column?:number; draft?:string; original?:string; itemId?:string};
export type Candidate = {fields:Record<string,string|null>; evidence:Evidence[]; status:'candidate'|'uncertain'; reason?:string};
export const isMetadata = (kind:Kind)=>['metadata','title','subtitle','authors','summary','disclaimer','revision'].includes(kind);
export const isHeading = (kind:Kind)=>kind==='heading'||isMetadata(kind);
export const isList = (kind:Kind)=>kind==='list-item'||kind==='numbered-item';

export type RoleOptions={title?:string;subtitle?:string;titleEvidence?:Evidence[];subtitleEvidence?:Evidence[]};
const roleLabels:Record<string,Kind>={
  'title':'title','subtitle':'subtitle','authors':'authors','author':'authors',
  'summary':'summary','executive summary':'summary','disclaimer':'disclaimer',
  'revision history':'revision','revisions':'revision',
};
const normalizeText=(value:string)=>(value||'').trim().replace(/:$/,'').trim().toLowerCase();
function preciseRole(text:string):Kind|undefined {return roleLabels[normalizeText(text)];}
const equalText=(a:string,b:string)=>a.replace(/\s+/g,' ').trim()===b.replace(/\s+/g,' ').trim();
type FrontRole='title'|'subtitle';
function explicitLabel(text:string,role:FrontRole):string|undefined {
  const m=/^(?:document\s+)?(title|sub[-\s]?title)\s*[:：]\s*(.+)$/is.exec(text.trim());
  return m&&m[1].toLowerCase().replace(/[-\s]/g,'')===role?m[2].trim():undefined;
}
// Provenance, not text similarity or heading position, identifies a styled
// title/subtitle or an explicit labeled source block. Legacy extractions
// lacked heading provenance: only unique leading exact matches may be used.
function sourceRole(text:string,position:{source_order:number}|undefined,sourceStyle:string|undefined,options:RoleOptions,isSection:boolean,legacyPrefix:boolean,uniqueHeading:boolean):{role:FrontRole;text:string}|undefined {
  const candidates: {role:FrontRole;text:string}[]=[];
  for(const role of ['title','subtitle'] as const) {
    const value=options[role]?.trim(); if(!value)continue;
    const evidence=options[role==='title'?'titleEvidence':'subtitleEvidence']||[];
    const label=explicitLabel(text,role);
    if(position?.source_order&&evidence.some(e=>e.source_order===position.source_order&&equalText(e.text,text))) {
      if(label&&equalText(label,value)) candidates.push({role,text:label});
      else if(isSection&&sourceStyle?.trim().toLowerCase()===role&&equalText(text,value))candidates.push({role,text});
    } else if(isSection&&!position&&legacyPrefix&&uniqueHeading&&equalText(text,value)
      &&(!evidence.length||evidence.some(e=>e.kind==='heading'&&e.style?.trim().toLowerCase()===role&&equalText(e.text,text)))) {
      candidates.push({role,text});
    }
  }
  return candidates.length===1?candidates[0]:undefined;
}
function allowsGroup(kind:Kind,child:Kind) {
  if(kind==='authors'||kind==='revision') return isList(child)||child==='table';
  if(kind==='summary'||kind==='disclaimer') return child==='paragraph';
  return false;
}
const canGroup = (item:Item)=>item.kind==='authors'||item.group===true;
export function fromSections(sections:Section[],options:RoleOptions={}):Item[] {
  const result:Item[]=[];
  let previous=0;
  // Removing front matter at the top must not leave the first body heading
  // at level 2. Subsequent level differences track the original hierarchy.
  let originLevel:number|undefined;
  let legacyPrefix=true;
  sections.forEach((s,index)=>{
    const text=s.heading||'';
    const uniqueHeading=sections.filter(x=>equalText(x.heading||'',text)).length===1;
    const titleRole=sourceRole(text,s.position,s.source_style,options,true,legacyPrefix,uniqueHeading);
    const role=titleRole?.role||preciseRole(text);
    if(!role)legacyPrefix=false;
    const rawLevel=Math.max(1,Number(s.level)||1);
    if(!role&&originLevel===undefined) originLevel=rawLevel;
    const level=role?0:Math.min(previous+1,Math.max(1,rawLevel-(originLevel||1)+1),6);
    if(!role) previous=level;
    result.push({id:'s'+index,kind:role||'heading',text:titleRole?.text||text,level,sourceSection:s.section_id??s.order??index+1,
      original:{type:'heading',text,position:s.position},...(role&&allowsGroup(role,'paragraph')||role==='revision'||role==='authors'?{group:true}:{})});
    (s.blocks||[]).forEach((b,i)=>{
      const originalText=(b.type==='image'?b.caption:b.text)||'';
      const labelRole=b.type==='paragraph'?sourceRole(originalText,b.position,undefined,options,false,false,false):undefined;
      if(!labelRole&&!role)legacyPrefix=false;
      result.push({id:'s'+index+'b'+i,kind:labelRole?.role||b.type,level:0,original:b,rows:b.rows,
        text:labelRole?.text||originalText,depth:b.list_level||0,sourceSection:s.section_id??s.order??index+1});
    });
  });
  return result;
}

// Number body headings in document order. Metadata never enters the number stack.
// An Authors group deliberately claims only consecutive list/table children;
// narrative text, images, another heading or another role terminate the scope.
export function outline(items:Item[]) {
  const counts:number[]=[];
  const stack:Item[]=[];
  let metadataScope:Item|undefined;
  return items.map(item=>{
    if(item.kind==='heading') {
      metadataScope=undefined;
      const level=Math.min(Math.max(1,item.level),stack.length+1);
      counts.length=level;
      counts[level-1]=(counts[level-1]||0)+1;
      stack.length=level-1;
      const parent=stack.at(-1);
      stack.push(item);
      return {item,level,number:counts.join('.'),section:item.id,parent:parent?.id,scope:undefined as Item|undefined};
    }
    const parent=stack.at(-1);
    if(isMetadata(item.kind)) {
      metadataScope=canGroup(item)?item:undefined;
      return {item,level:0,number:'',section:parent?.id,parent:parent?.id,scope:item};
    }
    if(metadataScope && !allowsGroup(metadataScope.kind,item.kind)) metadataScope=undefined;
    return {item,level:stack.length,number:metadataScope?'':counts.join('.'),section:parent?.id,parent:parent?.id,scope:metadataScope};
  });
}

function endOf(items:Item[],i:number) {
  const item=items[i];
  let end=i+1;
  if(item.kind==='heading') {
    while(end<items.length && (items[end].kind!=='heading'||items[end].level>item.level)) end++;
  } else if(canGroup(item)) {
    while(end<items.length && allowsGroup(item.kind,items[end].kind)) end++;
  }
  return end;
}

// Assign a role to one selected block; no sibling is retyped. A removed
// body heading releases its direct body subtree by one level, without
// reclassifying that subtree as metadata.
export function changeKind(items:Item[],index:number,kind:Kind) {
  const item=items[index];
  if (!item || item.kind===kind || [item.kind,kind].some(k=>k==='image'||k==='table')) return items;
  const previous=items.slice(0,index).reverse().find(x=>x.kind==='heading')?.level||0;
  const level=kind==='heading'?(item.kind==='heading'?item.level:Math.min(6,previous+1)):0;
  const result=items.slice();
  const group=kind==='authors'||(preciseRole(item.text)===kind&&['summary','disclaimer','revision'].includes(kind));
  const {group:priorGroup,...unchanged}=item;
  result[index]={...unchanged,kind,level,...(group?{group:true}:{})};
  if (item.kind==='heading' && kind!=='heading') {
    for(let i=index+1;i<endOf(items,index);i++) if(items[i].kind==='heading') result[i]={...items[i],level:Math.max(1,items[i].level-1)};
  }
  return result;
}

export function validateStructure(items:Item[]):string[] {
  const errors:string[]=[];
  const ids=new Set<string>();
  let previous=0;
  for(const item of items) {
    if(ids.has(item.id)) errors.push('Duplicate block id: '+item.id);
    ids.add(item.id);
    if(item.kind==='heading') {
      if(!Number.isInteger(item.level)||item.level<1||item.level>6||item.level>previous+1) errors.push('Invalid heading level: '+(item.text||item.id));
      if(!item.text.trim()) errors.push('Heading requires text: '+item.id);
      previous=item.level;
    } else if(item.level!==0) errors.push('Only body headings may have a nesting level: '+item.id);
  }
  for(const kind of ['title','subtitle'] as const) {
    const assigned=items.filter(x=>x.kind===kind);
    if(assigned.length>1) errors.push('Only one '+kind+' role may be assigned.');
    if(assigned.some(x=>!x.text.trim())) errors.push('The '+kind+' role requires text.');
  }
  return errors;
}

function nestProposal(items:Item[],index:number,delta:-1|1):Item[]|undefined {
  const item=items[index];
  if(item?.kind!=='heading'||item.level+delta<1) return;
  if(delta===1) {
    // Demotion needs an immediately preceding same-level sibling, not
    // an arbitrary ancestor or unrelated child heading.
    let previous=index-1;
    while(previous>=0 && (items[previous].kind!=='heading'||items[previous].level>item.level)) previous--;
    if(previous<0||items[previous].kind!=='heading'||items[previous].level!==item.level) return;
  }
  const end=endOf(items,index);
  const changed=items.slice(index,end).map(x=>x.kind==='heading'?{...x,level:x.level+delta}:x);
  let next:Item[];
  if(delta===-1) {
    // Promotion moves the selected subtree after its old parent's remaining
    // descendants. Leaving it in place would silently adopt following siblings.
    let parent=index-1;
    while(parent>=0&&(items[parent].kind!=='heading'||items[parent].level>=item.level)) parent--;
    if(parent<0||items[parent].level!==item.level-1) return;
    const parentEnd=endOf(items,parent);
    next=[...items.slice(0,index),...items.slice(end,parentEnd),...changed,...items.slice(parentEnd)];
  } else {
    next=[...items.slice(0,index),...changed,...items.slice(end)];
  }
  return validateStructure(next).length===0?next:undefined;
}
export function canNest(items:Item[],index:number,delta:-1|1) { return !!nestProposal(items,index,delta); }
export function nest(items:Item[],index:number,delta:-1|1) { return nestProposal(items,index,delta)||items; }

// Same-level body siblings move as full subtrees. Non-heading blocks retain
// their order-relative movement (including crossing one parent boundary).
// Semantic roles can only travel as explicit standalone blocks/groups.
function ranges(items:Item[],index:number,delta:-1|1) {
  const item=items[index];
  if(!item) return;
  const heading=item.kind==='heading';
  const end=endOf(items,index);
  if(delta===-1) {
    let start=index-1;
    if(heading) {
      while(start>=0 && (items[start].kind!=='heading'||items[start].level>item.level)) start--;
      if(items[start]?.kind!=='heading'||items[start].level!==item.level) return;
    }
    if(start<0 || (!heading && start===0 && items[start].kind==='heading')) return;
    // Do not split an Authors group by moving its own heading past one child.
    if(canGroup(item) && outline(items)[start]?.scope?.id===item.id) return;
    return [start,index,end];
  }
  if(end>=items.length || (heading && (items[end].kind!=='heading'||items[end].level!==item.level))) return;
  return [index,end,heading?endOf(items,end):end+1];
}

function moveProposal(items:Item[],index:number,delta:-1|1) {
  const adjacent=ranges(items,index,delta);
  if(!adjacent) return;
  const [start,middle,end]=adjacent;
  const next=[...items.slice(0,start),...items.slice(middle,end),...items.slice(start,middle),...items.slice(end)];
  return validateStructure(next).length===0?next:undefined;
}
export function canMove(items:Item[],index:number,delta:-1|1) { return !!moveProposal(items,index,delta); }
export function move(items:Item[],index:number,delta:-1|1) { return moveProposal(items,index,delta)||items; }

export function hierarchyChanges(before:Item[],after:Item[]) {
  const old=new Map(outline(before).map(e=>[e.item.id,e]));
  return outline(after).filter(e=>e.item.kind==='heading').flatMap(e=>{
    const prior=old.get(e.item.id);
    if(!prior||prior.number!==e.number||prior.parent!==e.parent) return [{id:e.item.id,text:e.item.text,before:prior?.number||'',after:e.number}];
    return [];
  });
}

// Keep original table coordinates attached to rows, even after reordering.
export function moveTableRow(item:Item,index:number,delta:number) {
  const rows=(item.rows||[]).slice();
  const origins=item.rowOrigins?.slice()||rows.map((_,i)=>i);
  if (!rows[index] || !rows[index+delta]) return item;
  rows.splice(index+delta,0,...rows.splice(index,1));
  origins.splice(index+delta,0,...origins.splice(index,1));
  return {...item,rows,rowOrigins:origins};
}

type Placement=ReturnType<typeof outline>[number];
export function scopedAuthors(entries:Placement[]) {
  const rows:Candidate[]=[];
  const claimed=new Set<number>();
  const seen=new Map<string,Candidate>();
  for (const {item,scope,number} of entries) {
    if (!scope || scope.kind!=='authors') continue;
    const source_order=item.original?.position?.source_order;
    if (source_order) claimed.add(source_order);
    if (!isList(item.kind) && item.kind!=='table') continue;
    const table=item.kind==='table';
    const data=table ? (item.rows||[]) : [item.text.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,'').split(',')];
    const headers=(data[0]||[]).map(x=>x.trim().toLowerCase());
    const hasHeader=table && headers.some(x=>['name','author','author name','full name'].includes(x));
    const columns=hasHeader ? [['name','author','author name','full name'],['role','job title'],['organization','company','organisation']]
      .map(names=>headers.findIndex(h=>names.includes(h))) : [0,1,2];
    data.forEach((cells,i)=>{
      if ((hasHeader && i===0) || !cells.some(v=>v.trim())) return;
      const parts=columns.map(c=>cells[c]?.trim()||'');
      const [name,role,organization]=parts;
      const draft=(number?'Section '+number+' · ':'Front matter · ')+scope.text;
      const evidence:Evidence[]=[{draft,itemId:item.id,kind:'scope',text:scope.text,original:scope.original?.text,source_order:scope.original?.position?.source_order}];
      if(table) {
        for(const row of hasHeader?[0,i]:[i]) {
          const origin=item.rowOrigins ? item.rowOrigins[row] : item.original ? row:null;
          data[row].forEach((text,c)=>evidence.push({
            draft,source_order,kind:'table',row:row+1,column:c+1,text,
            sourceRow:origin===null?null:origin+1,
            original:origin===null?undefined:item.original?.rows?.[origin]?.[c],
          }));
        }
      } else evidence.push({draft,source_order,kind:'list',text:item.text,original:item.original?.text});
      const ambiguous=cells.length!==3 || parts.some(p=>!/[\p{L}]/u.test(p) || /[;|/:<>@\n]|\s[-–—]\s/.test(p))
        || /[,&()]|\band\b/i.test(name) || /^(?:name|author|full name|author name|by\s+default\b.*)$/i.test(name);
      const row:Candidate=ambiguous ? {status:'uncertain',reason:'Check the three fields against the draft. No values assumed.',
        fields:{name:null,role:null,organization:null},evidence}
        : {status:'candidate',fields:{name,role,organization},evidence};
      if (!ambiguous) {
        const key=name.toLowerCase(), other=seen.get(key);
        if (other) for (const r of [row,other]) {
          r.status='uncertain'; r.reason='Repeated name. Review each source separately.';
        }
        seen.set(key,row);
      }
      rows.push(row);
    });
  }
  return {rows,claimed};
}
