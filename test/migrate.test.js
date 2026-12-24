const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function environment(seed = {}) {
  const run = (file, ctx) => vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../src", file), "utf8"), ctx,
  );
  let listener;
  let store = structuredClone(seed);
  let active = "123";
  const local = {
    async get() { return structuredClone(store); },
    async set(data) { store = { ...store, ...structuredClone(data) }; },
    async remove(key) { for (const name of [].concat(key)) delete store[name]; },
  };
  const runtime = {
    id: "test",
    onMessage: { addListener(fn) { listener ??= fn; } },
    sendMessage(message) {
      return new Promise((resolve) => {
        assert.equal(listener(structuredClone(message), { id: "test", tab: { id: 1 } }, resolve), true);
      });
    },
  };
  const event = { addListener() {} };
  const chrome = {
    storage: { local }, runtime, tabs: { sendMessage: async () => active },
    webNavigation: { onHistoryStateUpdated: event, onCompleted: event, onCommitted: event },
  };
  const worker = vm.createContext({
    chrome, TextEncoder, crypto, importScripts: file => run(file, worker),
  });
  run("background.js", worker);
  const open = () => {
    const tab = vm.createContext({
      chrome, Event, queueMicrotask, window: { dispatchEvent() {} },
      MutationObserver: class { observe() {} },
      document: { querySelectorAll: () => active ? [{
        textContent: "@demo", querySelectorAll: () => [{ getAttribute: () => "UserAvatar-Container-" + active }],
      }] : [] },
    });
    run("storage.js", tab);
    return tab.XHistoryStorage;
  };
  open.switch = id => active = id;
  open.snapshot = () => structuredClone(store);
  open.identify = (id = active, handle = "demo") =>
    runtime.sendMessage({ type: "xh:account", id, handle });
  return open;
}

const post = (id, extra = {}) => ({
  id: String(id),
  url: "https://x.com/test/status/" + id,
  title: extra.title || "Post " + id,
  author: extra.author || "alice",
  visitedAt: extra.visitedAt ?? Number(id),
  firstSeenAt: extra.firstSeenAt ?? extra.visitedAt ?? Number(id),
  sources: extra.sources || ["detail"],
  media: extra.media || [],
  actions: extra.actions || {},
  ...extra,
});

test("fresh 1.3.1 upgrade migrates xHistory into the signed-in account", async () => {
  const open = environment({
    xHistory: { status: [post(11, { visitedAt: 30 }), post(10, { visitedAt: 20 })] },
  });
  const tab = open();
  await open.identify();
  const local = open.snapshot();
  assert.equal(local.xHistory, undefined);
  assert.deepEqual(local["xHistory:123"].status.map(row => row.id), ["11", "10"]);
  assert.deepEqual(structuredClone(await tab.getAll()).map(row => row.id), ["11", "10"]);
  assert.equal((await tab.getAll("legacy")).length, 0);
  await open.identify();
  assert.equal(open.snapshot().xHistory, undefined);
  assert.equal((await tab.getAll()).length, 2);
});

test("1.5.0 upgrade merges overlapping and distinct posts into the current account", async () => {
  const open = environment({
    xhAccounts: { "123": "demo" },
    xHistory: { status: [
      post(1, { visitedAt: 50, firstSeenAt: 8, sources: ["like"], media: ["photo"], title: "Legacy title", actions: { likedAt: 50 } }),
      post(2, { visitedAt: 15, sources: ["view"], firstSeenAt: 5 }),
    ] },
    "xHistory:123": { status: [
      post(1, { visitedAt: 40, firstSeenAt: 12, sources: ["detail"], media: ["video"], title: "New", actions: { openedAt: 40 } }),
      post(3, { visitedAt: 60, sources: ["bookmark"] }),
    ] },
  });
  const tab = open();
  await open.identify();
  const rows = structuredClone(await tab.getAll());
  assert.deepEqual(rows.map(row => row.id), ["3", "1", "2"]);
  assert.equal(rows[1].visitedAt, 50);
  assert.equal(rows[1].firstSeenAt, 8);
  assert.deepEqual(rows[1].sources.sort(), ["detail", "like"]);
  assert.deepEqual(rows[1].media, ["photo", "video"]);
  assert.equal(rows[1].actions.likedAt, 50);
  assert.equal(rows[1].actions.openedAt, 40);
  assert.equal(open.snapshot().xHistory, undefined);
});

test("multiple local accounts keep the legacy archive unmerged", async () => {
  const open = environment({
    xhAccounts: { "123": "demo", "456": "other" },
    xHistory: { status: [post(9, { title: "legacy post" })] },
    "xHistory:123": { status: [post(1)] },
    "xHistory:456": { status: [post(2)] },
  });
  const tab = open();
  await open.identify();
  const local = open.snapshot();
  assert.equal(local.xHistory.status[0].id, "9");
  assert.deepEqual(local["xHistory:123"].status.map(row => row.id), ["1"]);
  assert.deepEqual(structuredClone(await tab.getAll("legacy")).map(row => row.id), ["9"]);
  assert.equal((await tab.getAll()).some(row => row.id === "9"), false);
});

test("legacy stays archived when the only scoped library belongs to another account", async () => {
  const open = environment({
    xhAccounts: { "456": "other" },
    xHistory: { status: [post(9)] },
    "xHistory:456": { status: [post(2)] },
  });
  const tab = open();
  await open.identify("123");
  assert.equal(open.snapshot().xHistory.status[0].id, "9");
  assert.equal((await tab.getAll("123")).length, 0);
});

test("migration is serialized with concurrent writes and stays idempotent", async () => {
  const open = environment({
    xHistory: { status: [post(1, { visitedAt: 10, sources: ["detail"] })] },
  });
  const a = open(), b = open();
  await Promise.all([
    open.identify(),
    a.upsert(post(1, { visitedAt: 20 }), { source: "like", at: 20 }),
    b.upsert(post(2), { at: 30 }),
    open.identify(),
  ]);
  const rows = structuredClone(await a.getAll());
  assert.deepEqual(rows.map(row => row.id), ["2", "1"]);
  assert.deepEqual(rows[1].sources.sort(), ["detail", "like"]);
  assert.equal(open.snapshot().xHistory, undefined);
  await open.identify();
  assert.deepEqual(structuredClone(await a.getAll()).map(row => row.id), ["2", "1"]);
});

for (const mode of ["all", "future", "off"]) {
  test("Pro journal after legacy migration when sync mode is " + mode, async () => {
    const journal = mode === "off" ? undefined : {
      mode, owner: "alice", epoch: "library", cursor: 0, counter: 0,
      managed: { "3": true }, pending: {}, deferred: [],
    };
    const open = environment({
      xhAccounts: { "123": "demo" },
      xHistory: { status: [post(1, { visitedAt: 20 }), post(2, { visitedAt: 10 })] },
      "xHistory:123": { status: [post(3, { visitedAt: 30 })] },
      ...(journal ? { "xhJournal:123": journal } : {}),
    });
    open();
    await open.identify();
    const local = open.snapshot();
    assert.equal(local.xHistory, undefined);
    assert.deepEqual(local["xHistory:123"].status.map(row => row.id), ["3", "1", "2"]);
    if (mode === "all") {
      assert.equal(local["xhJournal:123"].managed["1"], true);
      assert.equal(local["xhJournal:123"].managed["2"], true);
      assert.equal(local["xhJournal:123"].pending["1"].item, undefined);
      assert.equal(local["xhJournal:123"].pending["2"].item, undefined);
    } else if (mode === "future") {
      assert.equal(local["xhJournal:123"].pending["1"], undefined);
      assert.equal(local["xhJournal:123"].pending["2"], undefined);
      assert.equal(local["xhJournal:123"].managed["1"], undefined);
    } else {
      assert.equal(local["xhJournal:123"], undefined);
    }
  });
}
