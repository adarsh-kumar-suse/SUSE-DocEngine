import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planImport } from '../src/lib/variableImport';
import { suggestSource } from '../src/lib/variableSelection';

const files = JSON.parse(fs.readFileSync('catalog/trd.json','utf8')).files;
const source = suggestSource(files,'gs','hitachi','storage')!.path;
const selected = {source,keys:['svirt-docs']};
const raw = '// Keep me\r\n:svirt-docs-root: manual\r\n:alias: {svirt-docs-root}\r\n';
function run(text:string, choice:object={}, save=false) {
  return planImport(files,'gs',text,'owner',{...selected,...choice},save);
}
test('suggestion is type restricted and ranks solutions',()=>{
 assert.equal(suggestSource(files,'rc','openchoreo','')?.provider,'wso2');
 assert.equal(suggestSource(files,'gs','openchoreo',''),undefined);
 assert.equal(suggestSource(files,'gs','hitachi','')?.provider,'hitachi');
 assert.match(suggestSource(files,'rc','everpure','supermicro tna')!.solution,/supermicro/);
 assert.equal(suggestSource(files,'gs','azure',''),undefined);
});
test('closure, manual precedence, CRLF comments, aliases, explicit replacement and stale preview',()=>{
 const {token,rows}=run(raw).preview;
 assert.deepEqual(rows.map(r=>r.key),['svirt-docs-root','svirt-docs']);
 const approval={token,approved:true,replace:[],reviewed:[]};
 const out=run(raw,approval,true).content;
 assert.ok(out.startsWith(raw));
 assert.match(out,/:svirt-docs: \{svirt-docs-root\}/);
 assert.ok(!run(raw,{...approval,replace:['svirt-docs-root']},true).content.includes('manual'));
 assert.throws(()=>run(raw+' ',approval,true));
 assert.throws(()=>run(raw,{...approval,approved:false},true));
 assert.throws(()=>run(raw,{...approval,keys:['svirt-docs-ha']},true));
});
test('forged, archived, metadata, unsafe, blank, ambiguous, cyclic or unresolved selections fail closed',()=>{
 for(const patch of [{source:'../bad'},{source:files[0].path},{keys:['author1-firstname']},{keys:['svirt-docs','svirt-docs']},{keys:['unknown']}])
  assert.throws(()=>run(raw,patch));
 for(const values of [[''],['{a}'],['{b}','{a}'],['{missing}'],['include::foo[]'],['{sys:echo}'],['abc\n:evil:'],['{b}','{missing}']]){
   const rows=values.map((value,i)=>({key:i?'b':'a',category:'Reusable',line:i+1,value,duplicates:[]}));
   assert.throws(()=>planImport([{...files[0],archived:false,path:source,rows}],'gs','',1,{source,keys:['a']}));
 }
 assert.throws(()=>run(raw+':svirt-docs-root: duplicate'));
});
test('Review requires separate consent and duplicate declarations cannot be imported',()=>{
 const path=suggestSource(files,'rc','wso2','')!.path;
 const req={source:path,keys:['svirt']};
 const {token}=planImport(files,'rc','',1,req).preview;
 const approval={...req,token,approved:true,replace:[],reviewed:[]};
 assert.throws(()=>planImport(files,'rc','',1,approval,true));
 assert.match(planImport(files,'rc','',1,{...approval,reviewed:['svirt']},true).content,/SUSE Virtualization/);
 assert.throws(()=>planImport(files,'rc','',1,{source:path,keys:['wso2-oc-install']}));
});
