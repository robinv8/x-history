import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import { createHash,randomBytes } from "node:crypto";
import worker from "../worker/index.mjs";
import { purgeReview } from "../worker/review.mjs";

test("dedicated review inbox limits identity, billing, replay and session lifetime", async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const name of readdirSync("worker/migrations").sort()) db.exec(readFileSync("worker/migrations/"+name,"utf8"));
  const DB={
    prepare(sql){
      const stmt=db.prepare(sql);
      return {bind(...args){this.args=args;return this;},first(){return stmt.get(...this.args);},
        run(){return {results:stmt.all(...this.args)};}};
    },batch(items){return items.map(s=>s.run());}
  };
  const email="xh-review-0123456789abcdef@review.invalid";
  const key=randomBytes(32).toString("hex");
  const cfg={email,until:Date.now()+600000,keyHash:createHash("sha256").update(key).digest("hex")};
  const env={DB,AUTH_SECRET:crypto.randomUUID()};
  const base="https://api.example.org";
  const call=(path,body,token)=>worker.fetch(new Request(base+path,{method:body?"POST":"GET",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(body)}),env);
  const read=(k,origin=base)=>worker.fetch(new Request(base+"/review-inbox",{method:"POST",
    headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded","Content-Length":"68"},body:"key="+k}),env);
  assert.equal((await call("/auth/request",{email})).status,403);
  assert.equal((await read(key)).status,404);
  env.REVIEW_ACCESS=JSON.stringify({...cfg,email:"normal@example.org"});
  assert.equal((await read(key)).status,404);
  env.REVIEW_ACCESS=JSON.stringify(cfg);
  assert.equal((await call("/auth/request",{email:email.replace("012","123")})).status,403);
  assert.equal((await call("/auth/request",{email})).status,200);
  assert.equal((await read("0".repeat(64))).status,404);
  assert.equal((await read(key,"https://example.org")).status,404);
  assert.equal((await call("/review-inbox")).headers.get("Referrer-Policy"),"same-origin");
  const page=await read(key);
  assert.equal(page.headers.get("Cache-Control"),"no-store");
  const code=(await page.text()).match(/<strong>(\d{6})/)[1];
  const {token}=await (await call("/auth/verify",{email,code})).json();
  assert(token);
  assert.equal((await call("/auth/verify",{email,code})).status,400);
  assert.match(await (await read(key)).text(),/No active code/);
  const me=await (await call("/me",undefined,token)).json();
  assert(me.pro && !me.canManage && me.periodEnd===cfg.until);
  for(const path of ["/portal","/checkout"]) assert.equal((await call(path,{},token)).status,403);
  env.REVIEW_ACCESS=JSON.stringify({...cfg,until:Date.now()-1});
  assert.equal((await call("/me",undefined,token)).status,401);
  assert.equal((await read(key)).status,404);
  db.exec("INSERT INTO users(id,email) VALUES ('other','normal@example.org')");
  await purgeReview(env);
  assert.deepEqual(db.prepare("SELECT id FROM users").all().map(r=>r.id),["other"]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions").get().n,0);
});
