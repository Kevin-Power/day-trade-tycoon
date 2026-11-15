// What kind of device and browser a visit came from, read from its user-agent string and (Android Chrome) the
// model the browser hands over on request (2026-11-15). Only these coarse names are kept; the user-agent string
// itself is never stored. Pure.

export type AgentSummary = {
  device: "iPhone" | "iPad" | "Android 手機" | "Android 平板" | "Windows 電腦" | "Mac 電腦" | "其他";
  os: string;
  /** Major version as the browser says it (Safari and Chrome freeze theirs, so it can lag the real one). */
  osVersion?: string;
  browser: string;
  /** LINE, Facebook or Instagram's own browser. */
  inApp?: "LINE" | "Facebook" | "Instagram";
  /** An Android phone's model, when the browser says it; iPhones never do. */
  model?: string;
};

/** A model name as a browser reports it ("SM-S9180", "Pixel 8"): letters, digits and a few marks, at most 40. */
export function cleanModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const model = value.trim();
  if (!model || model === "K" || /^wv$/i.test(model) || model.length > 40 || !/^[\w .()+\-/]+$/.test(model)) return undefined;
  return model;
}

export function describeAgent(ua: string | null | undefined, hintedModel?: unknown): AgentSummary {
  const text = (ua ?? "").slice(0, 512);
  let device: AgentSummary["device"] = "其他";
  let os = "其他";
  if (/iPad/.test(text) || (/Macintosh/.test(text) && /Mobile\//.test(text))) {
    device = "iPad";
    os = "iPadOS";
  } else if (/iPhone/.test(text)) {
    device = "iPhone";
    os = "iOS";
  } else if (/Android/.test(text)) {
    device = /Mobile/.test(text) ? "Android 手機" : "Android 平板";
    os = "Android";
  } else if (/Windows NT/.test(text)) {
    device = "Windows 電腦";
    os = "Windows";
  } else if (/Macintosh/.test(text)) {
    device = "Mac 電腦";
    os = "macOS";
  }
  const osVersion =
    os === "iOS" || os === "iPadOS"
      ? /OS (\d+)_/.exec(text)?.[1]
      : os === "Android"
        ? /Android (\d+)/.exec(text)?.[1]
        : undefined;
  const inApp: AgentSummary["inApp"] = /Line\//.test(text)
    ? "LINE"
    : /FBAN|FBAV|FB_IAB/.test(text)
      ? "Facebook"
      : /Instagram/.test(text)
        ? "Instagram"
        : undefined;
  const browser = inApp
    ? `${inApp} 內建瀏覽器`
    : /SamsungBrowser/.test(text)
      ? "Samsung 瀏覽器"
      : /EdgA?\/|EdgiOS|Edg\//.test(text)
        ? "Edge"
        : /CriOS/.test(text)
          ? "Chrome（iPhone）"
          : /FxiOS|Firefox/.test(text)
            ? "Firefox"
            : /Chrome\//.test(text)
              ? "Chrome"
              : /Safari\//.test(text)
                ? "Safari"
                : "其他";
  let model: string | undefined;
  if (os === "Android")
    // "(Linux; Android 14; SM-S9180 Build/…)" names it; Chrome's reduced string says only "K", so it asks the browser.
    model = cleanModel(hintedModel) ?? cleanModel(/Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(text)?.[1]);
  return {
    device,
    os,
    ...(osVersion ? { osVersion } : {}),
    browser,
    ...(inApp ? { inApp } : {}),
    ...(model ? { model } : {}),
  };
}
