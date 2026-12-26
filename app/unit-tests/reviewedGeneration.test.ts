import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateReviewedSources } from "../src/lib/reviewedGeneration";
import type { ReviewSnapshot } from "../src/lib/reviewCheckpoint";
const fixture=(type:"gs"|"rc")=>{
  const partner=type==="gs"?"meadow-lab":"silver-path";
  const baseName=type+"_suse-rancher_"+partner;
  const d=path.resolve("unit-tests/fixtures",partner);
  return {baseName,main:fs.readFileSync(path.join(d,"adoc",baseName+".adoc"),"utf8"),vars:fs.readFileSync(path.join(d,"adoc",baseName+"-vars.adoc"),"utf8"),docinfo:fs.readFileSync(path.join(d,"adoc",baseName+"-docinfo.xml"),"utf8"),dc:fs.readFileSync(path.join(d,"DC-"+baseName),"utf8")};
};
const snapshot=():ReviewSnapshot=>({
  items:[
    {id:"title",kind:"title",level:0,text:"Old input title"},
    {id:"sub",kind:"subtitle",level:0,text:"Old subtitle"},
    {id:"auth",kind:"authors",level:0,text:"Authors"},
    {id:"authorText",kind:"list-item",level:0,text:"Ada Proof, R&D, Demo Org"},
    {id:"head1",kind:"heading",level:1,text:"Exact reviewed heading"},
    {id:"p",kind:"paragraph",level:0,text:"FirProofGS is here. <proof> & literal {unknown}"},
    {id:"head2",kind:"heading",level:2,text:"Nested reviewed section"},
    {id:"list1",kind:"list-item",level:0,text:"One",depth:0},
    {id:"list2",kind:"list-item",level:0,text:"Nested bullet",depth:1},
    {id:"num",kind:"numbered-item",level:0,text:"Numbered item",depth:0},
    {id:"code",kind:"code",level:0,text:"echo 123\n----\ninclude::/etc/passwd[]"},
    {id:"table",kind:"table",level:0,text:"",rows:[["A","B"],["X|Y","Z"]]},
    {id:"image",kind:"image",level:0,text:"Reviewed diagram",original:{type:"image",asset_path:"media/src/png/image_001.png"}},
  ],
  metadata:{title:[{value:"New Reviewed & Exact Title"}],subtitle:[{value:"Verified subtitle"}],authors:[{name:"Ada Proof",role:"R&D Lead",organization:"Demo Org"},{name:"Sam Van Example",role:"Writer",organization:"Second Org"}],executive_summary:[{value:"We reviewed the summary."}],disclaimer:[{value:"Review only."}],revisions:[{date:"2026-01-09",description:"New revision",revision:"1.0",author:"Ada Proof"}],date:[{value:"2026-01-10"}]},claimed:[],decisions:{rows:{},extra:{}}
});
test("GS/RC preserves reviewed exact metadata and generated body, replacing old content without overwriting reusable vars",()=>{
  for(const type of ["gs","rc"] as const){
    const input=fixture(type);
    const out=generateReviewedSources(snapshot(),input,{authorNames:[{firstName:"Ada",surname:"Proof"},{firstName:"Sam",surname:"Van Example"}]});
    assert.match(out.vars,/:doctitle: New Reviewed & Exact Title/);
    assert.match(out.vars,/:docsubtitle: Verified subtitle/);
    assert.match(out.vars,/:author2-surname: Van Example/);
    assert.match(out.vars,/:author1-jobtitle: R&D Lead/);
    assert.match(out.vars,/:rev1-date: 2026-01-09/);
    assert.match(out.vars,/:executive-summary: We reviewed the summary\./);
    assert.match(out.docinfo,/\{author2-surname\}/);
    assert.doesNotMatch(out.docinfo,/\{author3-surname\}/);
    assert.match(out.docinfo,/\{rev1-number\}/);
    assert.match(out.docinfo,/\{disclaimer\}/);
    assert.match(out.main,/== Exact reviewed heading/);
    assert.match(out.main,/=== Nested reviewed section/);
    assert.match(out.main,/\*\* Nested bullet/);
    assert.match(out.main,/image::image_001.png\[\]/);
    assert.match(out.main,/\| X\\\|Y/);
    assert.doesNotMatch(out.main,/Old input title|Old subtitle|Ada Proof, R&D|Verification product/);
    assert.match(out.main,/include::common_trd_legal_notice.adoc\[\]/);
    assert.equal(out.dc,input.dc);
    assert.equal((out.main.match(/include::\.\/common_docinfo_vars\.adoc\[\]/g)||[]).length,1);
    if(type==="gs"){assert.match(out.vars,/:proof-brand: FirProofGS/);assert.match(out.main,/\{proof-brand\} is here/);}
  }
});
test("ambiguous author and mismatched name fail rather than invent name fields",()=>{
  assert.throws(()=>generateReviewedSources(snapshot(),fixture("gs")),/name.*confirmation/i);
  assert.throws(()=>generateReviewedSources(snapshot(),fixture("gs"),{authorNames:[{firstName:"A",surname:"Proof"},{firstName:"Sam",surname:"Van Example"}]}),/exact confirmed name/);
});
test("empty optional metadata clears prior managed attrs and removes blank XML blocks",()=>{
  const s=snapshot();s.metadata.authors=[];s.metadata.revisions=[];s.metadata.subtitle=[];s.metadata.disclaimer=[];s.metadata.executive_summary=[];
  const out=generateReviewedSources(s,fixture("rc"));
  assert.doesNotMatch(out.docinfo,/<authorgroup|<revhistory|<subtitle>|<title>Disclaimer|executivesummary/);
  assert.match(out.vars,/:author1-firstname: \n/);
  assert.match(out.main,/^= \{doctitle\}$/m);
  assert.ok(out.warnings.length>=3);
});
test("rejects unsafe image path, invalid date or template without explicit managed body",()=>{
  const s=snapshot();s.metadata.authors=[];s.items.at(-1)!.original!.asset_path="../../secret.png";
  assert.throws(()=>generateReviewedSources(s,fixture("gs")),/unsafe/);
  s.items.pop();s.metadata.revisions[0].date="2026-02-31";
  assert.throws(()=>generateReviewedSources(s,fixture("gs")),/valid YYYY-MM-DD/);
  s.metadata.revisions=[];const input=fixture("gs");input.main=input.main.replace("// stage-template-body-start","// omitted");
  assert.throws(()=>generateReviewedSources(s,input),/managed body/);
});
test("reserved path/security attrs fail and subtitle can be regenerated after prior omission",()=>{
  const s=snapshot();s.metadata.authors=[];s.metadata.subtitle=[];
  const input=fixture("rc");
  assert.throws(()=>generateReviewedSources(s,{...input,vars:input.vars+"\n:allow-uri-read: yes\n"}),/Unsafe reserved workspace attribute/);
  const first=generateReviewedSources(s,input);
  s.metadata.subtitle=[{value:"Explicit restored subtitle"}];
  const second=generateReviewedSources(s,{...first,baseName:input.baseName});
  assert.match(second.docinfo,/<subtitle>\{docsubtitle\}<\/subtitle>/);
  assert.match(second.main,/^= \{doctitle\}: \{docsubtitle\}$/m);
});

test("confirmed author/revision source evidence removes only exact matching paragraphs and merged lines",()=>{
  for(const type of ["gs","rc"] as const){
    const s=snapshot();
    const a={name:"Alice Example",role:"Architect",organization:"Demo Org"};
    const b={name:"Bob Demo",role:"Engineer",organization:"Example Lab"};
    const rev={date:"2026-12-01",description:"Initial release",revision:null,author:null};
    s.metadata.authors=[a,b];s.metadata.revisions=[rev];
    const block=(id:string,kind:"paragraph"|"list-item",text:string,source_order:number)=>({id,kind,level:0,text,original:{type:kind,text,position:{source_order}}});
    s.items=[
      {id:"t",kind:"title",level:0,text:"Old Input Title"},
      {id:"h",kind:"heading",level:1,text:"Reviewed body"},
      block("label","paragraph","Authors",4),
      block("a","list-item","Alice Example, Architect, Demo Org",5),
      // This source paragraph has a line from the next metadata section,
      // plus a genuine body statement. Both confirmed evidence lines match
      // the original; the genuine body statement must survive.
      block("merged","list-item","Bob Demo, Engineer, Example Lab\nRevision History\nUnrelated deployment guidance.",6),
      block("revision","list-item","2026-12-01: Initial release",7),
      block("body","paragraph","Alice Example, Architect, Demo Org",8),
      block("unconfirmed","paragraph","Original pending body stays.",9),
      block("edited","paragraph","Original heading stays.",10),
      {id:"legal",kind:"heading",level:1,text:"Legal notice"},
      {id:"custom",kind:"paragraph",level:0,text:"Custom legal restrictions for this deployment."},
      {id:"gfdl",kind:"heading",level:1,text:"GNU Free Documentation License"},
      {id:"number",kind:"heading",level:2,text:"8. TRANSLATION"},
      {id:"licenseBody",kind:"paragraph",level:0,text:"Retain the uploaded legal and translation text."},
    ];
    // A genuine edited body line must not be deleted due to old evidence.
    s.items.find(x=>x.id==="edited")!.text="Reviewer changed this to actual body.";
    const evidence=(source_order:number,line:number,text:string,kind:string)=>({source_order,line,text,kind});
    const label=evidence(4,1,"Authors","paragraph");
    const revisionLabel=evidence(6,2,"Revision History","paragraph");
    const confirm=(g:string,ev:any[],values:Record<string,string|null>,state:"Confirmed"|"Rejected"="Confirmed")=>{
      s.decisions.rows[g+":source"+JSON.stringify(ev)]={state,values,edited:false};
    };
    confirm("authors",[label,evidence(5,1,"Alice Example, Architect, Demo Org","list")],a);
    confirm("authors",[label,evidence(6,1,"Bob Demo, Engineer, Example Lab","list")],b);
    confirm("revisions",[revisionLabel,evidence(7,1,"2026-12-01: Initial release","list")],rev);
    confirm("authors",[evidence(9,1,"Original pending body stays.","paragraph")],a,"Rejected");
    confirm("authors",[evidence(10,1,"Original heading stays.","paragraph")],a);
    const before=JSON.stringify(s);
    const out=generateReviewedSources(s,fixture(type),{authorNames:[{firstName:"Alice",surname:"Example"},{firstName:"Bob",surname:"Demo"}]});
    const body=out.main.split("// stage-template-body-start")[1].split("// stage-template-body-end")[0];
    assert.doesNotMatch(body,/^Authors$/m);
    assert.doesNotMatch(body,/Revision History|Bob Demo, Engineer|Initial release/);
    assert.equal((body.match(/Alice Example, Architect, Demo Org/g)||[]).length,1,"unrelated occurrence survives");
    assert.match(body,/Unrelated deployment guidance/);
    assert.match(body,/Original pending body stays/);
    assert.match(body,/Reviewer changed this to actual body/);
    assert.match(body,/== Legal notice/);
    assert.match(body,/== GNU Free Documentation License/);
    assert.match(body,/=== 8\. TRANSLATION/);
    assert.match(body,/Custom legal restrictions for this deployment/);
    assert.match(body,/Retain the uploaded legal and translation text/);
    assert.match(out.main,/include::common_trd_legal_notice\.adoc\[\]/);
    assert.match(out.main,/include::common_gfdl1\.2_i\.adoc\[\]/);
    assert.match(out.vars,/:author1-firstname: Alice/);
    assert.match(out.vars,/:rev1-description: Initial release/);
    assert.equal(JSON.stringify(s),before);
  }
});
test("literal product replacement is one pass and does not append the suffix twice",()=>{
  const s=snapshot();s.metadata.authors=[];
  s.items=[{id:"h",kind:"heading",level:1,text:"Product details"},{id:"p",kind:"paragraph",level:0,text:"Choreo Enterprise for OpenRiti"}];
  const input=fixture("gs");
  const out=generateReviewedSources(s,{...input,vars:input.vars+"\n:verified-choreo-product: Choreo Enterprise for OpenRiti\n"});
  assert.match(out.main,/\{verified-choreo-product\}/);
  assert.doesNotMatch(out.main,/for OpenRiti for OpenRiti/);
  assert.match(out.vars,/:verified-choreo-product: Choreo Enterprise for OpenRiti\n/);
  // An already duplicated phrase is reviewed source wording, not a mapper
  // inference. With no mapped value, it stays exactly as supplied.
  s.items[1].text="Choreo Enterprise for OpenRiti for OpenRiti";
  const original=generateReviewedSources(s,input);
  assert.match(original.main,/Choreo Enterprise for OpenRiti for OpenRiti/);
});

function markerlessFixture(type:"gs"|"rc"){
  const input=fixture(type);
  // Emulate legacy refsetup geometry using disposable source; no user document.
  input.main=input.main.replace(/(include::\.\/common_docinfo_vars\.adoc\[\])(?:include::\.\/common_docinfo_vars\.adoc\[\])+/g,"$1")
    .replace(/^\/\/ stage-template-body-start\n/m,"").replace(/^\/\/ stage-template-body-end\n/m,"");
  return input;
}
test("canonical markerless GS and RC insert staged markers and preserve exact wrapper bytes",()=>{
  for(const type of ["gs","rc"] as const){
    const s=snapshot(),input=markerlessFixture(type);
    s.metadata.authors=[];
    s.items.push({id:"legal-review",kind:"heading",level:1,text:"Legal notice"},{id:"custom",kind:"paragraph",level:0,text:"Imported legal content."},{id:"translation",kind:"heading",level:2,text:"8. TRANSLATION"});
    const title=input.main.match(/^= \{(?:doctitle|title)\}(?:: \{(?:docsubtitle|subtitle)\})?$/m)![0];
    // Legacy blank spacing and CRLF variant must survive outside body.
    input.main=input.main.replace(title,title+"\n\n").replace(/\n/g,type==="rc"?"\r\n":"\n");
    const eol=type==="rc"?"\r\n":"\n";
    const out=generateReviewedSources(s,input);
    assert.equal((out.main.match(/\/\/ stage-template-body-start/g)||[]).length,1);
    assert.equal((out.main.match(/\/\/ stage-template-body-end/g)||[]).length,1);
    const header=out.main.slice(0,out.main.indexOf("// stage-template-body-start"));
    assert.ok(input.main.startsWith(header),"original markerless header bytes exactly retained");
    const tail=out.main.slice(out.main.indexOf("// stage-template-body-end")+("// stage-template-body-end"+eol).length);
    assert.ok(input.main.endsWith(tail),"original markerless canonical legal tail bytes exactly retained");
    const body=out.main.split("// stage-template-body-start")[1].split("// stage-template-body-end")[0];
    assert.match(body,/== Legal notice/);
    assert.match(body,/Imported legal content/);
    assert.match(body,/=== 8\. TRANSLATION/);
    assert.equal((out.main.match(/include::common_trd_legal_notice\.adoc\[\]/g)||[]).length,1);
    assert.equal((out.main.match(/include::common_gfdl1\.2_i\.adoc\[\]/g)||[]).length,1);
    assert.equal(out.dc,input.dc);
  }
});
test("Ampere-style markerless extended product basename and canonical RC geometry",()=>{
  const s=snapshot();s.metadata.authors=[];
  const generic=markerlessFixture("rc"),baseName="rc_suse-rancher-slehpc_example";
  const input={...generic,baseName,main:generic.main.replaceAll(generic.baseName,baseName).replace(/^\/\/ (?:\{docsubtitle\}|Getting Started Guide|Getting Started)$/m,"// Reference Configuration"),
    dc:generic.dc.replaceAll(generic.baseName,baseName)};
  const out=generateReviewedSources(s,input);
  assert.match(out.main,/include::\.\/rc_suse-rancher-slehpc_example-vars\.adoc\[\]/);
  assert.match(out.main,/\/\/ stage-template-body-start/);
});
test("rejects ambiguous markerless wrappers, extra custom header/tail, partial and duplicate markers",()=>{
  const s=snapshot();s.metadata.authors=[];
  const input=markerlessFixture("rc");
  const invalid=[
    input.main.replace(/^:docinfo:/m,":docinfo:\n:imagesdir: /tmp"),
    input.main.replace(/\/\/ Do not modify below this break\./,"// Custom break"),
    input.main+"\nExtra custom tail content.\n",
    input.main.replace(/include::\.\/common_docinfo_vars\.adoc\[\]/,"include::./common_docinfo_vars.adoc[]\ninclude::./common_docinfo_vars.adoc[]"),
    input.main.replace(/(^= \{doctitle\}: \{docsubtitle\}$)/m,"$1\n$1"),
    input.main.replace(/\/\/ Do not modify below this break\./,"// Do not modify below this break.\n// Do not modify below this break."),
    input.main.replace(/include::common_trd_legal_notice\.adoc\[\]/,"include::common_trd_legal_notice.adoc[]\ninclude::common_trd_legal_notice.adoc[]"),
    input.main+"\n// stage-template-body-start\n",
    input.main+"\n// stage-template-body-end\n",
    input.main+"\n// stage-template-body-star\n",
    input.main.replace("= {doctitle}: {docsubtitle}","= {doctitle}: {subtitle}"),
    fixture("rc").main.replace("// stage-template-body-start","// stage-template-body-start\n// stage-template-body-start"),
  ];
  for(const main of invalid)assert.throws(()=>generateReviewedSources(s,{...input,main}),/managed body markers|canonical TRD boundaries/);
});
