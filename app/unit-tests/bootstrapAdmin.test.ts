import assert from 'node:assert/strict';
import test from 'node:test';
import {isExplicitDemo, portableBootstrapPassword} from '../persistence/bootstrap-admin.ts';

const sample = {username:'admin', password:'admin123', demoMode:true, appUrl:'http://127.0.0.1:3120'};
test('explicit loopback demo permits only public demo pair', () => {
  assert.equal(portableBootstrapPassword(sample), 'admin123');
  assert.equal(isExplicitDemo(sample), true);
  for (const changed of [{demoMode:false}, {username:'other'}, {appUrl:'http://0.0.0.0:3120'}, {password:'different-password'}]) {
    const config = {...sample,...changed};
    assert.equal(isExplicitDemo(config), false);
    assert.throws(()=>portableBootstrapPassword(config));
  }
});
test('custom bootstrap requires configured non-placeholder secret and never displays demo hint', () => {
  const config = {...sample,username:'localadmin',password:'custom-test-credential',demoMode:false};
  assert.equal(portableBootstrapPassword(config), 'custom-test-credential');
  assert.equal(isExplicitDemo(config), false);
  assert.throws(()=>portableBootstrapPassword({...config,password:undefined}));
  assert.throws(()=>portableBootstrapPassword({...config,password:'replace-local-human-admin-password'}));
});
