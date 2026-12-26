import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {validateVariables} from '../src/lib/variableValidator';

function fixture(run:(check:(draft:string,body?:string)=>ReturnType<typeof validateVariables>)=>void) {
  const prior=process.cwd();
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vars-'));
  try {
    process.chdir(temp);
    const root=path.resolve('references/example');
    fs.mkdirSync(root+'/adoc',{recursive:true});
    process.chdir(root);
    fs.writeFileSync('DC-demo','MAIN="demo.adoc"\nADOC_ATTRIBUTES="--attribute env-daps=1"');
    fs.writeFileSync('adoc/demo-vars.adoc',':on-disk: stale');
    fs.writeFileSync('adoc/demo-docinfo.xml','<!-- {ignored} -->\n<author>{writer}</author>');
    fs.writeFileSync('DC-other','MAIN=other.adoc');
    fs.writeFileSync('adoc/other.adoc','{unused}');
    fs.writeFileSync('adoc/other-vars.adoc',':unused: sibling');
    const write=fs.writeFileSync;
    const cwd=process.cwd();
    run((draft,body='include::demo-vars.adoc[]')=>{
      write('adoc/demo.adoc',body);
      process.chdir(temp);
      try { return validateVariables(root,'demo',draft); }
      finally { process.chdir(cwd); }
    });
    assert.equal(fs.readFileSync('adoc/demo-vars.adoc','utf8'),':on-disk: stale');
  } finally { process.chdir(prior);fs.rmSync(temp,{recursive:true,force:true}); }
}
const link='include::demo-vars.adoc[]\n';
test('DC scope, reachable includes, transitive draft, XML and exact lines',()=>fixture(check=>{
  fs.writeFileSync('adoc/intro.adoc','// {ignored}\n{brand}');
  const r=check(':name: Green\n:brand: {name}\n:writer: Ada\n:unused: x',':docinfo:\n'+link+'include::./intro.adoc[]');
  assert.deepEqual(r.variables.map(v=>v.uses.length),[1,1,1,0]);
  assert.equal(r.variables[1].uses[0].line,2);
  assert.equal(r.variables[2].uses[0].file,'adoc/demo-docinfo.xml');
  assert.deepEqual(r.issues,[]);
  assert.ok(!r.files.some(f=>f.includes('other')));
}));
test('inactive branches, blank flags, unset, escaped and literal samples',()=>fixture(check=>{
  const r=check(':flag:\n:gone: x\n:gone!:\n:live: ok\n:sample: no',link+
    'ifdef::flag[{live}]\nifdef::gone[]\n{bad}\nendif::[]\n\\{sample} {nbsp} {ldquo}\n[source]\n----\n{bad}\n----\n....\n{sample}\n....\n// {bad}');
  assert.deepEqual(r.variables.map(v=>v.uses.length),[1,0,1,0]);
  assert.ok(!r.issues.some(i=>i.level==='Error'));
}));
test('syntax, duplicates, unset overrides, cycle, forward and undefined references',()=>fixture(check=>{
  const r=check(':bad declaration\n:a: {b}\n:b: {a}\n:x: 1\n:x: 2\n:x!:\n:x: 3\n:x: 3\n:q: {missing}');
  const errors=r.issues.filter(i=>i.level==='Error').map(i=>i.message).join(' ');
  for (const reason of ['Invalid','Conflicting','Cyclic','Forward','Undefined']) assert.ok(errors.includes(reason),errors);
  assert.equal(r.issues.filter(i=>i.message.includes('Conflicting')).length,1);
  assert.ok(r.issues.some(i=>i.level==='Warning' && i.message.includes('Repeated')));
}));
test('blocked links, traversal, missing, remote, sibling, include cycles and unlinked draft',()=>fixture(check=>{
  fs.symlinkSync('other.adoc','adoc/trick.adoc');
  fs.writeFileSync('adoc/cycle.adoc','include::cycle.adoc[]');
  for (const name of ['trick.adoc','../demo.adoc','https://invalid.example/a.adoc','missing.adoc','other.adoc','other-vars.adoc','cycle.adoc']) {
    const r=check(':unused: no',link+'include::'+name+'[]');
    assert.ok(r.issues.some(i=>i.level==='Error'),name);
    assert.equal(r.variables[0].uses.length,0);
  }
  const r=check(':x: ok','{x}');
  assert.ok(r.issues.some(i=>i.message.includes('not reachable')));
  assert.equal(r.variables[0].uses.length,0);
}));
test('bounded input, dynamic uncertainty and DC mismatch',()=>fixture(check=>{
  assert.throws(()=>check('x'.repeat(262145)),RangeError);
  assert.throws(()=>check(':a: '+ 'a'.repeat(9000)),RangeError);
  assert.throws(()=>check(':x: ok',link+'{x}'.repeat(2000)+'\n'+('{x}'.repeat(2000)+'\n').repeat(6)),RangeError);
  const r=check(':x: x',link+'ifeval::[1 == 2]\n{x}\nendif::[]');
  assert.ok(r.issues.some(i=>i.message.includes('not evaluated')));
  fs.writeFileSync('DC-demo','MAIN="other.adoc"');
  assert.ok(check(':x: ok').issues.some(i=>i.message.includes('does not match')));
}));
