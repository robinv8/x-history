import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { auth, session } from "../worker/auth.mjs";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../worker/migrations/0001_auth.sql", import.meta.url), "utf8"));
  const env = {
    AUTH_SECRET: crypto.randomUUID(),
    LOCAL_EMAIL_OUTBOX: "1",
    DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...params) { this.params = params; return this; },
          run() { return { results: statement.all(...this.params || []) }; },
          first() { return statement.get(...this.params || []); }
        };
      },
      batch(statements) { return statements.map(item => item.run()); }
    }
  };
  const request = (code, host="localhost") => auth(new Request(
    "https://" + host + "/auth/" + (code === undefined ? "request" : "verify"),
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:"Alice@example.org",code})}
  ),env);
  const read = () => db.prepare("SELECT code FROM dev_outbox").get().code;
  const current = (token,path="/me") => session(new Request("https://localhost"+path,
    {headers:{Authorization:"Bearer "+token}}),env);
  return {db,env,request,read,current};
}

test("single-use email OTP, hashed session and revocation", async () => {
  const {db,request,read,current} = setup();
  assert.deepEqual(await (await request()).json(),{ok:true});
  assert.equal((await request()).status,429);
  const code = read();
  assert.match(code,/^\d{6}$/);
  const results = await Promise.all([request(code),request(code)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  const {token,user} = await results.find(r=>r.ok).json();
  assert.equal(user.email,"alice@example.org");
  assert.notEqual(db.prepare("SELECT digest FROM sessions").get().digest,token);
  assert.equal((await current(token)).id,user.id);
  assert.equal((await current(token,"/logout")).status,200);
  assert.ok(!await current(token));
});

test("rejects expired codes, expired sessions and guessing",async()=>{
  const {db,request,read,current} = setup();
  await request();
  const wrong = read() === "000000" ? "111111" : "000000";
  for(let i=0;i<5;i++) assert.equal((await request(wrong)).status,400);
  assert.equal((await request(read())).status,400);
  db.exec("UPDATE otp SET requested_at=0,attempts=0");
  assert.equal((await request(read())).status,400);
  await request();
  const {token} = await (await request(read())).json();
  db.exec("UPDATE sessions SET expires_at=0");
  assert.ok(!await current(token));
});

test("local outbox never activates on remote host, simulated email is delivered by binding",async()=>{
  const {env,request,db} = setup();
  assert.equal((await request(undefined,"example.org")).status,503);
  assert.equal(db.prepare("SELECT count(*) AS n FROM otp").get().n,0);
  delete env.LOCAL_EMAIL_OUTBOX;
  let sent;
  env.EMAIL_FROM="login@example.org";
  env.EMAIL={send: async message => { sent=message; }};
  assert.equal((await request(undefined,"example.org")).status,200);
  assert.equal(sent.to,"alice@example.org");
  assert.match(sent.text,/\d{6}/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='dev_outbox'").get().n,0);
});

test("Worker requires a session on all private routes, and logout revokes it", async () => {
  const worker = (await import("../worker/index.mjs")).default;
  const {db,env,request,read} = setup();
  for (const name of ["0002_billing.sql","0003_sync.sql","0004_history_reset.sql","0005_partial_refunds.sql"]) {
    db.exec(readFileSync(new URL("../worker/migrations/"+name,import.meta.url),"utf8"));
  }
  function api(path, token, method = "GET") {
    return worker.fetch(new Request("https://localhost"+path,
      {method, headers:token ? {Authorization: "Bearer "+token} : {}}), env);
  }
  for (const route of ["/me","/sync","/cloud","/export","/checkout","/portal","/logout"]) {
    assert.equal((await api(route,null,"POST")).status,401,route);
  }
  await request();
  const {token,user} = await (await request(read())).json();
  const me = await api("/me",token);
  assert.equal(me.headers.get("Cache-Control"),"no-store");
  assert.deepEqual((await me.json()).user,user);
  assert.equal((await api("/logout",token,"POST")).status,200);
  assert.equal((await api("/me",token)).status,401);
});

test("staging requires an explicit recipient before sending or verifying", async () => {
  const {env,request,read}=setup();
  env.XH_STAGE="staging";
  assert.equal((await request()).status,403);
  env.XH_TEST_RECIPIENT="alice@example.org";
  assert.equal((await request()).status,200);
  const code=read();
  env.XH_TEST_RECIPIENT="another@example.org";
  assert.equal((await request(code)).status,403);
  env.XH_TEST_RECIPIENT="alice@example.org";
  assert.equal((await request(code)).status,200);
});
