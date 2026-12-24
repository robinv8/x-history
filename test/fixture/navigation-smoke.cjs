// Run from the repo root with Playwright and CHROME_PATH. No external requests.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");

const link = (path,label,current=false) => `
  <a class="group/sidebar-item" href="/${path}" ${current?'aria-current="page"':""}>
    <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>
    <span>${label}</span>
  </a>`;

// Modern sidebar with a single scrolling feed, no legacy primaryColumn.
const shell = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Home / X</title>
<script src="/src/history-start.js"></script>
<style>
  body {margin:0; font:16px system-ui; display:grid; grid-template-columns:250px 600px 320px; align-items:start;}
  header,aside {position:sticky; top:0; padding:12px;}
  nav a {display:flex; gap:14px; color:inherit; padding:12px; text-decoration:none; font-weight:400;}
  nav a[aria-current=page] {font-weight:700;}
  main {min-width:0; border-inline:1px solid #ddd;}
  #feed {height:5200px; background:repeating-linear-gradient(#fff,#eee 120px);}
</style>
<link rel="stylesheet" href="/src/content.css"></head>
<body>
  <header>
    <nav><div>${link("home","Home",true)}${link("explore","Explore")}${link("i/bookmarks","Bookmarks")}${link("fixture","Profile")}</div></nav>
    <div><button data-slot="xds-menu-trigger"><span>@fixture</span></button></div>
  </header>
  <main><div id="feed">Original timeline</div></main>
  <aside><button>Trends</button></aside>
  <script>
    if (location.hash==="#xh-history") {
      const rail=document.querySelector("header");
      rail.remove();
      const trace=window.coldTrace={beforeContent:0,withoutRail:0,ready:0,flashes:[]};
      function visible(el) {
        if (!el?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false;
        const box=el.getBoundingClientRect();
        return box.width>0 && box.height>0 && box.top<innerHeight && box.bottom>0 &&
          box.left<innerWidth && box.right>0;
      }
      function sampleColdFrame() {
        if (!trace.loaded) trace.beforeContent++;
        else if (!rail.isConnected) trace.withoutRail++;
        if (visible(document.querySelector("#feed"))) trace.flashes.push("native feed");
        if (visible(document.querySelector("[data-xh-paused]"))) trace.flashes.push("paused");
        const row=document.querySelector("main #x-history-page .xh-cell");
        if (rail.isConnected && visible(row) && row.textContent.includes("Recorded post 0")) trace.ready++;
        else trace.ready=0;
        if (trace.ready<5) requestAnimationFrame(sampleColdFrame);
      }
      requestAnimationFrame(sampleColdFrame);
      window.restoreRail=()=>{
        trace.loaded=true;
        setTimeout(()=>document.body.prepend(rail),120);
      };
      rail.querySelector('nav a[href="/home"]').addEventListener("click", event=>event.preventDefault());
    }
  </script>
  <script src="/test/fixture/chrome-mock.js"></script>
  <script>
    document.cookie="twid=u%3D123; Path=/";
    // X ignores the home link when it already owns the home route.
    document.querySelector('nav a[href="/home"]')?.addEventListener("click", event=>event.preventDefault());
    const sample=__xhFixtureStore["xHistory:123"].status[0];
    __xhFixtureStore["xHistory:123"].status=Array.from({length:125},(_,i)=>({
      ...sample,id:String(1000+i),url:"https://x.com/alice/status/"+(1000+i),
      title:"Recorded post "+i,visitedAt:sample.visitedAt-i*1000
    }));
  </script>
  <script src="/src/page-hook.js"></script>
  <script src="/src/storage.js"></script>
  <script src="/src/view-stability.js"></script>
  <script src="/src/content.js"></script>
  <script>window.restoreRail?.()</script>
</body></html>`;

async function main(){
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const page = await browser.newPage({locale:"en-US",viewport:{width:1280,height:760}});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e=>errors.push(e.message));
    let cold = false;
    await page.route("**/*", async route=>{
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      if (url.pathname==="/home") return route.fulfill({contentType:"text/html",body:shell});
      if (cold && url.pathname==="/src/content.js") await new Promise(resolve=>setTimeout(resolve,100));
      if (!/^\/(src\/[\w.-]+\.(js|css)|test\/fixture\/chrome-mock\.js)$/.test(url.pathname)) return route.abort();
      return route.fulfill({path:url.pathname.slice(1)});
    });
    await page.goto("http://localhost/home");
    const nav = page.locator("#x-history-nav-item");
    const home = page.locator('nav a[href="/home"]');
    const history = page.locator("#x-history-page");
    const feed = page.locator("#feed");
    const aside = page.locator("aside button");
    await nav.waitFor();
    await page.waitForFunction(()=>XHistoryStorage.current()==="123");
    const rail = await nav.elementHandle();
    const trends = await aside.elementHandle();

    async function assertShell(active) {
      assert.equal(await page.evaluate(([a,b])=>a.isConnected && b.isConnected,[rail,trends]),true,"Sidebars must stay mounted");
      for(const el of [nav,home,aside]) {
        assert.ok(await el.isVisible());
        const box = await el.boundingBox();
        assert.ok(box.y>=0 && box.y+box.height<=760,"Sidebar remains in the viewport");
      }
      const highlighted = await page.locator("nav a").evaluateAll(links=>
        links.filter(a=>Number(getComputedStyle(a.querySelector("span")||a).fontWeight)>=600)
          .map(a=>a.getAttribute("href")));
      assert.deepEqual(highlighted,[active?"/home#xh-history":"/home"]);
    }
    async function assertHistory() {
      await page.waitForURL("http://localhost/home#xh-history");
      await page.locator("main #x-history-page .xh-cell").first().waitFor();
      assert.equal(await history.count(),1);
      assert.notEqual(await history.evaluate(el=>getComputedStyle(el).position),"fixed");
      assert.equal(await feed.isVisible(),false,"Feed must leave the layout");
      assert.ok(await feed.evaluate(el=>el.offsetHeight>0 && el.getBoundingClientRect().top>=innerHeight),
        "Virtual feed must remain measurable outside the viewport");
      assert.equal(await page.locator('nav a[aria-current="page"]').count(),1);
      assert.equal(await nav.getAttribute("aria-current"),"page");
      await assertShell(true);
    }
    async function assertHome() {
      await page.waitForURL("http://localhost/home");
      await history.waitFor({state:"detached"});
      await feed.waitFor();
      assert.equal(await home.getAttribute("aria-current"),"page");
      assert.equal(await nav.getAttribute("aria-current"),null);
      await assertShell(false);
    }

    await assertShell(false);
    await page.evaluate(()=>scrollTo(0,1170));
    await page.waitForFunction(()=>scrollY===1170);
    // Force a cold read and sample painted states, not just the final DOM.
    await page.evaluate(()=>{
      const local = chrome.storage.local;
      const get = local.get.bind(local);
      const trace = window.openTrace = {reads:0,waitingFrames:0,historyFrames:[]};
      let pending = 0;
      local.get = async key=>{
        if (key==null || [key].flat().includes("xHistory:123")) {
          trace.reads++;
          pending++;
          await new Promise(resolve=>setTimeout(resolve,100));
          pending--;
        }
        return get(key);
      };
      function opacity(el) {
        if (!el) return 0;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height || box.bottom<=0 || box.top>=innerHeight ||
            box.right<=0 || box.left>=innerWidth || getComputedStyle(el).visibility!=="visible") return 0;
        let alpha = 1;
        for (let node=el;node;node=node.parentElement) alpha*=Number(getComputedStyle(node).opacity);
        return alpha;
      }
      function sample() {
        if (pending) trace.waitingFrames++;
        if (!opacity(document.querySelector("#feed"))) {
          const row = document.querySelector("main #x-history-page .xh-cell");
          trace.historyFrames.push({text:row?.textContent.includes("Recorded post") ?? false,opacity:opacity(row)});
        }
        if (trace.historyFrames.length<5 || pending) requestAnimationFrame(sample);
        else {
          local.get = get;
          trace.done = true;
        }
      }
      requestAnimationFrame(sample);
    });
    await nav.click();
    await assertHistory();
    await page.waitForFunction(()=>window.openTrace.done);
    const trace = await page.evaluate(()=>window.openTrace);
    assert.ok(trace.reads && trace.waitingFrames,"The delayed storage read must span a frame");
    for (const [i,frame] of trace.historyFrames.entries()) {
      assert.ok(frame.text,`Empty history shell on frame ${i} after hiding the feed`);
      assert.equal(frame.opacity,1,`First row invisible or fading on history frame ${i}`);
    }
    await page.waitForFunction(()=>scrollY===0);
    const entries = await page.evaluate(()=>window.history.length);
    await page.mouse.move(545,480);
    await page.mouse.wheel(0,1350);
    await page.waitForFunction(()=>scrollY>900);
    assert.equal(await history.evaluate(el=>el.scrollTop),0);
    assert.ok(await feed.evaluate(el=>el.getBoundingClientRect().top>=innerHeight));
    await assertShell(true);
    await nav.click();
    await page.waitForFunction(()=>scrollY===0);
    assert.equal(await page.evaluate(()=>window.history.length),entries,"Repeated clicks should not push another route");
    await page.goBack();
    await assertHome();
    await page.waitForFunction(()=>Math.abs(scrollY-1170)<=1);
    await page.goForward();
    await assertHistory();

    // Recreate just the main column as the host SPA does during a route update.
    await page.evaluate(()=>{
      const main=document.createElement("main");
      main.innerHTML='<div id="feed">Replacement timeline</div>';
      document.querySelector("main").replaceWith(main);
    });
    await assertHistory();
    await home.click();
    await assertHome();
    assert.equal(await feed.innerText(),"Replacement timeline");
    // A fresh document is essential here. A hash-only navigation reuses the
    // previous page and skips the document-start script entirely.
    cold = true;
    await page.goto("about:blank");
    await page.goto("http://localhost/home#xh-history");
    await page.waitForFunction(()=>window.coldTrace?.ready>=5);
    const startup = await page.evaluate(()=>window.coldTrace);
    assert.ok(startup.beforeContent>0 && startup.withoutRail>0,"Sample both startup delays");
    assert.deepEqual(startup.flashes,[],"Cold start exposed the feed or a spurious pause warning");
    assert.equal(await history.count(),1);
    assert.equal(await nav.getAttribute("aria-current"),"page");
    await home.click();
    await page.waitForURL("http://localhost/home");
    await history.waitFor({state:"detached"});
    await feed.waitFor();
    assert.equal(await feed.innerText(),"Original timeline");
    assert.equal(await home.getAttribute("aria-current"),"page");
    assert.deepEqual(errors,[]);
    console.log("Main-column history, sidebar selection, scrolling, Back/Forward, remount and Home exit passed");
  } finally {
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1});
