import { isNoIndexPath } from "../../src/lib/gate/public-path";

interface SecurityEvent { req: { method: string }; url?: URL }

export default async function securityHeaders(event: SecurityEvent, next: () => unknown | Promise<unknown>) {
  const response = await next();
  if (!(response instanceof Response)) return response;
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  if (process.env.BETTER_AUTH_URL?.startsWith("https://")) headers.set("Strict-Transport-Security", "max-age=31536000");
  // Class, partner and teacher links (/join/<token>, /coach/<token>) stay out of search engines (2026-12-07).
  if (isNoIndexPath(event.url?.pathname)) headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
