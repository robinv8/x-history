// Run after node test/fixture/local-build.mjs. Synthetic records, disposable profile.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const dir = process.env.XH_UNPACKED_DIR || process.cwd() + "/dist/pro-local";

function post(id,title) {
  return {id:String(id), title, author:"alice", subtitle:"@alice", url:"https://x.com/alice/status/"+id,
    visitedAt:Date.now()-id, sources:["detail"]};
}

async function main() {
  const ctx = await chromium.launchPersistentContext("", {
    channel:"chromium", executablePath:process.env.CHROME_PATH, headless:true,
    args:["--disable-extensions-except="+dir, "--load-extension="+dir],
  });
  try {
    const requests = [], errors = [];
    ctx.on("request", req => {
      if (/^https?:/.test(req.url())) requests.push(new URL(req.url()).origin);
    });
    await ctx.route(/^https?:/, route => route.abort());
    ctx.on("weberror",e=>errors.push(e.error().message));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:8000});
    if (process.env.XH_UNPACKED_DIR) assert.equal(new URL(sw.url()).hostname, "jijknbffmnjebeklhmmfldhgkefgcdoo");
    const titles = [
      "Sourdough bread recipe with flour and yeast",
      "我用慢快门拍摄了夜空中的银河和星轨",
      "How I got my first 100 customers without spending money on advertising",
      "春季在阳台上种番茄的技巧",
      "The new electric car battery charges in twenty minutes",
    ];
    const other = "Other account only";
    await sw.evaluate(data=>chrome.storage.local.set(data),{
      xhAccounts: {"123":"fixture","456":"beta"},
      "xHistory:123": {status:titles.map((title,i)=>post(i+1,title))},
      "xHistory:456": {status:[post(3,other)]},
    });
    const {switchTo,rows} = await require("./x-device.cjs")(ctx,sw);
    const page = ctx.pages().find(p=>p.url()==="https://x.com/home");
    page.setDefaultTimeout(10000);
    await page.evaluate(()=>{
      document.body.insertAdjacentHTML("beforeend",'<main><div data-testid="primaryColumn" style="width:600px;height:900px"><div>Home</div></div></main>');
      location.hash="xh-history";
    });
    const input = page.locator("[data-xh-search]");
    const hits = page.locator(".xh-cell-hit");
    const filters = page.locator("[data-xh-filters]");
    const groups = page.locator(".xh-group");
    const more = page.locator("[data-xh-more]");
    const status = page.locator("[data-xh-ai-status]");
    const waitState = state=>page.locator('[data-xh-ai-status][data-state="'+state+'"]').waitFor({state:"attached"});
    const expectCount = count=>page.waitForFunction(n=>document.querySelectorAll(".xh-cell-hit").length===n,count);
    await input.waitFor();
    assert.equal(await page.locator("[data-xh-semantic]").count(),0);
    await expectCount(5);
    const initialUrl = page.url();
    const pages = ctx.pages().length;
    requests.length = 0;
    await ctx.setOffline(true);
    async function expectBrowsing(active) {
      const state = active ? "visible" : "hidden";
      await filters.waitFor({state});
      await groups.first().waitFor({state});
    }
    async function submit(query) {
      await input.fill(query);
      await waitState("idle");
      await input.press("Enter");
    }
    async function search(query,expected) {
      const start = Date.now();
      await submit(query);
      await checkResult(query,expected,start);
    }
    async function checkResult(query,expected,start) {
      await page.locator('[data-xh-ai-status]:is([data-state="done"],[data-state="error"])')
        .waitFor({state:"attached",timeout:90000});
      const message = await status.textContent();
      console.log(query, message, Date.now()-start+"ms");
      assert.equal(await status.getAttribute("data-state"),"done",message);
      if (expected) {
        await hits.first().waitFor();
        assert.ok((await hits.first().textContent()).includes(expected),"Unexpected top result for "+query);
      }
      assert.equal(page.url(),initialUrl);
      assert.equal(ctx.pages().length,pages,"Search must stay in the history overlay");
      await expectBrowsing(false);
    }

    await expectBrowsing(true);
    const badge = page.locator("[data-xh-pro]");
    await sw.evaluate(()=>sessionStore({plan:{pro:true,periodEnd:Date.now()+60000}}));
    await page.waitForSelector('[data-xh-pro="active"]');
    assert.ok((await badge.innerText()).includes("Pro"));
    await sw.evaluate(()=>sessionStore({plan:{pro:false}}));
    await page.waitForSelector('[data-xh-pro="upgrade"]');
    await sw.evaluate(()=>sessionStore(null));
    await page.waitForSelector('[data-xh-pro="unknown"]');
    await page.click('[data-xh-filter="like"]');
    await expectCount(0);
    await input.fill("@alice");
    await expectCount(5);
    await expectBrowsing(false);
    await input.clear();
    await expectCount(0);
    await page.waitForSelector('[data-xh-filter="like"][aria-pressed="true"]');
    await page.click('[data-xh-filter=""]');
    await expectCount(5);
    await search("如何零成本获取第一批客户",titles[2]);
    await search("how to photograph stars at night",titles[1]);
    // Observe even brief searches against the warm index. Checking only the
    // final result would miss an extra search for an intermediate value.
    await status.evaluate(el=>{
      window.startedQueries = [];
      new MutationObserver(changes=>{
        for (const change of changes) {
          if (change.oldValue !== "busy" && el.dataset.state === "busy")
            window.startedQueries.push(document.querySelector("[data-xh-search]").value);
        }
      }).observe(el,{attributes:true,attributeFilter:["data-state"],attributeOldValue:true});
    });
    const starts = ()=>page.evaluate(()=>window.startedQueries);
    const autoStart = Date.now();
    await input.fill("如何零成本获取第一批客户");
    await waitState("idle");
    await checkResult("auto",titles[2],autoStart);
    assert.deepEqual(await starts(),["如何零成本获取第一批客户"]);

    const editStart = Date.now();
    await input.fill("如何烤面包");
    await input.fill("电动汽车快速充电");
    await input.fill("growing tomatoes on a balcony");
    await waitState("idle");
    await checkResult("rapid edits",titles[3],editStart);
    assert.deepEqual(await starts(),["如何零成本获取第一批客户","growing tomatoes on a balcony"]);

    // Chromium's IME events are trusted. Hold the composition past the
    // debounce window, then commit the same text without pressing Enter.
    const ime = await ctx.newCDPSession(page);
    await input.clear();
    await input.focus();
    const composed = "电动汽车快速充电";
    await ime.send("Input.imeSetComposition",{text:composed,selectionStart:composed.length,selectionEnd:composed.length});
    assert.equal(await input.inputValue(),composed);
    await page.waitForTimeout(650);
    assert.equal(await status.getAttribute("data-state"),"idle");
    assert.equal((await starts()).length,2,"Do not search while composing");
    const commitStart = Date.now();
    await ime.send("Input.insertText",{text:composed});
    await ime.detach();
    await checkResult("IME commit",titles[4],commitStart);
    assert.deepEqual(await starts(),["如何零成本获取第一批客户","growing tomatoes on a balcony",composed]);

    await search("growing tomatoes on a balcony",titles[3]);
    await search("电动汽车快速充电",titles[4]);
    await search("做酸面包的配方",titles[0]);
    await search("night sky long exposure",titles[1]);
    assert.equal(await hits.count(),1);
    assert.equal(await hits.filter({hasText:other}).count(),0);

    // A direct identifier should not start an embedding job, even after debounce.
    const beforeIdentifiers = await starts();
    for (const [query,count,expected] of [
      ["4",1,titles[3]], ["@alice",5,titles[0]], ["https://x.com/alice/status/5",1,titles[4]],
    ]) {
      await input.fill(query);
      await hits.filter({hasText:expected}).waitFor();
      await expectCount(count);
      await expectBrowsing(false);
      await page.waitForTimeout(500);
      assert.deepEqual(await starts(),beforeIdentifiers,query+" should only use keyword search");
    }
    await input.clear();
    await expectCount(5);
    await expectBrowsing(true);
    await search("如何零成本获取第一批客户",titles[2]);
    await switchTo("456");
    await hits.filter({hasText:other}).waitFor();
    assert.equal(await input.inputValue(),"");
    await expectBrowsing(true);
    assert.equal(await hits.count(),1);
    await input.fill("Other account");
    await expectBrowsing(false);
    await hits.filter({hasText:other}).waitFor();
    assert.equal(await hits.count(),1);
    await page.locator("[data-xh-del]").click();
    await expectCount(0);
    assert.equal((await rows()).length,0);

    const batch = Array.from({length:128},(_,i)=>post(i+1000,"Baking sourdough bread at home, recipe "+i));
    // Put a literal match at the end, after many semantically related posts.
    const literal = "如何烤面包";
    batch.push(post(2000,literal));
    await input.clear();
    await sw.evaluate(items=>chrome.storage.local.set({"xHistory:456":{status:items}}),batch);
    await expectCount(50);
    await input.fill(literal);
    await hits.filter({hasText:literal}).waitFor();
    assert.equal(await status.getAttribute("data-state"),"idle","Keywords should appear before indexing");
    assert.equal(await hits.count(),1);
    await expectBrowsing(false);
    await waitState("busy");
    await input.clear();
    await waitState("idle");
    await expectCount(50);
    await expectBrowsing(true);
    assert.equal(await input.inputValue(),"");
    await input.fill(literal);
    await hits.filter({hasText:literal}).waitFor();
    const firstHit = await hits.first().elementHandle();
    const beforeY = (await firstHit.boundingBox()).y;
    await input.press("Enter");
    await checkResult(literal,literal,Date.now());
    assert.ok(await firstHit.evaluate(node=>node.isConnected),"Keep the first keyword hit mounted");
    assert.equal((await firstHit.boundingBox()).y,beforeY,"Ranking should not shift the first keyword hit");
    if (await more.isVisible()) await more.click();
    await expectCount(51);
    assert.equal(await hits.filter({hasText:literal}).count(),1,"Literal result must not be repeated");
    assert.equal(await hits.filter({hasText:"Baking sourdough bread"}).count(),50);
    assert.equal(await more.isVisible(),false);
    await input.fill("@alice");
    await expectCount(50);
    await more.click();
    await more.click();
    await expectCount(129);
    assert.equal(await hits.filter({hasText:"Baking sourdough bread"}).count(),128,
      "Keyword results must remain pageable beyond the semantic cap");
    await search("astronomy telescope");
    await expectCount(0);
    // A late preview from the previous account must never repopulate this tab.
    await input.clear();
    await expectBrowsing(true);
    // New texts force a real indexing pass even on a fast machine.
    await sw.evaluate(items=>chrome.storage.local.set({"xHistory:456":{status:items}}),
      batch.map(row=>({...row,title:row.title+" (new edition)"})));
    await hits.filter({hasText:"new edition"}).first().waitFor();
    await submit("面包食谱");
    await waitState("busy");
    await switchTo("123");
    await expectCount(5);
    await page.waitForTimeout(1100);
    assert.equal(await hits.count(),5);
    assert.equal(await input.inputValue(),"");
    await expectBrowsing(true);
    assert.equal(await hits.filter({hasText:"Baking sourdough bread at home"}).count(),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    console.log("Offline hybrid search, Enter, debounce, IME, account isolation, deletion, cancellation and ranking passed");
  } finally { await ctx.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
