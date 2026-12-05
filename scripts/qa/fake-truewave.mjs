// A stand-in for 真波股研's watch-list endpoint (GET /api/ext/watchlist), loopback only, for desk-truewave.mjs. The
// 200 body has the real shape truewave described on 2026-12-05 (design doc 「真波股研的回覆」): ISO UTC timestamps
// ending in Z to the millisecond, a top-level `user` holding a LINE user id (which the app must never store, log or
// echo), `count`, `max`, `generatedAt`, items on TWSE and OTC, a whole `tradable: null` (6488) and field-level
// `tradable` nulls (3037, 00878), a whole `latest: null` (2330), a `streak` of 2 (3037) and a `volumeLots` with
// decimals (00878). Nothing here is real market data.
//   Bearer wl_ + 32 × "a" → 200 with the list; Bearer wl_ + 32 × "b" → 401 (a stopped member); anything else → 401;
//   a method other than GET → 405; any other path → 404.
// Every request prints one line (method, path, which key, status); a key is never printed. GET /__qa/requests answers
// every line since the server started, as JSON; a QA script notes how many there are when it starts and judges only
// the lines after that, so calls from an earlier run never count.
// Usage: node scripts/qa/fake-truewave.mjs <port>
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 18942);
if (!Number.isInteger(port) || port <= 0) throw new Error("Usage: node scripts/qa/fake-truewave.mjs <port>");

const GOOD = `wl_${"a".repeat(32)}`;
const STOPPED = `wl_${"b".repeat(32)}`;
/** A LINE user id in truewave's internal list key: it must never reach the app's database, logs or pages. */
const FAKE_USER = "U1234567890abcdef1234567890abcdef";

const list = () => ({
  user: FAKE_USER,
  count: 4,
  max: 200,
  updatedAt: "2026-10-21T11:42:10.123Z",
  generatedAt: new Date().toISOString(),
  items: [
    {
      code: "2330", name: "台積電", market: "TWSE", note: "法說會後看量",
      addedAt: "2026-10-20T06:12:33.456Z", addedDataDate: "2026-10-17", addedClose: 1450,
      // No close of its own on file at truewave: the whole `latest` is null.
      latest: null,
      sinceAddedPctRaw: null,
      tradable: { daytradable: true, disposalActive: false, disposalUpcoming: false, hasStockFutures: true },
    },
    {
      code: "3037", name: "欣興", market: "TWSE", note: "",
      addedAt: "2026-10-21T01:05:00.000Z", addedDataDate: "2026-10-20", addedClose: 172.5,
      latest: { date: "2026-10-21", close: 189.5, changePct: 9.86, volumeLots: 58210, isLimitUp: true, streak: 2 },
      sinceAddedPctRaw: 9.86,
      tradable: { daytradable: true, disposalActive: false, disposalUpcoming: null, hasStockFutures: true },
    },
    {
      code: "6488", name: "環球晶", market: "OTC", note: "上櫃，看看就好",
      addedAt: "2026-10-19T13:30:12.001Z", addedDataDate: "2026-10-17", addedClose: 455,
      latest: { date: "2026-10-21", close: 448.5, changePct: -1.43, volumeLots: 2140, isLimitUp: false, streak: null },
      sinceAddedPctRaw: -1.43,
      // Nothing known about trading it: the whole `tradable` is null (3037 and 00878 carry field-level nulls).
      tradable: null,
    },
    {
      code: "00878", name: "國泰永續高股息", market: "TWSE", note: null,
      addedAt: "2026-10-18T02:00:00.000Z", addedDataDate: "2026-10-17", addedClose: 21.35,
      latest: { date: "2026-10-21", close: 21.42, changePct: 0.33, volumeLots: 51234.56, isLimitUp: false, streak: null },
      sinceAddedPctRaw: 0.33,
      tradable: { daytradable: null, disposalActive: null, disposalUpcoming: null, hasStockFutures: false },
    },
  ],
});

const seen = [];
const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  if (path === "/__qa/requests") return send(res, 200, seen);
  const auth = req.headers.authorization ?? "";
  const which = auth === `Bearer ${GOOD}` ? "good-key" : auth === `Bearer ${STOPPED}` ? "stopped-key" : auth ? "other-key" : "no-key";
  let status;
  if (path !== "/api/ext/watchlist") status = 404;
  else if (req.method !== "GET") status = 405;
  else status = which === "good-key" ? 200 : 401;
  const line = `${new Date().toISOString()} ${req.method} ${path} ${which} -> ${status}`;
  seen.push(line);
  console.log(line);
  if (status === 200) return send(res, 200, list());
  if (status === 401) return send(res, 401, { error: "unauthorized" });
  if (status === 405) return send(res, 405, { error: "method not allowed" });
  return send(res, 404, { error: "not found" });
});
server.listen(port, "127.0.0.1", () => console.log(`fake truewave on http://127.0.0.1:${port}/api/ext/watchlist`));
const stop = () => server.close(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
