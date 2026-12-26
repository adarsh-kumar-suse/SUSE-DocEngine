/* Real installed Google Chrome; use only against a fresh disposable local lab. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.DOCENGINE_QA_PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.DOCENGINE_TEST_URL;
assert(base && /^http:\/\/127\.0\.0\.1:\d+$/.test(base), 'Specify an isolated loopback test URL');
const out = path.resolve(process.env.DOCENGINE_TEST_OUTPUT || 'logs/laptop-qa');
fs.mkdirSync(out, { recursive: true });
const proofPath = path.join(out, 'chrome-proof.json');
const fixture = path.resolve(process.env.DOCENGINE_TEST_DOCX || path.join(out, 'Fresh_Synthetic_QA.docx'));
const readback = process.env.DOCENGINE_TEST_READBACK === '1';
const resume = process.env.DOCENGINE_TEST_RESUME === '1';
const resumeProject = process.env.DOCENGINE_TEST_RESUME_PROJECT === '1';
const marker = 'DOCENGINE-CONTAINER-PORTABLE-MARKER';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { if (!localStorage.getItem('theme')) localStorage.setItem('theme','light-green'); });
  const page = await context.newPage();
  page.setDefaultTimeout(150000);
  const button = name => page.getByRole('button', { name, exact: true });
  const snap = async file => { await page.screenshot({ path: path.join(out, file + '.png'), animations: 'disabled' }); };
  let allowPreview = true;
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(base + '/')) return route.abort();
    if (!allowPreview && (url.includes('/api/rendered-html/') || url.includes('/api/rendered-file?') || (url.includes('/review-stage/') && url.includes('/artifacts/')))) return route.abort();
    return route.continue();
  });
  const api = async endpoint => {
    const response = await page.request.get(base + endpoint);
    assert(response.ok(), endpoint + ' HTTP ' + response.status());
    return response.json();
  };
  const postAction = async (suffix, action, timeout = 180000) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === 'POST', { timeout }),
      action()
    ]);
    assert(response.ok(), suffix + ' HTTP ' + response.status());
    return response;
  };
  async function login() {
    await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
    await button('Email & Password').click();
    if (!readback && !resume) await snap('01-login');
    await page.getByPlaceholder('Email or username').fill(process.env.DOCENGINE_TEST_ADMIN_USERNAME);
    await page.getByPlaceholder('Password', { exact: true }).fill(process.env.DOCENGINE_TEST_ADMIN_PASSWORD);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(base + '/');
    await page.getByRole('heading', { name: 'Documentation Projects' }).waitFor();
    assert((await api('/api/auth/me')).user);
  }
  let proof = fs.existsSync(proofPath) ? JSON.parse(fs.readFileSync(proofPath, 'utf8')) : {};
  const persist = () => fs.writeFileSync(proofPath, JSON.stringify(proof, null, 2));
  async function workspace(job) {
    allowPreview = false;
    await page.goto(base + '/pipeline-studio/' + job, { waitUntil: 'domcontentloaded' });
    if (!(await button('Saved Workspace').isVisible())) await button('2 Workspace & Render').click();
    await button('Saved Workspace').click();
    const vars = page.locator('.file-tree button').filter({ hasText: /-vars\.adoc$/ }).first();
    await vars.waitFor();
    const varsPath = (await vars.innerText()).trim();
    await vars.click();
    await page.getByLabel('Workspace file editor').waitFor();
    return varsPath;
  }
  async function signout() {
    await button('Sign out').click();
    await page.waitForURL(base + '/login');
    assert.equal((await page.request.get(base + '/api/jobs')).status(), 401);
  }
  try {
    console.log('Using installed Chrome', browser.version());
    await login();
    if (readback) {
      assert(proof.job && proof.varsPath && proof.key && proof.value);
      const jobs = await api('/api/jobs');
      assert(jobs.some(j => j.id === proof.job));
      const varsPath = await workspace(proof.job);
      assert.equal(varsPath, proof.varsPath);
      assert((await page.getByLabel('Workspace file editor').inputValue()).includes(':' + proof.key + ': ' + proof.value));
      await snap('19-restart-readback');
      await signout();
      console.log('CHROME_RESTART_READBACK_PASS');
      return;
    }
    if (!resume && !resumeProject) {
      assert.deepEqual(await api('/api/jobs'), [], 'Only fresh isolated test instance permitted');
      await snap('02-empty-dashboard');
      console.log('CHROME_FRESH_LOGIN_EMPTY_PASS');
      await page.getByRole('link', { name: 'Start a Project', exact: true }).first().click();
      await page.getByLabel('Project name').fill('Local Portable QA WSO2');
      await page.locator('#partner').selectOption('wso2');
      await page.locator('#distinctive').fill('local-portable-v6');
      await snap('03-start-project');
      await button('Validate').click();
      await button('Save Structure').waitFor();
      await snap('04-validated-structure');
      const result = await postAction('/structure/save', () => button('Save Structure').click(), 60000);
      assert.equal(result.status(), 201);
      await page.waitForURL(/\/pipeline-studio\/job-/);
      const job = page.url().split('/').pop();
      const j = await api('/api/jobs/' + job);
      assert.equal(j.editionNo, 1);
      assert.equal(j.pipelineWorkspace.partnerName, 'wso2');
      proof = { job, project: j.projectId, logical: j.logicalPipelineId };
      persist();
      console.log('CHROME_PROJECT_V1_PASS', job);
    }
    if (!resume) {
      assert(proof.job);
      if (resumeProject) await page.goto(base + '/pipeline-studio/' + proof.job);
      await page.locator('.studio-project-context').waitFor();
      await button('Upload and Preview DOCX').waitFor();
      await snap('05-upload-ready');
      assert(fs.existsSync(fixture), 'Generate the synthetic DOCX first');
      await postAction('/upload-for-review', async () => {
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button('Upload and Preview DOCX').click()]);
        await chooser.setFiles(fixture);
      });
      await page.getByLabel('Block text', { exact: true }).last().waitFor();
      await snap('06-docx-review');
      await page.locator('.inspector-tabs button').last().click();
      await page.locator('[data-group="title"] .candidate-confirm').click();
      await page.locator('[data-group="subtitle"] .candidate-confirm').click();
      await snap('07-metadata-review');
      await button('Freeze & Next').click();
      await button('Generate Draft').click();
      const generated = page.getByLabel('Generated draft source');
      await generated.waitFor();
      assert((await generated.textContent()).includes(marker));
      await snap('08-frozen-draft');
      console.log('CHROME_DOCX_REVIEW_DRAFT_PASS');
      for (const fmt of ['HTML', 'PDF']) {
        await page.getByRole('group', { name: 'Draft preview format' }).getByRole('button', { name: fmt, exact: true }).click();
        await postAction('/render', () => button('Render Draft ' + fmt).click(), 360000);
        await page.waitForTimeout(1800);
        await snap(fmt === 'HTML' ? '09-daps-html' : '10-daps-pdf');
        console.log('CHROME_RENDER_' + fmt + '_PASS');
      }
      await button('Save Reviewed Draft').click();
      await page.locator('dialog[open] input').check();
      await snap('11-save-confirmation');
      await button('Confirm & Save').click();
      await page.getByText('Saved to workspace', { exact: true }).waitFor();
      await snap('12-saved-workspace');
      proof.saved = true;
      persist();
      console.log('CHROME_RENDER_SAVE_PASS');
    } else {
      assert(proof.job && proof.project && proof.saved, 'Resume only after verified draft Save');
    }
    // Actual catalog read + Sync is a read-only upstream check, local atomic catalog update only.
    if (!proof.catalogSynced) {
    await page.goto(base + '/variable-catalog', { waitUntil: 'domcontentloaded' });
    await button('Auto-Sync').waitFor();
    await page.getByRole('navigation', { name: 'Catalog sources' }).waitFor();
    await snap('13-variable-catalog');
    const sync = await postAction('/trd-catalog/sync', () => button('Auto-Sync').click(), 140000);
    const syncResult = await sync.json();
    await button('Auto-Sync').waitFor();
    console.log('CHROME_ACTUAL_CATALOG_SYNC_PASS', syncResult.status);
    await snap('14-catalog-auto-sync');
    proof.catalogSynced=true; persist();
    }
    const catalog = await api('/api/trd-catalog');
    const current = catalog.files.filter(f => !f.archived);
    if (!proof.key) {
      for (const theme of ['dark', 'light']) {
        await page.evaluate(t => localStorage.setItem('theme', t), theme === 'light' ? 'light-green' : 'dark');
        const varsPath = await workspace(proof.job);
        console.log('CHROME_WORKSPACE_OPEN',theme);
        const old = await page.getByLabel('Workspace file editor').inputValue();
        if(theme==='light'){ await page.locator('.file-tree').scrollIntoViewIfNeeded(); await snap('27-saved-workspace-editor-light'); }
        if (theme === 'light') assert((await page.locator('html').getAttribute('class')).includes('light-green'));
        const existing = new Set([...old.matchAll(/^:([a-zA-Z0-9_.-]+):/gm)].map(m => m[1]));
        await button('Select variables').click();
        const dialog = page.getByRole('dialog', { name: 'Select catalog variables' });
        await dialog.waitFor();
        await dialog.getByText('Catalog '+catalog.commit.slice(0,12),{exact:false}).first().waitFor();
        console.log('CHROME_PICKER_CATALOG_READY',theme);
        const select = async source => {
          await page.getByLabel('Catalog partner').selectOption(source.provider);
          const radio = page.getByRole('radio', { name: source.type, exact: true });
          assert(await radio.isEnabled()); await radio.check();
          const docs = page.getByLabel('Source document', { exact: true });
          if (await docs.count()) await docs.selectOption(source.path);
          assert((await page.locator('.picker-source-path').innerText()).includes(source.path));
        };
        const both = [...new Set(current.map(x => x.provider))].find(p =>
          ['GS','RC'].every(type => current.some(x => x.provider === p && x.type === type)));
        await select(current.find(x => x.provider === both && x.type === 'GS'));
        await dialog.getByText('Browse only:', { exact: false }).waitFor();
        assert(await button('Preview variables').isDisabled());
        const source = current.find(x => x.provider === 'amd' && x.type === 'RC');
        await select(source);
        assert.equal(await dialog.locator('.picker-row-badge').filter({ hasText: 'Document only' }).count(), 0);
        const row = source.rows.find(r => r.category === 'Reusable' && !existing.has(r.key) && !r.refs.length && !r.duplicates.length && !r.conflict && r.value.trim());
        assert(row, 'No safe new variable');
        await page.getByLabel('Filter variables').fill(row.key);
        const opt = page.locator('.import-option').filter({ has: page.getByText(row.key, { exact: true }) }).first();
        await opt.waitFor();
        await opt.locator('summary').click();
        const link = opt.getByRole('link');
        assert((await link.getAttribute('href')).startsWith('https://github.com/SUSE/technical-reference-documentation/blob/' + catalog.commit + '/'));
        await snap('15-picker-' + theme);
        await button('Select All').click(); assert(await opt.getByRole('checkbox').isChecked());
        await button('Deselect All').click(); assert(!(await opt.getByRole('checkbox').isChecked()));
        await opt.getByRole('checkbox').check();
        await button('Preview variables').click();
        await page.getByRole('heading', { name: 'Review variable changes' }).waitFor();
        assert(await button('Save variables').isDisabled());
        await snap('16-import-preview-' + theme);
        if (theme === 'dark') { await button('Close variable picker').click(); continue; }
        await page.getByLabel(/I reviewed all/).check();
        const saved = await postAction('/api/pipeline/variables/save', () => button('Save variables').click());
        await page.getByText('Variables saved.', { exact: true }).waitFor();
        const now = (await saved.json()).content;
        assert(now.includes(':' + row.key + ': ' + row.value));
        for (const line of old.split('\n')) if (line.startsWith(':')) assert(now.includes(line));
        Object.assign(proof, { varsPath, source: source.path, key: row.key, value: row.value, commit: catalog.commit });
        persist();
        await button('Validate').click();
        await page.getByRole('heading', { name: 'Variable validation' }).waitFor();
        await snap('17-variable-validation');
        await button('Close validation').click();
        await workspace(proof.job);
        assert((await page.getByLabel('Workspace file editor').inputValue()).includes(':' + row.key + ': ' + row.value));
        await snap('18-variable-reopen');
        console.log('CHROME_PICKER_DARK_LIGHT_IMPORT_VALIDATE_REOPEN_PASS', row.key);
      }
    }
    await page.goto(base + '/projects/' + proof.project, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Local Portable QA WSO2' }).waitFor();
    await snap('20-project-detail');
    if (!proof.v2) {
      await button('+ New Version').first().click();
      await page.getByRole('radio', { name: 'Copy previous version (content, variables and assets)' }).check();
      await page.getByPlaceholder('What are you changing?').fill('Synthetic copied version');
      await snap('21-copy-new-version');
      const rr = await postAction('/new-version', () => button('Create Version').click(), 120000);
      const { job } = await rr.json();
      assert.equal(job.editionNo, 2);
      assert.equal(job.logicalPipelineId, proof.logical);
      proof.v2 = job.id; persist();
      console.log('CHROME_V2_COPY_PASS');
    }
    if (!proof.v3) {
      await page.goto(base + '/projects/' + proof.project, { waitUntil: 'domcontentloaded' });
      const versionRow = page.getByRole('row').filter({ hasText: /V2/ }).first();
      await versionRow.waitFor();
      await versionRow.getByRole('button', { name: '+ New Version' }).click();
      await page.getByRole('radio', { name: 'Start fresh with the same project and partner' }).check();
      await page.getByPlaceholder('What are you changing?').fill('Synthetic fresh version');
      await snap('22-start-fresh-version');
      const rr = await postAction('/new-version', () => button('Create Version').click(), 120000);
      const { job } = await rr.json();
      assert.equal(job.editionNo, 3);
      assert.equal(job.logicalPipelineId, proof.logical);
      proof.v3 = job.id; persist();
      console.log('CHROME_V3_FRESH_PASS');
    }
    await page.goto(base + '/projects/' + proof.project, { waitUntil: 'domcontentloaded' });
    await page.getByRole('row').filter({ hasText: /V3/ }).first().waitFor();
    const jobs = (await api('/api/jobs')).filter(j => j.logicalPipelineId === proof.logical);
    assert.equal(jobs.length, 3);
    await snap('23-versions-final');
    await signout();
    console.log('CHROME_E2E_PASS');
  } catch (error) {
    await snap('browser-failure').catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
