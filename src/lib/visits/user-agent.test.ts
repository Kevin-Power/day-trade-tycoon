import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanModel, describeAgent } from "./user-agent.ts";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const IPHONE_LINE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.10.1";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const SAMSUNG =
  "Mozilla/5.0 (Linux; Android 14; SM-S9180 Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0";

test("an iPhone says its system version and browser, never a model", () => {
  assert.deepEqual(describeAgent(IPHONE_SAFARI), { device: "iPhone", os: "iOS", osVersion: "18", browser: "Safari" });
  assert.deepEqual(describeAgent(IPHONE_LINE), {
    device: "iPhone",
    os: "iOS",
    osVersion: "18",
    browser: "LINE 內建瀏覽器",
    inApp: "LINE",
  });
});

test("Android Chrome's reduced string has no model, so the one the browser handed over is used", () => {
  assert.deepEqual(describeAgent(ANDROID_CHROME), { device: "Android 手機", os: "Android", osVersion: "10", browser: "Chrome" });
  assert.equal(describeAgent(ANDROID_CHROME, "Pixel 8").model, "Pixel 8");
  assert.equal(describeAgent(SAMSUNG).model, "SM-S9180");
  assert.equal(describeAgent(SAMSUNG).browser, "Samsung 瀏覽器");
  // A model handed over by a non-Android browser is ignored.
  assert.equal(describeAgent(IPHONE_SAFARI, "Pixel 8").model, undefined);
});

test("iPads in desktop mode, computers and nothing at all", () => {
  assert.equal(describeAgent(IPAD_DESKTOP_MODE).device, "iPad");
  assert.deepEqual(describeAgent(WINDOWS_EDGE), { device: "Windows 電腦", os: "Windows", browser: "Edge" });
  assert.deepEqual(describeAgent(undefined), { device: "其他", os: "其他", browser: "其他" });
});

test("only plain model names are kept", () => {
  assert.equal(cleanModel(" SM-A5360 "), "SM-A5360");
  assert.equal(cleanModel("K"), undefined);
  assert.equal(cleanModel("<script>"), undefined);
  assert.equal(cleanModel("x".repeat(41)), undefined);
  assert.equal(cleanModel(42), undefined);
});
