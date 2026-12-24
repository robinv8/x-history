import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {sync,purgeExpired} from "../worker/sync.mjs";

function setup() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../worker/migrations/",import.meta.url);
  for (const name of readdirSync(dir).sort()) db.exec(readFileSync(new URL(name,dir),"utf8"));
  db.exec("INSERT INTO users(id,email) VALUES ('a','a@test.example'),('b','b@test.example')");
  const env = { DB:{
    prepare(sql) {
      const statement = db.prepare(sql);
      let args = [];
      return {
        bind(...params) { args=params; return this; },
        run() { return {meta:statement.run(...args)}; },
        all() { return {results:statement.all(...args)}; },
        first() { return statement.get(...args); },
      };
    },
    batch(stmts) { return stmts.map(s=>s.run()); },
  }};
  async function call(body={},path="/sync",id="a",pro=true,account,method=path.endsWith("/cloud")?"DELETE":"POST") {
    const req = new Request("https://test.example"+path,{
      method,body:method==="GET"?undefined:JSON.stringify(body),
      headers:account===undefined?{}:{"X-XH-Account":account},
    });
    const res = await sync(req,env,{id},{pro});
    return {status:res.status,...await res.json()};
  }
  return {call,db,env};
}
const change = (id,tag="like",at=123) => ({
  id:String(id),base:0,item:{title:"Example",author:"alice",visitedAt:at,
    media:["photo"],sources:[tag],url:"https://example.org",actions:{likedAt:at}}
});

test("isolated libraries, active entitlement, no upload before handshake",async()=>{
  const {call}=setup();
  assert.equal((await call({},"/sync","a",false)).status,403);
  assert.equal((await call({changes:[change(1)]})).status,410);
  const {epoch}=await call();
  assert.equal((await call({epoch,changes:[change(1)]},"/sync","b")).status,410);
  assert.equal((await call({epoch,changes:[change("bad")]})).status,400);
  const res=await call({epoch,changes:[change(1)]});
  assert.equal(res.rows[0].item.url,"https://x.com/alice/status/1");
  assert.equal((await call({},"/export","b")).rows.length,0);
  assert.equal((await call({},"/export","a",false)).rows.length,1);
});

test("incremental merge, retry, offline edits, delete and explicit revisit",async()=>{
  const {call}=setup();
  const {epoch}=await call();
  const one=await call({epoch,changes:[change(5)]});
  const replay=await call({epoch,cursor:one.cursor,changes:[change(5)]});
  assert.deepEqual(replay.rows,[]);
  const two=await call({epoch,changes:[change(5,"detail",400)]});
  assert.deepEqual(two.rows[0].item.sources,["like","detail"]);
  assert.equal(two.rows[0].item.firstSeenAt,123);
  const del=await call({epoch,changes:[{id:"5",item:null,base:0}]});
  const stale=await call({epoch,changes:[change(5)]});
  assert.equal(stale.rows[0].item,null);
  const revisit={...change(5),base:del.cursor};
  assert.equal((await call({epoch,cursor:del.cursor,changes:[revisit]})).rows[0].item.id,"5");
  await call({},"/cloud");
  assert.equal((await call({epoch,changes:[change(5)]})).status,410);
  assert.notEqual((await call()).epoch,epoch);
  assert.deepEqual((await call({},"/export")).rows,[]);
});

test("pagination and 30 day expiry cleanup",async()=>{
  const {call,env,db}=setup();
  const {epoch}=await call();
  for (let n=0;n<3;n++) await call({epoch,changes:Array.from({length:40},(_,i)=>change(n*40+i+1))});
  const first=await call({epoch});
  assert.equal(first.rows.length,100);
  assert.ok(first.more);
  assert.equal((await call({epoch,cursor:first.cursor})).rows.length,20);
  db.prepare("INSERT INTO subscriptions VALUES ('s','a','c','p','expired',0,?,'t')")
    .run(Date.now()-29*86400000);
  await purgeExpired(env);
  assert.equal((await call({},"/export")).rows.length,100);
  db.exec("UPDATE subscriptions SET paid_until=1");
  await purgeExpired(env);
  assert.equal((await call({},"/export")).rows.length,0);
});

test("a delete and revisit replaces old interactions on every device, including offline clients",async()=>{
  const {call}=setup();
  const {epoch}=await call();
  const old=await call({epoch,changes:[change(44)]});
  const fresh={...change(44,"detail",500),reset:true,resetId:crypto.randomUUID(),base:old.cursor};
  const update=await call({epoch,cursor:old.cursor,changes:[fresh]});
  assert.equal(update.rows[0].reset,true);
  assert.deepEqual(update.rows[0].item.sources,["detail"]);
  assert.equal(update.rows[0].item.firstSeenAt,500);
  assert.deepEqual(update.rows[0].item.actions,{});
  const later={...change(44,"reply",600),base:update.cursor};
  const edit=await call({epoch,cursor:update.cursor,changes:[later]});
  assert.equal(edit.rows[0].reset,false);
  const retry=await call({epoch,cursor:old.cursor,changes:[fresh]});
  assert.equal(retry.rows[0].reset,true);
  assert.deepEqual(retry.rows[0].item.sources,["detail","reply"]);
  const stale=await call({epoch,changes:[change(44)]});
  assert.deepEqual(stale.rows[0].item.sources,["detail","reply"]);
  assert.equal(stale.cursor,edit.cursor);
});

test("revisit while deletion is in flight survives late delete retry",async()=>{
  const {call}=setup();
  const {epoch}=await call();
  const resetId=crypto.randomUUID();
  const del={id:"21",item:null,base:0,resetId};
  await call({epoch,changes:[change(21)]});
  await call({epoch,changes:[del]});
  const edit={...change(21,"view",500),reset:true,resetId};
  const fresh=await call({epoch,changes:[edit]});
  assert.deepEqual(fresh.rows[0].item.sources,["view"]);
  const replay=await call({epoch,changes:[del]});
  assert.equal(replay.cursor,fresh.cursor);
  assert.equal(replay.rows[0].item.firstSeenAt,500);
});

test("v2 requires an unambiguous X ID and cannot fall back to legacy data", async()=>{
  const {call}=setup();
  for (const account of [undefined,"","0","01","-1","1.0","1, 2","123456789012345678901","all","legacy"]) {
    for(const path of ["/v2/cloud","/v2/sync","/v2/export"]) {
      assert.equal((await call({},path,"a",true,account)).status,400);
    }
  }
  for(const path of ["/cloud","/export","/sync"]) assert.equal((await call({},path,"a",true,"1")).status,400);
  assert.equal((await call({},"/v2/sync","a",false,"1")).status,403);
  assert.deepEqual(await call({},"/cloud","a",true,undefined,"GET"),{status:200,accounts:[],legacy:false});
});

test("same post across X IDs, archive, and Pro owners has independent edits, epochs, deletes and expiry", async()=>{
  const {call,db,env}=setup();
  const x="12345678901234567890",y="12345678901234567891";
  const library=(account,uid="a")=>({
    sync:body=>call(body,"/v2/sync",uid,true,account),
    read:async()=> (await call({},"/v2/export",uid,false,account)).rows,
    erase:()=>call({},"/v2/cloud",uid,false,account),
  });
  const list=uid=>call({},"/cloud",uid,false,undefined,"GET");
  const a=library(x),b=library(y),other=library(x,"b");
  const legacy=await call();
  await call({epoch:legacy.epoch,changes:[change(10,"reply")]});
  const {epoch,xAccount}=await a.sync();
  assert.equal(xAccount,x);
  const second=await b.sync(),third=await other.sync();
  await a.sync({epoch,changes:[change(10,"like")]});
  await b.sync({epoch:second.epoch,changes:[change(10,"detail")]});
  await other.sync({epoch:third.epoch,changes:[change(10,"repost")]});
  assert.deepEqual(await list("a"),{status:200,accounts:[x,y],legacy:true});
  assert.deepEqual(await list("b"),{status:200,accounts:[x],legacy:false});
  assert.equal((await b.sync({epoch})).status,410);
  assert.equal((await other.sync({epoch})).status,410);
  assert.deepEqual((await a.read())[0].item.sources,["like"]);
  assert.deepEqual((await call({},"/export")).rows[0].item.sources,["reply"]);
  const del=await a.sync({epoch,changes:[{id:"10",base:0,item:null}]});
  assert.equal(del.rows[0].reset,true);
  assert.deepEqual(await a.read(),[]);
  assert.deepEqual((await b.read())[0].item.sources,["detail"]);
  assert.deepEqual((await other.read())[0].item.sources,["repost"]);
  await a.erase();
  assert.equal((await a.sync({epoch})).status,410);
  assert.equal((await b.sync({})).epoch,second.epoch);
  assert.deepEqual(await list("a"),{status:200,accounts:[y],legacy:true});
  db.exec("INSERT INTO subscriptions VALUES ('s','a','c','p','expired',0,1,'t')");
  await purgeExpired(env);
  assert.deepEqual(await list("a"),{status:200,accounts:[],legacy:false});
  assert.equal((await b.read()).length,0);
  assert.equal((await other.read()).length,1);
});

test("an optimistic write conflict retries only the affected X library",async()=>{
  const {call,db,env}=setup();
  const write=(x,body={})=>call(body,"/v2/sync","a",true,x);
  const a=await write("1"),b=await write("2");
  const batch=env.DB.batch;
  env.DB.batch=ops=>{
    db.exec("UPDATE scoped_libraries SET version=version+1 WHERE x_account='1'");
    return batch(ops);
  };
  const delta={epoch:a.epoch,changes:[change(1)]};
  assert.equal((await write("1",delta)).status,409);
  assert.deepEqual((await write("1",{epoch:a.epoch})).rows,[]);
  assert.equal((await write("2",{...delta,epoch:b.epoch})).status,200);
  env.DB.batch=batch;
  assert.equal((await write("1",delta)).status,200);
});
