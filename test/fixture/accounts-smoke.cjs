// Exercise the real history overlay against two synthetic X identities.
// Run from the repository root with Playwright and a Chromium binary.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");

async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({locale:"en-US"});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error=>errors.push(error.message));
    await page.route("**/*", route=>{
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      const path = url.pathname === "/home" ? "test/fixture/x-shell.html" : url.pathname.slice(1);
      if (!/^(src|test\/fixture)\/[\w.-]+$/.test(path)) return route.abort();
      return route.fulfill({path});
    });
    await page.goto("http://localhost/home?autotest=1");
    await page.waitForSelector("[data-xh-fixture-result]", {state:"attached"});
    const result = JSON.parse(await page.locator("html").getAttribute("data-xh-fixture-result"));
    assert.ok(result.ok,result.error);

    // All three copies share a post ID. A delete must affect only its owner.
    await page.evaluate(()=>{
      const store = __xhFixtureStore;
      store.xhAccounts["456"] = "other";
      const row = store["xHistory:123"].status[0];
      store["xHistory:456"] = {status:[{...row,title:"same post in second account"}]};
      store.xHistory = {status:[{...row,title:"legacy post"}]};
      __xhFixtureEmitStorage({xhAccounts:{}});
    });
    assert.equal(await page.locator("[data-xh-account]").count(),0);
    const all = page.locator("[data-xh-all]");
    const archive = page.locator("[data-xh-archive]");
    const toggle = page.locator("[data-xh-toggle]");
    const filters = async () => {
      if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    };
    const search = page.locator("[data-xh-search]");
    const cells = page.locator(".xh-cell");
    const change = async id=>page.evaluate(id=>{
      const menu = document.querySelector("[data-testid=SideNav_AccountSwitcher_Button]");
      menu.firstElementChild.dataset.testid="UserAvatar-Container-"+id;
      menu.lastElementChild.textContent=id==="456"?"@other":"@fixture";
    },id);

    assert.equal(await cells.count(),3);
    await filters();
    await all.check();
    await page.waitForFunction(()=>document.querySelectorAll(".xh-owner").length===5);
    await toggle.click();
    assert.equal(await all.isVisible(),false);
    await page.locator("[data-xh-reset]").click();
    await page.waitForFunction(()=>document.querySelectorAll(".xh-cell").length===3);
    assert.equal(await all.isChecked(),false);
    await filters();
    await all.check();
    await page.waitForFunction(()=>document.querySelectorAll(".xh-owner").length===5);
    assert.equal(await page.locator("[data-xh-clear]").isVisible(),false);
    await search.fill("same post");
    await page.waitForFunction(()=>document.querySelectorAll(".xh-cell").length===1);
    assert.match(await page.locator(".xh-owner").innerText(),/@other/);
    await change("456");
    await page.getByText("same post in second account").waitFor();
    assert.equal(await cells.count(),1);
    assert.equal(await search.inputValue(),"");
    assert.equal(await all.isChecked(),false);

    await change("invalid");
    await page.locator("[data-xh-paused]").waitFor();
    assert.equal(await cells.count(),0);
    await change("123");
    await page.waitForFunction(()=>document.querySelectorAll(".xh-cell").length===3);

    await filters();
    await all.check();
    await archive.check();
    await page.getByText("legacy post").waitFor();
    assert.equal(await all.isChecked(),false);
    assert.equal(await archive.isChecked(),true);
    await page.locator("[data-xh-del]").first().click();
    await page.waitForFunction(()=>__xhFixtureStore.xHistory.status.length===0);
    await page.waitForFunction(()=>document.querySelectorAll(".xh-cell").length===3);
    await filters();
    await all.check();
    await page.waitForFunction(()=>document.querySelectorAll(".xh-owner").length===4);
    await page.locator(".xh-cell").filter({hasText:"@other"}).locator("[data-xh-del]").click();
    await page.waitForFunction(()=>__xhFixtureStore["xHistory:456"].status.length===0);
    assert.equal(await page.evaluate(()=>__xhFixtureStore["xHistory:123"].status.length),3);
    assert.deepEqual(errors,[]);
    console.log("Account search, switching, pause, archive and scoped delete passed");
  } finally {
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
