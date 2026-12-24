import {review, reviewAddress, reviewCode} from "./review.mjs";
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
const digest = async value => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const fail = (error, status) => Response.json({ error }, { status });
const retry = () => fail("Please wait before requesting another code.", 429);
const invalid = () => fail("Invalid or expired verification code.", 400);
const ttl = 600;

async function sign(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function randomCode() {
  const value = new Uint32Array(1);
  do { crypto.getRandomValues(value); } while (value[0] >= 4294000000);
  return String(value[0] % 1000000).padStart(6, "0");
}

async function send(request, env, email, code) {
  const host = new URL(request.url).hostname;
  if (env.LOCAL_EMAIL_OUTBOX === "1") {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("Invalid configuration");
    // This table is deliberately absent from the production schema.
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS dev_outbox(email TEXT PRIMARY KEY, code TEXT)").run();
    await env.DB.prepare("INSERT OR REPLACE INTO dev_outbox VALUES (?,?)").bind(email, code).run();
    return;
  }
  const text = "Your X History sign-in code is " + code +
    ". It expires in 10 minutes. Never share it. If you did not request this, ignore this email.";
  await env.EMAIL.send({from: env.EMAIL_FROM, to: email, subject: "Your X History sign-in code",
    text, html: "<p>" + text + "</p>"});
}

async function requestCode(request, env, email, now) {
  const {DB, AUTH_SECRET} = env;
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const bucket = await sign(AUTH_SECRET, "ip:" + ip);
  const hour = Math.floor(now / 3600);
  // D1 serializes each conditional increment even across Worker isolates.
  const limit = (key, count) => DB.prepare(`INSERT INTO mail_limits VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET requests=requests+1 WHERE requests < ?
    RETURNING requests`).bind(key + ":" + hour, (hour + 1) * 3600, count);
  const [byIp, byAddress] = await DB.batch([
    limit(bucket, 30), limit(await sign(AUTH_SECRET, "email:" + email), 8),
  ]);
  if (!byIp.results.length || !byAddress.results.length) return retry();
  const code = reviewAddress(email) ? await reviewCode(env,email,now) : randomCode();
  const hash = await sign(AUTH_SECRET, email + ":" + code);
  const reservation = await DB.prepare(`INSERT INTO otp VALUES (?,?,?,0)
    ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,requested_at=excluded.requested_at,attempts=0
    WHERE requested_at <= ? RETURNING email`).bind(email, hash, now, now - 60).first();
  if (!reservation) return retry();
  try {
    if (!reviewAddress(email)) await send(request, env, email, code);
    return Response.json({ok:true});
  } catch {
    await DB.prepare("DELETE FROM otp WHERE email=? AND digest=?").bind(email,hash).run();
    return fail("Could not send the code. Please try again later.", 503);
  }
}

async function verify(env, email, code, now) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return invalid();
  const {DB, AUTH_SECRET} = env;
  const hash = await sign(AUTH_SECRET, email + ":" + code);
  // A failed attempt increments the counter. Only one concurrent match can consume a code.
  const [, consumed] = await DB.batch([
    DB.prepare("UPDATE otp SET attempts=attempts+1 WHERE email=? AND digest<>? AND attempts<5").bind(email,hash),
    DB.prepare("DELETE FROM otp WHERE email=? AND digest=? AND attempts<5 AND requested_at>? RETURNING email")
      .bind(email,hash,now-ttl),
  ]);
  if (!consumed.results.length) return invalid();
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const [, result] = await DB.batch([
    DB.prepare("INSERT INTO users(id,email) VALUES (?,?) ON CONFLICT(email) DO NOTHING").bind(crypto.randomUUID(),email),
    DB.prepare("SELECT id,email FROM users WHERE email=?").bind(email),
    DB.prepare("INSERT INTO sessions SELECT ?,id,? FROM users WHERE email=?")
      .bind(await digest(token), now+30*86400, email),
  ]);
  return Response.json({token,user:result.results[0]});
}

export async function auth(request, env) {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) return fail("Sign-in is not configured.",503);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("Expected JSON.",415);
  const raw = await request.text();
  if (raw.length > 1024) return fail("Request too large.",413);
  let body;
  try { body = JSON.parse(raw); } catch { return fail("Invalid JSON.",400); }
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[a-z0-9._%+'-]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email)) {
    return fail("Enter a valid email address.",400);
  }
  if (reviewAddress(email) && !review(env,email)) return fail("Review access unavailable.",403);
  // A missing staging allowlist must never open up outbound mail.
  if (env.XH_STAGE === "staging" && email !== env.XH_TEST_RECIPIENT) {
    return fail("This test environment is invite-only.",403);
  }
  const now = Math.floor(Date.now()/1000);
  return new URL(request.url).pathname === "/auth/request"
    ? requestCode(request,env,email,now) : verify(env,email,body.code,now);
}

export async function session(request, env) {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get("Authorization") || "")?.[1];
  if (!token) return null;
  const hash = await digest(token);
  if (new URL(request.url).pathname === "/logout") {
    await env.DB.prepare("DELETE FROM sessions WHERE digest=?").bind(hash).run();
    return Response.json({ok:true});
  }
  return env.DB.prepare(`SELECT users.id,users.email FROM users JOIN sessions ON sessions.user_id=users.id
    WHERE sessions.digest=? AND sessions.expires_at>?`).bind(hash, Math.floor(Date.now()/1000)).first();
}

export function purgeAuth({DB}) {
  const now = Math.floor(Date.now()/1000);
  return DB.batch([
    DB.prepare("DELETE FROM mail_limits WHERE expires_at <= ?").bind(now),
    DB.prepare("DELETE FROM otp WHERE requested_at <= ?").bind(now - ttl),
    DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
  ]);
}
