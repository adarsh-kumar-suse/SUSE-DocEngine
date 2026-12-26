import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fromSections,moveTableRow,move,nest,outline,changeKind,scopedAuthors,validateStructure,hierarchyChanges,canMove,canNest} from '../src/lib/reviewDraft';

function example() {
  return fromSections([
    {heading:'Top',level:1,blocks:[]},
    {heading:'Intro',level:2,blocks:[
      {text:'Authors',type:'paragraph',position:{source_order:3}},
      {text:'Vera Lune, R&D Lead, Lab',type:'list-item',position:{source_order:4}},
      {type:'table',rows:[['Role','Name','Company'],['Writer','Tori Miel','Cloud']],position:{source_order:5}},
    ]},
    {heading:'More',level:2,blocks:[{type:'image',caption:'Logo',asset_path:'media/logo.png'},
      {text:'By default, install, packages',type:'list-item'}]},
  ]);
}
test('numbering and movement preserve child trees and assets',()=>{
  const items=example(),after=move(items,1,1);
  assert.deepEqual(after.map(x=>x.text),['Top','More','Logo','By default, install, packages','Intro','Authors','Vera Lune, R&D Lead, Lab','']);
  assert.equal(after[2].original?.asset_path,'media/logo.png');
  assert.equal(outline(after)[4].number,'1.2');
  const nested=nest(after,4,1);
  assert.equal(outline(nested)[4].number,'1.1.1');
  assert.deepEqual(nest(nested,4,-1),after);
  assert.deepEqual(move(after,4,-1),items);
  assert.equal(nest(items,0,1),items);
});
test('explicit author scope and reassignment without mutating source',()=>{
  const source=example();
  const draft=changeKind(source,2,'authors');
  assert.equal(scopedAuthors(outline(source)).rows.length,0);
  const scope=scopedAuthors(outline(draft));
  assert.equal(scope.rows.length,2);
  assert.deepEqual(scope.rows[0].fields,{name:'Vera Lune',role:'R&D Lead',organization:'Lab'});
  assert.equal(scope.rows[1].fields.name,'Tori Miel');
  assert.equal(scope.rows[1].evidence.at(-1)?.row,2);
  assert.equal(scope.rows[1].evidence.at(-1)?.source_order,5);
  const moved=move(draft,4,1);
  assert.equal(scopedAuthors(outline(moved)).rows.length,1);
  assert.equal(outline(moved)[5].scope,undefined);
  assert.equal(moved[5].original,source[4].original);
  assert.deepEqual(changeKind(draft,2,'paragraph'),source);
  assert.equal(scopedAuthors(outline(changeKind(source,2,'metadata'))).rows.length,0);
});
test('ambiguous and partial names stay empty',()=>{
  for (const text of ['Draft','A & B, Engineer, Lab','Name, , Lab','Fio Moss, Lead, Lab, Inc.','By default, do, this']) {
    const draft=changeKind(example(),2,'authors');
    draft[3]={...draft[3],text};
    const row=scopedAuthors(outline(draft)).rows[0];
    assert.equal(row.status,'uncertain');
    assert.equal(row.fields.name,null);
    assert.equal(row.evidence[1].text,text);
  }
});
test('edited rows show original and current evidence without mutating images or tables',()=>{
  const items=changeKind(example(),2,'authors');
  items[4]={...items[4],rows:[['Role','Name','Company'],['Reviewer','Tori Miel','Cloud']]};
  const cell=scopedAuthors(outline(items)).rows[1].evidence.find(e=>e.row===2&&e.column===1);
  assert.equal(cell?.original,'Writer');
  assert.equal(cell?.text,'Reviewer');
  assert.equal(items[4].original?.rows?.[1][0],'Writer');
  assert.equal(changeKind(items,6,'paragraph'),items);
});
test('source table coordinates travel with a moved author',()=>{
  const items=changeKind(example(),2,'authors');
  const rows=[...items[4].rows!,['Designer','Kaia Vale','Sky']];
  items[4]=moveTableRow({...items[4],original:{type:'table',rows},rows},2,-1);
  const e=scopedAuthors(outline(items)).rows[1].evidence.find(x=>x.column===2 && x.row===2);
  assert.equal(e?.text,'Kaia Vale');
  assert.equal(e?.original,'Kaia Vale');
  assert.equal(e?.sourceRow,3);
  assert.equal(rows[1][1],'Tori Miel');
});

test('exact front matter is unnumbered, only body headings count and preserve source identity',()=>{
  const items=fromSections([
    {heading:'Reference demo',level:1,section_id:9,blocks:[]},
    {heading:'Subtitle demo',level:1,blocks:[]},
    {heading:'Summary',level:1,blocks:[{type:'paragraph',text:'Overview'}]},
    {heading:'Disclaimer',level:1,blocks:[{type:'paragraph',text:'Legal note'}]},
    {heading:'Authors',level:1,blocks:[{type:'list-item',text:'Vera Lune, Engineer, Lab'},{type:'paragraph',text:'Narrative'},{type:'list-item',text:'Not an Author, Role, Org'}]},
    {heading:'Revision History',level:1,blocks:[{type:'list-item',text:'2026-12-01: Initial'}]},
    {heading:'Start here',level:2,blocks:[]},
    {heading:'Architecture',level:2,blocks:[]},
    {heading:'Components',level:3,blocks:[]},
  ],{title:'Reference demo',subtitle:'Subtitle demo'});
  const placed=outline(items);
  assert.deepEqual(placed.filter(e=>e.item.kind==='heading').map(e=>[e.item.text,e.number]),[['Start here','1'],['Architecture','2'],['Components','2.1']]);
  assert.equal(placed[0].item.sourceSection,9);
  assert.equal(placed.find(e=>e.item.text==='Overview')?.scope?.kind,'summary');
  assert.equal(placed.find(e=>e.item.text==='Legal note')?.scope?.kind,'disclaimer');
  assert.equal(placed.find(e=>e.item.text==='Narrative')?.scope,undefined);
  assert.equal(placed.find(e=>e.item.text==='Not an Author, Role, Org')?.scope,undefined);
  assert.equal(placed.find(e=>e.item.text==='2026-12-01: Initial')?.scope?.kind,'revision');
  assert.ok(placed.filter(e=>e.scope).every(e=>e.number===''));
  assert.equal(scopedAuthors(placed).rows.length,1);
  assert.deepEqual(validateStructure(items),[]);
});
test('assign an explicit standalone role without claiming adjacent prose or body descendants',()=>{
  const source=fromSections([{heading:'Introduction to Summary',level:1,blocks:[{type:'paragraph',text:'Actual summary content'},{type:'paragraph',text:'Normal content'}]},{heading:'Child',level:2,blocks:[]}]);
  assert.equal(source[0].kind,'heading');
  const changed=changeKind(source,1,'summary');
  assert.equal(outline(changed)[1].scope?.kind,'summary');
  assert.equal(outline(changed)[2].scope,undefined);
  assert.equal(outline(changed)[3].number,'1.1');
  assert.equal(source[1].kind,'paragraph');
  const titled=changeKind(changed,0,'title');
  assert.equal(outline(titled)[3].number,'1');
  assert.deepEqual(validateStructure(titled),[]);
  assert.ok(validateStructure(changeKind(titled,2,'title')).some(x=>x.includes('Only one title')));
});
test('same-level sibling moves and independent nesting preview preserve valid hierarchy',()=>{
  const before=example();
  assert.equal(canMove(before,1,-1),false);
  assert.equal(canNest(before,0,1),false);
  const swapped=move(before,1,1);
  const changes=hierarchyChanges(before,swapped);
  assert.deepEqual(changes.map(x=>[x.text,x.before,x.after]),[['More','1.2','1.1'],['Intro','1.1','1.2']]);
  assert.equal(outline(swapped)[4].parent,swapped[0].id);
  const nested=nest(swapped,4,1);
  assert.deepEqual(hierarchyChanges(swapped,nested).map(x=>[x.text,x.before,x.after]),[['Intro','1.2','1.1.1']]);
  assert.equal(outline(nested)[4].parent,swapped[1].id);
  assert.deepEqual(validateStructure(nested),[]);
  assert.ok(validateStructure([{...before[0],level:3}]).length);
});

test('promoting a middle child never silently adopts its former siblings',()=>{
  const before=fromSections([
    {heading:'Parent',level:1,blocks:[]},
    {heading:'First child',level:2,blocks:[]},
    {heading:'Promote me',level:2,blocks:[{type:'paragraph',text:'Selected content'}]},
    {heading:'My descendant',level:3,blocks:[]},
    {heading:'Remaining child',level:2,blocks:[]},
    {heading:'Next main',level:1,blocks:[]},
  ]);
  const after=nest(before,2,-1),placed=outline(after);
  assert.deepEqual(after.map(x=>x.text),['Parent','First child','Remaining child','Promote me','Selected content','My descendant','Next main']);
  assert.deepEqual(placed.filter(e=>e.item.kind==='heading').map(e=>e.number),['1','1.1','1.2','2','2.1','3']);
  assert.equal(placed.find(e=>e.item.text==='Remaining child')?.parent,before[0].id);
  assert.equal(placed.find(e=>e.item.text==='My descendant')?.parent,before[2].id);
  assert.deepEqual(validateStructure(after),[]);
});

test('explicit source-labeled metadata and styled heading have exact evidence, duplicate body remains body',()=>{
  const sections=[
    {heading:'Actual title',level:1,source_style:'Title',position:{source_order:1},blocks:[
      {type:'paragraph' as const,text:'Subtitle: 2027. Exact subtitle',position:{source_order:2}},
      {type:'paragraph' as const,text:'Subtitle: 2027. Exact subtitle',position:{source_order:3}},
    ]},
    {heading:'1. Initial body',level:1,position:{source_order:4},source_style:'Heading1',blocks:[]},
    {heading:'Actual title',level:2,position:{source_order:5},source_style:'Heading2',blocks:[]},
  ];
  const items=fromSections(sections,{
    title:'Actual title',subtitle:'2027. Exact subtitle',
    titleEvidence:[{kind:'heading',style:'Title',text:'Actual title',source_order:1}],
    subtitleEvidence:[{kind:'paragraph',style:'Normal',text:'Subtitle: 2027. Exact subtitle',source_order:2}],
  });
  assert.equal(items[0].kind,'title');
  assert.equal(items[0].original?.position?.source_order,1);
  assert.equal(items[1].kind,'subtitle');
  assert.equal(items[1].text,'2027. Exact subtitle');
  assert.equal(items[1].original?.text,'Subtitle: 2027. Exact subtitle');
  assert.equal(items[2].kind,'paragraph');
  assert.deepEqual(outline(items).filter(x=>x.item.kind==='heading').map(x=>[x.item.text,x.number]),[['1. Initial body','1'],['Actual title','1.1']]);
});
test('ordinary styled heading and old ambiguous body title do not become metadata by exact text alone',()=>{
  const sections=[
    {heading:'Start',level:1,source_style:'Heading1',position:{source_order:1},blocks:[]},
    {heading:'Title words',level:2,source_style:'Heading2',position:{source_order:2},blocks:[]},
  ];
  const items=fromSections(sections,{title:'Title words',titleEvidence:[{kind:'heading',style:'Title',source_order:2,text:'Title words'}]});
  assert.equal(items[1].kind,'heading');
  const legacy=fromSections([{heading:'Same title',level:1,blocks:[]},{heading:'Same title',level:1,blocks:[]}],{title:'Same title'});
  assert.ok(legacy.every(x=>x.kind==='heading'));
  assert.equal(fromSections([{heading:'Body',level:1,blocks:[]},{heading:'Same title',level:2,blocks:[]}],{title:'Same title'})[1].kind,'heading');
});
