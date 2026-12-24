import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

test("history badge sends a local entitlement label only, including after expiry", async()=>{
  let receive, expire, alarm, session;
  const messages = [];
  const event = {addListener(){}};
  const data = {};
  const viewers = {3:"123"};
  const chrome = {
    runtime:{id:"extension",onMessage:{addListener(fn){ receive=fn; }}},
    webNavigation:{onCompleted:event,onCommitted:event,onHistoryStateUpdated:event},
    alarms:{
      create(name,options){ alarm={name,...options}; },
      onAlarm:{addListener(fn){ expire=fn; }},
    },
    storage:{local:{
      async get(key){ return Array.isArray(key)?structuredClone(data):{[key]:structuredClone(data[key])}; },
      async set(changes){ Object.assign(data,structuredClone(changes)); },
    }},
    tabs:{
      query:async()=>Object.keys(viewers).map(id=>({id:Number(id)})),
      sendMessage:async(id,message)=>{
        messages.push([id,structuredClone(message)]);
        if (message?.type==="xh:viewer") {
          if (viewers[id]==null) throw new Error("unreachable");
          return viewers[id];
        }
      },
    },
  };
  const context = vm.createContext({
    chrome, URL, crypto, AbortSignal,
    importScripts(file){ vm.runInContext(readFileSync(new URL("../src/"+file,import.meta.url),"utf8"), context); },
    fetch(){ throw Error("Unexpected network access"); },
  });
  vm.runInContext(readFileSync(new URL("../src/background.js",import.meta.url),"utf8"), context);
  context.sessionStore = async()=>session;
  const read = ()=>new Promise(resolve=>{
    const sender={id:chrome.runtime.id,tab:{id:3},url:"https://x.com/home#xh-history"};
    assert.equal(receive({type:"xh:pro-badge"},sender,r=>resolve(structuredClone(r))),true);
  });
  assert.equal((await read()).status,"unknown");
  session={token:"private",user:{id:"alice",email:"private@example.org"},plan:{pro:false}};
  assert.equal((await read()).status,"upgrade");
  session.plan.pro=true;
  assert.equal((await read()).status,"unknown");
  session.plan.periodEnd=Date.now()+60000;
  const active = await read();
  assert.equal(active.status,"active");
  assert.equal(active.sync,"paused");
  assert.equal(JSON.stringify(active).includes("private"),false);
  data.xhSyncOptOut = {"123":true};
  assert.equal((await read()).sync,"off");
  delete data.xhSyncOptOut;
  viewers[4] = "456";
  assert.equal((await read()).sync,"paused");
  delete viewers[4];
  assert.equal(alarm.when,session.plan.periodEnd);
  session.plan.periodEnd=Date.now()-1;
  expire(alarm);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(messages.filter(([,message])=>message.type==="xh:badge-changed"),[[3,{type:"xh:badge-changed"}]]);
  assert.equal((await read()).status,"upgrade");
});
