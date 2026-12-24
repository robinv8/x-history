// Pipe {user:{id,email},tokens:[tokenA,tokenB]} on stdin. Disposable staging
// account only. Leaves sessions valid for the caller's cancellation check.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const dir = process.cwd()+"/dist/pro-staging";
const contexts = [];
const post = id => ({id,title:"Fixture "+id,author:"alice",url:"https://x.com/alice/status/"+id,media:["photo"]});
const ids = rows => rows.map(row=>row.id).sort();

async function device(user,token) {
  const ctx = await chromium.launchPersistentContext("",{
    channel:"chromium", executablePath:process.env.CHROME_PATH, headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir],
  });
  contexts.push(ctx);
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:15000});
  await sw.evaluate(async session=>{
    const me = await api("/me",session);
    if (me.user.id!==session.user.id || me.user.email!==session.user.email || !me.pro)
      throw new Error("Expected disposable staging Pro account");
    await sessionStore(session);
  },{user,token});
  const deviceX=await require("./x-device.cjs")(ctx,sw);
  const page = await ctx.newPage();
  await page.goto("chrome-extension://"+new URL(sw.url()).host+"/src/pro.html");
  const send = async msg=>{
    const result = await page.evaluate(data=>chrome.runtime.sendMessage(data),msg);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const op = action=>send({type:"xh:pro",scope:deviceX.scope,action,accountId:user.id});
  const enable = async mode=>{
    await page.reload();
    await page.locator('[data-action=refresh]').click();
    await page.locator('[name=mode][value="'+mode+'"]').check();
    await page.locator('[data-action=enable]').click();
    await page.locator('[data-action=sync]').waitFor({timeout:45000});
    assert.equal((await op("state")).mode,mode);
  };
  const state = await op("refresh");
  assert.equal(state.pro,true);
  assert.equal(state.mode,"off");
  assert.equal((await deviceX.rows()).length,0);
  assert.equal((await op("export")).history.length,0,"Expected empty test account");
  return {op,...deviceX,enable};
}

async function main(){
  const {user,tokens} = JSON.parse(fs.readFileSync(0,"utf8"));
  assert.ok(user?.id && /^xh-qa-[a-z0-9._+-]+@example\.org$/.test(user.email));
  assert.ok(Array.isArray(tokens) && tokens.length===2 && tokens[0]!==tokens[1] &&
    tokens.every(token=>/^[a-f0-9]{64}$/.test(token)));
  assert.ok(fs.readFileSync(dir+"/src/cloud.js","utf8").includes('const API = "https://x-history-pro-staging.robin-869.workers.dev";'));
  const a = await device(user,tokens[0]);
  const b = await device(user,tokens[1]);
  console.log("Both profiles confirmed Pro, sync off, empty storage");
  await a.write("upsert",post("500"));
  await b.write("upsert",post("700"));
  await a.enable("future");
  await a.write("upsert",post("600"));
  await a.op("sync");
  assert.deepEqual(ids((await b.op("export")).history),["600"]);
  await b.enable("all");
  assert.deepEqual(ids(await b.rows()),["600","700"]);
  await a.op("sync");
  assert.deepEqual(ids(await a.rows()),["500","600","700"]);
  assert.deepEqual(ids((await a.op("export")).history),["600","700"]);
  console.log("Explicit future/all consent, bidirectional merge OK");
  await b.write("upsert",post("600"),{source:"like"});
  await b.op("sync"); await a.op("sync");
  assert.ok((await a.rows()).find(row=>row.id==="600").actions.likedAt);
  for (const d of [a,b]) {
    await d.switchTo("456");
    assert.equal((await d.op("state")).mode,"off");
    assert.deepEqual(await d.rows(),[]);
  }
  await a.write("upsert",{...post(600),title:"Second library"},{source:"bookmark"});
  await a.enable("all");
  await b.enable("future");
  assert.equal((await b.rows())[0].title,"Second library");
  assert.deepEqual((await b.rows())[0].sources,["bookmark"]);
  await a.op("erase");
  await assert.rejects(b.op("sync"),/cloud_erased/);
  for(const d of [a,b]){
    await d.switchTo("123");
    await d.op("sync");
    assert.deepEqual(ids((await d.op("export")).history),["600","700"]);
    assert.ok((await d.rows()).find(row=>row.id==="600").actions.likedAt);
  }
  console.log("Independent X opt-ins, same post, second library restore and isolated erase OK");
  await b.write("remove","600");
  await b.write("upsert",post("600"),{source:"view"});
  await b.op("sync"); await a.op("sync");
  for(const d of [a,b]){
    const row = (await d.rows()).find(row=>row.id==="600");
    assert.deepEqual(row.sources,["view"]);
    assert.equal(row.actions.likedAt,undefined);
  }
  await b.write("remove","600");
  await b.op("sync"); await a.op("sync");
  assert.deepEqual(ids(await a.rows()),["500","700"]);
  assert.deepEqual(ids(await b.rows()),["700"]);
  console.log("Like, delete/revisit, propagated delete OK");
  await a.write("upsert",post("800"));
  await b.op("erase");
  await assert.rejects(a.op("sync"),/cloud_erased/);
  for(const d of [a,b]){
    assert.equal((await d.op("state")).mode,"off");
    assert.equal((await d.op("export")).history.length,0);
  }
  assert.deepEqual(ids(await a.rows()),["500","700","800"]);
  assert.deepEqual(ids(await b.rows()),["700"]);
  console.log("Cloud erase, stale upload rejection and local retention OK");
}
main().catch(error=>{
  console.error(error instanceof SyntaxError ? "Invalid input" : error.message.replace(/[a-f0-9]{64}/gi,"[redacted]"));
  process.exitCode=1;
}).finally(()=>Promise.all(contexts.map(ctx=>ctx.close())));
