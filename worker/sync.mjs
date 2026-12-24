const json = (data, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store" },
});
const bad = () => json({error:"invalid_changes"},400);
const positive = n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000;
const actions = {
  detail:"openedAt", view:"viewedAt", like:"likedAt", reply:"repliedAt",
  bookmark:"bookmarkedAt", repost:"repostedAt",
};

// Rebuild links from identifiers. Never trust a stored URL from another device.
function merge(id, item, old) {
  const author = /^[a-z0-9_]{1,15}$/i.test(item.author) ? item.author : old?.author || "";
  const tags = [...new Set([...(old?.sources || []), ...item.sources])].filter(k =>
    typeof k === "string" && Object.hasOwn(actions,k));
  const times = {...old?.actions};
  for (const tag of tags) {
    const key = actions[tag];
    const t = item.actions?.[key];
    if (positive(t)) times[key] = Math.max(times[key] || 0,t);
  }
  const title = item.title.slice(0, 320);
  return {
    id, author, subtitle:author ? "@"+author : "",
    url:"https://x.com/"+(author || "i/web")+"/status/"+id,
    title: old?.title?.length > title.length ? old.title : title,
    sources:tags, actions:times,
    media:["photo","video"].filter(k=>old?.media?.includes(k) || item.media?.includes(k)),
    visitedAt:Math.max(old?.visitedAt || 0,item.visitedAt),
    firstSeenAt:Math.min(old?.firstSeenAt || item.visitedAt,
      positive(item.firstSeenAt) ? item.firstSeenAt : item.visitedAt),
  };
}

function valid({id,item,base,reset,resetId} = {}) {
  return typeof id === "string" && /^\d{1,24}$/.test(id) &&
    (reset === undefined || typeof reset === "boolean") &&
    (!reset || (resetId && item)) &&
    (resetId === undefined || (typeof resetId === "string" && /^[a-z0-9-]{1,64}$/i.test(resetId))) &&
    Number.isSafeInteger(base) && base >= 0 &&
    (item === null || (item && positive(item.visitedAt) &&
      typeof item.author === "string" && typeof item.title === "string" &&
      Array.isArray(item.sources) && Array.isArray(item.media)));
}

export async function sync(request, env, user, plan) {
  const db = env.DB, uid = user.id;
  const path = new URL(request.url).pathname;
  const scoped = path.startsWith("/v2/");
  const pathname = scoped ? path.slice(3) : path;
  const xAccount = request.headers.get("X-XH-Account");
  if (scoped ? !/^[1-9]\d{0,19}$/.test(xAccount ?? "") : xAccount !== null) {
    return json({error:"invalid_x_account"},400);
  }
  if (path === "/cloud" && request.method === "GET") {
    const {results} = await db.prepare(`SELECT x_account FROM scoped_libraries WHERE user_id=?
      UNION ALL SELECT NULL FROM libraries WHERE user_id=? ORDER BY x_account`).bind(uid,uid).all();
    return json({accounts:results.map(row=>row.x_account).filter(Boolean),
      legacy:results.some(row=>row.x_account===null)});
  }

  // Only constant table/column names enter SQL. IDs always use parameters.
  const libraries = xAccount ? "scoped_libraries" : "libraries";
  const history = xAccount ? "scoped_history" : "history";
  const columns = xAccount ? "user_id,x_account" : "user_id";
  const scope = xAccount ? "user_id=? AND x_account=?" : "user_id=?";
  const key = xAccount ? [uid,xAccount] : [uid];
  const success = data => json(xAccount ? {...data,xAccount} : data);
  if (pathname === "/cloud" && request.method === "DELETE") {
    // The composite foreign key cascades only to this library's rows.
    await db.prepare(`DELETE FROM ${libraries} WHERE ${scope}`).bind(...key).run();
    return success({ok:true});
  }
  const exporting = pathname === "/export";
  if (request.method !== "POST" || (!exporting && pathname !== "/sync")) return json({error:"method"},405);
  if (!exporting && !plan.pro) return json({error:"pro_required"},403);
  const body = await request.json().catch(()=>null);
  if (!body || typeof body !== "object") return bad();
  const {epoch, cursor=0, changes=[]} = body;
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Array.isArray(changes) ||
      changes.length > 40 || changes.some(c=>!c || !valid(c) || c.base>cursor) ||
      new Set(changes.map(c=>c.id)).size !== changes.length) return bad();

  if (!exporting && epoch == null && !changes.length) {
    await db.prepare(`INSERT OR IGNORE INTO ${libraries}(${columns},epoch) VALUES (${key.map(()=>"?").join(",")},?)`)
      .bind(...key,crypto.randomUUID()).run();
    const lib = await db.prepare(`SELECT epoch FROM ${libraries} WHERE ${scope}`).bind(...key).first();
    return success({epoch:lib?.epoch});
  }
  const lib = await db.prepare(`SELECT * FROM ${libraries} WHERE ${scope}`).bind(...key).first();
  if (!exporting && (!lib || epoch !== lib.epoch)) return json({error:"cloud_erased"},410);

  if (!exporting && changes.length) {
    const ids = changes.map(c=>c.id);
    const previous = await db.prepare(
      `SELECT * FROM ${history} WHERE ${scope} AND post_id IN (${ids.map(()=>"?").join(",")})`
    ).bind(...key,...ids).all();
    const rows = new Map(previous.results.map(row=>[row.post_id,row]));
    // Every statement in this atomic D1 batch sees the same library version.
    // A racing writer retries against the new state instead of losing changes.
    const guard = ` WHERE ${scope} AND epoch=? AND version=?`;
    const writes = [];
    for (const {id,item,base,reset,resetId} of changes) {
      const prior = rows.get(id);
      const sameDelete = resetId && resetId === prior?.reset_id;
      // A lost response may replay a delete after its replacement arrived.
      if (!item && sameDelete) continue;
      if (item && prior?.reset_seq > base && !sameDelete) continue;
      const restart = reset && !sameDelete;
      const old = restart || !prior?.payload ? null : JSON.parse(prior.payload);
      const payload = item ? JSON.stringify(merge(id,item,old)) : null;
      if (payload === prior?.payload && !restart && (item || !resetId)) continue;
      const boundary = !item || restart;
      const token = boundary ? resetId ?? null : prior?.reset_id ?? null;
      const seq = boundary ? -1 : prior?.reset_seq ?? 0;
      writes.push(db.prepare(
        `INSERT OR REPLACE INTO ${history}(${columns},post_id,payload,reset_id,reset_seq)
         SELECT ${columns},?,?,?,? FROM ${libraries}${guard}`
      ).bind(id,payload,token,seq,...key,epoch,lib.version));
    }
    writes.push(db.prepare(`UPDATE ${libraries} SET version=version+1${guard}`).bind(...key,epoch,lib.version));
    const result = await db.batch(writes);
    if (!result.at(-1).meta.changes) return json({error:"retry_sync"},409);
  }
  const page = await db.prepare(`SELECT seq,post_id,payload,reset_seq FROM ${history} WHERE ${scope} AND seq>?`+
    (exporting ? " AND payload IS NOT NULL" : "")+" ORDER BY seq LIMIT 101").bind(...key,cursor).all();
  const rows = page.results.slice(0,100).map(r=>({id:r.post_id,item:JSON.parse(r.payload),seq:r.seq,reset:r.reset_seq>cursor}));
  return success({rows, cursor:rows.at(-1)?.seq ?? cursor, more:page.results.length>100});
}

export async function purgeExpired(env) {
  // Recheck renewals in the same transaction for both library types.
  const cutoff = Date.now()-30*86400000;
  return env.DB.batch(["libraries","scoped_libraries"].map(table =>
    env.DB.prepare(`DELETE FROM ${table} WHERE user_id IN (
      SELECT user_id FROM subscriptions GROUP BY user_id HAVING MAX(paid_until) < ?
    )`).bind(cutoff)));
}
