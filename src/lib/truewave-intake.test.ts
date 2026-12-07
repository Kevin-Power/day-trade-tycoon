import assert from "node:assert/strict";
import test from "node:test";
import {
  KEPT_NOTICE,
  NOTICE_EVENT,
  PENDING_TTL_MS,
  TRUEWAVE_CHANGED_EVENT,
  WATCH_MAX,
  capturePendingLink,
  clearPendingLink,
  clearsPendingLink,
  importOutcome,
  joinTarget,
  readNotice,
  readPendingLink,
  saveNotice,
  strippedSearch,
  type StorageLike,
} from "./truewave-intake.ts";
import { parseTruewaveLink } from "./truewave.ts";

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}
const throwing: StorageLike = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

test("capture keeps the codes and strips only from and watch", () => {
  assert.equal(strippedSearch("?from=truewave&watch=2330&lesson=x"), "?lesson=x");
  assert.equal(strippedSearch("?from=truewave&watch=2330"), "");
  assert.equal(strippedSearch("?lesson=x"), "?lesson=x");
  const storage = memoryStorage();
  const link = capturePendingLink("?from=truewave&watch=2330,2317,zz", storage, 1000);
  assert.deepEqual(link, { codes: ["2330", "2317"], badFormat: 1, full: false, at: 1000 });
  assert.deepEqual(readPendingLink(storage, 1000), link);
  clearPendingLink(storage);
  assert.equal(readPendingLink(storage, 1000), null);
});

test("pending link survives a storage that throws", () => {
  const link = capturePendingLink("?from=truewave&watch=2330", throwing, 5);
  assert.ok(link);
  assert.deepEqual(readPendingLink(throwing, 5), link);
  assert.deepEqual(readPendingLink(null, 5), link);
  clearPendingLink(throwing);
  assert.equal(readPendingLink(throwing, 5), null);
});

test("a class link leads to the lobby with only a 真波 link's from and watch (2026-12-06)", () => {
  assert.equal(joinTarget("?from=truewave&watch=2330"), "/?from=truewave&watch=2330");
  assert.equal(joinTarget("?from=truewave&watch=2330,3037,00878&openExternalBrowser=1"), "/?from=truewave&watch=2330,3037,00878");
  assert.equal(joinTarget("?openExternalBrowser=1&watch=2330,3037&lesson=x&from=truewave"), "/?from=truewave&watch=2330,3037");
  assert.equal(joinTarget("from=truewave&watch=2330"), "/?from=truewave&watch=2330", "with or without the leading ?");
  // Without from=truewave (exactly) there is nothing to carry: plain /, as before.
  for (const search of ["", "?", "?openExternalBrowser=1", "?watch=2330", "?from=Truewave&watch=2330", "?from=other&watch=2330", "?from=truewave", "?from=x&from=truewave&watch=2330"])
    assert.equal(joinTarget(search), "/", search);
  // watch as given: an encoded comma reads the same; nothing in it can add a parameter of its own.
  assert.equal(joinTarget("?from=truewave&watch=2330%2C3037"), "/?from=truewave&watch=2330,3037");
  assert.equal(joinTarget("?from=truewave&watch=2330%26openExternalBrowser%3D1"), "/?from=truewave&watch=2330%26openExternalBrowser%3D1");
  assert.equal(joinTarget("?from=truewave&watch="), "/?from=truewave&watch=", "an empty list is the 真波 link's own to give");
  // The lobby reads exactly the link the member tapped, and strips it to nothing.
  for (const search of ["?from=truewave&watch=2330,3037,00878", "?from=truewave&watch=2330,%202317 ,zz,2330&x=1", "?from=truewave&watch=", "?watch=2330&from=truewave&watch=3037"]) {
    const target = new URL(joinTarget(search), "https://rich.yilutek.com");
    assert.equal(target.pathname, "/");
    assert.deepEqual(parseTruewaveLink(target.search), parseTruewaveLink(search), search);
    assert.equal(strippedSearch(target.search), "", search);
  }
});

test("a class link's target never leaves the site, whatever watch holds; a huge watch is dropped (2026-12-07)", () => {
  const base = "https://rich.yilutek.com";
  const hostile = [
    "//evil.com",
    "%2F%2Fevil.com",
    "/%2F/evil.com",
    "javascript:alert(1)",
    "javascript%3Aalert(1)",
    "2330%0D%0ASet-Cookie:%20x=1",
    "2330\r\nLocation: https://evil.com",
    "2330%23frag",
    "https://evil.com/?a=b&c=d",
  ];
  for (const watch of hostile) {
    const target = joinTarget(`?from=truewave&watch=${watch}`);
    assert.ok(target.startsWith("/?from=truewave&watch="), `${watch} → ${target}`);
    assert.ok(!/[\r\n#&]/.test(target.slice("/?from=truewave&watch=".length)), `${watch}: nothing in watch starts a line, a fragment or a parameter`);
    const url = new URL(target, base);
    assert.equal(url.origin, base, watch);
    assert.equal(url.pathname, "/", watch);
    assert.deepEqual([...url.searchParams.keys()], ["from", "watch"], watch);
    assert.equal(url.searchParams.get("watch"), new URLSearchParams(`watch=${watch}`).get("watch"), `${watch}: watch arrives as given`);
  }
  // A repeated from: the first one counts, as parseTruewaveLink reads it.
  assert.equal(joinTarget("?from=truewave&from=evil&watch=2330"), "/?from=truewave&watch=2330");
  assert.equal(joinTarget("?from=evil&from=truewave&watch=2330"), "/");
  assert.equal(joinTarget("?from=truewave%0D%0A&watch=2330"), "/");
  // Longer than any real list (50 codes are about 350 characters): plain /.
  assert.equal(WATCH_MAX, 1_000);
  const fifty = Array.from({ length: 50 }, (_, index) => String(1101 + index)).join(",");
  assert.equal(joinTarget(`?from=truewave&watch=${fifty}`), `/?from=truewave&watch=${fifty}`);
  assert.equal(joinTarget(`?from=truewave&watch=${"2330,".repeat(200)}`), `/?from=truewave&watch=${"2330,".repeat(200)}`);
  assert.equal(joinTarget(`?from=truewave&watch=${"2330,".repeat(200)}1`), "/");
  assert.equal(joinTarget(`?from=truewave&watch=${"x".repeat(100_000)}`), "/");
});

test("no capture without from=truewave", () => {
  const storage = memoryStorage();
  clearPendingLink(null);
  assert.equal(capturePendingLink("?watch=2330", storage, 1), null);
  assert.equal(capturePendingLink("?from=other&watch=2330", storage, 1), null);
  assert.equal(readPendingLink(storage, 1), null);
  assert.equal(storage.data.size, 0);
});

test("a corrupt stored value reads as nothing", () => {
  const storage = memoryStorage();
  clearPendingLink(null);
  storage.setItem("truewave-pending", "{not json");
  assert.equal(readPendingLink(storage, 1), null);
  storage.setItem("truewave-pending", JSON.stringify({ codes: "2330" }));
  assert.equal(readPendingLink(storage, 1), null);
});

test("a pending link expires 30 minutes after it was captured (shared classroom phones)", () => {
  assert.equal(PENDING_TTL_MS, 30 * 60_000);
  const storage = memoryStorage();
  const at = Date.parse("2026-12-06T12:00:00Z");
  const link = capturePendingLink("?from=truewave&watch=2330", storage, at);
  assert.deepEqual(readPendingLink(storage, at + PENDING_TTL_MS), link);
  assert.equal(readPendingLink(storage, at + PENDING_TTL_MS + 1), null);
  assert.equal(storage.data.size, 0, "the stale link is removed");
  assert.equal(readPendingLink(null, at + PENDING_TTL_MS + 1), null, "the memory copy too");
  // A clock set back by more than the same span is no excuse to keep it either.
  capturePendingLink("?from=truewave&watch=2330", storage, at);
  assert.equal(readPendingLink(storage, at - PENDING_TTL_MS - 1), null);
});

test("an import reply clears the pending link only on 2xx or 400", () => {
  for (const status of [200, 201, 204, 400]) assert.equal(clearsPendingLink(status), true, String(status));
  for (const status of [null, 401, 403, 404, 408, 409, 413, 429, 500, 502, 503, 504]) assert.equal(clearsPendingLink(status), false, String(status));
});

test("what an import reply means for the link and the notice", () => {
  const now = Date.parse("2026-12-05T12:00:00Z"); // Taipei 20:00, Saturday
  const saved = importOutcome(200, { ok: true, synced: false, summary: { at: now, saved: 2, badFormat: 0, notHere: 1, full: false }, fromDate: "2026-12-05" }, now);
  assert.deepEqual(saved, {
    clear: true,
    changed: true,
    notice: { text: "已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 12/07（一）收盤後約 17:30 教材上架，開局就會預設用這份清單。", until: "2026-12-07" },
  });
  // The date it lasts to is worked out on this device's clock, the same 09:00 rule as the server's fromDate: a phone
  // whose clock is off (or a QA server with a pinned clock) neither keeps the notice for ever nor drops it at once.
  const otherClock = importOutcome(200, { ok: true, synced: false, summary: { at: 0, saved: 2, badFormat: 0, notHere: 0, full: false }, fromDate: "2026-10-21" }, now);
  assert.equal(otherClock.notice?.until, "2026-12-07");
  assert.ok(otherClock.notice?.text.includes("預計 10/22（四）"), "the text keeps the server's date");
  assert.deepEqual(importOutcome(200, { ok: true, synced: true, count: 65 }, now),
    { clear: true, changed: true, notice: { text: "已從真波同步 65 檔", until: "2026-12-07" } });
  assert.equal(KEPT_NOTICE, "真波股研暫時連不上，清單維持原樣，下次進教室會再同步");
  assert.deepEqual(importOutcome(200, { ok: true, synced: false, kept: true }, now),
    { clear: true, changed: true, notice: { text: KEPT_NOTICE, until: "2026-12-07" } });
  assert.deepEqual(importOutcome(400, { ok: false, message: "資料格式不正確，請重新操作" }, now),
    { clear: true, changed: false, notice: { text: "資料格式不正確，請重新操作", until: "2026-12-07" } });
  assert.deepEqual(importOutcome(200, null, now),
    { clear: true, changed: false, notice: { text: "真波清單沒有存進去，請再點一次真波股研裡的連結。", until: "2026-12-07" } });
  // Kept for the next load: no notice, nothing changed.
  for (const status of [null, 401, 403, 408, 429, 503])
    assert.deepEqual(importOutcome(status, { ok: false, message: "請先登入學員帳號" }, now), { clear: false, changed: false, notice: null });
});

test("a notice is shown only to the member it was saved for, until its 預計 date has passed", () => {
  const storage = memoryStorage();
  saveNotice({ text: "已收到真波觀察清單 2 檔", userId: "alice", until: "2026-12-07" }, storage);
  assert.equal(readNotice(storage, "alice", "2026-12-05"), "已收到真波觀察清單 2 檔");
  assert.equal(readNotice(storage, "alice", "2026-12-07"), "已收到真波觀察清單 2 檔", "still shown on the day itself");
  assert.equal(readNotice(storage, "bob", "2026-12-05"), null, "the next person on a shared phone");
  assert.equal(readNotice(storage, null, "2026-12-05"), null, "nobody signed in");
  assert.equal(readNotice(storage, "alice", "2026-12-05"), "已收到真波觀察清單 2 檔", "still there for alice");
  assert.equal(readNotice(storage, "alice", "2026-12-08"), null);
  assert.equal(storage.data.size, 0, "a passed notice is dropped");
  // An old plain-text notice (before this change) is not shown to anyone.
  storage.setItem("truewave-notice", "已收到真波觀察清單 2 檔");
  assert.equal(readNotice(storage, "alice", "2026-12-05"), null);
  // A storage that throws keeps the notice in memory, with the same rules.
  saveNotice({ text: "已從真波同步 4 檔", userId: "alice", until: "2026-12-07" }, throwing);
  assert.equal(readNotice(throwing, "alice", "2026-12-06"), "已從真波同步 4 檔");
  assert.equal(readNotice(throwing, "bob", "2026-12-06"), null);
});

test("event names", () => {
  assert.equal(NOTICE_EVENT, "truewave-notice");
  assert.equal(TRUEWAVE_CHANGED_EVENT, "truewave-changed");
});
