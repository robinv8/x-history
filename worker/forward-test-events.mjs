// From worker/ run node --env-file=.dev.vars.creem forward-test-events.mjs
// Only forward signed sandbox events to the fixed loopback Worker.
import assert from "node:assert/strict";
const {CREEM_MODE,CREEM_API_KEY:key,XH_TEST_HOOK:hook}=process.env;
assert.ok(CREEM_MODE==="test" && key?.startsWith("creem_test_") && /^[a-zA-Z0-9_-]+$/.test(hook||""),"Missing test configuration");
const base="https://test-api.creem.io/v1/webhooks/"+hook+"/events/";
const headers={"x-api-key":key,"Content-Type":"application/json"};
const queue=await fetch(base+"pending",{headers,redirect:"error"});
if(!queue.ok)throw Error("Creem queue HTTP "+queue.status);
const {items}=await queue.json();
console.log(items.length,"pending");
for(const event of items) {
  const incoming=new Headers(event.headers);
  const signature=incoming.get("creem-signature");
  assert.ok(signature && typeof event.body==="string");
  const result=await fetch("http://127.0.0.1:8793/webhooks/creem",{
    method:"POST",headers:{"creem-signature":signature,"Content-Type":"application/json"},
    redirect:"error",body:event.body
  });
  console.log(event.event_type,result.status);
  if (!result.ok) throw Error("Event not accepted. Retained for retry.");
  const ack=await fetch(base+encodeURIComponent(event.id)+"/ack",{
    method:"POST",headers,redirect:"error",body:JSON.stringify({status_code:result.status})
  });
  if (!ack.ok) throw Error("Acknowledgement HTTP "+ack.status);
}
