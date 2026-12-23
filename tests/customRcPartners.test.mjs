import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("custom RC partner lifecycle, persistence, template and browser flow", { timeout: 180_000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "docengine-partner-test-"));
  fs.cpSync(path.join(repo, "common"), path.join(root, "common"), { recursive: true });
  if (fs.existsSync(path.join(repo, "dist"))) {
    fs.cpSync(path.join(repo, "dist"), path.join(root, "dist"), { recursive: true });
  }
  const listener = net.createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const base = "http://127.0.0.1:" + port;
  let child;
  let logs = "";
  let cookie = "";
  const start = async () => {
    child = spawn(process.execPath, ["--import", pathToFileURL(require.resolve("tsx")).href, path.join(repo, "server.ts")], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port),
        APP_URL: base, CORS_ORIGINS: base, DATA_DIR: path.join(root, "data"),
        SUPER_ADMIN_USERNAME: "admin", ADMIN_SUPERUSER: "true", SESSION_COOKIE_SECURE: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (data) => { logs += data; });
    child.stderr.on("data", (data) => { logs += data; });
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null) throw new Error("Server exited: " + logs);
      try { if ((await fetch(base + "/api/health")).ok) return; } catch {}
      await wait(500);
    }
    throw new Error("Server did not become healthy: " + logs);
  };
  const stop = async () => {
    if (child && child.exitCode === null) { child.kill(); await once(child, "exit"); }
  };
  const api = async (endpoint, method = "GET", body, authenticated = true) => {
    const response = await fetch(base + endpoint, {
      method,
      headers: { "Content-Type": "application/json", ...(authenticated && cookie ? { Cookie: cookie } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    return { status: response.status, result, response };
  };
  const login = async () => {
    const login = await api("/api/auth/login", "POST", { identifier: "admin", password: "admin123" }, false);
    assert.equal(login.status, 200);
    cookie = login.response.headers.get("set-cookie").split(";")[0];
  };
  const registry = "/api/pipeline/partner-presets";
  const structure = "/api/pipeline/structure/";
  try {
    await start();
    await t.test("authentication and malformed names", async () => {
      assert.equal((await api(registry, "POST", { label: "Test Partner" }, false)).status, 401);
      await login();
      for (const label of ["", "../outside", "Name\n:malicious: value", "<b>name</b>", "CON", "A".repeat(81)]) {
        assert.equal((await api(registry, "POST", { label })).status, 400, label);
      }
      assert.equal((await api(registry, "POST", { label: "ClearML" })).status, 409);
      assert.equal((await api(registry, "POST", { label: "Custom" })).status, 409);
    });
    const label = "Acme Labs";
    const key = "acme-labs";
    const input = { doctype: "rc", suseProducts: ["ai", "rancher"], partnerKey: key, partnerProduct: "Vision Platform", distinctiveText: "pilot" };
    await t.test("create and list; duplicate and GS restrictions", async () => {
      const created = await api(registry, "POST", { label });
      assert.equal(created.status, 201, JSON.stringify(created.result));
      assert.deepEqual(created.result.partner, { label, partnerKey: key, doctype: "rc", comingSoon: false, custom: true });
      assert.equal((await api(registry, "POST", { label: "ACME LABS" })).status, 409);
      const listed = (await api(registry)).result.partners;
      assert.ok(listed.some((p) => p.partnerKey === key && p.custom));
      assert.ok(listed.some((p) => p.partnerKey === "clearml" && !p.custom));
      assert.equal((await api(structure + "preview", "POST", { ...input, doctype: "gs" })).status, 400);
      assert.equal((await api(structure + "preview", "POST", { ...input, partnerProduct: "Bad\n:include:" })).status, 400);
    });
    let projectId;
    await t.test("preview, validate, create RC files and reject collisions", async () => {
      const preview = await api(structure + "preview", "POST", input);
      assert.equal(preview.status, 200, JSON.stringify(preview.result));
      assert.equal(preview.result.rootPath, "references/acme-labs");
      assert.equal(preview.result.documentbase, "rc_suse-ai-rancher_acme-labs-visionplatform_pilot");
      const validation = await api(structure + "validate", "POST", input);
      assert.equal(validation.status, 200);
      assert.equal(validation.result.ok, true);
      const saved = await api(structure + "save", "POST", input);
      assert.equal(saved.status, 201, JSON.stringify(saved.result));
      projectId = saved.result.job.projectId;
      const workspace = saved.result.workspace;
      const vars = fs.readFileSync(path.join(root, workspace.varsPath), "utf8");
      const main = fs.readFileSync(path.join(root, workspace.mainAdocPath), "utf8");
      const docinfo = fs.readFileSync(path.join(root, workspace.docinfoPath), "utf8");
      const dc = fs.readFileSync(path.join(root, workspace.rootPath, workspace.dcFileName), "utf8");
      assert.match(vars, /^:partner: Acme Labs$/m);
      assert.match(vars, /^:partner-product: Vision Platform$/m);
      assert.match(vars, /^:suse-product: SUSE AI, SUSE Rancher Prime$/m);
      assert.match(vars, /^:comp2-version1: TBD$/m);
      assert.doesNotMatch(vars, /https:\/\/example\.com|Validated reference configuration/);
      assert.ok(main.includes(workspace.documentbase + "-vars.adoc"));
      assert.match(docinfo, /<meta name="profile">generic<\/meta>/);
      assert.match(dc, /DRAFT=yes/);
      assert.equal(saved.result.job.projectSetup.profileId, "generic");
      assert.equal((await api(structure + "validate", "POST", input)).result.ok, false);
      assert.equal((await api(structure + "save", "POST", input)).status, 400);
    });
    await t.test("read-only project member cannot save a structure", async () => {
      const adminCookie = cookie;
      const signup = await api("/api/auth/signup", "POST", { username: "viewer", email: "viewer@example.test", password: "test-viewer-password" }, false);
      assert.ok(signup.status === 200 || signup.status === 201);
      const viewerId = signup.result.user.id;
      cookie = signup.response.headers.get("set-cookie").split(";")[0];
      const db = new DatabaseSync(path.join(root, "data", "app.db"));
      try {
        const now = new Date().toISOString();
        db.prepare("INSERT INTO project_members (id, project_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run("test-viewer", projectId, viewerId, "viewer", "active", now, now);
      } finally { db.close(); }
      assert.equal((await api(structure + "save", "POST", { ...input, projectId, distinctiveText: "viewer" })).status, 403);
      cookie = adminCookie;
    });
    await t.test("custom partner survives restart and supports another RC", async () => {
      await stop(); await start(); await login();
      assert.ok((await api(registry)).result.partners.some((p) => p.partnerKey === key));
      const second = { ...input, partnerProduct: "", distinctiveText: "second" };
      const saved = await api(structure + "save", "POST", second);
      assert.equal(saved.status, 201, JSON.stringify(saved.result));
      const vars = fs.readFileSync(path.join(root, saved.result.workspace.varsPath), "utf8");
      assert.match(vars, /^:partner-product: Acme Labs$/m);
      const existing = await api(structure + "preview", "POST", { ...input, partnerKey: "wso2" });
      assert.equal(existing.status, 200);
    });
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
      await t.test("real browser: add partner, validate and save into Pipeline Studio", async () => {
        const { chromium } = await import(process.env.PLAYWRIGHT_CORE_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_CORE_MODULE).href : "playwright-core");
        const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true });
        try {
          const page = await browser.newPage();
          await page.goto(base + "/login");
          await page.getByRole("button", { name: "Email & Password" }).click();
          await page.getByPlaceholder("Email or username").fill("admin");
          await page.getByPlaceholder("Password").fill("admin123");
          await page.locator("form button[type=submit]").click();
          await page.waitForURL(base + "/");
          await page.goto(base + "/new");
          await page.getByRole("button", { name: "+ Add partner" }).click();
          await page.getByLabel("Partner name", { exact: true }).fill("UI Test Labs");
          await page.getByRole("button", { name: "Create partner", exact: true }).click();
          await page.waitForFunction(() => document.querySelector("#primary-partner")?.value === "ui-test-labs");
          await page.getByPlaceholder("openchoreo", { exact: true }).fill("Lab Product");
          await page.getByRole("button", { name: /^Validate$/ }).click();
          await page.getByText("Validation passed. Structure can be saved.").waitFor();
          await page.getByRole("button", { name: /Save Structure/ }).click();
          await page.waitForURL(/\/pipeline-studio\/job-/);
          await page.goto(base + "/new");
          await page.locator("#primary-partner option[value=ui-test-labs]").waitFor({ state: "attached" });
        } finally { await browser.close(); }
      });
    }
  } finally {
    await stop();
    // The generated sandbox lives under the OS temporary directory, never the user's real data directory.
    const expected = path.resolve(os.tmpdir());
    const resolvedRoot = path.resolve(root);
    if (path.dirname(resolvedRoot) === expected && path.basename(resolvedRoot).startsWith("docengine-partner-test-")) {
      fs.rmSync(resolvedRoot, { recursive: true, force: true });
    }
  }
});\n