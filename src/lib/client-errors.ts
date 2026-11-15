/**
 * Sends the errors a learner's browser hits to the classroom (2026-11-15), so an iPhone-only fault shows up before a
 * class finds it: the kind, the message, the script file and line, and the page path. At most five a page load, each
 * message once; nothing is retried and nothing the learner typed is sent.
 */
const MAX_REPORTS = 5;
let installed = false;
let sent = 0;
const seen = new Set<string>();

function scriptPlace(file: string | undefined, line?: number, column?: number): string | undefined {
  if (!file) return undefined;
  try {
    const url = new URL(file, window.location.href);
    if (url.origin !== window.location.origin) return undefined;
    const name = url.pathname.split("/").pop() || "page";
    return `${name}:${line ?? 0}:${column ?? 0}`;
  } catch {
    return undefined;
  }
}

export function reportClientError(kind: "error" | "rejection" | "render", error: unknown, where?: string): void {
  if (typeof window === "undefined" || import.meta.env.BASE_URL === "./") return;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
  if (!message || sent >= MAX_REPORTS || seen.has(message)) return;
  seen.add(message);
  sent++;
  void fetch("/api/client-error", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({ kind, message: message.slice(0, 400), where, path: window.location.pathname }),
  }).catch(() => {
    // Reporting is best effort.
  });
}

/** Mounted once in the root. Errors from other sites' scripts (extensions, in-app browsers' own code) are left out. */
export function installClientErrorReporter(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    const where = scriptPlace(event.filename, event.lineno, event.colno);
    if (!where) return;
    reportClientError("error", event.error ?? event.message, where);
  });
  window.addEventListener("unhandledrejection", (event) => reportClientError("rejection", event.reason));
}
