import assert from "node:assert/strict";
import test from "node:test";
import {validatePortableNetwork,lanAccountPassword} from "../persistence/network-config";
import {isExplicitDemo,portableBootstrapPassword} from "../persistence/bootstrap-admin";

const local={APP_URL:"http://127.0.0.1:3110",APP_HOST:"127.0.0.1",APP_PORT:"3110"};
const lan={APP_BIND_HOST:"0.0.0.0",LAB_ALLOW_LAN:"true",LAB_DEMO_MODE:"false",
  APP_HOST:"192.168.10.20",APP_PORT:"3110",APP_URL:"http://192.168.10.20:3110",CORS_ORIGINS:"http://192.168.10.20:3110",
  SUPER_ADMIN_USERNAME:"privateadmin",SUPER_ADMIN_PASSWORD:"syntheticHumanTest0000012345",
  DATABASE_URL:"postgresql://docengine_app:syntheticDbTest000001234567@postgres:5432/docengine",
  S3_SECRET_KEY:"syntheticS3Test000001234567",DAPS_RENDER_TOKEN:"syntheticDapsTest000001234567890123"};
test("loopback default stays backward compatible, including explicit demo URL",()=>{
  assert.equal(validatePortableNetwork(local).lan,false);
  assert.equal(validatePortableNetwork({APP_URL:local.APP_URL}).lan,false);
  assert.equal(validatePortableNetwork({...local,APP_BIND_HOST:"127.0.0.1",LAB_ALLOW_LAN:"false",LAB_DEMO_MODE:"true"}).lan,false);
  const demo={username:"admin",password:"admin123",demoMode:true,appUrl:local.APP_URL};
  assert.equal(isExplicitDemo(demo),true);
  assert.equal(isExplicitDemo({...demo,bindHost:"0.0.0.0",allowLan:true}),false);
  assert.throws(()=>portableBootstrapPassword({...demo,bindHost:"0.0.0.0",allowLan:true}));
});
test("LAN positive exact RFC1918 authority and explicit flags",()=>{
  for(const host of ["10.2.3.4","172.16.0.1","172.31.255.254","192.168.1.50"]){
    const origin="http://"+host+":3110";
    assert.equal(validatePortableNetwork({...lan,APP_HOST:host,APP_URL:origin,CORS_ORIGINS:origin}).lan,true);
  }
});
test("LAN invalid bind, opt-in, demo, public/noncanonical IP and mismatched CORS fail closed",()=>{
  for(const patch of [
    {LAB_ALLOW_LAN:"false"},{LAB_ALLOW_LAN:"yes"},{LAB_DEMO_MODE:"true"},
    {APP_BIND_HOST:"127.0.0.1"},{APP_BIND_HOST:"192.168.1.1"},
    {APP_URL:lan.APP_URL+"/unexpected"},{CORS_ORIGINS:lan.APP_URL+",http://other.test"},
    {CORS_ORIGINS:undefined},{APP_PORT:"3111"},{APP_HOST:"127.0.0.1"},
  ])assert.throws(()=>validatePortableNetwork({...lan,...patch}));
  for(const host of ["0.0.0.0","127.0.0.1","8.8.8.8","169.254.1.1","100.64.1.1",
    "172.15.1.1","172.32.1.1","192.168.1.256","192.168.001.1","private.example","localhost"]){
    const origin="http://"+host+":3110";
    assert.throws(()=>validatePortableNetwork({...lan,APP_HOST:host,APP_URL:origin,CORS_ORIGINS:origin}));
  }
  assert.throws(()=>validatePortableNetwork({...local,LAB_ALLOW_LAN:"true"}));
});
test("LAN rejects weak, placeholder, missing and reused service secrets",()=>{
  for(const patch of [
    {SUPER_ADMIN_PASSWORD:"admin123"},{SUPER_ADMIN_PASSWORD:"shortpass123"},
    {SUPER_ADMIN_PASSWORD:"replace-local-human-admin-password"},{S3_SECRET_KEY:lan.SUPER_ADMIN_PASSWORD},
    {DAPS_RENDER_TOKEN:"short"},{S3_SECRET_KEY:undefined},{DATABASE_URL:"malformed"},
    {DATABASE_URL:"postgresql://docengine_app:"+lan.S3_SECRET_KEY+"@postgres:5432/docengine"},
  ])assert.throws(()=>validatePortableNetwork({...lan,...patch}));
  assert.equal(lanAccountPassword("admin123"),false);
  assert.equal(lanAccountPassword("short-password"),false);
  assert.equal(lanAccountPassword("syntheticUserLong2026"),true);
});
