const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.DOCENGINE_QA_PLAYWRIGHT_MODULE||'playwright');
const vars=Object.fromEntries(fs.readFileSync(process.env.DOCENGINE_QA_ENV_FILE||'.env.local','utf8').split(/\r?\n/).filter(s=>/^[A-Z0-9_]+=/.test(s)).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)]}));
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const ctx=await browser.newContext({viewport:{width:1440,height:960}});
 const minio=await ctx.newPage(); minio.setDefaultTimeout(45000);
 await minio.goto('http://127.0.0.1:'+vars.MINIO_CONSOLE_PORT+'/');
 const username=minio.locator('input').filter({hasNotText:'password'}).first();
 await username.waitFor(); console.log('minio form',await minio.locator('input').evaluateAll(l=>l.map(e=>({name:e.name,placeholder:e.placeholder,type:e.type}))));
 await username.fill((vars.LAB_ADMIN_USERNAME||vars.MINIO_ROOT_USER));await minio.locator('input[type=password]').fill((vars.LAB_ADMIN_PASSWORD||vars.MINIO_ROOT_PASSWORD));
 const button=minio.getByRole('button',{name:/log.?in|sign.?in/i}).first();await button.click();
 await minio.getByText(vars.S3_BUCKET,{exact:true}).first().waitFor();
 await minio.screenshot({path:'logs/laptop-qa/24-minio-bucket.png'});
 if (!(await minio.getByRole('button',{name:'Acknowledge'}).isVisible())) await minio.getByText(vars.S3_BUCKET,{exact:true}).first().click();
 await minio.waitForTimeout(2000);
 console.log('minio login and bucket verified');
 await minio.screenshot({path:'logs/laptop-qa/25-minio-objects.png'});
 const pg=await ctx.newPage();pg.setDefaultTimeout(45000);
 await pg.goto('http://127.0.0.1:'+vars.PGADMIN_PORT+'/');
 await pg.locator('input[name=email]').fill(vars.PGADMIN_DEFAULT_EMAIL);
 await pg.locator('input[name=password]').fill((vars.LAB_ADMIN_PASSWORD||vars.PGADMIN_DEFAULT_PASSWORD));
 await pg.locator('button[type=submit],input[type=submit]').first().click();
 await pg.getByText('Servers',{exact:true}).first().waitFor();
 await pg.screenshot({path:'logs/laptop-qa/26-pgadmin.png'});
 console.log('pgAdmin authenticated');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
