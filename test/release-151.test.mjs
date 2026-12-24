import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load(files, context) {
  for (const file of files) {
    vm.runInContext(readFileSync(new URL("../src/" + file + ".js", import.meta.url), "utf8"), context);
  }
  return context;
}

test("xhCurrentAccount ignores discarded tabs and pauses when a live tab is silent", async () => {
  const tabs = [
    { id: 1, discarded: true },
    { id: 2 },
    { id: 4 },
  ];
  const viewers = { 1: "999", 2: "123", 4: "123" };
  const context = vm.createContext({
    URL,
    importScripts() {},
    chrome: {
      runtime: { id: "ext", onMessage: { addListener() {} } },
      webNavigation: { onHistoryStateUpdated: { addListener() {} }, onCompleted: { addListener() {} }, onCommitted: { addListener() {} } },
      tabs: {
        query: async () => tabs,
        sendMessage: async id => {
          if (viewers[id] == null) throw new Error("unreachable");
          return viewers[id];
        },
      },
    },
    validScope: id => typeof id === "string" && /^[1-9]\d{0,19}$/.test(id),
  });
  vm.runInContext(readFileSync(new URL("../src/background.js", import.meta.url), "utf8"), context);
  assert.equal(await context.xhCurrentAccount(), "123");
  viewers[4] = "456";
  assert.equal(await context.xhCurrentAccount(), null);
  viewers[4] = "123";
  tabs.push({ id: 3 });
  viewers[3] = null;
  assert.equal(await context.xhCurrentAccount(), null);
});

test("language preference resolves auto from the last X page language", () => {
  const context = vm.createContext({});
  load(["storage"], context);
  assert.equal(context.xhLangPref("nope"), "auto");
  assert.equal(context.xhResolveLang("zh", "en", "en-US"), "zh");
  assert.equal(context.xhResolveLang("en", "zh-CN", "zh-CN"), "en");
  assert.equal(context.xhResolveLang("auto", "zh-CN", "en-US"), "zh");
  assert.equal(context.xhResolveLang("auto", "", "en-US"), "en");
  assert.equal(context.xhResolveLang("auto", "ja", "en"), "ja");
});

test("Pro auto-sync respects opt-out and a different Pro owner", async () => {
  const data = {
    xhAccounts: { "123": "demo" },
    "xHistory:123": { status: [{ id: "1", url: "https://x.com/a/status/1", visitedAt: 10, title: "kept" }] },
  };
  const server = { viewer: "123", owner: "alice", epoch: "library", pro: true };
  const context = vm.createContext({
    crypto, URL, AbortSignal,
    xhCurrentAccount: async () => server.viewer,
    remember: async () => {},
    chrome: {
      storage: { local: {
        async get(key) { return Array.isArray(key) ? structuredClone(data) : { [key]: structuredClone(data[key]) }; },
        async set(changes) { Object.assign(data, structuredClone(changes)); },
      } },
      alarms: { onAlarm: { addListener() {} }, get() {}, create() {}, clear() {} },
      runtime: {},
    },
    async fetch(url, options) {
      const user = { id: server.owner };
      switch (new URL(url).pathname) {
        case "/auth/verify": return Response.json({ user, token: "local" });
        case "/logout": return Response.json({});
        case "/me": return Response.json({ user, pro: server.pro });
        case "/cloud": return Response.json({ accounts: [] });
        case "/v2/sync": {
          const packet = JSON.parse(options.body || "{}");
          if (!packet.epoch) return Response.json({ xAccount: server.viewer, epoch: server.epoch });
          return Response.json({ xAccount: server.viewer, rows: [], cursor: (packet.cursor || 0) + 1, more: false });
        }
        default: throw new Error("Unexpected request " + url);
      }
    },
  });
  load(["storage", "cloud"], context);
  vm.runInContext(`
    let session = null;
    sessionStore = async function(value) {
      if (arguments.length) session = value;
      return session;
    };
    let writes = Promise.resolve();
    function queueWrite(fn) { return writes = writes.then(fn); }
  `, context);
  const run = (action, extra = {}) => context.queuePro({ action, scope: "123", ...extra });

  await run("verify");
  assert.equal((await run("state")).needsMergeConfirm, true);
  assert.equal(data["xhJournal:123"]?.mode, undefined);
  await run("enable", { mode: "all" });
  assert.equal(data["xhJournal:123"].mode, "all");
  await run("disable");
  assert.equal(data.xhSyncOptOut["123"], true);
  assert.equal(data["xhJournal:123"].mode, undefined);
  await run("refresh");
  assert.equal(data["xhJournal:123"].mode, undefined);

  data.xhLastProOwner = "alice";
  data.xhSyncOptOut = {};
  await run("logout");
  server.owner = "bob";
  await run("verify");
  assert.equal((await run("state")).needsMergeConfirm, true);
  assert.equal(data["xhJournal:123"].mode, undefined);
  await run("cloud-only");
  assert.equal((data["xHistory:123"].status || []).length, 0);
  assert.equal(data["xhJournal:123"].mode, "all");
  assert.equal(data.xhLastProOwner, "bob");
});

test("1.5.1 UI keeps a restrained Pro badge, language switcher, sidebar toggles and sync debounce", () => {
  const content = readFileSync(new URL("../src/content.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/content.css", import.meta.url), "utf8");
  const pro = readFileSync(new URL("../src/pro.js", import.meta.url), "utf8");
  const html = readFileSync(new URL("../src/pro.html", import.meta.url), "utf8");
  const background = readFileSync(new URL("../src/background.js", import.meta.url), "utf8");
  assert.equal(css.includes("#ffcf39"), false);
  assert.match(content, /label = status==="upgrade" \? upgrade : "Pro"/);
  assert.match(content, /data-xh-legacy/);
  assert.match(content, /xh:claim-legacy/);
  assert.match(content, /xhHideNativeHistory/);
  assert.match(content, /xhHideSidebar/);
  assert.match(content, /row\.id !== nativeRow\?\.id/);
  assert.match(html, /id="xh-lang"/);
  assert.match(pro, /Auto/);
  assert.match(pro, /xhHideNativeHistory/);
  assert.match(background, /scheduleSyncPush/);
  assert.match(background, /6000/);
  assert.match(background, /xh:sync-pull/);
  assert.match(background, /openLocalHistory/);
  assert.doesNotMatch(background, /migrateLegacy/);
  assert.match(content, /other X accounts used in this browser profile/);
  assert.match(pro, /Clear local history for this X account/);
  assert.match(pro, /if \(action === "disable".*render\(\)/s);
});

test("1.5.0 stopped journals stay opted out after upgrade", async () => {
  const data = {
    xhAccounts: { "123": "demo" },
    "xHistory:123": { status: [{ id: "1", url: "https://x.com/a/status/1", visitedAt: 10, title: "local" }] },
    "xhJournal:123": { error: "stopped", deferred: [{ owner: "alice", epoch: "library", ids: [] }] },
  };
  const packets = [];
  const server = { viewer: "123", owner: "alice", epoch: "library", pro: true };
  const context = vm.createContext({
    crypto, URL, AbortSignal,
    xhCurrentAccount: async () => server.viewer,
    remember: async () => {},
    chrome: {
      storage: { local: {
        async get(key) { return Array.isArray(key) ? structuredClone(data) : { [key]: structuredClone(data[key]) }; },
        async set(changes) { Object.assign(data, structuredClone(changes)); },
      } },
      alarms: { onAlarm: { addListener() {} }, get() {}, create() {}, clear() {} },
      runtime: {},
    },
    async fetch(url, options) {
      const user = { id: server.owner };
      switch (new URL(url).pathname) {
        case "/auth/verify": return Response.json({ user, token: "local" });
        case "/me": return Response.json({ user, pro: server.pro });
        case "/cloud": return Response.json({ accounts: [] });
        case "/v2/sync": {
          const packet = JSON.parse(options.body || "{}");
          packets.push(packet);
          if (!packet.epoch) return Response.json({ xAccount: server.viewer, epoch: server.epoch });
          return Response.json({ xAccount: server.viewer, rows: [], cursor: (packet.cursor || 0) + 1, more: false });
        }
        default: throw new Error("Unexpected request " + url);
      }
    },
  });
  load(["storage", "cloud"], context);
  vm.runInContext(`
    let session = null;
    sessionStore = async function(value) {
      if (arguments.length) session = value;
      return session;
    };
    let writes = Promise.resolve();
    function queueWrite(fn) { return writes = writes.then(fn); }
  `, context);
  const run = (action, extra = {}) => context.queuePro({ action, scope: "123", ...extra });
  await run("verify");
  const state = await run("state");
  await run("refresh");
  assert.equal(state.mode, "off");
  assert.equal(data.xhSyncOptOut["123"], true);
  assert.equal(data["xhJournal:123"].mode, undefined);
  assert.equal(packets.length, 0);
});

test("upgraded devices without xhLastProOwner require merge confirm for another Pro email", async () => {
  const data = {
    xhAccounts: { "123": "demo" },
    "xHistory:123": { status: [{ id: "9", url: "https://x.com/a/status/9", visitedAt: 10, title: "alice post" }] },
    "xhJournal:123": { error: "", deferred: [{ owner: "alice", epoch: "library", ids: [] }] },
  };
  const packets = [];
  const server = { viewer: "123", owner: "bob", epoch: "library", pro: true };
  const context = vm.createContext({
    crypto, URL, AbortSignal,
    xhCurrentAccount: async () => server.viewer,
    remember: async () => {},
    chrome: {
      storage: { local: {
        async get(key) { return Array.isArray(key) ? structuredClone(data) : { [key]: structuredClone(data[key]) }; },
        async set(changes) { Object.assign(data, structuredClone(changes)); },
      } },
      alarms: { onAlarm: { addListener() {} }, get() {}, create() {}, clear() {} },
      runtime: {},
    },
    async fetch(url, options) {
      const user = { id: server.owner };
      switch (new URL(url).pathname) {
        case "/auth/verify": return Response.json({ user, token: "local" });
        case "/me": return Response.json({ user, pro: server.pro });
        case "/cloud": return Response.json({ accounts: [] });
        case "/v2/sync": {
          const packet = JSON.parse(options.body || "{}");
          packets.push(packet);
          if (!packet.epoch) return Response.json({ xAccount: server.viewer, epoch: server.epoch });
          return Response.json({ xAccount: server.viewer, rows: [], cursor: (packet.cursor || 0) + 1, more: false });
        }
        default: throw new Error("Unexpected request " + url);
      }
    },
  });
  load(["storage", "cloud"], context);
  vm.runInContext(`
    let session = null;
    sessionStore = async function(value) {
      if (arguments.length) session = value;
      return session;
    };
    let writes = Promise.resolve();
    function queueWrite(fn) { return writes = writes.then(fn); }
  `, context);
  const run = (action, extra = {}) => context.queuePro({ action, scope: "123", ...extra });
  await run("verify");
  const state = await run("state");
  assert.equal(state.needsMergeConfirm, true);
  assert.equal(state.mode, "off");
  assert.equal(data["xhJournal:123"].mode, undefined);
  assert.equal(packets.some(packet => packet.changes?.some(change => change.id === "9")), false);
});
