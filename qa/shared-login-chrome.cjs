/* Fresh-only actual Chrome shared human login check. Never log credentials. */
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.DOCENGINE_QA_PLAYWRIGHT_MODULE||'playwright');
const file=process.env.DOCENGINE_QA_ENV_FILE;
assert(file && /^\.env\.(demo|custom)\.qa$/.test(file));
const config=Object.fromEntries(fs.readFileSync(file,'utf8').split(/\r?\n/).filter(s=>/^[A-Z0-9_]+=/.test(s)).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)]}));
const user=config.LAB_ADMIN_USERNAME;
const password=config.LAB_ADMIN_PASSWORD;
const demo=config.LAB_DEMO_MODE==='true';
const base='http://127.0.0.1:'+config.APP_PORT;
const out='logs/'+(demo?'demo':'custom')+'-login-qa';
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const ctx=await browser.newContext({viewport:{width:1500,height:1000}});
  await ctx.addInitScript(()=>localStorage.setItem('theme','light-green'));
  if(process.env.DOCENGINE_QA_PGADMIN_ONLY==='1'){
    const pg=await ctx.newPage();pg.setDefaultTimeout(120000);
    let ready=false;for(let attempt=0;attempt<30&&!ready;attempt++){try{const response=await pg.goto('http://127.0.0.1:'+config.PGADMIN_PORT+'/',{waitUntil:'domcontentloaded',timeout:5000});ready=Boolean(response&&response.ok())}catch{};if(!ready)await new Promise(resolve=>setTimeout(resolve,3000));}
    assert(ready,'pgAdmin login page did not become ready'); await pg.locator('input[name=email]').fill(config.PGADMIN_DEFAULT_EMAIL);
    await pg.locator('input[name=password]').fill(password); await pg.locator('button[type=submit],input[type=submit]').first().click();
    await pg.getByText('Servers',{exact:true}).first().waitFor(); await pg.screenshot({path:out+'/03-pgadmin-login.png'}); console.log('PGADMIN_EMAIL_SHARED_PASSWORD_PASS');return;
  }
  const page=await ctx.newPage();page.setDefaultTimeout(120000);
  const b=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base+'/login',{waitUntil:'domcontentloaded'});
  await b('Email & Password').click();
  const hint=await page.request.get(base+'/api/auth/local-hint');
  assert(hint.ok());assert.deepEqual(await hint.json(),{demoLogin:demo});
  if(demo)await page.getByText('Local demo login: admin / admin123 (localhost only).',{exact:true}).waitFor();
  else{
    await page.getByText('Sign in with the local username and password configured in your private .env.local.',{exact:true}).waitFor();
    const content=await page.locator('body').innerText();
    assert(!content.includes(password)&&!content.includes('admin123'));
  }
  await page.screenshot({path:out+'/01-local-login-hint.png'});
  await page.getByPlaceholder('Email or username').fill(user);
  await page.getByPlaceholder('Password',{exact:true}).fill(password);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL(base+'/');
  const me=(await (await page.request.get(base+'/api/auth/me')).json()).user;
  assert(me);assert(await page.getByRole('heading',{name:'Documentation Projects'}).isVisible());
  await page.screenshot({path:out+'/02-fresh-dashboard.png'});
  console.log('DOCENGINE_LOGIN_HINT_AND_AUTH_PASS',demo?'demo':'custom');
  await b('Sign out').click();await page.waitForURL(base+'/login');
  const protectedRoute=await page.request.get(base+'/api/jobs');assert.equal(protectedRoute.status(),401);
  if(demo){
    const minio=await ctx.newPage();minio.setDefaultTimeout(60000);
    await minio.goto('http://127.0.0.1:'+config.MINIO_CONSOLE_PORT+'/',{waitUntil:'domcontentloaded'});
    await minio.getByPlaceholder('Username').fill(user);
    await minio.getByPlaceholder('Password').fill(password);
    await minio.getByRole('button',{name:/log.?in|sign.?in/i}).first().click();
    await minio.getByText(config.S3_BUCKET,{exact:true}).first().waitFor();
    console.log('MINIO_CONSOLE_SHARED_LOGIN_PASS');
    const pg=await ctx.newPage();pg.setDefaultTimeout(120000);
    await pg.goto('http://127.0.0.1:'+config.PGADMIN_PORT+'/',{waitUntil:'domcontentloaded'});
    await pg.locator('input[name=email]').fill(config.PGADMIN_DEFAULT_EMAIL);
    await pg.locator('input[name=password]').fill(password);
    await pg.locator('button[type=submit],input[type=submit]').first().click();
    await pg.getByText('Servers',{exact:true}).first().waitFor();
    await pg.screenshot({path:out+'/03-pgadmin-login.png'});
    console.log('PGADMIN_EMAIL_SHARED_PASSWORD_PASS');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
