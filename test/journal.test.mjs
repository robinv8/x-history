import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function device() {
  const data = {xhAccounts:{"123":"test","456":"other"}};
  const packets = [];
  const server = {viewer:"123",owner:"alice", epoch:"library", pro:true};
  const context = vm.createContext({
    crypto, URL, AbortSignal, xhCurrentAccount:async()=>server.viewer,remember:async()=>{},
    chrome:{
      storage:{local:{
        async get(key) { return Array.isArray(key)?structuredClone(data):{[key]: structuredClone(data[key])}; },
        async set(changes) { Object.assign(data,structuredClone(changes)); },
      }},
      alarms:{onAlarm:{addListener(){}},get(){},create(){},clear(){}},runtime:{},
    },
    async fetch(url, options) {
      const user = {id:server.owner};
      switch (new URL(url).pathname) {
        case "/auth/verify": return Response.json({user,token:"local"});
        case "/logout": return Response.json({});
        case "/me": return Response.json({user,pro:server.pro});
        case "/cloud": return Response.json({accounts:[]});
        case "/v2/sync": {
          const xAccount=options.headers["X-XH-Account"];
          assert.equal(xAccount,server.viewer);
          const packet = JSON.parse(options.body);
          if (!packet.epoch) return Response.json({xAccount,epoch:server.epoch});
          packets.push(packet);
          if (server.respond) return server.respond(packet);
          return Response.json({xAccount,rows:[],cursor:packet.cursor+1,more:false});
        }
        default: throw new Error("Unexpected request");
      }
    },
  });
  for (const file of ["storage","cloud"]) {
    vm.runInContext(readFileSync(new URL("../src/"+file+".js",import.meta.url),"utf8"),context);
  }
  vm.runInContext(`
    let session = null;
    sessionStore = async function(value) {
      if (arguments.length) session = value;
      return session;
    };
    let writes = Promise.resolve();
    function queueWrite(fn) { return writes = writes.then(fn); }
  `,context);
  const run = (action,mode="future",scope=server.viewer)=>context.queuePro({action,mode,scope});
  const visit = (id="1",title="secret snippet",source="like") =>
    context.queueWrite(()=>context.xhScoped(server.viewer).upsert(
      {id,url:"https://x.com/alice/status/"+id,title,author:"alice"},{source}));
  const remove = () => context.queueWrite(()=>context.xhScoped(server.viewer).remove("1"));
  return {data,packets,server,run,visit,remove};
}

for (const reason of [401,403,"lapsed"]) {
  test("replay only paused deletes after explicit re-enable: "+reason, async()=>{
    const {run,visit,remove,server,packets,data} = device();
    await run("verify");
    await visit();
    await run("sync");
    await remove();
    const deletion = data["xhJournal:123"].pending["1"].resetId;
    await visit("2");
    if (reason === "lapsed") {
      server.pro = false;
      await run("refresh");
      server.pro = true;
    } else {
      server.respond = () => Response.json({error:"expired"},{status:reason});
      await assert.rejects(run("sync"),/expired/);
      delete server.respond;
    }
    assert.ok(!JSON.stringify(data["xhJournal:123"]).includes("secret snippet"));
    packets.length = 0;
    if (reason === 401) {
      assert.equal((await run("state")).deferredDeletes,0);
      await run("verify");
    } else {
      await run("refresh");
    }
    if (!packets.length) await run("enable","all");
    if (!packets.length) await run("sync");
    assert.equal(packets[0].changes.length,1);
    const change = packets[0].changes[0];
    assert.equal(change.id,"1");
    assert.equal(change.item,null);
    assert.ok(deletion);
    assert.equal(change.resetId,deletion);
    assert.deepEqual(data["xhJournal:123"].deferred,[]);
  });
}

test("another account cannot replay pending deletes and a new epoch invalidates them",async()=>{
  const {run,visit,remove,server,packets,data} = device();
  await run("verify");
  await visit();
  await visit("2","keep local");
  await remove();
  server.respond = () => Response.json({error:"expired"},{status:401});
  await assert.rejects(run("sync"));
  delete server.respond;
  server.owner = "bob";
  await run("verify");
  assert.equal((await run("state")).deferredDeletes,0);
  assert.equal((await run("state")).needsMergeConfirm,true);
  await run("enable","all");
  assert.equal(packets.at(-1).changes.some(change => change.id==="1" && change.item===null), false);
  assert.equal(data["xhJournal:123"].deferred[0].owner,"alice");
  await run("logout");
  server.owner = "alice";
  server.epoch = "replacement";
  await run("verify");
  assert.equal((await run("state")).needsMergeConfirm, true);
  await run("enable","all");
  assert.equal(packets.at(-1).changes.some(change => change.id==="1" && change.item===null), false);
  assert.deepEqual(data["xhJournal:123"].deferred,[]);
});

for (const mode of ["future","all"]) {
  for (const inflight of [false,true]) {
    test(mode+" revisit coalesces reset until acknowledged, inflight="+inflight,async()=>{
      const {run,visit,remove,server,packets,data} = device();
      await run("verify");
      if (mode === "future") {
        await run("disable");
        await run("enable","future");
      }
      await visit();
      await run("sync");
      await remove();
      const deletion = data["xhJournal:123"].pending["1"].resetId;
      const revisit = async()=>{
        await visit("1","new","detail");
        await visit("1","newer","view");
      };
      if (inflight) {
        server.respond = async packet=>{
          delete server.respond;
          assert.equal(packet.changes[0].item,null);
          await revisit();
          return Response.json({xAccount:"123",rows:[{id:"1",item:null}],cursor:2,more:false});
        };
      } else await revisit();
      await run("sync");
      const change = packets.at(-1).changes[0];
      assert.equal(change.reset,true);
      assert.equal(change.resetId,deletion);
      assert.equal(change.item.title,"newer");
      assert.deepEqual(change.item.sources,["detail","view"]);
      assert.deepEqual(data["xhJournal:123"].pending,{});
      await visit();
      assert.equal(data["xhJournal:123"].pending["1"].reset,undefined);
    });
  }
}

test("remote reset replaces managed metadata instead of merging prior likes",async()=>{
  const {run,visit,server,data} = device();
  await run("verify");
  await visit();
  await run("sync");
  const item = {id:"1",title:"new",visitedAt:123,actions:{viewedAt:123},sources:["view"]};
  server.respond = () => Response.json({xAccount:"123",rows:[{id:"1",item,reset:true}],cursor:3,more:false});
  await run("sync");
  const [row] = data["xHistory:123"].status;
  assert.equal(row.title,"new");
  assert.deepEqual(row.actions,{viewedAt:123});
  assert.deepEqual(row.sources,["view"]);
});

test("revisit between delete acknowledgement and the next download page retains reset token",async()=>{
  const {run,visit,remove,server,packets,data} = device();
  await run("verify");
  await visit();
  await remove();
  const token = data["xhJournal:123"].pending["1"].resetId;
  server.respond = async () => {
    server.respond = async () => {
      delete server.respond;
      await visit("1","returned","detail");
      return Response.json({xAccount:"123",rows:[{id:"1",item:null}],cursor:3,more:false});
    };
    return Response.json({xAccount:"123",rows:[],cursor:2,more:true});
  };
  await run("sync");
  const change = packets.at(-1).changes[0];
  assert.equal(change.reset,true);
  assert.equal(change.resetId,token);
  assert.equal(data["xhJournal:123"].unreadResets,undefined);
});

test("X accounts on one subscription keep separate opt-ins and queues",async()=>{
  const {run,visit,server,packets,data}=device();
  data.xHistory=[{id:"9",title:"archive"}];
  data.xhJournal={mode:"all",owner:"alice"};
  await run("verify");
  await visit("1","A");
  server.viewer=null;
  await assert.rejects(run("sync","all","123"),/x_account_changed/);
  server.viewer="456";
  await assert.rejects(run("sync","all","123"),/x_account_changed/);
  assert.equal((await run("state")).mode,"all");
  await visit("1","B");
  await run("sync");
  assert.deepEqual(packets.at(-1).changes.map(c=>c.item.title),["B"]);
  await run("disable");
  server.viewer="123";
  await run("sync");
  assert.deepEqual(packets.at(-1).changes.map(c=>c.item.title),["A"]);
  await run("logout");
  assert.ok(!data["xhJournal:123"].mode);
});
