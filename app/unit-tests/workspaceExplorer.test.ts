import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { workspaceEntry, workspaceItems, previewContent } from '../src/lib/workspaceExplorer';

test('workspace source, generated files, media and allowlisted links', () => {
  const prior = process.cwd();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-'));
  try {
    process.chdir(temp);
    const root = path.resolve('references/example');
    for (const dir of ['adoc','media','build']) fs.mkdirSync(path.join(root,dir),{ recursive:true });
    fs.mkdirSync('common/adoc',{recursive:true});
    const shared = 'adoc/common_docinfo_vars.adoc';
    fs.writeFileSync('common/'+shared,'Shared');
    fs.symlinkSync('../../../common/'+shared, path.join(root,shared));
    fs.symlinkSync('media',path.join(root,'images'));
    for (const name of ['adoc/main.adoc','adoc/main-docinfo.xml','DC-main','manifest.json','media/sample.jpg','build/generated.xml']) {
      fs.writeFileSync(path.join(root,name),'Example');
    }
    const items = workspaceItems(root);
    assert.equal(items.filter(i=>i.editable).length,3);
    assert.equal(previewContent(workspaceEntry(root,shared)).content,'Shared');
    for (const name of [shared,'images','manifest.json','media/sample.jpg','build/generated.xml']) {
      assert.throws(()=>workspaceEntry(root,name,true));
    }
    for (const name of ['../other','/etc/passwd','images/sample.jpg','adoc/../manifest.json']) {
      assert.throws(()=>workspaceEntry(root,name));
    }
    fs.unlinkSync(path.join(root,shared));
    fs.symlinkSync('../adoc/main.adoc',path.join(root,shared));
    assert.throws(()=>workspaceEntry(root,shared));
    fs.symlinkSync('../../common',path.join(root,'other'));
    assert.throws(()=>workspaceEntry(root,'other/'+shared));
    assert.equal(workspaceItems(root).filter(i=>i.preview==='blocked').length,2);
  } finally {
    process.chdir(prior);
    fs.rmSync(temp,{recursive:true,force:true});
  }
});
