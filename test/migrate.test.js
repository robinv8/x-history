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
    storage: { local }, runtime, tabs: { sendMessage: async () => active, query: async () => [{ id: 1 }] },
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
  open.claim = (scope = active) =>
    runtime.sendMessage({ type: "xh:claim-legacy", scope });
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

test("fresh 1.3.1 upgrade keeps xHistory unassigned even with one signed-in account", async () => {
  const open = environment({
    xHistory: { status: [post(11, { visitedAt: 30 }), post(10, { visitedAt: 20 })] },
  });
  const tab = open();
  await open.identify();
  const local = open.snapshot();
  assert.deepEqual(local.xHistory.status.map(row => row.id), ["11", "10"]);
  assert.equal(local["xHistory:123"], undefined);
  assert.equal((await tab.getAll()).length, 0);
  assert.deepEqual(structuredClone(await tab.getAll("legacy")).map(row => row.id), ["11", "10"]);
});

test("explicit claim merges overlapping and distinct posts into the current account", async () => {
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
  assert.equal(open.snapshot().xHistory.status.length, 2);
  const claimed = await open.claim();
  assert.equal(claimed.ok, true);
  const rows = structuredClone(await tab.getAll());
  assert.deepEqual(rows.map(row => row.id), ["3", "1", "2"]);
  assert.equal(rows[1].visitedAt, 50);
  assert.equal(rows[1].firstSeenAt, 8);
  assert.deepEqual(rows[1].sources.sort(), ["detail", "like"]);
  assert.deepEqual(rows[1].media, ["photo", "video"]);
  assert.equal(rows[1].actions.likedAt, 50);
  assert.equal(rows[1].actions.openedAt, 40);
  assert.equal(open.snapshot().xHistory, undefined);
  const again = await open.claim();
  assert.equal(again.value.moved, 0);
});

test("claim stays serialized with concurrent writes", async () => {
  const open = environment({
    xHistory: { status: [post(1, { visitedAt: 10, sources: ["detail"] })] },
  });
  const a = open(), b = open();
  await open.identify();
  await Promise.all([
    open.claim(),
    a.upsert(post(1, { visitedAt: 20 }), { source: "like", at: 20 }),
    b.upsert(post(2), { at: 30 }),
  ]);
  const rows = structuredClone(await a.getAll());
  assert.deepEqual(rows.map(row => row.id), ["2", "1"]);
  assert.deepEqual(rows[1].sources.sort(), ["detail", "like"]);
  assert.equal(open.snapshot().xHistory, undefined);
});

for (const mode of ["all", "future", "off"]) {
  test("Pro journal after explicit legacy claim when sync mode is " + mode, async () => {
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
    assert.equal(open.snapshot().xHistory.status.length, 2);
    await open.claim();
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
