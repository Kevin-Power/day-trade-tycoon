import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classPassPath, classPassTokenHash, closeClassPass, createClassPass, listClassPasses, passLink } from './class-pass.mjs';
import { checkClassPass, classPassCheckReply, classPassTokenHash as serverHash, readClassPasses } from '../../src/lib/gate/class-pass.server.ts';

const NOW = Date.parse('2026-11-14T22:00:00+08:00');
const UNTIL = '2026-11-18T00:00:00+08:00';

test('create stores only the hash; the app opens the link until it closes', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-pass-runtime-'));
  const { token, expiresAt, file } = createClassPass(runtime, { id: '20261117', label: '11/17 週二課程', until: UNTIL, now: NOW });
  assert.equal(file, classPassPath(runtime));
  assert.match(token, /^[A-Za-z0-9_-]{24}$/);
  const stored = readFileSync(file, 'utf8');
  assert.ok(!stored.includes(token), 'the token is never written');
  assert.ok(stored.includes(classPassTokenHash(token)));
  assert.equal(classPassTokenHash(token), serverHash(token), 'script and app hash alike');
  const passes = readClassPasses(file);
  assert.equal(checkClassPass(token, expiresAt - 1, passes).ok, true);
  assert.deepEqual(checkClassPass(token, expiresAt, passes), { ok: false, reason: 'expired' });
});

test('list shows when each pass closes and never a token; close ends a pass at once', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-pass-runtime-'));
  const { token } = createClassPass(runtime, { id: 'a', until: UNTIL, now: NOW });
  createClassPass(runtime, { id: 'b', until: UNTIL, now: NOW });
  const listed = listClassPasses(runtime, NOW);
  assert.deepEqual(listed.map((row) => [row.id, row.open]), [['a', true], ['b', true]]);
  assert.ok(!JSON.stringify(listed).includes(token));
  closeClassPass(runtime, 'a', NOW + 1000);
  assert.deepEqual(checkClassPass(token, NOW + 2000, readClassPasses(classPassPath(runtime))), { ok: false, reason: 'expired' });
  assert.deepEqual(listClassPasses(runtime, NOW + 2000).map((row) => row.open), [false, true]);
});

test('create refuses a repeated id, a past or far closing time, and a bad id', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-pass-runtime-'));
  createClassPass(runtime, { id: 'x', until: UNTIL, now: NOW });
  assert.throws(() => createClassPass(runtime, { id: 'x', until: UNTIL, now: NOW }), /already exists/);
  assert.throws(() => createClassPass(runtime, { id: 'y', until: '2026-11-14T00:00:00+08:00', now: NOW }), /already past/);
  assert.throws(() => createClassPass(runtime, { id: 'y', until: '2026-12-31T00:00:00+08:00', now: NOW }), /7 days/);
  assert.throws(() => createClassPass(runtime, { id: 'y', kind: 'teacher', until: UNTIL, now: NOW }), /--kind/);
  assert.throws(() => createClassPass(runtime, { id: 'bad id', until: UNTIL, now: NOW }), /--id/);
  assert.throws(() => createClassPass(runtime, { id: 'z', until: 'tomorrow', now: NOW }), /--until/);
});

// 2026-12-07: a partner pass (真波股研's members) lasts up to 120 days, one URL until it closes.
const OWNER_NOW = Date.parse('2026-12-07T12:00:00+08:00');
const OWNER_UNTIL = '2027-03-01T00:00:00+08:00';

test('a partner pass is stored with its kind, opens up to 120 days ahead, and is checked like any pass', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-pass-runtime-'));
  const { token, expiresAt, kind } = createClassPass(runtime, { id: 'truewave', kind: 'partner', label: '真波股研會員', until: OWNER_UNTIL, now: OWNER_NOW });
  assert.equal(kind, 'partner');
  assert.equal(expiresAt, Date.parse(OWNER_UNTIL));
  const stored = JSON.parse(readFileSync(classPassPath(runtime), 'utf8')).passes;
  assert.deepEqual(Object.keys(stored[0]).sort(), ['createdAt', 'expiresAt', 'id', 'kind', 'label', 'tokenHash']);
  assert.equal(stored[0].kind, 'partner');
  assert.ok(!JSON.stringify(stored).includes(token), 'the token is never written');
  const passes = readClassPasses(classPassPath(runtime));
  assert.equal(passes[0].kind, 'partner');
  assert.equal(checkClassPass(token, expiresAt - 1, passes).ok, true);
  assert.deepEqual(checkClassPass(token, expiresAt, passes), { ok: false, reason: 'expired', kind: 'partner' });
  assert.deepEqual(classPassCheckReply(token, OWNER_NOW, passes), { status: 'open', label: '真波股研會員', kind: 'partner', closesAt: '2027-02-28T16:00:00.000Z' });
  // 120 days is the limit for a partner pass; a class pass keeps its 7 and is written as before, without a kind.
  createClassPass(runtime, { id: 'p120', kind: 'partner', until: new Date(OWNER_NOW + 120 * 86_400_000).toISOString(), now: OWNER_NOW });
  assert.throws(() => createClassPass(runtime, { id: 'p121', kind: 'partner', until: new Date(OWNER_NOW + 120 * 86_400_000 + 1).toISOString(), now: OWNER_NOW }), /120 days/);
  assert.throws(() => createClassPass(runtime, { id: 'c8', until: new Date(OWNER_NOW + 8 * 86_400_000).toISOString(), now: OWNER_NOW }), /7 days ahead for a class pass/);
  createClassPass(runtime, { id: 'c7', until: new Date(OWNER_NOW + 7 * 86_400_000).toISOString(), now: OWNER_NOW });
  assert.ok(!('kind' in JSON.parse(readFileSync(classPassPath(runtime), 'utf8')).passes.find((pass) => pass.id === 'c7')));
});

test('a partner id is never reused; list and close work for it; its link carries no query', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-pass-runtime-'));
  const { token } = createClassPass(runtime, { id: 'truewave', kind: 'partner', label: '真波股研會員', until: OWNER_UNTIL, now: OWNER_NOW });
  createClassPass(runtime, { id: '20261208', label: '12/8 週二課程', until: '2026-12-09T00:00:00+08:00', now: OWNER_NOW });
  const listed = listClassPasses(runtime, OWNER_NOW);
  assert.deepEqual(listed.map((row) => [row.id, row.kind, row.open]), [['truewave', 'partner', true], ['20261208', 'class', true]]);
  assert.ok(!JSON.stringify(listed).includes(token));
  closeClassPass(runtime, 'truewave', OWNER_NOW + 1000);
  assert.deepEqual(checkClassPass(token, OWNER_NOW + 2000, readClassPasses(classPassPath(runtime))), { ok: false, reason: 'expired', kind: 'partner' });
  assert.deepEqual(listClassPasses(runtime, OWNER_NOW + 2000).map((row) => [row.id, row.open]), [['truewave', false], ['20261208', true]]);
  assert.throws(() => createClassPass(runtime, { id: 'truewave', kind: 'partner', until: OWNER_UNTIL, now: OWNER_NOW + 3000 }), /already exists/);
  assert.equal(passLink('https://rich.yilutek.com/', token, 'partner'), `https://rich.yilutek.com/join/${token}`);
  assert.equal(passLink('https://rich.yilutek.com', token), `https://rich.yilutek.com/join/${token}?openExternalBrowser=1`);
});
