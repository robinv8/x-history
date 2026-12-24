import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

test("history badge sends a local entitlement label only, including after expiry", async()=>{
  let receive, expire, alarm, session;
  const messages = [];
  const event = {addListener(){}};
  const chrome = {
    runtime:{id:"extension",onMessage:{addListener(fn){ receive=fn; }}},
    webNavigation:{onCompleted:event,onCommitted:event,onHistoryStateUpdated:event},
    alarms:{
      create(name,options){ alarm={name,...options}; },
      onAlarm:{addListener(fn){ expire=fn; }},
    },
    tabs:{
      query:async()=>[{id:3}],
      sendMessage:async(id,message)=>messages.push([id,structuredClone(message)]),
    },
  };
  vm.runInNewContext(readFileSync(new URL("../src/background.js",import.meta.url),"utf8"),{
    chrome, URL, importScripts(){}, sessionStore:async()=>session,
    fetch(){ throw Error("Unexpected network access"); },
  });
  const read = ()=>new Promise(resolve=>{
    const sender={id:chrome.runtime.id,tab:{id:3},url:"https://x.com/home#xh-history"};
    assert.equal(receive({type:"xh:pro-badge"},sender,r=>resolve(structuredClone(r))),true);
  });
  assert.equal((await read()).status,"unknown");
  session={token:"private",user:{email:"private@example.org"},plan:{pro:false}};
  assert.equal((await read()).status,"upgrade");
  session.plan.pro=true;
  assert.equal((await read()).status,"unknown");
  session.plan.periodEnd=Date.now()+60000;
  const active = await read();
  assert.equal(active.status,"active");
  assert.equal(active.sync,"paused");
  assert.equal(JSON.stringify(active).includes("private"),false);
  assert.equal(alarm.when,session.plan.periodEnd);
  session.plan.periodEnd=Date.now()-1;
  expire(alarm);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(messages.filter(([,message])=>message.type==="xh:badge-changed"),[[3,{type:"xh:badge-changed"}]]);
  assert.equal((await read()).status,"upgrade");
});
