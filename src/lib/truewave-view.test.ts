import assert from "node:assert/strict";
import test from "node:test";
import {
  KEY_WHERE, answerText, headerImportLine, importLine, keyBoxFirst, keyProblemText, keyStatusText, listDate, percentText,
  setKeyProblemText, stampText, streakText,
} from "./truewave-view.ts";

test("stampText shows Taipei time in any TZ", () => {
  assert.equal(stampText(Date.parse("2026-12-05T06:02:00Z")), "12/05 14:02");
  assert.equal(stampText(Date.parse("2026-12-05T17:00:00Z")), "12/06 01:00");
  assert.equal(stampText(Date.parse("2026-12-05T06:02:00.000Z".replace("Z", "+00:00"))), "12/05 14:02");
});

test("answerText keeps null as not known", () => {
  assert.equal(answerText(true), "是");
  assert.equal(answerText(false), "否");
  assert.equal(answerText(null), "不知道");
  assert.equal(answerText(undefined), "不知道");
});

test("percentText keeps two decimals and the sign", () => {
  assert.equal(percentText(1.5), "+1.50%");
  assert.equal(percentText(-0.1), "-0.10%");
  assert.equal(percentText(0), "0.00%");
  assert.equal(percentText(null), "—");
});

test("streakText only for a limit-up streak", () => {
  assert.equal(streakText(3), "連 3 根漲停");
  assert.equal(streakText(null), "");
});

test("keyStatusText uses the spec wording", () => {
  const synced = Date.parse("2026-12-05T06:02:00Z");
  assert.equal(keyStatusText({ status: "ok", checkedAt: synced, syncedAt: synced }, "2026-12-04"), "已設定，上次同步 12/05 14:02");
  assert.equal(
    keyStatusText({ status: "unauthorized", checkedAt: synced, syncedAt: synced }, "2026-12-04"),
    "金鑰無效，或真波會員已停用／到期，清單停在 12/04",
  );
  assert.equal(
    keyStatusText({ status: "error", checkedAt: synced, syncedAt: synced }, "2026-12-04"),
    "真波股研暫時連不上，清單停在 12/04",
  );
  assert.equal(keyStatusText({ status: "error", checkedAt: null, syncedAt: null }, null), "真波股研暫時連不上");
  assert.equal(keyStatusText({ status: "ok", checkedAt: null, syncedAt: null }, null), "已設定");
});

test("keyProblemText per reason", () => {
  assert.equal(setKeyProblemText("format"), "這不是真波金鑰的格式（wl_ 開頭，共 35 字）");
  assert.equal(setKeyProblemText("unauthorized"), "金鑰無效，或真波會員已停用／到期");
  assert.equal(setKeyProblemText("unreachable"), "真波股研暫時連不上，請稍後再試");
  assert.equal(keyProblemText(undefined), "真波股研暫時連不上，請稍後再試");
});

test("importLine and listDate", () => {
  const at = Date.parse("2026-12-05T06:02:00Z");
  assert.equal(importLine({ at, saved: 50, badFormat: 1, notHere: 5, full: false }), "12/05 14:02 收到 56 檔，略過 6 檔");
  assert.equal(importLine({ at, saved: 3, badFormat: 0, notHere: 0, full: false }), "12/05 14:02 收到 3 檔，略過 0 檔");
  assert.equal(listDate([{ latest: { date: "2026-12-03" } }, { latest: null }, { latest: { date: "2026-12-04" } }, {}]), "2026-12-04");
  assert.equal(listDate([{}]), null);
});

test("the header's 「收到 N 檔」 line describes only a list that came by link (B5)", () => {
  const summary = { at: Date.parse("2026-10-21T12:00:00Z"), saved: 2, badFormat: 0, notHere: 1, full: false };
  assert.equal(headerImportLine("link", summary), "10/21 20:00 收到 3 檔，略過 1 檔");
  assert.equal(headerImportLine("key", summary), null, "a key sync replaced that list");
  assert.equal(headerImportLine("link", null), null);
  assert.equal(headerImportLine(null, null), null);
});

test("the key box comes before the list for anyone without a key, with where to find the key (B7)", () => {
  assert.equal(KEY_WHERE, "金鑰在真波股研：觀察清單頁 › 接下單、看盤系統（API）› 複製");
  assert.equal(keyBoxFirst({ guest: true, key: null }), true);
  assert.equal(keyBoxFirst({ guest: false, key: null }), true);
  assert.equal(keyBoxFirst({ guest: false, key: { status: "ok", checkedAt: 1, syncedAt: 1 } }), false);
  assert.equal(keyBoxFirst({ guest: false, key: { status: "unauthorized", checkedAt: 1, syncedAt: null } }), true, "a refused key needs pasting again");
});
