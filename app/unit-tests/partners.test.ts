import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizePartnerName,partnerNameError,eligiblePartners} from '../src/lib/partnerNames';
test('partner slugs normalize without sanitizing traversal into valid names',()=>{
 assert.equal(normalizePartnerName('  Blue   SKY '),'blue-sky');
 for(const name of ['../foo','a/b','a_b','custom','con','common','-foo','a'.repeat(64)]) assert.ok(partnerNameError(name));
});
test('both types include shared and exclude coming soon',()=>{
 const list = (['gs','rc',null,null] as const).map((doctype,i)=>({doctype,comingSoon:i===3}));
 for(const type of ['gs','rc'] as const) assert.deepEqual(eligiblePartners(list,type).map(p=>p.doctype),[type,null]);
});
