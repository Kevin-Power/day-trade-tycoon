import { parseClassPassStatus, type ClassPassStatus } from "./class-pass-copy.ts";

/**
 * What the anonymous visit log may know about this device (2026-11-15): the model an Android browser hands over on
 * request, its real system version, and the site the learner came from. Never waits more than a moment.
 */
async function clientHints(): Promise<Record<string, string>> {
  const hints: Record<string, string> = {};
  try {
    const from = document.referrer ? new URL(document.referrer).hostname : "";
    if (from && from !== window.location.hostname) hints.from = from.slice(0, 80);
  } catch {
    // No referrer to read.
  }
  const agent = (navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: (keys: string[]) => Promise<{ model?: string; platformVersion?: string }> };
  }).userAgentData;
  if (agent?.getHighEntropyValues) {
    try {
      const values = await Promise.race([
        agent.getHighEntropyValues(["model", "platformVersion"]),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 300)),
      ]);
      if (values?.model) hints.model = String(values.model).slice(0, 40);
      if (values?.platformVersion) hints.platformVersion = String(values.platformVersion).slice(0, 20);
    } catch {
      // The browser declined; the log does without.
    }
  }
  return hints;
}

export async function submitPassword(password: string): Promise<{ ok: boolean; reason?: string }> {
  const code = password.trim();
  if (!code) return { ok: false, reason: "請輸入入場密碼" };

  if (import.meta.env.BASE_URL === "./") {
    const { offlineUnlock } = await import("./offline-unlock");
    return offlineUnlock(code);
  }

  try {
    const res = await fetch("/api/gate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: code, client: await clientHints() }),
    });
    const payload = (await res.json()) as { ok?: boolean; reason?: string };
    if (payload?.ok) return { ok: true };
    return { ok: false, reason: payload?.reason || "密碼錯誤" };
  } catch {
    return { ok: false, reason: "教室入口暫時連不上，再試一次。" };
  }
}

/**
 * The class link looked at before its form (2026-11-29): open (with its label), closed (with when) or not a link at
 * all. Enters nothing and sends no device hints. Null when it cannot be told (offline, too many tries): the form
 * shows and the real submit answers, as before.
 */
export async function checkClassPass(pass: string): Promise<ClassPassStatus | null> {
  try {
    const res = await fetch("/api/gate?check=pass", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pass, check: true }),
    });
    return res.ok ? parseClassPassStatus(await res.json()) : null;
  } catch {
    return null;
  }
}

/**
 * The teacher's class link (/join/<pass>): the server opens the classroom until the pass closes. A refused link says
 * why in `pass` ("invalid" or "expired"), so a partner's link can be worded for its members (gate-screen.tsx).
 */
export async function submitClassPass(pass: string): Promise<{ ok: boolean; reason?: string; pass?: "invalid" | "expired" }> {
  try {
    const res = await fetch("/api/gate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pass, client: await clientHints() }),
    });
    const payload = (await res.json()) as { ok?: boolean; reason?: string; pass?: unknown };
    if (payload?.ok) return { ok: true };
    const why = payload?.pass;
    const refused: { pass?: "invalid" | "expired" } = why === "invalid" || why === "expired" ? { pass: why } : {};
    return { ok: false, reason: payload?.reason || "課程連結無效。", ...refused };
  } catch {
    return { ok: false, reason: "教室入口暫時連不上，再試一次。" };
  }
}
