/**
 * X History — local storage
 * Records post detail visits and list interactions (like / repost / reply / careful view).
 */
const validScope = id => typeof id === "string" && /^[1-9]\d{0,19}$/.test(id);
function xhHistoryKey(id) {
  if (id === "legacy") return "xHistory";
  if (!validScope(id)) throw new Error("x_account_unknown");
  return "xHistory:" + id;
}

function xhLangPref(value) {
  return value === "zh" || value === "en" ? value : "auto";
}
function xhResolveLang(pref, pageLang, uiLang) {
  const chosen = xhLangPref(pref);
  if (chosen !== "auto") return chosen;
  const raw = String(pageLang || uiLang || "en").toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  return raw.split("-")[0] || "en";
}

// Only the signed-in account switcher identifies the viewer. Never infer
// ownership from a post author, route, or an avatar in the timeline.
let modernViewer = null;
function sidebarHandle() {
  const handles = new Set();
  for (const menu of document.querySelectorAll('button[data-slot="xds-menu-trigger"]')) {
    const sidebar = menu.parentElement?.parentElement;
    if (!sidebar?.querySelector('nav a[href="/home"]')) continue;
    for (const span of menu.querySelectorAll("span")) {
      const match = /^@([a-z0-9_]{1,15})$/i.exec(span.textContent.trim());
      if (!match) continue;
      const handle = match[1].toLowerCase();
      if ([...sidebar.querySelectorAll("nav a")].some(a=>a.origin===location.origin && a.pathname.toLowerCase()==="/"+handle))
        handles.add(handle);
    }
  }
  return handles.size===1 ? [...handles][0] : null;
}
function xhViewer() {
  const menus = document.querySelectorAll('[data-testid="SideNav_AccountSwitcher_Button"]');
  if (!menus.length) return modernViewer && modernViewer.handle===sidebarHandle() ? modernViewer : null;
  const ids = new Set();
  let handle = "";
  for (const menu of menus) {
    for (const node of menu.querySelectorAll('[data-testid^="UserAvatar-Container-"]')) {
      const id = node.getAttribute("data-testid").slice("UserAvatar-Container-".length);
      if (validScope(id)) ids.add(id);
    }
    handle = menu.textContent.match(/@([a-zA-Z0-9_]{1,15})\b/)?.[1] || "";
  }
  return ids.size === 1 ? {id:[...ids][0],handle} : null;
}

async function xhAccounts() {
  const {xhAccounts = {}, xHistory} = await chrome.storage.local.get(["xhAccounts","xHistory"]);
  const list = Object.entries(xhAccounts).filter(([id])=>validScope(id)).map(([id,handle])=>({id,handle}));
  if ((xHistory?.status || xHistory)?.length) list.push({id:"legacy",handle:""});
  return list;
}
function xhScoped(id) {
  xhHistoryKey(id);
  return {...xhLocalStore,scope:id};
}

function xhReadHistory(store) {
  if (Array.isArray(store?.status)) return store.status;
  if (Array.isArray(store)) return store;
  return [];
}

function xhScopedAccountIds(data) {
  const ids = new Set();
  for (const key of Object.keys(data || {})) {
    if (!key.startsWith("xHistory:")) continue;
    const id = key.slice("xHistory:".length);
    if (validScope(id)) ids.add(id);
  }
  for (const id of Object.keys(data?.xhAccounts || {})) {
    if (validScope(id)) ids.add(id);
  }
  return ids;
}

function xhMergeItem(left, right) {
  const a = normalizeItem(left);
  const b = normalizeItem(right);
  const newer = b.visitedAt >= a.visitedAt ? b : a;
  const older = newer === b ? a : b;
  const actions = { ...older.actions };
  for (const [key, at] of Object.entries(newer.actions)) {
    actions[key] = Math.max(Number(at) || 0, Number(actions[key]) || 0);
  }
  const firstA = a.firstSeenAt || a.visitedAt || 0;
  const firstB = b.firstSeenAt || b.visitedAt || 0;
  return {
    id: a.id,
    url: newer.url || older.url,
    title: pickBetterText(newer.title, older.title),
    subtitle: pickBetterText(newer.subtitle, older.subtitle),
    author: newer.author || older.author,
    avatar: pickBetterAvatar(newer.avatar, older.avatar),
    media: normalizeMedia([...a.media, ...b.media]),
    visitedAt: Math.max(a.visitedAt, b.visitedAt),
    firstSeenAt: Math.min(firstA || firstB, firstB || firstA) || 0,
    sources: [...new Set([...a.sources, ...b.sources])],
    actions,
  };
}

function xhMergeHistory(primary, secondary) {
  const rows = new Map();
  for (const raw of [...primary, ...secondary]) {
    const item = normalizeItem(raw);
    if (!item.id) continue;
    const prev = rows.get(item.id);
    rows.set(item.id, prev ? xhMergeItem(prev, item) : item);
  }
  return [...rows.values()].sort((a, b) => b.visitedAt - a.visitedAt);
}

function normalizeMedia(media) {
  return ["photo", "video"].filter((tag) => Array.isArray(media) && media.includes(tag));
}

/** Known source tags (stable for UI / filter). */
const XH_SOURCES = {
  detail: "detail",
  like: "like",
  repost: "repost",
  reply: "reply",
  view: "view",
  bookmark: "bookmark",
};

const XH_ACTION_KEYS = {
  detail: "openedAt",
  like: "likedAt",
  repost: "repostedAt",
  reply: "repliedAt",
  view: "viewedAt",
  bookmark: "bookmarkedAt",
};

const xhLocalStore = {
  SOURCES: XH_SOURCES,
  ACTION_KEYS: XH_ACTION_KEYS,

  async getAll() {
    const XH_STORAGE_KEY = xhHistoryKey(this.scope);
    const data = await chrome.storage.local.get(XH_STORAGE_KEY);
    const store = data[XH_STORAGE_KEY] || {};
    // migrate: older versions stored { status: [], list: [] } or bare array
    return xhReadHistory(store).map(normalizeItem);
  },

  async saveAll(items, mutation) {
    // Chrome enforces the byte quota atomically, including escaped UTF-8
    // and any other keys. Reserve the warning key on every write (true is
    // smaller than false), so it still fits after a rejected insert.
    try {
      const delta = mutation && globalThis.xhSyncDelta
        ? await globalThis.xhSyncDelta(mutation,this.scope) : {};
      await chrome.storage.local.set({
        ...delta,
        [xhHistoryKey(this.scope)]: { status: items.map(normalizeItem) },
        xHistoryFull: false,
      });
    } catch (error) {
      if (/quota|storage.*full/i.test(error.message)) {
        await chrome.storage.local.set({ xHistoryFull: true });
      }
      throw error;
    }
  },

  /**
   * Upsert by tweet id.
   * @param {object} item — must include id, url
   * @param {object} [opts]
   * @param {string} [opts.source] — XH_SOURCES value
   * @param {boolean} [opts.bump=true] — move to front / refresh visitedAt
   * @param {number} [opts.at] — timestamp
   */
  async upsert(item, opts = {}) {
    if (!item?.id || !item?.url) return null;

    const source = opts.source || XH_SOURCES.detail;
    const bump = opts.bump !== false;
    const at = typeof opts.at === "number" ? opts.at : Date.now();

    const list = await this.getAll();
    const existing = list.find((x) => x.id === String(item.id));

    const title = pickBetterText(item.title, existing?.title);
    const subtitle = pickBetterText(item.subtitle, existing?.subtitle);
    const author = item.author || existing?.author || "";
    const avatar = pickBetterAvatar(item.avatar, existing?.avatar);

    const sources = new Set([
      ...(existing?.sources || []),
      ...(Array.isArray(item.sources) ? item.sources : []),
      source,
    ]);
    // Legacy rows without sources: treat as detail
    if (existing && !existing.sources?.length && !item.sources?.length) {
      sources.add(XH_SOURCES.detail);
    }

    const actions = { ...(existing?.actions || {}) };
    if (item.actions && typeof item.actions === "object") {
      Object.assign(actions, item.actions);
    }
    const actionKey = XH_ACTION_KEYS[source];
    if (actionKey) actions[actionKey] = at;

    const firstSeenAt =
      existing?.firstSeenAt || existing?.visitedAt || item.firstSeenAt || at;

    // View-only re-hits: update viewedAt / sources but keep sort position
    // unless this is the first time we ever store the item.
    const shouldBump = bump || !existing;

    const next = {
      id: String(item.id),
      url: item.url || existing?.url || "",
      title: title || (author ? `@${author}` : "Post"),
      subtitle: subtitle || (author ? `@${author}` : ""),
      author,
      avatar,
      media: normalizeMedia([...(existing?.media || []), ...normalizeMedia(item.media)]),
      visitedAt: shouldBump ? at : existing?.visitedAt || at,
      firstSeenAt,
      sources: [...sources],
      actions,
    };

    const filtered = list.filter((x) => x.id !== next.id);
    if (shouldBump) filtered.unshift(next);
    else {
      // Keep previous index when not bumping
      const idx = list.findIndex((x) => x.id === next.id);
      if (idx >= 0) filtered.splice(idx, 0, next);
      else filtered.unshift(next);
    }

    await this.saveAll(filtered, {type:"upsert", next, item, source, at});
    return next;
  },

  async remove(id) {
    const list = await this.getAll();
    await this.saveAll(list.filter((x) => x.id !== String(id)), {type:"remove", id:String(id)});
  },

  async clear() {
    await this.saveAll([], {type:"clear"});
  },
};

function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      id: "",
      url: "",
      title: "",
      subtitle: "",
      author: "",
      avatar: "",
      visitedAt: 0,
      firstSeenAt: 0,
      media: [],
      sources: [],
      actions: {},
    };
  }
  const sources = Array.isArray(raw.sources)
    ? [...new Set(raw.sources.filter(Boolean))]
    : raw.id
      ? [XH_SOURCES.detail]
      : [];
  const actions =
    raw.actions && typeof raw.actions === "object" ? { ...raw.actions } : {};
  const visitedAt = Number(raw.visitedAt) || 0;
  return {
    id: String(raw.id || ""),
    url: raw.url || "",
    title: raw.title || "",
    subtitle: raw.subtitle || "",
    author: raw.author || "",
    avatar: raw.avatar || "",
    media: normalizeMedia(raw.media),
    visitedAt,
    firstSeenAt: Number(raw.firstSeenAt) || visitedAt || 0,
    sources,
    actions,
  };
}

function pickBetterText(incoming, existing) {
  const a = (incoming || "").trim();
  const b = (existing || "").trim();
  if (!a) return b;
  if (!b) return a;
  if (a.length >= b.length) return a;
  return b;
}

function pickBetterAvatar(incoming, existing) {
  const a = (incoming || "").trim();
  const b = (existing || "").trim();
  if (a && /^https?:\/\//i.test(a)) return a;
  if (b && /^https?:\/\//i.test(b)) return b;
  return a || b || "";
}

// Reads stay local. Route mutations from all tabs through one worker queue.
globalThis.XHistoryStorage = {
  SOURCES:XH_SOURCES, ACTION_KEYS:XH_ACTION_KEYS,
  current:()=>typeof document === "undefined" ? null : xhViewer()?.id || null,
  accounts:xhAccounts,
  async getAll(scope=this.current()) {
    if (!scope) return [];
    if (scope !== "all") return xhScoped(scope).getAll();
    const accounts = await xhAccounts();
    const groups = await Promise.all(accounts.map(async ({id}) =>
      (await xhScoped(id).getAll()).map(row=>({...row,scope:id}))));
    return groups.flat().sort((a,b)=>b.visitedAt-a.visitedAt);
  },
};
if (typeof document !== "undefined" && globalThis.location?.protocol !== "chrome-extension:") {
  let last = null, label = "";
  function identify() {
    const viewer = xhViewer();
    const id = viewer?.id || null;
    if (last !== id || label !== viewer?.handle) {
      last = id;
      label = viewer?.handle;
      if (id) chrome.runtime.sendMessage({type:"xh:account",...viewer}).catch(()=>{});
      window.dispatchEvent(new Event("xh-account-change"));
    }
    return id;
  }
  // New X has no numeric avatar marker. Recheck the single public ID
  // field before a write/upload. Never use a handle as the storage key.
  let previous = null, generation = 0, observedHandle;
  function viewerId(value) {
    return /^u(?:=|%3D)([1-9]\d{0,19})$/i.exec(value)?.[1];
  }
  async function resolveViewer() {
    if (!globalThis.cookieStore || document.querySelectorAll('[data-testid="SideNav_AccountSwitcher_Button"]').length)
      return identify();
    const handle = sidebarHandle();
    const version = ++generation;
    let id;
    if (handle) {
      try {
        const field = await cookieStore.get("twid");
        id = viewerId(field?.value);
      } catch { /* Keep recording paused. */ }
    }
    if (version!==generation) return null;
    // Cookie and sidebar can change in either order, even in another tab.
    const mismatch = previous && ((id===previous.id)!==(handle===previous.handle));
    modernViewer = id && !mismatch && handle===sidebarHandle() ? {id,handle} : null;
    if (modernViewer) previous = modernViewer;
    return identify();
  }
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (msg.type !== "xh:viewer") return;
    resolveViewer().then(reply,()=>reply(null));
    return true;
  });
  function updateViewer(force=false) {
    const handle = globalThis.cookieStore ? sidebarHandle() : null;
    if (force || handle!==observedHandle) {
      observedHandle = handle;
      modernViewer = null;
      identify();
      resolveViewer();
    } else identify();
  }
  if (globalThis.cookieStore) {
    cookieStore.addEventListener("change",event=>{
      const fields = event.changed.filter(item=>item.name==="twid");
      const deleted = event.deleted.some(item=>item.name==="twid");
      if (!deleted && !fields.length) return;
      // X renews the same cookie during hydration. Revalidate without
      // first invalidating a still-matching, confirmed identity.
      if (!deleted && fields.length===1 && modernViewer &&
          viewerId(fields[0].value)===modernViewer.id && sidebarHandle()===modernViewer.handle) {
        resolveViewer();
      } else updateViewer(true);
    });
    window.addEventListener("focus",()=>resolveViewer());
  }
  let scheduled = false;
  new MutationObserver(()=>{
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(()=>{ scheduled = false; updateViewer(); });
  }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["data-testid","href","data-slot"]});
  updateViewer();
  async function write(method,scope,...args) {
    if (method === "upsert" && !scope) return null;
    xhHistoryKey(scope);
    const response = await chrome.runtime.sendMessage({ type:"xh:write",method,scope,args });
    if (!response?.ok) throw new Error(response?.error || "History write failed");
    return response.value;
  }
  Object.assign(XHistoryStorage,{
    upsert:(item,opts)=>write("upsert",identify(),item,opts),
    remove:(id,scope=identify())=>write("remove",scope,id),
    clear:(scope=identify())=>write("clear",scope),
  });
}
