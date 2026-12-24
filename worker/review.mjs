// Only a reserved, non-deliverable address can use the review inbox.
// The operator provisions its identity, expiry and a random access key hash.
export const reviewAddress = email => /^xh-review-[a-f0-9]{16}@review\.invalid$/.test(email);
export function review(env, email) {
  if (!reviewAddress(email) || !env.REVIEW_ACCESS) return null;
  const config = JSON.parse(env.REVIEW_ACCESS);
  if (config.email !== email || !Number.isSafeInteger(config.until) ||
      Date.now() >= config.until || !/^[a-f0-9]{64}$/.test(config.keyHash)) return null;
  return config;
}

export async function reviewCode(env,email,requested) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw",enc.encode(env.AUTH_SECRET),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const mac = await crypto.subtle.sign("HMAC",key,enc.encode("review-otp:"+email+":"+requested));
  return String(new DataView(mac).getUint32(0)%1000000).padStart(6,"0");
}

export async function inbox(request,env) {
  const denied = () => new Response("Unavailable",{status:404});
  if (!env.REVIEW_ACCESS) return denied();
  const {email} = JSON.parse(env.REVIEW_ACCESS);
  const config = review(env,email);
  if (!config) return denied();
  const headers = {"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
  if (request.method==="GET") return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>X History review inbox</title><main><h1>X History review inbox</h1>
    <p>Request a code in the extension first. Use only the test account supplied for review.</p>
    <form method="post" action="/review-inbox"><label>Inbox key <input name="key" type="password"
    autocomplete="off" required maxlength="64"></label> <button>Read code</button></form></main></html>`,{headers});
  if (request.method!=="POST" || request.headers.get("Origin")!==new URL(request.url).origin ||
      !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
      request.headers.get("content-length") !== "68") return denied();
  const key = new URLSearchParams(await request.text()).get("key") || "";
  if (!/^[a-f0-9]{64}$/.test(key)) return denied();
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  const hash = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  if (hash!==config.keyHash) return denied();
  const otp = await env.DB.prepare("SELECT requested_at FROM otp WHERE email=? AND requested_at>? AND attempts<5")
    .bind(email,Math.floor(Date.now()/1000)-600).first();
  const message = otp ? "Your single-use code is <strong>"+await reviewCode(env,email,otp.requested_at)+"</strong>."
    : "No active code. Request a new code in X History.";
  return new Response(`<!doctype html><html lang="en"><title>Review code</title><h1>${message}</h1>
    <p>Return to the extension. Codes expire ten minutes after request.</p>
    <a href="/review-inbox">Back to inbox</a></html>`,{headers});
}

// The reserved mailbox has no customer, payment or external mail identity.
export async function purgeReview(env) {
  if (!env.REVIEW_ACCESS) return;
  const {email,until} = JSON.parse(env.REVIEW_ACCESS);
  if (!reviewAddress(email) || !Number.isSafeInteger(until) || Date.now()<until) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM otp WHERE email=?").bind(email),
    env.DB.prepare("DELETE FROM users WHERE email=? AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE user_id=users.id)").bind(email),
  ]);
}
