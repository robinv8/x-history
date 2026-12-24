const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});
const fail = (error, status) => json({error}, status);
const id = value => typeof value === "string" ? value : value?.id;
const states = new Map([
  ["subscription.paid", "active"],
  ["subscription.scheduled_cancel", "scheduled_cancel"],
  ["subscription.canceled", "canceled"],
  ["subscription.expired", "expired"],
  ["subscription.paused", "paused"],
  ["subscription.active", "active"],
  ["subscription.past_due", "past_due"],
  ["subscription.unpaid", "unpaid"],
]);

async function current(env, userId) {
  // A subscription state alone cannot grant time. Only a paid transaction can.
  return env.DB.prepare(`
    SELECT customer, paid_until AS periodEnd,
      CASE WHEN r.tx IS NOT NULL THEN 'refunded'
        WHEN status IN ('expired','paused','canceled','unpaid') THEN status
        WHEN paid_until IS NULL THEN 'pending'
        WHEN paid_until <= ? THEN 'expired'
        ELSE status END AS state
    FROM subscriptions s LEFT JOIN billing_refunds r ON s.id=r.sub AND s.paid_tx=r.tx
    WHERE user_id=? ORDER BY state IN ('active','scheduled_cancel','past_due') DESC,
    paid_until DESC, changed DESC LIMIT 1`).bind(Date.now(), userId).first();
}

export async function entitlement(env, userId) {
  const row = await current(env, userId);
  const status = row?.state ?? "free";
  return {
    pro: ["active","scheduled_cancel","past_due"].includes(status),
    status, periodEnd: row?.periodEnd ?? null, canManage: !!row?.customer,
  };
}

async function verify(raw, sig, secret) {
  if (!/^[a-f0-9]{64}$/i.test(sig)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    {name:"HMAC", hash:"SHA-256"}, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key,
    Uint8Array.from(sig.match(/../g), b => parseInt(b, 16)), raw);
}

// Creem calls its production object mode "prod", while our deployment uses "live".
function environment(env) {
  const {CREEM_MODE: mode = "test", CREEM_API_KEY: key} = env;
  if (mode !== "test" && mode !== "live") return null;
  if (mode === "live" && !key) return null;
  if (key) {
    if (typeof key !== "string" || !/^creem_\S+$/.test(key)) return null;
    if ((mode === "test") !== key.startsWith("creem_test_") || key === "creem_test_") return null;
  }
  return mode === "test" ? "test" : "prod";
}

function matchesMode(mode, ...resources) {
  return resources.every(resource => resource?.mode === undefined || resource.mode === mode);
}

async function webhook(request, env, mode) {
  if (!env.CREEM_WEBHOOK_SECRET) return fail("billing_unconfigured", 503);
  const raw = await request.arrayBuffer();
  if (!(await verify(raw, request.headers.get("creem-signature"), env.CREEM_WEBHOOK_SECRET))) {
    return fail("invalid_signature", 401);
  }
  let event;
  try { event = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return fail("invalid_event", 400); }
  const obj = event?.object;
  if (!matchesMode(mode, event, obj, obj?.subscription, obj?.transaction,
    obj?.customer, obj?.product, obj?.last_transaction, obj?.subscription?.customer,
    obj?.subscription?.product)) return fail("billing_mode_mismatch", 400);
  const type = event?.eventType;
  const refund = type === "refund.created";
  const state = states.get(type);
  const ok = () => json({ok:true});
  if (!state && !refund) return ok();
  const sub = refund ? obj?.subscription : obj;
  const customer = id(sub?.customer), product = id(sub?.product);
  if (!sub?.id || !customer || !product) return fail("invalid_subscription", 400);
  const db = env.DB;
  const existing = await db.prepare("SELECT * FROM subscriptions WHERE id=?").bind(sub.id).first();
  const ref = sub.metadata?.xh_ref;
  const intent = ref ? await db.prepare("SELECT * FROM billing_intents WHERE ref=?").bind(ref).first() : null;
  if (!existing && !intent) return ok(); // unrelated products in the merchant account
  const owner = existing ?? intent;
  if (product !== owner.product || (existing && customer !== existing.customer) ||
      (ref && intent?.user_id !== owner.user_id)) return fail("billing_identity_conflict",409);

  // Build an idempotent projection using the subscription object's timestamp.
  // Creem may replace the outer event ID and date when manually resending.
  const init = db.prepare(`INSERT OR IGNORE INTO subscriptions
    (id,user_id,customer,product,status,changed) VALUES (?,?,?,?,'pending',0)`)
    .bind(sub.id,owner.user_id,customer,product);
  const ops = [init];
  if (refund) {
    const tx = obj.transaction;
    if (obj.status !== "succeeded" || !tx?.id || !(tx.amount_paid > 0)) return ok();
    if (Math.max(tx.refunded_amount ?? 0, obj.refund_amount ?? 0) >= tx.amount_paid) {
      ops.push(db.prepare("INSERT OR IGNORE INTO billing_refunds (tx,sub) VALUES (?,?)")
        .bind(tx.id,sub.id));
    } else {
      // Creem can omit the cumulative amount. Count each refund once, even
      // across webhook resends, and total only this invoice in the same batch.
      if (!obj.id || !Number.isSafeInteger(obj.refund_amount) || obj.refund_amount <= 0) return ok();
      ops.push(db.prepare(`INSERT OR IGNORE INTO billing_partial_refunds
        (refund_id,sub,tx,amount) VALUES (?,?,?,?)`).bind(obj.id,sub.id,tx.id,obj.refund_amount));
      ops.push(db.prepare(`INSERT OR IGNORE INTO billing_refunds (tx,sub)
        SELECT tx,sub FROM billing_partial_refunds WHERE sub=? AND tx=?
        GROUP BY sub,tx HAVING SUM(amount)>=?`).bind(sub.id,tx.id,tx.amount_paid));
    }
  } else {
    const changed = Date.parse(sub.updated_at);
    if (!Number.isFinite(changed)) return fail("invalid_subscription_date",400);
    const keys = [sub.id,owner.user_id,customer,product];
    ops.push(db.prepare(`UPDATE subscriptions SET status=?,changed=?
      WHERE id=? AND user_id=? AND customer=? AND product=? AND
      (changed < ? OR (changed = ? AND status='active' AND ? != 'active'))`)
      .bind(state,changed,...keys,changed,changed,state));
    if (type === "subscription.paid") {
      const end = Date.parse(sub.current_period_end_date);
      const tx = sub.last_transaction_id ?? id(sub.last_transaction);
      if (!tx || !Number.isFinite(end)) return fail("invalid_payment",400);
      ops.push(db.prepare(`UPDATE subscriptions SET paid_until=?,paid_tx=?
        WHERE id=? AND user_id=? AND customer=? AND product=? AND COALESCE(paid_until,0) < ?`)
        .bind(end,tx,...keys,end));
    }
  }
  await db.batch(ops);
  return ok();
}

async function creem(env, path, body) {
  const api = env.CREEM_MODE === "live" ? "api" : "test-api";
  // Workers accepts manual or follow. Never forward the API key on redirects.
  const result = await fetch(`https://${api}.creem.io/v1/${path}`, {
    method:body ? "POST" : "GET", redirect:"manual", signal:AbortSignal.timeout(10000),
    headers:{"x-api-key":env.CREEM_API_KEY,"Content-Type":"application/json"},
    body:JSON.stringify(body),
  });
  if (!result.ok) throw new Error("Creem API returned " + result.status);
  const data = await result.json();
  if (!matchesMode(environment(env),data,data?.customer,data?.product)) {
    throw new Error("Creem environment mismatch");
  }
  return data;
}

export async function billing(request, env, user) {
  if (request.method !== "POST") return fail("method_not_allowed",405);
  const path = new URL(request.url).pathname;
  const mode = environment(env);
  if (!mode) return fail("billing_mode_mismatch",503);
  if (path === "/webhooks/creem") return webhook(request,env,mode);
  if (!user?.id) return fail("unauthorized",401);
  if (!env.CREEM_API_KEY || !env.CREEM_WEBHOOK_SECRET) return fail("billing_unconfigured",503);
  let link;
  try {
    if (path === "/checkout") {
      const {plan} = await request.json().catch(() => null) ?? {};
      if (plan !== "monthly" && plan !== "yearly") return fail("invalid_plan",400);
      const product = plan === "monthly" ? env.CREEM_PRODUCT_MONTHLY : env.CREEM_PRODUCT_YEARLY;
      if (!product) return fail("billing_unconfigured",503);
      if ((await entitlement(env,user.id)).pro) return fail("already_subscribed",409);
      // Reuse a request ID for rapid retries on the same plan.
      const now = Date.now();
      const row = await env.DB.prepare(`SELECT ref FROM billing_intents WHERE
        user_id=? AND product=? AND created>? ORDER BY created DESC LIMIT 1`)
        .bind(user.id,product,now-300000).first();
      const ref = row?.ref ?? crypto.randomUUID();
      if (!row) await env.DB.prepare("INSERT INTO billing_intents VALUES (?,?,?,?)")
        .bind(ref,user.id,product,now).run();
      const checkout = await creem(env,"checkouts",{
        product_id:product, request_id:ref, metadata:{xh_ref:ref}, customer:{email:user.email},
      });
      link = checkout.checkout_url;
    } else if (path === "/portal") {
      const row = await current(env,user.id);
      if (!row) return fail("no_subscription",404);
      // A payer may edit the checkout email. Never issue a link to someone else's portal.
      const customer = await creem(env,"customers?customer_id="+encodeURIComponent(row.customer));
      if (customer.id !== row.customer || customer.email?.toLowerCase() !== user.email.toLowerCase()) {
        return fail("billing_email_mismatch",403);
      }
      const portal = await creem(env,"customers/billing",{customer_id:row.customer});
      link = portal.customer_portal_link;
    } else return fail("not_found",404);
    const url = new URL(link);
    if (url.protocol !== "https:" || !/(^|\.)creem\.io$/.test(url.hostname) ||
        url.username || url.password || url.port) return fail("invalid_billing_url",502);
    return json({url:url.href});
  } catch {
    return fail("billing_unavailable",502);
  }
}
