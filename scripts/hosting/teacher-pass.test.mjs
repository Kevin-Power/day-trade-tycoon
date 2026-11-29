import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeTeacherPass, createTeacherPass, listTeacherPasses, teacherPassPath, teacherPassTokenHash } from './teacher-pass.mjs';
import { classPassTokenHash } from './class-pass.mjs';
import { checkTeacherPass, readTeacherPasses, teacherPassTokenHash as serverHash } from '../../src/lib/gate/teacher-pass.server.ts';

// 2026-11-29 (石大哥 講師平台): the teacher's link to /coach, made and closed from the host.
const NOW = Date.parse('2026-11-29T22:00:00+08:00');
const UNTIL = '2027-03-01T00:00:00+08:00';

test('create stores only the hash; the app opens the link until it closes', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'teacher-pass-runtime-'));
  const { token, expiresAt, file } = createTeacherPass(runtime, { id: 'shi', label: '石大哥 講師平台', until: UNTIL, now: NOW });
  assert.equal(file, teacherPassPath(runtime));
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  const stored = readFileSync(file, 'utf8');
  assert.ok(!stored.includes(token), 'the token is never written');
  assert.ok(stored.includes(teacherPassTokenHash(token)));
  assert.ok(stored.includes('石大哥 講師平台'));
  assert.equal(teacherPassTokenHash(token), serverHash(token), 'script and app hash alike');
  assert.notEqual(teacherPassTokenHash(token), classPassTokenHash(token), 'a class pass hash never matches a teacher link');
  const passes = readTeacherPasses(file);
  assert.equal(passes[0].label, '石大哥 講師平台');
  assert.equal(checkTeacherPass(token, expiresAt - 1, passes).ok, true);
  assert.deepEqual(checkTeacherPass(token, expiresAt, passes), { ok: false, reason: 'expired' });
  assert.deepEqual(checkTeacherPass(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), NOW, passes), { ok: false, reason: 'invalid' });
});

test('list never shows a token; close ends a link at once', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'teacher-pass-runtime-'));
  const { token } = createTeacherPass(runtime, { id: 'a', until: UNTIL, now: NOW });
  createTeacherPass(runtime, { id: 'b', until: UNTIL, now: NOW });
  const listed = listTeacherPasses(runtime, NOW);
  assert.deepEqual(listed.map((row) => [row.id, row.label, row.open]), [['a', 'a', true], ['b', 'b', true]]);
  assert.ok(!JSON.stringify(listed).includes(token));
  assert.ok(!JSON.stringify(listed).includes(teacherPassTokenHash(token)), 'nor its hash');
  closeTeacherPass(runtime, 'a', NOW + 1000);
  assert.deepEqual(checkTeacherPass(token, NOW + 2000, readTeacherPasses(teacherPassPath(runtime))), { ok: false, reason: 'expired' });
  assert.deepEqual(listTeacherPasses(runtime, NOW + 2000).map((row) => row.open), [false, true]);
  assert.throws(() => closeTeacherPass(runtime, 'nope', NOW), /no teacher link/);
});

test('create refuses a repeated id, a past or far closing time, a bad id and a long label', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'teacher-pass-runtime-'));
  createTeacherPass(runtime, { id: 'x', until: UNTIL, now: NOW });
  assert.throws(() => createTeacherPass(runtime, { id: 'x', until: UNTIL, now: NOW }), /already exists/);
  assert.throws(() => createTeacherPass(runtime, { id: 'y', until: '2026-11-29T00:00:00+08:00', now: NOW }), /already past/);
  assert.throws(() => createTeacherPass(runtime, { id: 'y', until: '2028-01-01T00:00:00+08:00', now: NOW }), /366 days/);
  assert.throws(() => createTeacherPass(runtime, { id: 'bad id', until: UNTIL, now: NOW }), /--id/);
  assert.throws(() => createTeacherPass(runtime, { id: 'z', until: 'next spring', now: NOW }), /--until/);
  assert.throws(() => createTeacherPass(runtime, { id: 'z', label: '講'.repeat(41), until: UNTIL, now: NOW }), /--label/);
});
