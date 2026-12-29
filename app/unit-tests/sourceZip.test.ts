import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {makeSourceZip,savedSourceZip,SourceZipError,packagedShared} from "../persistence/sourceZip";
import {unzipSync} from "fflate";

const sha=(bytes: Buffer)=>createHash("sha256").update(bytes).digest("hex");
const raw=(name:string,content:string)=>({path:name,content,digest:sha(Buffer.from(content)),byte_count:Buffer.byteLength(content)});
const sources=[raw("DC-fixture","MAIN=fixture.adoc"),raw("adoc/fixture.adoc","= Saved title\n{new-var}\n"),raw("adoc/fixture-vars.adoc",":new-var: real value\n"),raw("adoc/fixture-docinfo.xml","<article/>")];
const image=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const object={path:"media/src/png/chart.png",object_id:"img1",digest:sha(image),byte_count:image.length};
const common=raw("adoc/common_docinfo_vars.adoc",":shared: value");
const original={pipeline_id:"pipeline1",version_id:"manual-rev2",version_no:3,base:"fixture",checkpoint:"saved-checkpoint",saved_at:"2026-12-01",edition_no:1,creation_mode:"initial"};
function testDb(options:{header?:any;sourceRows?:any[];dependencyRows?:any[];run?:any;copyRows?:any[];copyProof?:any;denied?:boolean}={}) {
  const calls:string[]=[];
  const query=(sql:string,...args:unknown[])=>{
    calls.push(sql);
    let rows:any[];
    if(sql.includes("FOR SHARE OF j,m,w")) {
      assert.deepEqual(args,["job1","owner"]);assert.match(sql,/j.owner_id=\$2/);assert.match(sql,/j.removed_at IS NULL/);assert.match(sql,/m.status='active'/);
      rows=options.denied?[]:[options.header??original];
    } else if(sql.includes("FROM saved_sources\n")){assert.deepEqual(args,["job1","pipeline1","manual-rev2"]);rows=options.sourceRows??sources;}
    else if(sql.includes("SELECT g.id,g.manifest")){assert.deepEqual(args,["job1","pipeline1","saved-checkpoint",3]);rows=options.run===null?[]:[options.run??{id:"saved-stage",manifest:{dependencies:{[object.path]:object.digest,[common.path]:common.digest}}}];}
    else if(sql.includes("SELECT f.path,f.content,f.object_id")){assert.deepEqual(args.slice(0,2),["job1","saved-stage"]);rows=options.dependencyRows??[object,common];}
    else if(sql.includes("SELECT s.extraction_id,e.digest")){assert.deepEqual(args,["job1","owner"]);rows=[{extraction_id:"old-extraction",digest:"old-digest"}];}
    else if(sql.includes("SELECT p.job_id AS parent_job")){assert.deepEqual(args,["job1","owner","old-digest","job1","old-extraction"]);rows=options.copyProof?[options.copyProof]:[];}
    else if(sql.includes("FROM review_snapshots")){assert.deepEqual(args,["job1","saved-checkpoint"]);rows=[{extraction_id:"old-extraction"}];}
    else if(sql.includes("FROM extraction_assets")){assert.deepEqual(args,["job1","old-extraction"]);rows=options.copyRows??[object];}
    else throw Error("Unexpected query");
    return {rows,changes:0};
  };
  let transactions=0;
  const db={query,atomic<T>(fn:()=>T){transactions++;return fn();}};
  const objects={read(job:string,id:string){assert.equal(job,"job1");assert.equal(id,"img1");return image;}};
  return {db,objects,calls,transactions:()=>transactions};
}
const exportFixture=(o:Parameters<typeof testDb>[0]={})=>{const f=testDb(o);return {...f,result:savedSourceZip(f.db,f.objects,"owner","job1",name=>Buffer.from("packaged:"+name))};};
test("final immutable revision, exact source and verified image bytes with regular safe images alias",()=>{
  const {result,transactions,calls}=exportFixture();
  assert.equal(result.filename,"fixture-v1-source.zip");assert.equal(result.revision,"manual-rev2");assert.equal(transactions(),1);
  const output=unzipSync(result.bytes);
  assert.deepEqual(Object.keys(output).sort(),[...sources.map(s=>s.path),common.path,object.path,"images/src/png/chart.png"].sort());
  for(const s of sources)assert.deepEqual(Buffer.from(output[s.path]),Buffer.from(s.content));
  assert.deepEqual(Buffer.from(output[object.path]),image);assert.deepEqual(Buffer.from(output["images/src/png/chart.png"]),image);
  assert.ok(!calls.some(q=>/render_artifacts|document_uploads|review_state/.test(q)));
});
test("actual Repository worker serialized JSONB manifest is parsed and integrity-checked",()=>{
  const run={id:"saved-stage",manifest:JSON.stringify({dependencies:{[object.path]:object.digest,[common.path]:common.digest}})};
  assert.equal(Object.keys(unzipSync(exportFixture({run}).result.bytes)).length,7);
  assert.throws(()=>exportFixture({run:{id:"saved-stage",manifest:"{broken"}}),SourceZipError);
});
test("unknown/cross-owner or removed membership denies before reading source",()=>{
  const {db,objects,calls}=testDb({denied:true});
  assert.throws(()=>savedSourceZip(db,objects,"owner","job1"),(e:unknown)=>e instanceof SourceZipError&&e.status===404);assert.equal(calls.length,1);
});
test("pending or status-only completed marker cannot export",()=>{
  for(const header of [{...original,checkpoint:null},{...original,saved_at:null}])
    assert.throws(()=>exportFixture({header}),(e:unknown)=>e instanceof SourceZipError&&e.status===409);
  assert.throws(()=>exportFixture({run:null}),SourceZipError);
});
test("missing or tampered final sources are rejected",()=>{
  assert.throws(()=>exportFixture({sourceRows:sources.slice(0,3)}),SourceZipError);
  assert.throws(()=>exportFixture({sourceRows:[...sources.slice(0,3),{...sources[3],content:"different"}]}),SourceZipError);
  assert.throws(()=>exportFixture({sourceRows:[...sources.slice(0,3),raw("adoc/other-docinfo.xml","<other/>")]}),SourceZipError);
});
test("only exact committed manifest dependencies; missing assets, build, original DOCX and traversal rejected",()=>{
  assert.throws(()=>exportFixture({dependencyRows:[common]}),SourceZipError);
  assert.throws(()=>exportFixture({dependencyRows:[{...object,digest:"wrong"},common]}),SourceZipError);
  for(const name of ["build/file.pdf","original.docx","media/src/../../../secret.png","media/src/.env.png","media/src/C:/x.png","media/src/../x.png"])
    assert.throws(()=>exportFixture({run:{id:"saved-stage",manifest:{dependencies:{[name]:object.digest}}}}),SourceZipError);
});
test("copy requires genuine original committed ancestry; uses only its own old checkpoint assets",()=>{
  const header={...original,creation_mode:"copy",edition_no:2};
  assert.throws(()=>exportFixture({header,run:null}),SourceZipError);
  assert.throws(()=>exportFixture({header,run:null,copyProof:{matches:3,initial_count:4,prior_count:4,committed:true}}),SourceZipError);
  assert.throws(()=>exportFixture({header,run:null,copyProof:{matches:4,initial_count:4,prior_count:4,committed:true,matching_commit:false}}),SourceZipError);
  const {result,calls}=exportFixture({header,run:null,copyProof:{matches:4,initial_count:4,prior_count:4,committed:true,matching_commit:true}});
  assert.equal(result.filename,"fixture-v2-source.zip");
  assert.equal(Object.keys(unzipSync(result.bytes)).length,12);
  assert.ok(calls.some(q=>q.includes("FROM extraction_assets")));
});
test("zip regular portable names; case collision, dangerous path/alias and device names rejected",()=>{
  for(const name of ["/tmp/a","../a","adoc/../x","C:/x","a\\b","a//b",".env","media/CON.png","name."])
    assert.throws(()=>makeSourceZip([{name,bytes:image}]),SourceZipError);
  assert.throws(()=>makeSourceZip([{name:"adoc/File.adoc",bytes:image},{name:"adoc/file.adoc",bytes:image}]),SourceZipError);
  const zip=makeSourceZip([{name:"a.txt",bytes:Buffer.from("abcdef")}]);
  const central=zip.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));assert.equal(zip.readUInt32LE(central+38)>>>16,0o100644);
});
test("fixed shared package allowlist accepts only explicit known dependency",()=>{
  assert.ok(packagedShared("adoc/common_docinfo_vars.adoc").length>0);
  assert.throws(()=>packagedShared("../.env"),SourceZipError);
});
