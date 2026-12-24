// Called in-process by the private review harness. No credentials on the CLI.
const { chromium } = require("playwright");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const assert = require("node:assert/strict");
const xDevice = require("./x-device.cjs");
const dir = resolve(__dirname, "../../dist/x-history-1.5.0");
const extensionId = "jijknbffmnjebeklhmmfldhgkefgcdoo";
const post = {id:"600", title:"Synthetic reviewer fixture", author:"fixture",
  url:"https://x.com/fixture/status/600",media:[]};

async function run(email, getCode) {
  assert(typeof email === "string" && /^xh-review-[a-f0-9]{16}@review\.invalid$/.test(email));
  assert.equal(typeof getCode, "function");
  assert.equal(JSON.parse(readFileSync(dir+"/manifest.json","utf8")).version,"1.5.0");
  assert(readFileSync(dir+"/src/cloud.js","utf8").includes('const API = "https://api.x-history.robinren.me";'));
  const contexts = [];
  const pages = [];
  let nextRequest = 0;
  let stage = "startup";
  async function profile(label) {
    stage = label+" launch";
    const ctx = await chromium.launchPersistentContext("", {
      channel:"chromium", executablePath:process.env.CHROME_PATH, headless:true,
      args:["--disable-extensions-except="+dir, "--load-extension="+dir],
    });
    contexts.push(ctx);
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:15000});
    assert.equal(new URL(sw.url()).host,extensionId);
    const device = await xDevice(ctx,sw);
    const page = await ctx.newPage();
    pages.push(page);
    await page.goto("chrome-extension://"+extensionId+"/src/pro.html");
    const click = action => page.locator('[data-action="'+action+'"]').click();
    stage = label+" request";
    await page.locator("[name=email]").fill(email);
    if (nextRequest > Date.now()) await sleep(nextRequest-Date.now());
    await click("request");
    await page.locator("[name=code]").waitFor();
    nextRequest = Date.now()+61000;
    stage = label+" retrieve code";
    const code = await getCode();
    assert(typeof code==="string" && /^\d{6}$/.test(code));
    stage = label+" verify";
    await page.locator("[name=code]").fill(code);
    await click("verify");
    assert.equal(await page.locator("#app h1 .tag").textContent(),"Pro");
    stage = label+" check initial state";
    const inspect = () => page.evaluate(async () => {
      const r = await chrome.runtime.sendMessage({type:"xh:pro",action:"state"});
      if (!r.ok) throw Error();
      return r.value;
    });
    const s = await inspect();
    assert(s.user?.email===email && s.user.id && s.pro && s.mode==="off");
    assert(s.scope===device.scope && s.activeScope===device.scope && s.localCount===0);
    await page.locator('[data-action=enable]').waitFor();
    async function enable(mode) {
      await page.locator('[name=mode][value="'+mode+'"]').check();
      await click("enable");
      await page.locator('[data-action=sync]').waitFor({timeout:45000});
      assert.equal((await inspect()).mode,mode);
    }
    async function exported() {
      const [file] = await Promise.all([page.waitForEvent("download"),click("export")]);
      const rows = JSON.parse(readFileSync(await file.path(),"utf8")).history;
      await file.delete();
      return rows;
    }
    return {device,page,click,enable,exported,inspect,id:s.user.id};
  }
  function fixtureOnly(rows) {
    assert(rows.length===1 && rows[0].id===post.id && rows[0].title===post.title);
  }
  try {
    const a = await profile("A");
    const b = await profile("B");
    assert(a.id===b.id);
    stage = "verify empty cloud";
    assert.equal((await a.exported()).length,0);
    stage = "upload";
    await a.device.write("upsert",post,{source:"view"});
    await a.enable("all");
    stage = "restore and export";
    await b.enable("future");
    fixtureOnly(await b.device.rows());
    fixtureOnly(await b.exported());
    stage = "erase synthetic library";
    const s = await b.inspect();
    assert(s.user?.email===email && s.user.id===a.id && s.scope===b.device.scope);
    b.page.once("dialog", dialog => dialog.type()==="confirm" ? dialog.accept() : dialog.dismiss());
    await b.click("erase");
    await b.page.locator('[data-action=enable]').waitFor();
    assert.equal((await b.exported()).length,0);
    await a.click("sync");
    await a.page.locator('[data-action=enable]').waitFor();
    for (const d of [a,b]) {
      assert.equal((await d.inspect()).mode,"off");
      fixtureOnly(await d.device.rows());
      stage = "logout";
      await d.click("logout");
      await d.page.locator("[name=email]").waitFor();
      assert.equal((await d.inspect()).user,null);
    }
  } catch {
    // Playwright errors can include form values. Only expose a fixed phase name.
    throw Error("Reviewer smoke failed during "+stage);
  } finally {
    await Promise.allSettled(pages.map(async page => {
      const logout = page.locator('[data-action=logout]');
      if (await logout.isVisible()) {
        await logout.click({timeout:5000});
        await page.locator("[name=email]").waitFor({timeout:10000});
      }
    }));
    await Promise.allSettled(contexts.map(ctx=>ctx.close()));
  }
}

module.exports = run;
module.exports.run = run;
