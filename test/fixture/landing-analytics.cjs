// Run with Playwright from the repo root. All requests are intercepted locally.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 810 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(4000);
    const origin = "https://x-history.robinren.me";
    const external = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (![origin, "http://localhost"].includes(url.origin)) {
        external.push(url.href);
        return route.abort();
      }
      return route.fulfill({ path: "docs" + (url.pathname === "/" ? "/index.html" : url.pathname) });
    });
    await page.goto("http://localhost/");
    assert(await page.isHidden("#analyticsChoice"));
    await page.click(".try");
    assert(await page.isVisible("#aiDemo"));
    assert.match(await page.innerText("#samplePost"), /银河/);
    const pairs = new Map();
    for (const example of await page.locator(".examples button").all()) {
      await example.click();
      pairs.set(await page.innerText("#sampleQuery"), await page.innerText("#samplePost"));
    }
    assert.equal(pairs.size, 3);
    assert.match(pairs.get("如何零成本获取第一批客户"), /first 100 customers/);
    assert.match(pairs.get("电动汽车快速充电"), /electric car battery/);
    await page.click("#keywordMode");
    await page.fill("input[type=search]", "Tokyo");
    assert.equal(await page.locator("#keywordDemo li").count(), 2);
    await page.click(".ai-link");
    assert(await page.isVisible("#aiDemo"));
    await page.click("#keywordMode");
    assert.equal(await page.inputValue("input[type=search]"), "Tokyo");
    await page.goto(origin + "/?q=secret#private", { referer: "https://example.com/private?q=secret" });
    assert(await page.isVisible("#analyticsChoice"));
    await page.click("#langToggle");
    assert.equal(await page.textContent("#analyticsAllow"), "允许");
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await page.click("#analyticsDecline");
    await page.reload();
    assert(await page.isHidden("#analyticsChoice"));
    assert.deepEqual(external, []);
    await page.click("#analyticsSettings");
    await Promise.all([
      page.waitForRequest("https://www.googletagmanager.com/gtag/js?id=G-RCEY4ZV62C"),
      page.click("#analyticsAllow"),
    ]);
    await page.click("#keywordMode");
    await page.fill("input[type=search]", "private");
    await page.evaluate(() => {
      document.addEventListener("click", e => {
        if (e.target.closest("a")) e.preventDefault();
      });
      for (const selector of [".try", "#storeCta", "#storeCta2"]) document.querySelector(selector).click();
      document.cookie = "_ga=sample; Path=/; Secure";
    });
    const commands = () => page.evaluate(() => window.dataLayer.map(args => [...args]));
    const data = await commands();
    assert(!/secret|private/.test(JSON.stringify(data)));
    assert.deepEqual(data.filter(([type]) => type === "event").map(([,name,params]) => [name,params.placement || ""]), [
      ["page_view",""], ["demo_click",""], ["store_click","hero"], ["store_click","footer"],
    ]);
    await page.click("#analyticsSettings");
    await page.click("#analyticsDecline");
    await page.click(".try");
    assert.equal((await commands()).filter(([type]) => type === "event").length, 4);
    assert.equal(await page.evaluate(() => document.cookie), "");
    assert.equal(external.length, 1);
    await page.click("#analyticsSettings");
    await page.click("#analyticsAllow");
    assert.equal(external.length, 1);
    await page.reload();
    assert(await page.isHidden("#analyticsChoice"));
    assert.equal((await commands()).filter(([,name]) => name === "page_view").length, 1);
    assert.equal(external.length, 2);
    assert.deepEqual(errors, []);
    console.log("Landing analytics consent and event queue passed (Google requests blocked).");
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
