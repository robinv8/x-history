import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { billing, entitlement } from "../worker/billing.mjs";

function setup(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('a'),('b')");
  sqlite.exec(readFileSync(new URL("../worker/migrations/0002_billing.sql", import.meta.url),"utf8"));
  sqlite.exec(readFileSync(new URL("../worker/migrations/0005_partial_refunds.sql", import.meta.url),"utf8"));
  const env = {
    CREEM_API_KEY:"creem_test_fixture", CREEM_WEBHOOK_SECRET:"secret", CREEM_PRODUCT_YEARLY:"year",
    CREEM_PRODUCT_MONTHLY:"month", DB:{
      prepare:sql=>({bind:(...args)=>({
        first:()=>sqlite.prepare(sql).get(...args),run:()=>sqlite.prepare(sql).run(...args),
      })}),
      batch:ops=>ops.forEach(op=>op.run()),
    },
  };
  const user = {id:"a", email:"a@example.org"};
  const calls = [];
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    calls.push({url,body:opts.body && JSON.parse(opts.body)});
    const live = env.CREEM_MODE === "live";
    assert.equal(new URL(url).hostname, live ? "api.creem.io" : "test-api.creem.io");
    assert.equal(opts.headers["x-api-key"], live ? "creem_fixture" : "creem_test_fixture");
    if (url.endsWith("customers?customer_id=cust")) return Response.json({id:"cust",email:user.email});
    if (url.endsWith("customers/billing")) return Response.json({customer_portal_link:"https://creem.io/portal"});
    return Response.json({checkout_url:"https://checkout.creem.io/buy"});
  });
  const post = (path,data,account=user)=>billing(new Request("https://example.org/"+path,
    {method:"POST",body:JSON.stringify(data)}),env,account);
  const send = (type,object,secret="secret")=>{
    const body = JSON.stringify({eventType:type,object});
    const sig = createHmac("sha256",secret).update(body).digest("hex");
    return billing(new Request("https://example.org/webhooks/creem",{
      method:"POST",body,headers:{"creem-signature":sig},
    }),env,null);
  };
  const now = Date.now();
  const sub = async()=>{
    const result = await post("checkout",{plan:"yearly",user_id:"b"});
    assert.equal((await result.json()).url,"https://checkout.creem.io/buy");
    const {metadata,product_id} = calls.at(-1).body;
    assert.equal(product_id,"year");
    return {id:"sub",metadata,product:{id:"year"},customer:{id:"cust"},last_transaction_id:"tx",
      current_period_end_date:new Date(now+86400000),updated_at:new Date(now)};
  };
  return {send,post,sub,now,calls,env,access:(uid="a")=>entitlement(env,uid)};
}

test("billing ties checkout and portal to the authenticated owner only",async t=>{
  const {post,send,sub,access,calls}=setup(t);
  assert.equal((await post("checkout",{plan:"other"})).status,400);
  const obj = await sub();
  assert.equal((await send("subscription.paid",obj,"wrong")).status,401);
  await send("subscription.paid",{...obj,metadata:{userId:"b"}});
  assert.equal((await access()).pro,false);
  assert.equal((await send("subscription.paid",{...obj,product:"month"})).status,409);
  await send("subscription.active",obj);
  assert.equal((await access()).pro,false);
  await send("subscription.paid",obj);
  assert.equal((await access()).pro,true);
  assert.equal((await access("b")).pro,false);
  assert.equal((await post("checkout",{plan:"monthly"})).status,409);
  assert.equal((await post("portal",{}, {id:"b"})).status,404);
  assert.equal((await post("portal",{}, {id:"a",email:"new@example.org"})).status,403);
  assert.equal((await (await post("portal",{})).json()).url,"https://creem.io/portal");
  assert.deepEqual(calls.at(-1).body,{customer_id:"cust"});
});

test("retries and late payment events cannot revert scheduled cancellation or expiry",async t=>{
  const {send,sub,now,access}=setup(t);
  const obj=await sub();
  await send("subscription.scheduled_cancel",{...obj,updated_at:new Date(now+1)});
  await send("subscription.paid",obj);
  await send("subscription.paid",obj);
  assert.equal((await access()).status,"scheduled_cancel");
  assert.equal((await access()).pro,true);
  await send("subscription.expired",{...obj,updated_at:new Date(now+2)});
  await send("subscription.paid",obj);
  assert.equal((await access()).pro,false);
  assert.equal((await access()).periodEnd,+obj.current_period_end_date);
});

test("refund before payment, partial refund, renewal, old refund and immediate cancel",async t=>{
  const {send,sub,now,access}=setup(t);
  const obj=await sub();
  const refund={subscription:obj,status:"succeeded",refund_amount:100,transaction:{id:"tx",amount_paid:100}};
  await send("refund.created",refund);
  await send("subscription.paid",obj);
  assert.equal((await access()).status,"refunded");
  const next={...obj,last_transaction_id:"tx2",updated_at:new Date(now+1),current_period_end_date:new Date(now+172800000)};
  await send("subscription.paid",next);
  await send("refund.created",refund);
  await send("refund.created",{...refund,refund_amount:50,transaction:{id:"tx2",amount_paid:100}});
  assert.equal((await access()).pro,true);
  await send("subscription.canceled",{...next,updated_at:new Date(now+2)});
  assert.equal((await access()).pro,false);
});

test("split refunds count each refund once and only revoke their own invoice",async t=>{
  const {send,sub,now,access}=setup(t);
  const obj=await sub();
  await send("subscription.paid",obj);
  const part={id:"first",subscription:obj,status:"succeeded",refund_amount:1399,
    transaction:{id:"tx",amount_paid:1499,refunded_amount:null}};
  const rest={...part,id:"second",refund_amount:100};
  await send("refund.created",part);
  await send("refund.created",part);
  await send("refund.created",{...rest,status:"pending"});
  assert.equal((await access()).pro,true);
  await send("refund.created",rest);
  assert.equal((await access()).status,"refunded");
  await send("subscription.paid",{...obj,last_transaction_id:"tx2",
    updated_at:new Date(now+1),current_period_end_date:new Date(now+172800000)});
  await send("refund.created",rest);
  await send("refund.created",{...part,id:"third",transaction:{...part.transaction,id:"tx2"}});
  assert.equal((await access()).pro,true);
  await send("refund.created",{...rest,id:"fourth",transaction:{id:"tx2",amount_paid:1499,refunded_amount:1499}});
  assert.equal((await access()).status,"refunded");
});

test("expiry is enforced even if webhook delivery fails",async t=>{
  const {send,sub,now,access}=setup(t);
  await send("subscription.paid",{...await sub(),current_period_end_date:new Date(now-1)});
  assert.equal((await access()).status,"expired");
  assert.equal((await access()).pro,false);
});

test("invalid credentials or environment disable checkout, portal and signed events",async t=>{
  const {post,send,sub,calls,env,access}=setup(t);
  const obj=await sub();
  for (const [mode,key] of [
    ["test","creem_fixture"],[undefined,"creem_fixture"],["live","creem_test_fixture"],
    ["test","creem_test_"],["live"," creem_test_fixture"],["test","not-an-api-key"],["live",""],
    ["sandbox","creem_test_fixture"],["","creem_fixture"],["prod","creem_fixture"],
  ]) {
    env.CREEM_MODE=mode;
    env.CREEM_API_KEY=key;
    for (const response of [await post("checkout",{plan:"yearly"}),await post("portal",{}),
      await send("subscription.paid",obj)]) {
      assert.equal(response.status,503);
      assert.equal((await response.json()).error,"billing_mode_mismatch");
    }
  }
  assert.equal(calls.length,1);
  assert.equal((await access()).pro,false);
});

for (const mode of ["test","live"]) {
  test(mode+" accepts only the correct signed Creem mode on payments and refunds",async t=>{
    const {post,send,sub,env,access}=setup(t);
    env.CREEM_MODE=mode;
    const expected=mode==="live" ? "prod" : "test";
    const other=mode==="live" ? "test" : "prod";
    if (mode==="live") env.CREEM_API_KEY="creem_fixture";
    const obj={...await sub(),mode:expected};
    for (const invalid of [other,"sandbox","local",null,"live"]) {
      assert.equal((await send("subscription.paid",{...obj,mode:invalid})).status,400);
    }
    assert.equal((await send("subscription.paid",{...obj,product:{id:"year",mode:other}})).status,400);
    assert.equal((await access()).pro,false);
    assert.equal((await send("subscription.paid",obj)).status,200);
    assert.equal((await post("portal",{})).status,200);
    const refund={mode:expected,subscription:{...obj,mode:other},status:"succeeded",
      refund_amount:100,transaction:{id:"tx",amount_paid:100}};
    assert.equal((await send("refund.created",refund)).status,400);
    assert.equal((await access()).pro,true);
  });
}

test("offline fixture accepts a signed test event without an outbound API key",async t=>{
  const {post,send,sub,calls,env,access}=setup(t);
  const obj=await sub();
  env.CREEM_API_KEY="";
  assert.equal((await send("subscription.paid",{...obj,mode:"test"})).status,200);
  assert.equal((await access()).pro,true);
  assert.equal((await post("portal",{})).status,503);
  assert.equal((await post("checkout",{plan:"monthly"})).status,503);
  assert.equal(calls.length,1);
});

test("Worker refuses an upstream redirect before exposing a checkout URL",async t=>{
  const {post}=setup(t);
  const attempts=[];
  globalThis.fetch.mock.mockImplementation(async(url,opts)=>{
    attempts.push(opts.redirect);
    return Response.redirect("https://example.invalid/untrusted",307);
  });
  const response=await post("checkout",{plan:"monthly"});
  assert.equal(response.status,502);
  assert.deepEqual(await response.json(),{error:"billing_unavailable"});
  assert.deepEqual(attempts,["manual"]);
});
