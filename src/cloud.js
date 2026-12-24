// Only the extension worker talks to the API. Tokens live in extension-origin
// IndexedDB, separate from storage.local, which the X content script can read.
const API = "https://api.x-history.robinren.me";
const alarmName = "history-sync";
let proQueue = Promise.resolve();

function sessionStore(value) {
  const writing = arguments.length > 0;
  return new Promise((resolve,reject) => {
    const request = indexedDB.open("xh-account",1);
    request.onupgradeneeded = () => request.result.createObjectStore("session");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("session",writing ? "readwrite" : "readonly");
      const store = tx.objectStore("session");
      const op = writing ? store.put(value,"current") : store.get("current");
      tx.oncomplete = () => {
        db.close();
        resolve(op.result);
        if (writing) globalThis.invalidateProBadge?.().catch(()=>{});
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

async function api(path, session, data, method = data ? "POST" : "GET", scope) {
  const headers = {"Content-Type":"application/json"};
  if (scope !== undefined && scope !== "legacy") {
    if (!validScope(scope)) throw new Error("x_account_unknown");
    headers["X-XH-Account"] = scope;
    path = "/v2"+path;
  }
  if (session) headers.Authorization = "Bearer " + session.token;
  const response = await fetch(API + path, {
    headers, method, body: data ? JSON.stringify(data) : undefined,
    credentials:"omit", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(15000),
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || "Request failed"),{status:response.status});
  if (validScope(scope) && body.xAccount !== scope) throw new Error("x_account_changed");
  return body;
}

function journalKey(scope) {
  if (!validScope(scope)) throw new Error("x_account_unknown");
  return "xhJournal:"+scope;
}
async function journal(scope) {
  if (!validScope(scope)) return null;
  const key = journalKey(scope);
  return (await chrome.storage.local.get(key))[key];
}

// After an explicit legacy claim, "all" mode must upload those rows.
// "future" and "off" keep their existing consent boundary. Never enqueue
// unassigned legacy records on their own.
async function xhEnqueueMigrated(scope, ids) {
  const log = await journal(scope);
  if (log?.mode !== "all") return {};
  for (const id of ids) {
    if (!/^\d{1,24}$/.test(id)) continue;
    log.managed[id] = true;
    mark(log, id, undefined);
  }
  return {[journalKey(scope)]: log};
}
async function journals() {
  const accounts = await XHistoryStorage.accounts();
  return Promise.all(accounts.filter(a=>validScope(a.id)).map(async a=>({...a,log:await journal(a.id)})));
}
async function requireViewer(scope) {
  if (!validScope(scope) || await xhCurrentAccount() !== scope) throw new Error("x_account_changed");
}

function portable(item) {
  const {author,title,visitedAt,firstSeenAt,sources,actions,media} = item;
  return {author,title,visitedAt,firstSeenAt,sources,actions,media};
}

function mark(log,id,item,resetId) {
  const prev = log.pending[id];
  const change = {id,base:log.cursor,stamp:++log.counter,item};
  // A revisit supersedes a delete, even if that delete is still in flight.
  // Carry the reset across coalesced edits until this exact stamp is acked.
  if (item === null) change.resetId = resetId || crypto.randomUUID();
  else if (prev?.item === null || prev?.reset || log.unreadResets?.[id]) {
    change.reset = true;
    change.resetId = prev?.resetId || log.unreadResets?.[id] || crypto.randomUUID();
  }
  log.pending[id] = change;
}

// Written atomically alongside each local mutation. Historical rows in
// "all" mode are references, so opting in doesn't duplicate the entire store.
globalThis.xhSyncDelta = async function (mutation,scope) {
  const log = await journal(scope);
  if (!log?.mode) return {};
  if (mutation.type === "upsert") {
    const {next,item,source,at} = mutation;
    if (!/^\d{1,24}$/.test(next.id)) return {};
    if (log.mode === "future") {
      // Never copy pre-consent metadata from a previously seen post.
      const prev = log.pending[next.id]?.item;
      mark(log,next.id,{
        author:item.author || "",title:item.title || "",
        media:normalizeMedia([...(prev?.media || []),...(item.media || [])]),
        visitedAt:at,firstSeenAt:prev?.firstSeenAt || at,
        sources:[...new Set([...(prev?.sources || []),source])],
        actions:{...prev?.actions,[XH_ACTION_KEYS[source]]:at},
      });
    } else mark(log,next.id,undefined);
    log.managed[next.id] = true;
  } else {
    const ids = mutation.type === "clear" ? Object.keys(log.managed) : [mutation.id];
    for (const id of ids) {
      if (!log.managed[id]) continue;
      mark(log,id,null);
      delete log.managed[id];
    }
  }
  return {[journalKey(scope)]:log};
};

async function stopSync(scope,error = "", {pause = false, eraseOwner} = {}) {
  await queueWrite(async () => {
    const log = await journal(scope);
    // Preserve only deletion intent on involuntary stops, never queued content.
    // A deferred delete must survive another account using the same browser.
    const deferred = (log?.deferred || []).filter(group => group.owner !== eraseOwner);
    if (pause && log?.mode) {
      const ids = Object.values(log.pending)
        .filter(change => change.item === null || change.reset)
        .map(({id,resetId}) => ({id,resetId}));
      if (ids.length) deferred.push({owner:log.owner,epoch:log.epoch,ids});
    }
    await chrome.storage.local.set({[journalKey(scope)]:{error,deferred}});
  });
  await schedule();
}
async function stopAll(error="",options) {
  for (const {id,log} of await journals()) if (log?.mode) await stopSync(id,error,options);
  await chrome.alarms.clear(alarmName);
}

async function optedOut(scope) {
  const {xhSyncOptOut = {}} = await chrome.storage.local.get("xhSyncOptOut");
  return !!xhSyncOptOut[scope];
}
async function setOptOut(scope, value) {
  const {xhSyncOptOut = {}} = await chrome.storage.local.get("xhSyncOptOut");
  if (value) xhSyncOptOut[scope] = true;
  else delete xhSyncOptOut[scope];
  await chrome.storage.local.set({xhSyncOptOut});
}
async function priorJournalOwners(scope) {
  const owners = new Set();
  const log = validScope(scope) ? await journal(scope) : null;
  if (log?.owner) owners.add(log.owner);
  for (const group of log?.deferred || []) if (group.owner) owners.add(group.owner);
  return owners;
}
async function needsMergeConfirm(session, scope) {
  if (!session?.user?.id || !validScope(scope)) return false;
  if (!(await XHistoryStorage.getAll(scope)).length) return false;
  const {xhLastProOwner} = await chrome.storage.local.get("xhLastProOwner");
  if (xhLastProOwner) return xhLastProOwner !== session.user.id;
  const owners = await priorJournalOwners(scope);
  if ([...owners].some(owner => owner !== session.user.id)) return true;
  // Upgraded devices may have local history and no recorded Pro owner.
  return true;
}
async function rememberProOwner(session) {
  if (session?.user?.id) await chrome.storage.local.set({xhLastProOwner: session.user.id});
}
async function preserveStoppedSync(scope) {
  const { xhSyncOptOut = {} } = await chrome.storage.local.get("xhSyncOptOut");
  const opt = { ...xhSyncOptOut };
  let changed = false;
  const scopes = validScope(scope)
    ? [scope]
    : (await XHistoryStorage.accounts()).map(account => account.id).filter(validScope);
  for (const id of scopes) {
    if (Object.hasOwn(opt, id)) continue;
    const log = await journal(id);
    if (log && (!log.mode || log.deferred?.length)) {
      opt[id] = true;
      changed = true;
    }
  }
  if (changed) await chrome.storage.local.set({ xhSyncOptOut: opt });
}
async function maybeAutoSync(session) {
  if (!session?.plan?.pro || !session.user?.id) return;
  const scope = await xhCurrentAccount();
  if (!scope) return;
  await preserveStoppedSync(scope);
  if (await optedOut(scope)) return;
  const log = await journal(scope);
  if (log?.mode && log.owner === session.user.id) {
    await rememberProOwner(session);
    return;
  }
  if (await needsMergeConfirm(session, scope)) return;
  await enable(session, "all", scope);
  await rememberProOwner(session);
  await synchronize(session, scope);
}

async function enable(session,mode,scope) {
  if (!["all","future"].includes(mode)) throw new Error("Choose a sync mode");
  await requireViewer(scope);
  const {epoch} = await api("/sync",session,{},"POST",scope);
  await requireViewer(scope);
  if (!epoch) throw new Error("Cannot initialize sync");
  await queueWrite(async()=>{
    await remember(scope);
    const previous = await journal(scope);
    if (previous?.mode) throw new Error("Sync already enabled");
    const owner = session.user.id;
    const deferred = previous?.deferred || [];
    const log = {epoch,owner,mode,cursor:0,counter:0,managed:{},pending:{},
      deferred:deferred.filter(group => group.owner !== owner)};
    // Replay only after explicit opt-in to the same cloud library. Drain
    // these changes before accepting any rows from the initial download.
    for (const group of deferred) {
      if (group.owner === owner && group.epoch === epoch) {
        for (const {id,resetId} of group.ids) mark(log,id,null,resetId);
      }
    }
    if (mode === "all") {
      for (const row of await XHistoryStorage.getAll(scope)) {
        if (!/^\d{1,24}$/.test(row.id) || !row.visitedAt) continue;
        log.managed[row.id] = true;
        mark(log,row.id,undefined);
      }
    }
    await chrome.storage.local.set({[journalKey(scope)]:log});
  });
  await setOptOut(scope, false);
  await rememberProOwner(session);
  await schedule();
}

async function schedule() {
  if (!(await journals()).some(({log})=>log?.mode)) return chrome.alarms.clear(alarmName);
  if (!await chrome.alarms.get(alarmName)) {
    await chrome.alarms.create(alarmName,{periodInMinutes:1});
  }
}

async function snapshot(session,scope) {
  const log = await journal(scope);
  if (!log?.mode || log.owner !== session.user.id) return null;
  const pending = Object.values(log.pending);
  const deletes = pending.filter(change => change.item === null);
  const changes = (deletes.length ? deletes : pending).slice(0,40);
  if (changes.some(c=>c.item === undefined)) {
    const local = new Map((await XHistoryStorage.getAll(scope)).map(row=>[row.id,row]));
    for (const change of changes) {
      if (change.item === undefined) change.item = portable(local.get(change.id));
    }
  }
  return {epoch:log.epoch,cursor:log.cursor,changes};
}

async function applyPage(sent,page,scope) {
  const log = await journal(scope);
  if (log?.epoch !== sent.epoch) return false;
  for (const {id,stamp,resetId} of sent.changes) {
    if (log.pending[id]?.stamp !== stamp) continue;
    delete log.pending[id];
    // The write may be acknowledged before its row reaches our read cursor.
    // A revisit in that gap still needs the token to cross the delete boundary.
    if (resetId) (log.unreadResets ??= {})[id] = resetId;
  }
  // Drain local changes first. Do not advance the read cursor past a row
  // that was edited offline or while the request was in flight.
  if (Object.keys(log.pending).length) {
    await chrome.storage.local.set({[journalKey(scope)]:log});
    return true;
  }
  const update = {[journalKey(scope)]:log};
  if (page.rows.length) {
    const rows = new Map((await XHistoryStorage.getAll(scope)).map(row=>[row.id,row]));
    for (const {id,item,reset} of page.rows) {
      if (log.unreadResets) delete log.unreadResets[id];
      if (!item) {
        if (log.managed[id]) rows.delete(id);
        delete log.managed[id];
        continue;
      }
      const prev = reset && log.managed[id] ? null : rows.get(id);
      const row = normalizeItem(item);
      if (prev) {
        row.avatar = prev.avatar;
        row.title = pickBetterText(row.title,prev.title);
        row.sources = [...new Set([...prev.sources,...row.sources])];
        row.media = normalizeMedia([...prev.media,...row.media]);
        row.firstSeenAt = Math.min(prev.firstSeenAt || row.firstSeenAt,row.firstSeenAt);
        row.visitedAt = Math.max(prev.visitedAt,row.visitedAt);
        for (const [k,t] of Object.entries(prev.actions)) row.actions[k] = Math.max(t,row.actions[k] || 0);
      }
      rows.set(id,row);
      log.managed[id] = true;
    }
    update[xhHistoryKey(scope)] = {status:[...rows.values()].sort((a,b)=>b.visitedAt-a.visitedAt)};
  }
  log.cursor = page.cursor;
  if (!page.more) {
    delete log.unreadResets;
    log.lastSync = Date.now();
  }
  log.error = "";
  await chrome.storage.local.set(update);
  return page.more;
}

async function synchronize(session,scope) {
  // Network calls never hold the history write lock.
  for (let i=0;i<12;i++) {
    const packet = await queueWrite(()=>snapshot(session,scope));
    if (!packet) return;
    await requireViewer(scope);
    const page = await api("/sync",session,packet,"POST",scope);
    if (!await queueWrite(()=>applyPage(packet,page,scope))) return;
  }
}

async function state(session,chosen) {
  const activeScope = await xhCurrentAccount();
  const available = new Map((await XHistoryStorage.accounts()).map(a=>[a.id,a]));
  if (activeScope && !available.has(activeScope)) available.set(activeScope,{id:activeScope,handle:""});
  for (const id of session?.libraries || []) {
    if (!available.has(id)) available.set(id,{id,handle:""});
  }
  const accounts = await Promise.all([...available.values()].map(async a=>{
    const entry = await journal(a.id);
    const linked = session && entry?.owner===session.user.id && entry?.mode;
    return {...a,mode:linked || "off", pending:linked ? Object.keys(entry.pending).length : 0};
  }));
  const scope = available.has(chosen) ? chosen : activeScope;
  const log = await journal(scope);
  const linked = session && log?.owner === session.user.id;
  return {
    activeScope,scope,accounts,
    user:session?.user || null, pro:false, canManage:false, ...session?.plan,
    mode:linked ? log.mode : "off", lastSync:linked ? log.lastSync : null,
    pending:linked ? Object.keys(log.pending).length : 0,
    deferredDeletes:session
      ? (log?.deferred || []).find(group=>group.owner === session.user.id)?.ids.length || 0
      : 0,
    error:log?.error || "", localCount:(await XHistoryStorage.getAll(scope)).length,
    optOut: scope ? await optedOut(scope) : false,
    needsMergeConfirm: !!(session?.plan?.pro && scope && !(linked) && await needsMergeConfirm(session, scope)),
  };
}

async function runPro(msg) {
  const session = await sessionStore();
  const {action,email,code,plan,mode,scope} = msg;
  if (["enable","sync","disable","export","erase","cloud-only"].includes(action)) {
    if (!validScope(scope) && !(scope==="legacy" && ["export","erase"].includes(action)))
      throw new Error("x_account_unknown");
  }
  if (action === "state") {
    if (session?.plan?.pro) await maybeAutoSync(session).catch(()=>{});
    return state(session,scope);
  }
  if ("accountId" in msg && msg.accountId !== (session?.user?.id || null)) throw new Error("account_changed");
  if (action === "request" && !session) return api("/auth/request",null,{email});
  if (action === "verify" && !session) {
    const signed = await api("/auth/verify",null,{email,code});
    await sessionStore({user:signed.user,token:signed.token});
    return runPro({action:"refresh"});
  }
  if (!session) {
    if (action === "refresh") return state(null,scope);
    throw new Error("Please sign in");
  }
  if (action === "logout") {
    await stopAll();
    await sessionStore(null);
    await api("/logout",session,{}).catch(()=>{});
    return;
  }
  if (action === "disable") {
    await setOptOut(scope, true);
    return stopSync(scope);
  }
  if (action === "cloud-only") {
    await requireViewer(scope);
    await queueWrite(()=>xhScoped(scope).clear());
    await enable(session, "all", scope);
    return synchronize(session, scope);
  }
  if (action === "erase") {
    await api("/cloud",session,null,"DELETE",scope);
    session.libraries = (session.libraries || []).filter(id=>id!==scope);
    await sessionStore(session);
    if (scope==="legacy") return;
    await setOptOut(scope, true);
    return stopSync(scope,"",{eraseOwner:session.user.id});
  }
  if (action === "export") {
    const history = [];
    let cursor = 0;
    for (;;) {
      const page = await api("/export",session,{cursor},"POST",scope);
      history.push(...page.rows.map(r=>r.item));
      if (!page.more) return {history};
      cursor = page.cursor;
    }
  }
  if (action === "checkout" || action === "portal") {
    const {url} = await api("/"+action,session,action==="checkout"?{plan}:{});
    const link = new URL(url);
    if (link.protocol !== "https:" || !/(^|\.)creem\.io$/.test(link.hostname) ||
        link.username || link.password || link.port) throw new Error("Invalid billing URL");
    await chrome.tabs.create({url:link.href});
    return;
  }
  if (action === "refresh" || action === "enable") {
    const {user,...current} = await api("/me",session);
    session.plan = current;
    if (action==="refresh") {
      const list = await api("/cloud",session).catch(error=>{
        if (error.status===401) throw error;
        return null;
      });
      if (Array.isArray(list?.accounts)) session.libraries = [
        ...list.accounts.filter(validScope), ...(list.legacy ? ["legacy"] : []),
      ];
    }
    await sessionStore(session);
    if (!current.pro) await stopAll("pro_required",{pause:true});
    if (action === "refresh") {
      if (current.pro) await maybeAutoSync(session).catch(()=>{});
      return state(session,scope);
    }
    await enable(session,mode || "all",scope);
  }
  if (action === "sync" || action === "enable") return synchronize(session,scope);
  throw new Error("Unknown action");
}

function queuePro(msg) {
  const {scope} = msg;
  const result = proQueue.then(()=>runPro(msg)).catch(async error=>{
    if (error.status === 401) {
      await stopAll("",{pause:true});
      await sessionStore(null);
    } else if (error.status === 403 && ["sync","enable","refresh"].includes(msg.action)) {
      await stopAll(error.message,{pause:true});
      if (msg.action !== "refresh") await runPro({action:"refresh"}).catch(async cause=>{
        if (cause.status === 401) await sessionStore(null);
      });
    } else if (validScope(scope) && ["sync","enable"].includes(msg.action)) {
      if (error.status === 410) await stopSync(scope,error.message);
      else await queueWrite(async()=>{
        const log = await journal(scope);
        if (log?.mode) await chrome.storage.local.set({[journalKey(scope)]:{...log,error:error.message}});
      });
    }
    throw error;
  });
  proQueue = result.catch(()=>{});
  return result;
}

chrome.action?.onClicked.addListener(()=>{
  (typeof openLocalHistory === "function" ? openLocalHistory() : chrome.runtime.openOptionsPage()).catch(()=>{});
});
chrome.alarms?.onAlarm.addListener(alarm=>{
  if (alarm.name === alarmName) xhCurrentAccount().then(scope=>{
    if (scope) return queuePro({action:"sync",scope});
  }).catch(()=>{});
});
chrome.runtime.onStartup?.addListener(schedule);
chrome.runtime.onInstalled?.addListener(schedule);
