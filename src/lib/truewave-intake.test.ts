import assert from "node:assert/strict";
import test from "node:test";
import {
  NOTICE_EVENT,
  TRUEWAVE_CHANGED_EVENT,
  capturePendingLink,
  clearPendingLink,
  readPendingLink,
  strippedSearch,
  type StorageLike,
} from "./truewave-intake.ts";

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
  assert.deepEqual(readPendingLink(storage), link);
  clearPendingLink(storage);
  assert.equal(readPendingLink(storage), null);
});

test("pending link survives a storage that throws", () => {
  const link = capturePendingLink("?from=truewave&watch=2330", throwing, 5);
  assert.ok(link);
  assert.deepEqual(readPendingLink(throwing), link);
  assert.deepEqual(readPendingLink(null), link);
  clearPendingLink(throwing);
  assert.equal(readPendingLink(throwing), null);
});

test("no capture without from=truewave", () => {
  const storage = memoryStorage();
  assert.equal(capturePendingLink("?watch=2330", storage, 1), null);
  assert.equal(capturePendingLink("?from=other&watch=2330", storage, 1), null);
  assert.equal(readPendingLink(storage), null);
  assert.equal(storage.data.size, 0);
});

test("a corrupt stored value reads as nothing", () => {
  const storage = memoryStorage();
  storage.setItem("truewave-pending", "{not json");
  assert.equal(readPendingLink(storage), null);
  storage.setItem("truewave-pending", JSON.stringify({ codes: "2330" }));
  assert.equal(readPendingLink(storage), null);
});

test("event names", () => {
  assert.equal(NOTICE_EVENT, "truewave-notice");
  assert.equal(TRUEWAVE_CHANGED_EVENT, "truewave-changed");
});
