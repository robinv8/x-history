// Intercept this isolated profile's X tab locally. Use the actual content
// script's account detection and the worker's document checks.
module.exports = async function xDevice(ctx,sw) {
  const x = await ctx.newPage();
  await x.route("**/*",r=>r.fulfill({contentType:"text/html",body:'<div data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-123">@fixture</div></div>'}));
  await x.goto("https://x.com/home");
  let scope;
  async function switchTo(id) {
    await x.evaluate(id=>document.querySelector("[data-testid] div").dataset.testid="UserAvatar-Container-"+id,id);
    scope=id;
    for(let n=0;n<40;n++){
      if(await sw.evaluate(()=>xhCurrentAccount())===id)return;
      await x.waitForTimeout(100);
    }
    throw Error("Viewer did not change");
  }
  await switchTo("123");
  async function write(method,...args) {
    return sw.evaluate(async msg=>{
      const [tab] = await chrome.tabs.query({url:"https://x.com/*"});
      if(await viewer(tab.id)!==msg.scope)throw Error("Stale viewer");
      return queueWrite(()=>xhScoped(msg.scope)[msg.method](...msg.args));
    },{scope,method,args});
  }
  return {switchTo,write,rows:()=>sw.evaluate(id=>XHistoryStorage.getAll(id),scope),get scope(){return scope}};
};
