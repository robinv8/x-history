// Run from the project root with Playwright and Chromium. No store or network access.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const browser = await chromium.launch({channel:"chromium", executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({viewport:{width:960,height:900}, serviceWorkers:"block"});
    const errors = [];
    page.on("pageerror", e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.route("**/*", route=>{
      const url = new URL(route.request().url());
      const file = url.pathname.slice(1);
      if (url.origin !== "http://localhost" ||
          !["src/pro.html","src/pro.css","src/pro.js","icons/icon48.png"].includes(file)) return route.abort();
      return route.fulfill({path:file});
    });
    await page.clock.install();
    await page.addInitScript(()=>{
      window.qa = {id:"reader", paid:false, calls:[]};
      window.chrome ??= {};
      chrome.i18n = {getUILanguage:()=>location.search.includes("en-US")?"en-US":"zh-CN"};
      chrome.runtime = {
        getManifest:()=>({name:location.search.includes("release")?"X History":"X History (staging)"}),
        async sendMessage({action,accountId,plan}) {
          qa.calls.push({action,plan});
          if (action!=="state" && accountId!==qa.id) return {ok:false,error:"account_changed"};
          if (action==="checkout") return qa.conflict ? {ok:false,error:"already_subscribed"} : {ok:true};
          if (action==="refresh" && qa.offline) return {ok:false,error:"Failed to fetch"};
          if (!["refresh","state"].includes(action)) throw Error("Unexpected action "+action);
          return {ok:true,value:{
            scope:"123",activeScope:"123",accounts:[{id:"123",handle:"demo",mode:"off"}],user:{id:qa.id,email:qa.id+"@example.org"},localCount:128,mode:"off",
            pro:qa.paid,canManage:qa.paid,status:qa.paid?"active":"free",
            periodEnd:qa.paid?Date.UTC(2030,0,1):null,
          }};
        }
      };
    });
    async function snapshot(name) {
      if (!process.env.XH_SCREENSHOTS) return;
      fs.mkdirSync(process.env.XH_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.XH_SCREENSHOTS,name+".png"),fullPage:true});
    }
    const waiting = page.locator("[data-checkout]");
    const checkout = page.locator('[data-action="checkout"]');
    const polls = ()=>page.evaluate(()=>qa.calls.filter(c=>c.action==="refresh").length);
    async function fits() {
      await page.setViewportSize({width:320,height:680});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Narrow screen overflow");
      await page.setViewportSize({width:960,height:900});
    }
    await page.goto("http://localhost/src/pro.html");
    assert.equal(await page.locator('[name=plan]:checked').inputValue(),"monthly");
    assert.deepEqual(await page.locator(".plan-price").allTextContents(),["US$1.99","US$14.99"]);
    await page.locator('[name="plan"][value="yearly"]').check();
    await fits();
    await snapshot("plans");
    await checkout.click();
    await waiting.waitFor();
    assert.deepEqual(await page.evaluate(()=>qa.calls.filter(c=>c.action==="checkout").map(c=>c.plan)),["yearly"]);
    await page.reload();
    await waiting.waitFor();
    await fits();
    await snapshot("pending");
    await page.evaluate(()=>{
      Object.defineProperty(document,"hidden",{configurable:true,value:true});
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const before = await polls();
    await page.clock.fastForward(180000);
    assert.equal(await polls(),before);
    await page.evaluate(()=>{
      delete document.hidden;
      qa.offline=true;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.locator("[data-feedback]").waitFor();
    assert.equal(await polls(),before+1);
    await page.evaluate(()=>{qa.offline=false; window.dispatchEvent(new Event("online"))});
    await page.locator("[data-feedback]").waitFor({state:"hidden"});
    const initial = await polls();
    await page.evaluate(()=>qa.paid=true);
    await page.clock.fastForward(15000);
    await page.locator('[data-action="enable"]').waitFor();
    assert.ok(await polls()>initial);
    assert.equal(await waiting.count(),0);
    assert.equal(await page.locator('[name="mode"]:checked').count(),0);
    await snapshot("activated");
    const activated = await polls();
    await page.clock.fastForward(30000);
    assert.equal(await polls(),activated,"Checkout polling should stop after activation");
    await page.reload();
    await checkout.click();
    await waiting.waitFor();
    await page.clock.fastForward(130000);
    await page.getByText("尚未确认付款").waitFor();
    const stopped = await polls();
    await page.clock.fastForward(15000);
    assert.equal(await polls(),stopped);
    await page.locator('[data-action="back"]').click();
    await checkout.click();
    await page.evaluate(()=>{qa.id="another";window.dispatchEvent(new Event("focus"))});
    await page.getByText("another@example.org",{exact:false}).waitFor();
    await checkout.waitFor();
    assert.equal(await waiting.count(),0);
    const switched = await polls();
    await page.clock.fastForward(30000);
    assert.equal(await polls(),switched,"Checkout polling should stop after switching accounts");
    await page.evaluate(()=>{qa.conflict=true;qa.paid=true});
    await checkout.click();
    await page.locator('[data-action="enable"]').waitFor();
    await page.emulateMedia({colorScheme:"dark"});
    await page.goto("http://localhost/src/pro.html?en-US&release");
    await page.getByText("Upgrade to Pro").waitFor();
    assert.deepEqual(await page.locator(".plan-price").allTextContents(),["US$1.99","US$11.99"]);
    await page.getByText(/keep access through the paid period/).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(),/Test mode|14\.99|37%/);
    await fits();
    await snapshot("release-dark");
    assert.deepEqual(errors,[]);
    console.log("Yearly checkout, reload, delayed activation, explicit sync consent, account isolation and 320px layout passed");
  } finally {
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
