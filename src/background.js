importScripts("storage.js");
importScripts("cloud.js");

// Concurrent tabs share a single offscreen document. Check the actual context
// again on the next request, even after a service worker restart.
const searchPage = "src/semantic/offscreen.html";
const badgeAlarm = "xh-pro-badge-expiry";
// The page only learns the label to display. No subscription dates, profile,
// sync settings or credentials leave the extension worker.
async function proBadge() {
  const session = await sessionStore();
  const plan = session?.plan;
  let status = "unknown";
  if (plan?.pro === false) status = "upgrade";
  else if (plan?.pro === true && Number.isSafeInteger(plan.periodEnd)) {
    if (plan.periodEnd <= Date.now()) status = "upgrade";
    else {
      await chrome.alarms.create(badgeAlarm,{when:plan.periodEnd});
      status = "active";
    }
  }
  let scope = null, log = null;
  try {
    scope = await xhCurrentAccount();
    log = scope ? await journal(scope) : null;
  } catch { /* Badge tests may omit storage helpers. */ }
  const linked = session && log?.owner === session.user.id && log?.mode;
  let sync = "off";
  if (linked) {
    if (!scope || status !== "active") sync = "paused";
    else if (Object.keys(log.pending || {}).length) sync = "syncing";
    else sync = "synced";
  } else if (status === "active") {
    let opted = false;
    try { opted = !!(scope && typeof optedOut === "function" && await optedOut(scope)); } catch {}
    sync = opted ? "off" : "paused";
  }
  let localCount = 0;
  try { if (scope) localCount = (await XHistoryStorage.getAll(scope)).length; } catch {}
  return {
    status, sync, scope: scope || null,
    lastSync: linked ? log.lastSync || null : null,
    pending: linked ? Object.keys(log.pending).length : 0,
    localCount,
  };
}
async function invalidateProBadge() {
  const tabs = await chrome.tabs.query({url:["https://x.com/*","https://twitter.com/*"]});
  await Promise.allSettled(tabs.map(tab=>chrome.tabs.sendMessage(tab.id,{type:"xh:badge-changed"})));
}
chrome.alarms?.onAlarm.addListener(alarm=>{
  if (alarm.name === badgeAlarm) invalidateProBadge().catch(()=>{});
});

let preparingSearch;
async function ensureSearchPage() {
  const url = chrome.runtime.getURL(searchPage);
  const exists = chrome.runtime.getContexts
    ? (await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"], documentUrls:[url]})).length > 0
    : (await self.clients.matchAll()).some(client=>client.url===url);
  if (!exists) {
    await chrome.offscreen.createDocument({
      url:searchPage,
      reasons:["WORKERS"],
      justification:"Run local semantic search in dedicated workers without opening a tab or uploading history.",
    });
  }
}

// Keep the response channel open until storage.local.set completes. A failed
// mutation reports to its caller without blocking later tabs' writes.
let writeQueue = Promise.resolve();
function queueWrite(fn) {
  const result = writeQueue.then(fn);
  writeQueue = result.catch(() => {});
  return result;
}

// Never authorize uploads with a stale last-seen ID after logout.
async function viewer(tabId,documentId) {
  try {
    const id = await chrome.tabs.sendMessage(tabId,{type:"xh:viewer"},documentId ? {documentId} : {});
    return validScope(id) ? id : null;
  } catch { return null; }
}
async function xhCurrentAccount() {
  const tabs = await chrome.tabs.query({url:["https://x.com/*","https://twitter.com/*"]});
  const ids = [];
  for (const tab of tabs || []) {
    if (tab.discarded) continue;
    const id = await viewer(tab.id);
    if (!validScope(id)) return null;
    ids.push(id);
  }
  if (!ids.length) return null;
  return ids.every(id => id === ids[0]) ? ids[0] : null;
}
async function remember(id,handle) {
  const {xhAccounts = {}} = await chrome.storage.local.get("xhAccounts");
  if (Object.hasOwn(xhAccounts,id) && (!handle || xhAccounts[id]===handle)) return;
  xhAccounts[id] = handle || "";
  await chrome.storage.local.set({xhAccounts});
}

// 1.3.1 stored every visit under the bare xHistory key. Keep that library
// unassigned until the signed-in user explicitly claims it for this account.
async function claimLegacy(id) {
  if (!validScope(id)) throw new Error("x_account_unknown");
  const data = await chrome.storage.local.get(null);
  const legacy = xhReadHistory(data.xHistory).map(normalizeItem).filter(row => row.id);
  if (!legacy.length) return { moved: 0 };
  const merged = xhMergeHistory(await xhScoped(id).getAll(), legacy);
  const journal = typeof xhEnqueueMigrated === "function"
    ? await xhEnqueueMigrated(id, legacy.map(row => row.id))
    : {};
  try {
    await chrome.storage.local.set({
      ...journal,
      [xhHistoryKey(id)]: { status: merged },
      xHistoryFull: false,
    });
    await chrome.storage.local.remove("xHistory");
  } catch (error) {
    if (/quota|storage.*full/i.test(error.message)) {
      await chrome.storage.local.set({ xHistoryFull: true });
    }
    throw error;
  }
  return { moved: legacy.length };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === "xh:pro-badge" && sender.tab && isXUrl(sender.url)) {
    proBadge().then(value=>respond(value),()=>respond({status:"unknown",sync:"off"}));
    return true;
  }
  if (message?.type === "xh:sync-pull" && sender.tab && isXUrl(sender.url)) {
    pullActiveSync().then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message?.type === "xh:account" && sender.tab && validScope(message.id)) {
    queueWrite(async()=>{
      if (await viewer(sender.tab.id,sender.documentId)===message.id) {
        await remember(message.id,/^[a-z0-9_]{1,15}$/i.test(message.handle) ? message.handle : "");
        try { await maybeAutoSync(await sessionStore()); } catch {}
      }
    }).then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message?.type === "xh:prepare-search" && sender.tab && isXUrl(sender.url)) {
    preparingSearch ??= ensureSearchPage().finally(()=>{ preparingSearch = undefined; });
    preparingSearch.then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message?.type === "xh:open-pro") {
    chrome.runtime.openOptionsPage();
    respond({ok:true});
    return;
  }
  if (message?.type === "xh:claim-legacy" && sender.tab && validScope(message.scope)) {
    queueWrite(async()=>{
      if (await viewer(sender.tab.id, sender.documentId) !== message.scope)
        throw new Error("x_account_changed");
      return claimLegacy(message.scope);
    }).then(
      value => respond({ok:true, value}),
      error => respond({ok:false, error:error.message}),
    );
    return true;
  }
  if (message?.type === "xh:pro") {
    if (sender.url !== chrome.runtime.getURL("src/pro.html")) return;
    queuePro(message).then(
      value => respond({ok:true,value}),
      error => respond({ok:false,error:error.message}),
    );
    return true;
  }
  if (message?.type !== "xh:write") return;
  const { method, args } = message;
  if (!["upsert", "remove", "clear"].includes(method) || !Array.isArray(args)) {
    respond({ ok: false, error: "Invalid history write" });
    return;
  }
  const result = queueWrite(async()=>{
    const {scope} = message;
    const store = xhScoped(scope);
    if (method === "upsert") {
      if (!validScope(scope) || !sender.tab || await viewer(sender.tab.id,sender.documentId)!==scope)
        return null;
      await remember(scope);
    }
    const value = await store[method](...args);
    scheduleSyncPush();
    return value;
  });
  result.then(
    (value) => respond({ ok: true, value }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});

/**
 * Notify content scripts on X SPA / full navigations.
 */
function isXUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname === "x.com" || u.hostname === "twitter.com" || u.hostname.endsWith(".x.com");
  } catch {
    return false;
  }
}

function notify(tabId, url, reason) {
  if (!tabId || tabId < 0 || !isXUrl(url)) return;
  chrome.tabs.sendMessage(tabId, { type: "xh:navigate", url, reason }).catch(() => {
    // content script not ready yet — ignore
  });
}

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  notify(details.tabId, details.url, "history");
});

chrome.webNavigation.onCompleted.addListener((details) => {
  if (details.frameId !== 0) return;
  notify(details.tabId, details.url, "completed");
});

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  notify(details.tabId, details.url, "committed");
});

chrome.runtime.onInstalled?.addListener(details => {
  if (details?.reason === "update" && typeof preserveStoppedSync === "function")
    preserveStoppedSync().catch(() => {});
});

let syncPushTimer;
function scheduleSyncPush() {
  if (typeof clearTimeout === "function") clearTimeout(syncPushTimer);
  if (typeof setTimeout !== "function") return;
  syncPushTimer = setTimeout(()=>{ pullActiveSync().catch(()=>{}); }, 6000);
  syncPushTimer.unref?.();
}
async function pullActiveSync() {
  const scope = await xhCurrentAccount();
  if (!scope) return;
  const log = await journal(scope);
  if (!log?.mode) return;
  await queuePro({action:"sync", scope});
}
async function openLocalHistory() {
  const url = "https://x.com/home#xh-history";
  const tabs = await chrome.tabs.query({url:["https://x.com/*","https://twitter.com/*"]});
  const existing = (tabs || []).find(tab => !tab.discarded) || (tabs || [])[0];
  if (existing?.id) {
    await chrome.tabs.update(existing.id, {active:true, url});
    if (existing.windowId != null) await chrome.windows?.update(existing.windowId, {focused:true});
    return;
  }
  await chrome.tabs.create({url});
}
