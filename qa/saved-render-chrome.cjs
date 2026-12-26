/* Targeted actual Chrome render/reopen on the already-created synthetic QA project. */
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.DOCENGINE_QA_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.DOCENGINE_TEST_URL;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
const proof=JSON.parse(fs.readFileSync('logs/laptop-qa/chrome-proof.json','utf8'));
(async()=>{
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:1600,height:1080}});
await context.addInitScript(()=>localStorage.setItem('theme','light-green'));
const page=await context.newPage();page.setDefaultTimeout(180000);
const b=name=>page.getByRole('button',{name,exact:true});
const snap=async name=>page.screenshot({path:'logs/laptop-qa/'+name+'.png',animations:'disabled'});
await page.route('**/*',route=>{
 const url=route.request().url();
 if(!url.startsWith(base+'/'))return route.abort();
 if(url.includes('/review-stage/')&&url.includes('/artifacts/'))return route.abort();
 return route.continue();
});
try {
 await page.goto(base+'/login',{waitUntil:'domcontentloaded'});
 await b('Email & Password').click();
 await page.getByPlaceholder('Email or username').fill(process.env.DOCENGINE_TEST_ADMIN_USERNAME);
 await page.getByPlaceholder('Password',{exact:true}).fill(process.env.DOCENGINE_TEST_ADMIN_PASSWORD);
 await page.locator('form button[type=submit]').click();
 await page.waitForURL(base+'/');
 await page.goto(base+'/pipeline-studio/'+proof.job,{waitUntil:'domcontentloaded'});
 if(!await b('Saved Workspace').isVisible())await b('2 Workspace & Render').click();
 await b('Saved Workspace').click();
 const vars=page.locator('.file-tree button').filter({hasText:/-vars\.adoc$/}).first();
 await vars.click();
 const editor=page.getByLabel('Workspace file editor');
 assert((await editor.inputValue()).includes(':'+proof.key+': '+proof.value));
 await page.locator('.file-tree').scrollIntoViewIfNeeded();
 await snap('30-app-restart-readback');
 console.log('FINAL_RESTART_STORED_VARIABLE_PASS');
 const render=page.locator('.studio-output').first();
 for(const format of ['HTML','PDF']){
   await render.getByRole('button',{name:format,exact:true}).click();
   const run=b('Run DAPS '+format);
   await run.scrollIntoViewIfNeeded();await snap('31-'+format.toLowerCase()+'-run');
   const [response]=await Promise.all([
     page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/render-'+format.toLowerCase()),{timeout:360000}),
     run.click()
   ]);
   assert(response.ok(),format+' HTTP '+response.status());
   console.log('ACTUAL_SAVED_RENDER_'+format+'_PASS');
   const viewer=render.getByRole('region',{name:'Rendered document'});
   await viewer.scrollIntoViewIfNeeded();
   if(format==='HTML'){
      const frame=page.frameLocator('iframe[title="Pipeline Render Preview"]').last();
      await frame.locator('body').waitFor({state:'visible',timeout:360000});
   }else{
      await viewer.getByRole('img',{name:/PDF page 1 of/}).first().waitFor({timeout:360000});
      await page.waitForTimeout(2500);
   }
   await snap('32-'+format.toLowerCase()+'-preview');
   await viewer.getByRole('button',{name:'Expand',exact:true}).click();
   await page.waitForTimeout(1500); await snap('33-'+format.toLowerCase()+'-expanded');
   await page.keyboard.press('Escape');
 }
 await b('Sign out').click();
 await page.waitForURL(base+'/login');
 assert.equal((await page.request.get(base+'/api/jobs')).status(),401);
 console.log('FINAL_APP_TARGETED_RENDER_REOPEN_LOGOUT_PASS');
}catch(e){await snap('final-render-failure').catch(()=>{});throw e}
finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
