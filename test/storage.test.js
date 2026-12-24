const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function environment(seed, quota, extra) {
  const run = (file, ctx) => vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../src", file), "utf8"), ctx,
  );
  let listener;
  let store = { "xHistory:123": seed, ...extra };
  let active = "123";
  const local = {
    QUOTA_BYTES: quota,
    async get() { return structuredClone(store); },
    async set(data) {
      const next = { ...store, ...structuredClone(data) };
      if (Buffer.byteLength(JSON.stringify(next)) > quota) throw new Error("QUOTA_BYTES exceeded");
      store = next;
    },
    async remove(key) {
      for (const name of [].concat(key)) delete store[name];
    },
  };
  const runtime = {
    id: "test",
    onMessage: { addListener(fn) { listener ??= fn; } },
    sendMessage(message) {
      return new Promise((resolve) => {
        assert.equal(listener(structuredClone(message), { id: "test",tab:{id:1} }, resolve), true);
      });
    },
  };
  const event = { addListener() {} };
  const chrome = {
    storage: { local }, runtime, tabs:{sendMessage:async()=>active},
    webNavigation: { onHistoryStateUpdated: event, onCompleted: event, onCommitted: event },
  };
  const worker = vm.createContext({ chrome, TextEncoder, importScripts: file => run(file, worker) });
  run("background.js", worker);
  const open = () => {
    const tab = vm.createContext({ chrome, Event, queueMicrotask,window:{dispatchEvent(){}},
      MutationObserver:class {observe(){}}, document: {querySelectorAll:()=>active?[{
        textContent:"@demo",querySelectorAll:()=>[{getAttribute:()=>"UserAvatar-Container-"+active}],
      }]:[]} });
    run("storage.js", tab);
    return tab.XHistoryStorage;
  };
  open.switch=id=>active=id;
  open.isFull = () => store.xHistoryFull;
  open.snapshot = () => structuredClone(store);
  return open;
}

const post = id => ({ id: String(id), url: "https://x.com/test/status/" + id });

test("legacy rows survive migration and simultaneous tab writes merge metadata", async () => {
  const tab = environment([{ ...post(1), visitedAt: 10 }], undefined, { xHistory:[post(99)] });
  const a = tab(), b = tab();
  await Promise.all([
    a.upsert({ ...post(1), media: ["photo"] }, { source: "like", at: 20 }),
    b.upsert(post(2), { at: 30 }),
    b.upsert({ ...post(1), media: ["video", "other"] }, { source: "view", bump: false, at: 40 }),
  ]);
  const rows = structuredClone(await a.getAll());
  const [latest, older] = rows;
  assert.equal(latest.id, "2");
  assert.deepEqual(latest.media, []);
  assert.deepEqual(older.media, ["photo", "video"]);
  assert.deepEqual(older.sources, ["detail", "like", "view"]);
  assert.equal(older.visitedAt, 20);
  assert.equal(older.firstSeenAt, 10);
  assert.equal(older.actions.viewedAt, 40);
  assert.equal(rows.some(row => row.id === "99"), false);
  assert.equal(tab.snapshot().xHistory[0].id, "99");
  await Promise.all([a.remove(2), b.upsert(post(3))]);
  assert.deepEqual(structuredClone(await a.getAll()).map(row => row.id), ["3", "1"]);
  assert.equal((await a.getAll("legacy"))[0].id, "99");
  await b.clear();
  assert.equal((await a.getAll()).length, 0);
  assert.equal((await a.getAll("legacy"))[0].id, "99");
});

test("does not evict by count even past 2000 entries", async () => {
  const tab = environment({ status: Array.from({ length: 2000 }, (_, i) => post(2000 - i)) })();
  await tab.upsert(post(2001));
  const rows = await tab.getAll();
  assert.equal(rows.length, 2001);
  assert.equal(rows.at(-1).id, "1");
});

test("quota failure keeps all existing rows and deletion restores writes", async () => {
  const open = environment([], 1024);
  const tab = open();
  await tab.upsert({ ...post(1), title: "文".repeat(100) });
  await assert.rejects(tab.upsert({ ...post(2), title: "文".repeat(100) }), /QUOTA_BYTES/);
  assert.equal(open.isFull(), true);
  assert.equal((await tab.getAll())[0].id, "1");
  await tab.remove(1);
  assert.equal(open.isFull(), false);
  await tab.upsert(post(3));
  assert.equal((await tab.getAll())[0].id, "3");
});

test("switch, unknown identity, archive and identical post IDs stay independent",async()=>{
  const open=environment([], undefined, {xhAccounts:{"123":"demo","456":"other"}, xHistory:[post(99)]}),tab=open();
  await tab.upsert(post(1),{source:"like"});
  const stale=tab.upsert(post(2));
  open.switch("456");
  await stale;
  assert.equal((await tab.getAll()).length,0);
  await tab.upsert(post(1),{source:"bookmark"});
  assert.deepEqual(structuredClone((await tab.getAll())[0].sources),["bookmark"]);
  assert.deepEqual(structuredClone((await tab.getAll("123"))[0].sources),["like"]);
  assert.equal((await tab.getAll("123")).length,1);
  assert.equal((await tab.getAll("all")).length,3);
  await tab.clear("456");
  open.switch(null);
  assert.equal(await tab.upsert(post(3)),null);
  assert.equal((await tab.getAll()).length,0);
  assert.equal((await tab.getAll("legacy"))[0].id,"99");
  assert.equal((await tab.getAll("all")).length,2);
  await assert.rejects(tab.clear("all"));
});

test("new sidebar pauses through either order of account changes",async()=>{
  let handle="alice",profile="alice",id="123",query,onCookie;
  const sidebar={querySelector:()=>true,querySelectorAll:()=>[{origin:"https://x.com",pathname:"/"+profile}]};
  const menu={parentElement:{parentElement:sidebar},querySelectorAll:()=>[{textContent:"@"+handle}]};
  const tab=vm.createContext({
    Event,queueMicrotask,location:{origin:"https://x.com"},MutationObserver:class{observe(){}},
    document:{querySelectorAll:s=>s.startsWith("button")?[menu]:[]},
    window:{dispatchEvent(){},addEventListener(){}},
    chrome:{runtime:{onMessage:{addListener:f=>query=f},sendMessage:async()=>{}}},
    cookieStore:{addEventListener(type,fn){onCookie=fn},get:async k=>{assert.equal(k,"twid");return {value:"u%3D"+id}}}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/storage.js"),"utf8"),tab);
  const read=()=>new Promise(resolve=>query({type:"xh:viewer"},null,resolve));
  assert.equal(await read(),"123");
  onCookie({changed:[{name:"twid",value:"u%3D123"}],deleted:[]});
  assert.equal(tab.XHistoryStorage.current(),"123","Cookie renewal keeps the confirmed viewer");
  id="456";
  onCookie({changed:[{name:"twid",value:"u%3D456"}],deleted:[]});
  assert.equal(tab.XHistoryStorage.current(),null,"Different ID pauses immediately");
  assert.equal(await read(),null);
  handle="bob";
  assert.equal(await read(),null);
  profile="bob";
  assert.equal(await read(),"456");
  handle=profile="alice";
  assert.equal(await read(),null);
  id="123";
  assert.equal(await read(),"123");
  id="invalid";
  assert.equal(await read(),null);
});
