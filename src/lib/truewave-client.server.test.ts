import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fetchTruewaveList, truewaveBase, truewaveNow, TRUEWAVE_API } from "./truewave-client.server.ts";

const KEY = "wl_" + "a1B2c3D4".repeat(4);
const GOOD = { updatedAt: "2026-12-05T12:00:00Z", count: 1, max: 200, items: [{ code: "2330", name: "台積電", market: "TWSE", note: null }] };

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

async function withServer(handler: Handler, run: (base: string, seen: IncomingMessage[]) => Promise<void>) {
  const seen: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    seen.push(request);
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ext/watchlist`, seen);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const json = (status: number, body: unknown): Handler => (_request, response) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

test("a 200 with the list is ok and carries the bearer key", async () => {
  await withServer(json(200, GOOD), async (base, seen) => {
    const result = await fetchTruewaveList(KEY, { base });
    assert.equal(result.kind, "ok");
    assert.deepEqual(result.kind === "ok" ? result.remote.items.map((item) => item.code) : null, ["2330"]);
    assert.equal(seen[0]!.headers.authorization, `Bearer ${KEY}`);
    assert.equal(seen[0]!.method, "GET");
  });
});

test("a 401 is unauthorized", async () => {
  await withServer(json(401, { error: "bad key" }), async (base) => {
    assert.deepEqual(await fetchTruewaveList(KEY, { base }), { kind: "unauthorized" });
  });
});

test("405, 500 and 502 are errors that carry the status", async () => {
  for (const status of [405, 500, 502])
    await withServer(json(status, { error: "x" }), async (base) => {
      assert.deepEqual(await fetchTruewaveList(KEY, { base }), { kind: "error", status });
    });
});

test("a 530 with an HTML body is an error", async () => {
  await withServer((_request, response) => {
    response.writeHead(530, { "content-type": "text/html" });
    response.end("<html>origin unreachable</html>");
  }, async (base) => {
    assert.deepEqual(await fetchTruewaveList(KEY, { base }), { kind: "error", status: 530 });
  });
});

test("a 200 that is not the list is an error, so the old list is kept", async () => {
  await withServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<html>login</html>");
  }, async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "error");
  });
  await withServer(json(200, { items: "x" }), async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "error");
  });
  await withServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{not json");
  }, async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "error");
  });
});

test("a 200 whose items are all unusable is an error, an empty list is fine", async () => {
  await withServer(json(200, { items: [{ symbol: "2330" }] }), async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "error");
  });
  await withServer(json(200, { items: [] }), async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "ok");
  });
});

test("a body over 1 MB is an error", async () => {
  const big = { ...GOOD, padding: "x".repeat(1_100_000) };
  await withServer(json(200, big), async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base })).kind, "error");
  });
  await withServer(json(200, big), async (base) => {
    assert.equal((await fetchTruewaveList(KEY, { base, maxBytes: 2_000_000 })).kind, "ok");
  });
});

test("a redirect is an error and its target never receives the key", async () => {
  await withServer(json(200, GOOD), async (targetBase, targetSeen) => {
    await withServer((_request, response) => {
      response.writeHead(302, { location: targetBase });
      response.end();
    }, async (base) => {
      const result = await fetchTruewaveList(KEY, { base });
      assert.equal(result.kind, "error");
      assert.equal(targetSeen.length, 0);
    });
  });
});

test("a server that never answers times out with no status", async () => {
  await withServer(() => {}, async (base) => {
    assert.deepEqual(await fetchTruewaveList(KEY, { base, timeoutMs: 200 }), { kind: "error", status: null });
  });
});

test("an unreachable server is an error with no status", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.deepEqual(await fetchTruewaveList(KEY, { base: `http://127.0.0.1:${port}/x`, timeoutMs: 1000 }), { kind: "error", status: null });
});

test("truewaveBase only takes a loopback http override", () => {
  assert.equal(truewaveBase({}), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "https://evil.example/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://evil.example:80/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://127.0.0.1.evil.example:80/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://user@evil.example:80/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://evil.example:4010/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://127.0.0.1.evil.example:4010/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://user@127.0.0.1:4010/api" }), TRUEWAVE_API);
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://127.0.0.1/api" }), TRUEWAVE_API); // a port is required
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://127.0.0.1:4010/api/ext/watchlist" }), "http://127.0.0.1:4010/api/ext/watchlist");
  assert.equal(truewaveBase({ TRUEWAVE_API_BASE: "http://localhost:4010/x" }), "http://localhost:4010/x");
});

test("the QA clock pin works only beside a loopback truewave (production never pins)", () => {
  const pinned = "2026-10-21T20:00:00+08:00";
  const real = Date.parse("2026-12-06T10:00:00Z");
  const fake = "http://127.0.0.1:18942/api/ext/watchlist";
  assert.equal(truewaveNow({}, real), real);
  assert.equal(truewaveNow({ TRUEWAVE_NOW_ISO: pinned }, real), real, "no TRUEWAVE_API_BASE: the real clock");
  assert.equal(truewaveNow({ TRUEWAVE_NOW_ISO: pinned, TRUEWAVE_API_BASE: "https://evil.example/api" }, real), real);
  assert.equal(truewaveNow({ TRUEWAVE_NOW_ISO: pinned, TRUEWAVE_API_BASE: fake }, real), Date.parse(pinned));
  assert.equal(truewaveNow({ TRUEWAVE_NOW_ISO: "not a date", TRUEWAVE_API_BASE: fake }, real), real);
});
