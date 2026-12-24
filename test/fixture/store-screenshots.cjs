// From the repo root after local-build.mjs. Every HTTP request is intercepted.
// The surrounding shell and posts are fictional. The extension renders both views.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const dir = process.cwd()+"/dist/pro-local";
const examples = [
  ["lunarfield", "Night photography tip: switch to manual focus and zoom in on the brightest star before you take the first shot.", "detail like", 8],
  ["typegarden", "A tiny library of hand-drawn lettering, collected from storefronts along the coast.", "bookmark", 24],
  ["northframe", "The Milky Way from a quiet beach. A 14 mm lens, a tripod and a ten-second exposure.", "view", 63],
  ["openkitchen", "My favorite sourdough recipe uses four ingredients and a little patience.", "repost", 150],
  ["pixelcove", "Night photography in the city is all about reflections. Try the first hour after rain.", "reply", 1450],
  ["slowshutter", "How to photograph stars at night without a telescope. Start with a wide aperture and a dark sky.", "like", 1590],
  ["paperjet", "My camera settings for photographing the moon at dusk.", "detail", 1850],
  ["afterdusk", "Shooting the northern lights? Pack spare batteries and a cable release for your camera.", "bookmark", 3000],
  ["orbitsketch", "Long exposures of the night sky turn stars into arcs around the North Star.", "detail", 3240],
  ["meadowblue", "A walking map of the best wildflower trails in the valley.", "view", 4800],
];
const paths = {
  Home:"M3 10 12 3 21 10V21H15V14H9V21H3Z",
  Explore:"M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M16 16L22 22",
  Notifications:"M3 18C7 14 2 3 12 3S17 14 21 18Z M10 21Q12 23 14 21",
  Messages:"M2 5H22V19H2Z M2 6L12 13 22 6",
  History:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6V12L16 15",
  Profile:"M17 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M3 21Q4 14 12 14T21 21Z",
  More:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12h.4M12 12h.4M17 12h.4",
};
const nav = Object.entries(paths).map(([name,d])=>`<a href="/${name==="History"?"i/history":name.toLowerCase()}" ${name==="Home"?'aria-current="page"':""}><svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg><span>${name}</span></a>`).join("");
const shell = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Home</title>
<style>
body{margin:auto;background:#000;color:#e7e9ea;display:grid;grid-template-columns:252px 650px 312px;width:1214px;font:16px system-ui}
header,aside{position:sticky;top:0;align-self:start}
header{padding:12px 28px 0 4px}nav a{display:flex;align-items:center;color:inherit;gap:20px;text-decoration:none;padding:14px 8px;font-size:20px}
header strong{font:33px system-ui;margin-left:8px}
header b{display:block;text-align:center;background:white;color:black;padding:14px;border-radius:28px;margin-top:16px}
main{border-inline:1px solid #2f3336;min-width:0}
aside{margin:14px 0 0 24px}
aside section{border:1px solid #2f3336;padding:16px;border-radius:18px;margin-top:18px}
aside h2{font-size:20px;margin:0}
aside small{display:block;color:#8b98a5;font-size:13px}
aside p{margin:22px 0 4px;line-height:1.5}
aside div{background:#202327;border-radius:24px;color:#9ca5ad;padding:12px 18px;font-size:15px}
</style><body><header role="banner"><strong>𝕏</strong><nav>${nav}</nav><b>Post</b>
<div hidden data-testid="SideNav_AccountSwitcher_Button"><span data-testid="UserAvatar-Container-123">@demo</span></div></header>
<main><div>Home</div></main>
<aside><div>Search</div><section><h2>Trends for you</h2>
<p><small>Photography · Trending</small><b>Blue hour</b><small>12.8K posts</small></p>
<p><small>Design · Trending</small><b>Typography</b><small>8,260 posts</small></p>
<p><small>Travel · Trending</small><b>Winter trails</b><small>4,510 posts</small></p>
</section></aside></body></html>`;

async function main() {
  // Keep the first four entries under Today even during a midnight build.
  const zone = (12-new Date().getUTCHours()+36)%24-12;
  const ctx=await chromium.launchPersistentContext("",{
    executablePath:process.env.CHROME_PATH,channel:"chromium",headless:true,
    viewport:{width:1280,height:800},locale:"en-US",colorScheme:"dark",
    timezoneId:"Etc/GMT"+(zone>0?"-":"+")+Math.abs(zone),
    args:["--disable-extensions-except="+dir,"--load-extension="+dir,"--disable-background-networking"],
  });
  try {
    const errors=[];
    ctx.on("weberror",error=>errors.push(error.error().message));
    await ctx.route("**/*",r=>r.request().url()==="https://x.com/home" && r.request().isNavigationRequest()
      ?r.fulfill({contentType:"text/html",body:shell}):r.abort());
    const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent("serviceworker",{timeout:8000});
    await sw.evaluate(async examples=>{
      const status=examples.map(([author,title,actions,minutes],i)=>({
        id:String(100+i),url:"https://x.com/"+author+"/status/"+(100+i),author,title,
        sources:actions.split(" "),visitedAt:Date.now()-minutes*60000,
      }));
      await chrome.storage.local.set({xhAccounts:{"123":"demo"},"xHistory:123":{status}});
      await sessionStore({plan:{pro:true,periodEnd:Date.now()+600000}});
    },examples);
    const page=await ctx.newPage();
    await page.goto("https://x.com/home");
    await ctx.setOffline(true);
    await page.locator("#x-history-nav-item").click({timeout:7000});
    await page.waitForSelector('[data-xh-pro="active"]',{timeout:6000});
    const hits=page.locator(".xh-cell-hit");
    await hits.nth(examples.length-1).waitFor({state:"attached"});
    await page.mouse.move(1260,720);
    await page.evaluate(()=>document.fonts.ready);
    const list=await page.screenshot();
    const input=page.locator("[data-xh-search]");
    await input.fill("night photography");
    await input.press("Enter");
    const status=page.locator('[data-xh-ai-status]:is([data-state="done"],[data-state="error"])');
    await status.waitFor({state:"attached",timeout:90000});
    assert.equal(await status.getAttribute("data-state"),"done");
    const results=await hits.allInnerTexts();
    assert.ok(results.length>2 && results.slice(0,2).every(t=>/night photography/i.test(t)),results);
    assert.deepEqual(errors,[]);
    const search=await page.screenshot();
    const fs=require("node:fs");
    fs.writeFileSync("store/screenshot-1-list.png",list);
    fs.writeFileSync("store/screenshot-2-search.png",search);
    console.log("Captured list and "+results.length+" mixed results offline.");
  } finally {await ctx.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
