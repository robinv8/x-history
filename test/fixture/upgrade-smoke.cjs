// Run from the project root after store/pack.sh. Only a temporary profile is used.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const id = "jijknbffmnjebeklhmmfldhgkefgcdoo";
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"xh-upgrade-"));
  const dir = path.join(temp,"extension");
  const version = require("../../manifest.json").version;
  const record = {id:"111",title:"Synthetic legacy record",author:"alice",
    url:"https://x.com/alice/status/111",sources:["detail"],visitedAt:Date.now()};
  const requests = [];
  async function run(expected,check) {
    const ctx = await chromium.launchPersistentContext(path.join(temp,"profile"), {
      channel:"chromium",headless:true,executablePath:process.env.CHROME_PATH,
      args:["--disable-extensions-except="+dir,"--load-extension="+dir],
    });
    try {
      await ctx.route(/^https?:/,route=>{requests.push(new URL(route.request().url()).origin);return route.abort();});
      const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:10000});
      assert.ok(sw,"Expected an active extension worker");
      assert.equal(new URL(sw.url()).hostname,id);
      assert.equal(await sw.evaluate(()=>chrome.runtime.getManifest().version),expected);
      await check(ctx,sw);
    } finally { await ctx.close(); }
  }
  try {
    fs.mkdirSync(dir);
    // The pinned 1.3.1 source includes the public Web Store key.
    const input = execFileSync("git",["archive","229037d9264de591dc4f9dc20968ca8ae63bec67","manifest.json","src","icons"],{maxBuffer:16*1024*1024});
    execFileSync("tar",["-xf","-","-C",dir],{input});
    await run("1.3.1",async(ctx,old)=>{
      await old.evaluate(row=>chrome.storage.local.set({xHistory:{status:[row]}}),record);
      fs.renameSync(dir,path.join(temp,"old"));
      execFileSync("unzip",["-q","dist/x-history-"+version+".zip","-d",dir]);
      const settings = await ctx.newPage();
      await settings.goto("chrome://extensions/");
      const toggle = settings.locator("extensions-toolbar #devMode");
      if (await toggle.getAttribute("aria-pressed") !== "true" && !(await toggle.evaluate(e=>e.checked))) await toggle.click();
      const updated = ctx.waitForEvent("serviceworker",{timeout:10000}).catch(()=>null);
      await old.evaluate(()=>chrome.runtime.reload()).catch(()=>{});
      await settings.waitForFunction(([id, version])=>document.querySelector("extensions-manager").shadowRoot
        .querySelector("extensions-item-list").shadowRoot.getElementById(id)?.data?.version === version,[id,version],{timeout:5000});
      const state = await settings.locator("extensions-item#"+id).evaluate(e=>e.data.state);
      assert.equal(state,"ENABLED");
      await settings.goto("chrome-extension://"+id+"/src/pro.html");
      const sw = await updated;
      assert.ok(sw,"Expected an active extension worker");
      assert.equal(new URL(sw.url()).hostname,id);
      assert.equal(await sw.evaluate(()=>chrome.runtime.getManifest().version),version);
      assert.equal(await sw.evaluate(()=>typeof xhCurrentAccount),"function");
      await settings.close();
      await require("./x-device.cjs")(ctx,sw);
      await sw.evaluate(async()=>{
        for (let n=0;n<50;n++) {
          const local = await chrome.storage.local.get(["xHistory","xHistory:123"]);
          if (!local.xHistory && local["xHistory:123"]?.status?.some(row=>row.id==="111")) return;
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        throw Error("legacy history was not migrated");
      });
      const page = ctx.pages().find(p=>p.url()==="https://x.com/home");
      page.setDefaultTimeout(6000);
      await page.evaluate(()=>{
        document.body.insertAdjacentHTML("beforeend","<main><div>Home</div></main>");
        location.hash="xh-history";
      });
      await page.waitForSelector("#x-history-page .xh-cell");
      await page.getByText(record.title).waitFor();
      assert.equal(await page.locator(".xh-cell").count(),1);
      const local = await sw.evaluate(()=>chrome.storage.local.get(["xHistory","xHistory:123"]));
      assert.equal(local.xHistory,undefined);
      assert.equal(local["xHistory:123"].status[0].id,record.id);
      assert.equal(local["xHistory:123"].status[0].title,record.title);
      assert.equal(await sw.evaluate(async()=>!!(await sessionStore())),false);
      assert.deepEqual(requests,[]);
    });
    console.log("Same-ID unpacked upgrade 1.3.1 to "+version+" migrated legacy history into the signed-in account.");
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
