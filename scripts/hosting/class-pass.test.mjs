import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classPassPath, classPassTokenHash, closeClassPass, createClassPass, listClassPasses } from './class-pass.mjs';
import { checkClassPass, classPassTokenHash as serverHash, readClassPasses } from '../../src/lib/gate/class-pass.server.ts';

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
  assert.throws(() => createClassPass(runtime, { id: 'bad id', until: UNTIL, now: NOW }), /--id/);
  assert.throws(() => createClassPass(runtime, { id: 'z', until: 'tomorrow', now: NOW }), /--until/);
});
