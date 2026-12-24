const {chromium}=require('playwright'), fs=require('node:fs'), assert=require('node:assert/strict'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
// Run from the repository root against the local Worker only.
// Requires Node 24 and Playwright with a full Chromium installation.
const vars=fs.readFileSync('worker/.dev.vars','utf8');
assert.match(vars,/^LOCAL_EMAIL_OUTBOX=1$/m);
assert.match(vars,/^CREEM_MODE=test$/m);
assert.match(vars,/^CREEM_API_KEY=$/m);
const dir=process.cwd()+'/dist/pro-local', contexts=[];
const sqlite=fs.globSync('worker/.wrangler/state/v3/d1/*/*.sqlite').find(s=>!s.endsWith('metadata.sqlite'));
assert.match(fs.readFileSync(dir+'/src/cloud.js','utf8'),/const API = "http:\/\/127\.0\.0\.1:8793"/);
assert.ok(sqlite,'Apply all local D1 migrations first');
const db=new DatabaseSync(sqlite);
const email='qa-'+Date.now()+'@example.org';
async function device(){
const ctx=await chromium.launchPersistentContext('',{channel:'chromium',executablePath:process.env.CHROME_PATH,headless:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
contexts.push(ctx);
const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:6000});
const deviceX=await require("./x-device.cjs")(ctx,sw);
const page=await ctx.newPage();page.setDefaultTimeout(5000);
page.on('pageerror',e=>console.error(e.message));
await page.goto('chrome-extension://'+new URL(sw.url()).host+'/src/pro.html');
const click=k=>page.locator('[data-action="'+k+'"]').click();
const wait=async k=>{try{await page.locator('[data-action="'+k+'"]').waitFor()}catch(e){console.log((await page.locator('body').innerText()).slice(0,280));throw e}};
await page.fill('[name=email]',email);await click('request');await wait('verify');
const {code}=db.prepare('SELECT code FROM dev_outbox WHERE email=?').get(email);
await page.fill('[name=code]',code);await click('verify');await wait('logout');
const op=async (action,params={})=>{const r=await page.evaluate(msg=>chrome.runtime.sendMessage(msg),{type:'xh:pro',scope:deviceX.scope,action,...params});if(!r.ok)throw new Error(r.error);return r.value};
return {sw,page,op,click,wait,...deviceX}}
function post(id){return {id:String(id),title:'Example '+id,author:'alice',url:'https://x.com/alice/status/'+id,media:['photo']}}
(async()=>{
const a=await device();console.log('OTP / session OK');
const uid=db.prepare('SELECT id FROM users WHERE email=?').get(email).id;
const ref=crypto.randomUUID();
db.prepare('INSERT INTO billing_intents VALUES (?,?,?,?)').run(ref,uid,'qa',Date.now());
const key=vars.match(/^CREEM_WEBHOOK_SECRET=(.+)$/m)[1];
const now=Date.now();
async function event(eventType,offset,mode="test"){
  const body=JSON.stringify({eventType,object:{
    id:'test'+ref,metadata:{xh_ref:ref},customer:'qa',product:'qa',mode,
    updated_at:new Date(now+offset).toISOString(),
    current_period_end_date:new Date(now+86400000).toISOString(),last_transaction_id:ref
  }});
  const resp=await fetch('http://127.0.0.1:8793/webhooks/creem',{
    method:'POST',body,headers:{'creem-signature':crypto.createHmac('sha256',key).update(body).digest('hex')}
  });
  return resp.status;
}
assert.equal(await event('subscription.paid',0,'prod'),400);
assert.equal((await a.op('refresh')).pro,false);
const other=await a.page.context().newPage();
await other.bringToFront();
assert.equal(await event('subscription.paid',0),200);
await a.page.bringToFront();
await a.wait('enable');
await other.close();
assert.equal(await a.page.locator('[name=mode]:checked').count(),0);
console.log('signed test event and automatic refresh on return OK');
await a.write('upsert',post(500));
assert.equal((await a.op('export')).history.length,0);
await a.page.check('[name=mode][value=future]');await a.click('enable');await a.wait('sync');
await a.write('upsert',post(600));
await assert.rejects(a.op('erase',{accountId:'wrong-account'}),/account_changed/);await a.op('sync');
assert.deepEqual((await a.op('export')).history.map(x=>x.id),['600']);console.log('explicit consent and future mode OK');
await a.page.reload();await a.wait('sync');
await a.switchTo("456");
assert.equal((await a.op("state")).mode,"off");
await a.write("upsert",{...post(600),title:"Other account"});
await a.op("enable",{mode:"all"});
assert.equal((await a.op("export")).history[0].title,"Other account");
await a.op("erase");
await a.switchTo("123");
assert.equal((await a.op("state")).mode,"future");
assert.equal((await a.op("export")).history[0].title,"Example 600");
console.log("Second X account independently enabled, synced and erased");
console.log('waiting for real OTP cooldown');await new Promise(r=>setTimeout(r,61000));
const b=await device();await b.write('upsert',post(700));await b.op('enable',{mode:'all'});
assert.deepEqual((await b.rows()).map(x=>x.id),['700','600']);
await a.op('sync');assert.equal((await a.rows()).length,3);
// Simulate an offline delete + revisit between syncs on device B.
await b.write('upsert',post(600),{source:'like'});
await b.op('sync');await a.op('sync');
assert.ok((await a.rows()).find(r=>r.id==='600').actions.likedAt);
await b.write('remove','600');
await b.write('upsert',post(600),{source:'view'});
await b.op('sync');await a.op('sync');
for(const device of [a,b]){
  const row=(await device.rows()).find(r=>r.id==='600');
  assert.deepEqual(row.sources,['view']);
  assert.equal(row.actions.likedAt,undefined);
}
console.log('delete + revisit cleared old interactions on both profiles');
await b.write('remove','600');
assert.equal(await event('subscription.paused',1000),200);
await assert.rejects(b.op('sync'),/pro_required/);
assert.equal((await b.op('state')).mode,'off');
assert.equal(await event('subscription.active',2000),200);
assert.equal((await b.op('refresh')).mode,'off');
assert.equal((await b.op('state')).deferredDeletes,1);
await b.page.reload();
await b.wait('enable');
assert.match(await b.page.locator('form[data-form=enable] [role=status]').innerText(), /1/);
await b.page.check('[name=mode][value=all]');
await b.click('enable');await b.wait('sync');
assert.equal((await b.op('state')).deferredDeletes,0);
assert.ok(!(await b.rows()).some(row=>row.id==='600'));
await a.op('sync');
console.log('pending delete survived subscription interruption and explicit re-enable');
assert.deepEqual((await a.rows()).map(x=>x.id),['700','500']);
await b.write('clear');await b.op('sync');await a.op('sync');
assert.deepEqual((await a.rows()).map(x=>x.id),['500']);
await b.write('upsert',post(800));await b.op('sync');await a.op('sync');
await b.op('erase');await assert.rejects(a.op('sync'),/cloud_erased/);
assert.equal((await a.op('state')).mode,'off');assert.equal((await a.rows()).length,2);
assert.equal((await b.op('export')).history.length,0);await b.op('logout');assert.equal((await b.op('state')).user,null);
console.log('two real Chrome profiles: restore, merge, delete, erase, signout OK');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{for(const c of contexts)await c.close();db.close()});
