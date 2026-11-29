/**
 * 2026-11-29 (class 12/1): in the 11/24 class 12 of 13 account sign-ins failed (9 unknown email, 2 wrong password,
 * 1 too short) and students saw Better Auth's English messages, so many gave up and played as guests. This turns an
 * auth error into one short zh-Hant sentence that says what to do next. Pure: the login page and its tests share it.
 * Button names match the login page's tabs: 「登入帳號」 and 「首次註冊」.
 */
export type AuthErrorLike = { code?: unknown; message?: unknown; status?: unknown } | null | undefined;
export type LoginMode = "in" | "up";

export const LOGIN_MESSAGES = {
  unknownEmail: "這個信箱還沒有註冊帳號。請檢查拼字（例如 gmail.com），或改按「首次註冊」建立帳號。",
  wrongPassword: "密碼不對。忘記密碼請找講師幫你重設。",
  // When the account check could not answer (offline, too many checks), say both and let the learner choose.
  emailOrPassword: "信箱或密碼不對。請檢查信箱拼字；忘記密碼請找講師幫你重設。",
  invalidEmail: "信箱格式不對，請再檢查一次。",
  passwordTooShort: "密碼至少要 10 個字。",
  passwordTooLong: "密碼最多 128 個字。",
  alreadyRegistered: "這個信箱已經註冊過了，請改用「登入帳號」。忘記密碼請找講師。",
  tooMany: "試太多次了，請等一下再試。",
  entryRequired: "請先回教室大廳輸入教室入場碼，再登入。",
  signInFailed: "登入沒有成功，請再試一次。",
  signUpFailed: "註冊沒有成功，請再試一次。",
} as const;

const CHINESE = /[㐀-鿿]/;

function errorCode(error: AuthErrorLike): string {
  return typeof error?.code === "string" ? error.code : "";
}

function fallback(mode: LoginMode): string {
  return mode === "up" ? LOGIN_MESSAGES.signUpFailed : LOGIN_MESSAGES.signInFailed;
}

/**
 * Better Auth answers an unknown email and a wrong password with the same 401, so the page asks the server once
 * whether the account exists before it can say which one it was.
 */
export function needsAccountCheck(error: AuthErrorLike, mode: LoginMode): boolean {
  return mode === "in" && errorCode(error) === "INVALID_EMAIL_OR_PASSWORD";
}

/** `accountExists` is the answer of the account check: true, false, or null when it could not answer. */
export function loginErrorMessage(
  error: AuthErrorLike,
  mode: LoginMode,
  accountExists: boolean | null = null,
): string {
  const code = errorCode(error);
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  // Better Auth's rate limit answers 429 without a code.
  if (error?.status === 429 || code === "TOO_MANY_REQUESTS") return LOGIN_MESSAGES.tooMany;
  // The server's entry-gate middleware (server/middleware/gate.ts) stops /api/auth with a bare 403 { ok, reason }
  // before the auth route can answer CLASSROOM_ENTRY_REQUIRED, e.g. when the 8-hour entry ran out on this page.
  if (error?.status === 403 && !code && !message) return LOGIN_MESSAGES.entryRequired;
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      if (accountExists === true) return LOGIN_MESSAGES.wrongPassword;
      if (accountExists === false) return LOGIN_MESSAGES.unknownEmail;
      return LOGIN_MESSAGES.emailOrPassword;
    case "INVALID_EMAIL":
      return LOGIN_MESSAGES.invalidEmail;
    case "PASSWORD_TOO_SHORT":
      return LOGIN_MESSAGES.passwordTooShort;
    case "PASSWORD_TOO_LONG":
      return LOGIN_MESSAGES.passwordTooLong;
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return LOGIN_MESSAGES.alreadyRegistered;
    case "CLASSROOM_ENTRY_REQUIRED":
      return LOGIN_MESSAGES.entryRequired;
  }
  // Our own server already speaks Chinese (e.g. the reserved owner email on sign-up); English never reaches a learner.
  if (CHINESE.test(message) && message.length <= 120) return message;
  return fallback(mode);
}

/** For anything thrown while signing in (a dropped connection is an English TypeError): keep only Chinese text. */
export function loginProblemMessage(problem: unknown, mode: LoginMode): string {
  const message = problem instanceof Error ? problem.message.trim() : "";
  return CHINESE.test(message) && message.length <= 120 ? message : fallback(mode);
}
