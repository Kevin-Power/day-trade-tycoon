import test from "node:test";
import assert from "node:assert/strict";
import { LOGIN_MESSAGES, loginErrorMessage, loginProblemMessage, needsAccountCheck } from "./login-errors.ts";

// 2026-11-29 (class 12/1): the 11/24 class had 12 failed account sign-ins out of 13 behind English messages.
const UNAUTHORIZED = { status: 401, code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" };

test("the single 401 needs the account check on sign-in only", () => {
  assert.equal(needsAccountCheck(UNAUTHORIZED, "in"), true);
  assert.equal(needsAccountCheck(UNAUTHORIZED, "up"), false);
  assert.equal(needsAccountCheck({ status: 400, code: "INVALID_EMAIL" }, "in"), false);
  assert.equal(needsAccountCheck(null, "in"), false);
});

test("the account check decides between not registered, wrong password, and both", () => {
  assert.equal(
    loginErrorMessage(UNAUTHORIZED, "in", false),
    "這個信箱還沒有註冊帳號。請檢查拼字（例如 gmail.com），或改按「首次註冊」建立帳號。",
  );
  assert.equal(loginErrorMessage(UNAUTHORIZED, "in", true), "密碼不對。忘記密碼請找講師幫你重設。");
  assert.equal(loginErrorMessage(UNAUTHORIZED, "in", null), LOGIN_MESSAGES.emailOrPassword);
  assert.equal(loginErrorMessage(UNAUTHORIZED, "in"), LOGIN_MESSAGES.emailOrPassword);
});

test("every Better Auth code the login page meets has its own plain sentence", () => {
  const cases: [Record<string, unknown>, "in" | "up", string][] = [
    [{ status: 400, code: "INVALID_EMAIL", message: "Invalid email" }, "in", "信箱格式不對，請再檢查一次。"],
    [{ status: 400, code: "PASSWORD_TOO_SHORT", message: "Password too short" }, "up", "密碼至少要 10 個字。"],
    [{ status: 400, code: "PASSWORD_TOO_LONG", message: "Password too long" }, "up", "密碼最多 128 個字。"],
    [
      { status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", message: "User already exists. Use another email." },
      "up",
      "這個信箱已經註冊過了，請改用「登入帳號」。忘記密碼請找講師。",
    ],
    [{ status: 422, code: "USER_ALREADY_EXISTS" }, "up", LOGIN_MESSAGES.alreadyRegistered],
    [{ status: 429, message: "Too many requests. Please try again later." }, "in", "試太多次了，請等一下再試。"],
    [{ status: 429 }, "up", LOGIN_MESSAGES.tooMany],
    [{ status: 403, code: "CLASSROOM_ENTRY_REQUIRED", message: "請先輸入教室入場碼" }, "in", LOGIN_MESSAGES.entryRequired],
    // server/middleware/gate.ts answers before the auth route, with { ok: false, reason } and no code or message.
    [{ status: 403, statusText: "Forbidden", ok: false, reason: "請先輸入教室入場碼" }, "up", "請先回教室大廳輸入教室入場碼，再登入。"],
    [{ status: 403, code: "INVALID_ORIGIN", message: "Invalid origin" }, "in", LOGIN_MESSAGES.signInFailed],
  ];
  for (const [error, mode, expected] of cases) assert.equal(loginErrorMessage(error, mode), expected, JSON.stringify(error));
});

test("unknown English errors fall back per mode; the server's own Chinese passes through", () => {
  assert.equal(loginErrorMessage({ status: 500, message: "Internal Server Error" }, "in"), "登入沒有成功，請再試一次。");
  assert.equal(loginErrorMessage({ status: 400, code: "FAILED_TO_CREATE_USER", message: "Failed to create user" }, "up"), "註冊沒有成功，請再試一次。");
  assert.equal(loginErrorMessage({}, "in"), LOGIN_MESSAGES.signInFailed);
  assert.equal(loginErrorMessage({ status: 403, message: "此帳號需由講師初始化入口建立" }, "up"), "此帳號需由講師初始化入口建立");
  assert.equal(loginErrorMessage({ message: "很".repeat(121) }, "in"), LOGIN_MESSAGES.signInFailed, "no wall of text");
  assert.equal(loginErrorMessage({ code: 42, message: 7 }, "in"), LOGIN_MESSAGES.signInFailed, "odd shapes do not throw");
});

test("thrown problems keep only Chinese text", () => {
  assert.equal(loginProblemMessage(new TypeError("Failed to fetch"), "in"), LOGIN_MESSAGES.signInFailed);
  assert.equal(loginProblemMessage(new TypeError("Load failed"), "up"), LOGIN_MESSAGES.signUpFailed);
  assert.equal(loginProblemMessage(new Error("尚未確認登入成功，請稍後重試。"), "in"), "尚未確認登入成功，請稍後重試。");
  assert.equal(loginProblemMessage("boom", "in"), LOGIN_MESSAGES.signInFailed);
});

test("no learner-facing sentence carries English words", () => {
  for (const [key, text] of Object.entries(LOGIN_MESSAGES)) {
    assert.doesNotMatch(text.replace("gmail.com", ""), /[A-Za-z]{2,}/, key);
    assert.ok(text.length <= 60, key);
  }
});
