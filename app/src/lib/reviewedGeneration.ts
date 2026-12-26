import { isMetadata, outline, validateStructure, type Item } from "./reviewDraft";
import type { ReviewSnapshot } from "./reviewCheckpoint";

export type ReviewedSourceInput = { baseName:string; main:string; vars:string; docinfo:string; dc:string };
export type AuthorName = { firstName:string; surname:string };
export type ReviewedGenerationOptions = { authorNames?:AuthorName[] };
export type ReviewedGeneratedSources = { main:string; vars:string; docinfo:string; dc:string; warnings:string[] };
const fail=(message:string):never=>{throw new Error(message)};
const normalize=(s:unknown)=>typeof s==="string"?s.replace(/\s+/g," ").trim():"";
const metadataKey=(key:string)=>/^(?:doctitle|title|docsubtitle|subtitle|docdate|executive-summary|disclaimer|author\d+-(?:firstname|surname|jobtitle|orgname)|rev\d+-(?:date|description|number|author|revnumber))$/i.test(key);
const attrsRE=/^:([A-Za-z0-9._-]+):[ \t]*(.*)$/;
const securityAttribute=/^(?:docinfo-dir|docinfodir|imagesdir|outdir|docdir|docfile|docname|basedir|base-dir|safe|safe-mode|safe-mode-name|allow-uri-read|data-uri|attribute-missing|attribute-undefined|stylesheet|stylesdir|linkcss|source-highlighter|plantuml.*|diagram.*|backend|doctype|include-depth-max|max-include-depth)$/i;
const safeName=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/;
function attrValue(value:unknown):string {
  const v=normalize(value);
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)||/\\$/.test(v)) fail("Reviewed metadata contains an unsupported control character or trailing backslash.");
  // Docinfo performs XML escaping during Asciidoctor attribute substitution.
  // Leave ampersands and angle brackets literal; escape braces, not entities.
  return v.replace(/([{}])/g,"\\$1");
}
function values(snapshot:ReviewSnapshot,group:string) {return snapshot.metadata[group]||[];}
function scalar(snapshot:ReviewSnapshot,group:string) {const rows=values(snapshot,group);if(rows.length>1) fail("Multiple reviewed "+group+" values.");return normalize(rows[0]?.value);}
function parseVars(source:string) {
  const result=new Map<string,string>();
  for(const line of source.split(/\r?\n/)){const m=attrsRE.exec(line);if(m) result.set(m[1],m[2].trim());}
  return result;
}
function updateVars(source:string,updates:Map<string,string>):string {
  const lines=source.split(/\r?\n/);
  const seen=new Set<string>(), result:string[]=[];
  for(const line of lines){
    const m=attrsRE.exec(line);
    if(m&&metadataKey(m[1])){
      const key=m[1].toLowerCase();
      if(seen.has(key)) continue;
      seen.add(key);
      // Metadata owned by the reviewed snapshot is cleared if unconfirmed.
      result.push(":"+m[1]+": "+(updates.get(key)||""));
    } else result.push(line);
  }
  const missing=[...updates].filter(([key])=>!seen.has(key));
  while(result.at(-1)==="")result.pop();
  if(missing.length)result.push("","// Reviewed document metadata",...missing.map(([k,v])=>":"+k+": "+v));
  return result.join("\n")+"\n";
}
function authorSplit(name:string,provided?:AuthorName){
  const words=name.split(/\s+/);
  if(!provided&&words.length!==2) fail("Author '"+name+"' needs explicit first-name / surname confirmation.");
  const result=provided?{firstName:normalize(provided.firstName),surname:normalize(provided.surname)}:{firstName:words[0],surname:words[1]};
  if(!result.firstName || normalize(result.firstName+" "+result.surname)!==name) fail("The reviewed first name and surname must preserve the exact confirmed name '"+name+"'.");
  return result;
}
type Replacement={literal:string;token:string};
function reusableVars(attrs:Map<string,string>):Replacement[]{
  const grouped=new Map<string,string[]>();
  attrs.forEach((v,k)=>{
    if(metadataKey(k)||/^(?:article-id|docslug|base-name|gs|rc|description(?:-social)?|metatask\d+|imagesdir|docinfo|include|env-.*)$/i.test(k))return;
    const literal=normalize(v);
    // Only stable unambiguous textual workspace values. Do not turn URLs,
    // short generic labels or syntax-bearing values into accidental variables.
    if(literal.length<6||!/\p{L}/u.test(literal)||/[{}[\]<>\\|:/]/.test(literal))return;
    const entry=grouped.get(literal)||[];entry.push(k);grouped.set(literal,entry);
  });
  const result:Replacement[]=[];
  for(const [literal,keys] of grouped){
    if(keys.length===1)result.push({literal,token:"{"+keys[0]+"}"});
  }
  return result.sort((a,b)=>b.literal.length-a.literal.length||a.literal.localeCompare(b.literal));
}
function escapeRegex(s:string){return s.replace(/[.*+?^\${}()|[\]\\]/g,"\\$&");}
function literalText(s:string, replacements:Replacement[], multiline=false){
  let t=(multiline?s.replace(/\r\n?/g,"\n"):normalize(s));
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t))fail("Reviewed body contains an unsupported control character.");
  // Never interpret source DOCX as AsciiDoc directives or inline macros.
  // Escape literal attribute references; variable substitutions are inserted
  // only by the deterministic mapper below in a single pass.
  t=t.replace(/([{}])/g,"\\$1").replace(/(^|\s)([A-Za-z][\w-]*::?)(?=\S+\[)/g,"$1\\$2")
    .replace(/\[/g,"\\[").replace(/\]/g,"\\]")
    .replace(/^(?=\s*(?:[=.#*+-]{1,}|\/\/|:\S|include::|ifdef::|ifndef::|endif::|image::|pass:|\[\[|<))/gm,"\\");
  if(!replacements.length)return t;
  const lookup=new Map(replacements.map(x=>[x.literal,x.token]));
  const re=new RegExp("(?<![\\p{L}\\p{N}_])(?:"+replacements.map(x=>escapeRegex(x.literal)).join("|")+")(? ![\\p{L}\\p{N}_])".replace("? !","?!"),"gu");
  return t.replace(re,value=>lookup.get(value)||value);
}
function imageName(item:Item){
  const source=item.original?.media_target_path||item.original?.asset_path;
  if(typeof source!=="string"||!/^(?:media\/src\/(?:[A-Za-z0-9_-]+\/)?)?[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|gif|svg|webp|tiff?|bmp)$/i.test(source)||source.includes(".."))
    fail("Image "+item.id+" has an unsafe or missing workspace media path.");
  return source.split("/").pop()!;
}

// A confirmed metadata candidate is deliberately generated into docinfo. Its
// original source paragraph/list lines may still be ordinary body blocks if the
// reviewer confirmed the right-hand metadata row but did not reclassify the
// left-hand block. Remove only exact matching evidence lines from that source
// order; do not guess by names, headings or nearby paragraph content. In
// particular a line may share a source paragraph with an unrelated line.
type MetadataSourceLine={line?:number;text:string};
function confirmedMetadataLines(snapshot:ReviewSnapshot) {
  const found=new Map<number,MetadataSourceLine[]>();
  const equivalent=(a:Record<string,string|null>,b:Record<string,string|null>)=>{
    const keys=new Set([...Object.keys(a),...Object.keys(b)]);
    return [...keys].every(k=>(a[k]??null)===(b[k]??null));
  };
  for(const [key,decision] of Object.entries(snapshot.decisions.rows)){
    const group=key.startsWith("authors:source")?"authors":key.startsWith("revisions:source")?"revisions":undefined;
    if(!group||decision.state!=="Confirmed"||!values(snapshot,group).some(row=>equivalent(row,decision.values)))continue;
    const serialized=key.slice((group+":source").length);
    let evidence:unknown;
    try{evidence=JSON.parse(serialized);}catch{
      // Uncertain candidate identities append a reason after the JSON array.
      const split=serialized.lastIndexOf("|uncertain|");
      if(split<0)continue;
      try{evidence=JSON.parse(serialized.slice(0,split));}catch{continue;}
    }
    if(!Array.isArray(evidence))continue;
    for(const e of evidence){
      if(!e||!Number.isSafeInteger(e.source_order)||e.source_order<1||
        !["paragraph","list","heading"].includes(e.kind)||typeof e.text!=="string"||!normalize(e.text))continue;
      const lines=found.get(e.source_order)||[];
      lines.push({line:Number.isSafeInteger(e.line)&&e.line>0?e.line:undefined,text:e.text});
      found.set(e.source_order,lines);
    }
  }
  return found;
}
function removeConfirmedMetadataLines(item:Item,lines:MetadataSourceLine[]|undefined):Item|null{
  if(!lines?.length||!["paragraph","list-item","numbered-item"].includes(item.kind)||typeof item.original?.text!=="string")return item;
  const original=item.original.text.split(/\r\n?|\n/);
  const current=item.text.split(/\r\n?|\n/);
  const same=(a:string,b:string)=>normalize(a)===normalize(b);
  const remove=new Set<number>();
  for(const e of lines){
    const index=(e.line??0)-1;
    // Position is decisive when available, but legacy extraction can trim
    // leading blank lines. Only fall back to a unique exact text match.
    let originalIndex=index>=0&&index<original.length&&same(original[index],e.text)?index:-1;
    if(originalIndex<0){
      const candidates=original.flatMap((line,i)=>same(line,e.text)?[i]:[]);
      if(candidates.length!==1)continue;
      originalIndex=candidates[0];
    }
    // If the user edited/reordered the text, never remove an altered line.
    // A unique unchanged line may survive the edit in a different position.
    let currentIndex=originalIndex<current.length&&same(current[originalIndex],original[originalIndex])?originalIndex:-1;
    if(currentIndex<0){
      const candidates=current.flatMap((line,i)=>same(line,original[originalIndex])?[i]:[]);
      if(candidates.length!==1)continue;
      currentIndex=candidates[0];
    }
    remove.add(currentIndex);
  }
  if(!remove.size)return item;
  const remainder=current.filter((_,i)=>!remove.has(i)).join("\n").trim();
  return remainder?{...item,text:remainder}:null;
}
function generationItems(snapshot:ReviewSnapshot):Item[]{
  const evidence=confirmedMetadataLines(snapshot);
  // Preserve the frozen review and original evidence for audit; body is a
  // separate derived projection, not an edit of the user's reviewed draft.
  return snapshot.items.flatMap(item=>{
    const order=item.original?.position?.source_order;
    const next=removeConfirmedMetadataLines(item,order?evidence.get(order):undefined);
    return next?[next]:[];
  });
}

function renderBody(items:Item[],replacements:Replacement[]){
  const output:string[]=[];let prevList=false;
  for(const e of outline(items)){
    const item=e.item;
    if(isMetadata(item.kind)||e.scope){prevList=false;continue;}
    if(item.kind==="heading"){
      output.push("","=".repeat(item.level+1)+" "+literalText(item.text,replacements),"");prevList=false;
    } else if(item.kind==="paragraph"){
      if(item.text.trim())output.push(literalText(item.text,replacements,true),"");prevList=false;
    } else if(item.kind==="list-item"||item.kind==="numbered-item"){
      const depth=(item.depth||0)+1;
      if(depth>6||depth<1)fail("List nesting exceeds supported AsciiDoc depth.");
      if(!prevList)output.push("");
      output.push((item.kind==="numbered-item"?".":"*").repeat(depth)+" "+literalText(item.text,replacements));prevList=true;
    } else if(item.kind==="code"){
      // Code must never expand include macros, attributes or raw passthrough.
      const code=item.text.replace(/\r\n?/g,"\n");
      const delimiter="-".repeat(Math.max(4, ...code.split("\n").map(line=>/^-+$/.test(line.trim())?line.trim().length+1:4)));
      const safeCode=code.replace(/^(?=\s*(?:include|ifdef|ifndef|endif|ifeval)::)/gm,"\\");
      output.push("","[source,text]",delimiter,safeCode,delimiter,"");prevList=false;
    } else if(item.kind==="table"){
      const rows=item.rows||[];const cols=Math.max(0,...rows.map(row=>row.length));
      if(!rows.length||!cols)fail("Reviewed table "+item.id+" is empty.");
      output.push("",'[cols="'+Array(cols).fill("1").join(",")+'"]',"|===");
      for(const row of rows)for(let i=0;i<cols;i++) output.push("| "+literalText(row[i]||"",replacements).replace(/\|/g,"\\|"));
      output.push("|===","");prevList=false;
    } else if(item.kind==="image"){
      const caption=normalize(item.text);
      output.push("");
      if(caption)output.push("."+literalText(caption,replacements));
      output.push("image::"+imageName(item)+"[]","");prevList=false;
    } else fail("Unsupported reviewed body block "+item.id+".");
  }
  return output.join("\n").trim()+"\n";
}
// Older refsetup documents have no managed body markers. Accept only the
// official wrapper geometry, never guess the boundary from a heading such
// as "Introduction" or "Legal notice" that can also be imported body text.
// Preserve all original header/tail bytes (including blank lines and EOLs).
function markerlessMain(source:ReviewedSourceInput,body:string,subtitle:boolean):string {
  const raw=source.main;
  const lines=(raw.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)||[]).filter(line=>line.length>0);
  const text=lines.map(line=>line.replace(/(?:\r\n|\r|\n)$/,""));
  const indices=(predicate:(line:string)=>boolean)=>text.flatMap((line,i)=>predicate(line)?[i]:[]);
  const titleLine=/^= (?:\{doctitle\}(?:: \{docsubtitle\})?|\{title\}(?:: \{subtitle\})?)[ \t]*$/;
  const titles=indices(line=>titleLine.test(line));
  const breaks=indices(line=>line==="// Do not modify below this break.");
  const reject=()=>fail("Existing main AsciiDoc has no unique managed body markers or canonical TRD boundaries. Review the template before generating.");
  if(/stage-template-body-/i.test(raw)||titles.length!==1||breaks.length!==1||breaks[0]<=titles[0]+2)reject();
  const ti=titles[0], seam=breaks[0]-1;
  const equalSep="// = = = = = = = = = = = = = = = = = = = = = = = = = = = = = = = = = = =";
  const dashSep="// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -";
  const header=text.slice(0,ti+1).filter(line=>line.trim()!=="");
  const legalInclude="include::common_trd_legal_notice.adoc[]";
  const gfdlInclude="include::common_gfdl1.2_i.adoc[]";
  const docinfoInclude="include::./common_docinfo_vars.adoc[]";
  const varsInclude="include::./"+source.baseName+"-vars.adoc[]";
  const doctypeComment=header[6]||"";
  const allowedDocTypeComments=new Set(["// Reference Configuration","// Getting Started Guide","// Getting Started","// {docsubtitle}","// {subtitle}"]);
  if(!allowedDocTypeComments.has(doctypeComment))reject();
  const expectedHeader=[
    ":docinfo:",docinfoInclude,varsInclude,"[#art-{article-id}]",equalSep,
    "// SUSE Technical Reference Documentation",doctypeComment,dashSep,"//",
    "// DOCUMENT ATTRIBUTES AND VARIABLES","//",dashSep,
    "// 1. Define variables (document attributes) in the vars file.",
    "// 2. Develop content and reference variables in the adoc file.",
    "// 3. Update the docinfo.xml file as needed.",
    "// 4. Update DC file (at a minimum, deactivate DRAFT mode)","//",
    "// For further guidance, see",
    "//   https://github.com/SUSE/technical-reference-documentation/blob/main/common/templates/start/README.md",
    equalSep,text[ti],
  ];
  const expectedTail=[equalSep,"// Do not modify below this break.",equalSep,
    "++++","<?pdfpagebreak?>","++++",":leveloffset: 0","== Legal notice",legalInclude,
    "++++","<?pdfpagebreak?>","++++",":leveloffset: 0",gfdlInclude,"//end"];
  const tail=text.slice(seam).filter(line=>line.trim()!=="");
  if(header.length!==expectedHeader.length||header.some((line,i)=>line!==expectedHeader[i])
    ||tail.length!==expectedTail.length||tail.some((line,i)=>line!==expectedTail[i]))reject();
  // Duplicate includes anywhere, even inside legacy body text, make this
  // unmarked case ambiguous. A regular heading named Legal notice is fine.
  for(const include of [docinfoInclude,varsInclude,legalInclude,gfdlInclude]){
    if(indices(line=>line.trim()===include).length!==1)reject();
  }
  let bodyStart=ti+1,tailStart=seam;
  while(bodyStart<seam&&!text[bodyStart].trim())bodyStart++;
  while(tailStart>bodyStart&&!text[tailStart-1].trim())tailStart--;
  if(bodyStart>=tailStart)reject();
  const mode=/^= \{title\}/.test(text[ti])?"title":"doctitle";
  const eol=lines[ti].match(/(?:\r\n|\n|\r)$/)?.[0]||"\n";
  const updatedTitle="= {"+mode+"}"+(subtitle?(mode==="title"?": {subtitle}":": {docsubtitle}"):"");
  // Preserve the original title line when its expression already matches.
  if(text[ti].trimEnd()!==updatedTitle)lines[ti]=updatedTitle+eol;
  return lines.slice(0,bodyStart).join("")+"// stage-template-body-start"+eol
    +body.replace(/\r\n?|\n/g,eol)+"// stage-template-body-end"+eol+lines.slice(tailStart).join("");
}
function wrapMain(source:ReviewedSourceInput,body:string,subtitle:boolean){
  const main=source.main.replace(/\r\n?/g,"\n");
  const begin="// stage-template-body-start",end="// stage-template-body-end";
  const a=main.indexOf(begin),b=main.indexOf(end);
  if(a<0&&b<0)return markerlessMain(source,body,subtitle);
  if(a<0||b<=a||main.indexOf(begin,a+begin.length)>=0||main.indexOf(end,b+end.length)>=0)
    fail("Existing main AsciiDoc has no unique managed body markers. Review the template before generating.");
  let head=main.slice(0,a);
  // Known duplicated legacy include must not be copied into staged source.
  head=head.replace(/(include::\.\/common_docinfo_vars\.adoc\[\])(?:include::\.\/common_docinfo_vars\.adoc\[\])+/g,"$1");
  const titleLine=/^= \{(?:doctitle|title)\}(?:: \{(?:docsubtitle|subtitle)\})?[ \t]*$/m;
  if(!titleLine.test(head))fail("Existing TRD main AsciiDoc has no supported title attribute expression.");
  const mode=/^= \{title\}/m.test(head)?"title":"doctitle";
  head=head.replace(titleLine,"= {"+mode+"}"+(subtitle?(mode==="title"?": {subtitle}":": {docsubtitle}"):""));
  return head+begin+"\n"+body+end+main.slice(b+end.length);
}
function replaceOne(source:string,re:RegExp,replacement:string,label:string,required=false){
  const matches=[...source.matchAll(new RegExp(re.source,re.flags.includes("g")?re.flags:re.flags+"g"))];
  if(matches.length>1)fail("Existing docinfo has multiple "+label+" blocks.");
  if(!matches.length){if(required)fail("Existing docinfo lacks "+label+" block.");return source+(replacement?"\n"+replacement+"\n":"");}
  return source.replace(re,()=>replacement);
}
function authorsXML(count:number){
  if(!count)return "";
  return "<authorgroup>\n"+Array.from({length:count},(_,i)=>{
    const n=i+1;const k="author"+n;
    return "  <author>\n    <personname>\n      <firstname>{"+k+"-firstname}</firstname>\n      <surname>{"+k+"-surname}</surname>\n    </personname>\n    <affiliation>\n      <jobtitle>{"+k+"-jobtitle}</jobtitle>\n      <orgname>{"+k+"-orgname}</orgname>\n    </affiliation>\n  </author>";
  }).join("\n")+"\n</authorgroup>";
}
function revisionsXML(count:number,rows:Record<string,string|null>[]){
  if(!count)return "";
  return '<revhistory xml:id="rh-art-{article-id}">\n'+Array.from({length:count},(_,i)=>{
    const k="rev"+(i+1);let s="  <revision>\n";
    if(normalize(rows[i].revision))s+="    <revnumber>{"+k+"-number}</revnumber>\n";
    if(normalize(rows[i].date))s+="    <date>{"+k+"-date}</date>\n";
    if(normalize(rows[i].author))s+="    <authorinitials>{"+k+"-author}</authorinitials>\n";
    if(normalize(rows[i].description))s+="    <revdescription><para>{"+k+"-description}</para></revdescription>\n";
    return s+"  </revision>";
  }).join("\n")+"\n</revhistory>";
}
export function generateReviewedSources(snapshot:ReviewSnapshot,source:ReviewedSourceInput,options:ReviewedGenerationOptions={}):ReviewedGeneratedSources{
  if(!safeName.test(source.baseName)||source.baseName.includes(".."))fail("Invalid reviewed document base name.");
  for(const line of source.vars.split(/\r?\n/)){const m=line.match(/^\s*:!?([\w.-]+)!?:/);if(m&&securityAttribute.test(m[1]))fail("Unsafe reserved workspace attribute: "+m[1]+". Review the vars file before staging.");}
  const structure=validateStructure(snapshot.items);
  if(structure.length)fail(structure.join("; "));
  const title=scalar(snapshot,"title"),subtitle=scalar(snapshot,"subtitle");
  if(!title)fail("Confirm a document title before generating reviewed source.");
  const authors=values(snapshot,"authors"),revisions=values(snapshot,"revisions");
  const summary=scalar(snapshot,"executive_summary"),disclaimer=scalar(snapshot,"disclaimer"),date=scalar(snapshot,"date");
  const warnings:string[]=[];
  for(const [kind,confirmed] of [["title",title],["subtitle",subtitle]] as const){const item=snapshot.items.find(x=>x.kind===kind);if(item&&normalize(item.text)!==confirmed)warnings.push("Confirmed "+kind+" supersedes the excluded front-matter block.");}
  const updates=new Map<string,string>();
  for(const [key,value] of Object.entries({title,doctitle:title,subtitle,docsubtitle:subtitle,"executive-summary":summary,disclaimer,docdate:date}))updates.set(key,attrValue(value));
  if(options.authorNames&&options.authorNames.length!==authors.length)fail("Provide reviewed name confirmations for every confirmed author.");
  authors.forEach((row,i)=>{
    const name=normalize(row.name);if(!name)fail("Confirmed author has no name.");
    const split=authorSplit(name,options.authorNames?.[i]);
    for(const [key,value] of Object.entries({firstname:split.firstName,surname:split.surname,jobtitle:row.role,orgname:row.organization}))updates.set("author"+(i+1)+"-"+key,attrValue(value));
  });
  revisions.forEach((row,i)=>{
    const revisionDate=normalize(row.date);
    if(revisionDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(revisionDate)||Number.isNaN(Date.parse(revisionDate))||new Date(revisionDate).toISOString().slice(0,10)!==revisionDate))fail("Confirmed revision date must be valid YYYY-MM-DD.");
    if(!revisionDate)fail("Each confirmed revision requires a date; confirm or reject it before generation.");
    for(const [key,value] of Object.entries({date:revisionDate,description:row.description,number:row.revision,author:row.author}))updates.set("rev"+(i+1)+"-"+key,attrValue(value));
  });
  const vars=updateVars(source.vars,updates);
  const body=renderBody(generationItems(snapshot),reusableVars(parseVars(source.vars)));
  const main=wrapMain(source,body,!!subtitle);
  let docinfo=source.docinfo.replace(/\r\n?/g,"\n");
  if(!/<title>\{(?:doctitle|title)\}<\/title>/.test(docinfo))fail("Existing docinfo lacks the supported title reference.");
  // Empty unconfirmed metadata must not leave previous authors/revisions or
  // blank abstract content in a newly reviewed document.
  if(!subtitle)docinfo=docinfo.replace(/<subtitle>\{(?:docsubtitle|subtitle)\}<\/subtitle>\s*/,"");
  else if(!/<subtitle>\{(?:docsubtitle|subtitle)\}<\/subtitle>/.test(docinfo)){const titleToken=/<title>\{title\}<\/title>/.test(docinfo)?"title":"doctitle";docinfo=docinfo.replace(/<title>\{(?:doctitle|title)\}<\/title>/,m=>m+"\n<subtitle>{"+(titleToken==="title"?"subtitle":"docsubtitle")+"}</subtitle>");}
  docinfo=replaceOne(docinfo,/<authorgroup\b[^>]*>[\s\S]*?<\/authorgroup>/i,authorsXML(authors.length),"authorgroup");
  docinfo=replaceOne(docinfo,/<revhistory\b[^>]*>[\s\S]*?<\/revhistory>/i,revisionsXML(revisions.length,revisions),"revhistory");
  docinfo=replaceOne(docinfo,/<abstract\b[^>]*role=["']executivesummary["'][^>]*>[\s\S]*?<\/abstract>/i,summary?'<abstract role="executivesummary">\n  <title>Summary</title>\n  <para>{executive-summary}</para>\n</abstract>':"","summary");
  docinfo=replaceOne(docinfo,/<abstract(?:\s[^>]*)?>\s*<title>Disclaimer<\/title>[\s\S]*?<\/abstract>/i,disclaimer?'<abstract>\n  <title>Disclaimer</title>\n  <para>{disclaimer}</para>\n</abstract>':"","disclaimer");
  if(!authors.length)warnings.push("No author was confirmed; prior author metadata is excluded.");
  if(!revisions.length)warnings.push("No revision was confirmed; prior revision metadata is excluded.");
  if(!subtitle)warnings.push("No subtitle was confirmed; no subtitle was inferred.");
  // DC remains the official build configuration, not a metadata or content store.
  const escapedBase=escapeRegex(source.baseName);
  if(!new RegExp("^MAIN=[\"']?"+escapedBase+"\\.adoc[\"']?\\s*$","m").test(source.dc))fail("DC MAIN does not match the reviewed document.");
  return {main,vars,docinfo:docinfo.trimEnd()+"\n",dc:source.dc,warnings};
}
