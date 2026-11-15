import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { visitReport } from './visit-report.mjs';

test('counts entries by how, device, model and place, and errors by message', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'visit-report-'));
  try {
    mkdirSync(join(runtime, 'data', 'visits'), { recursive: true });
    mkdirSync(join(runtime, 'data', 'client-errors'), { recursive: true });
    const lines = (list) => list.map((item) => JSON.stringify(item)).join('\n') + '\n';
    writeFileSync(join(runtime, 'data', 'visits', '2026-11-17.jsonl'), lines([
      { t: '2026-11-17T11:01:00Z', entry: 'class-pass', pass: '20261117', device: 'iPhone', os: 'iOS', osVersion: '18', browser: 'Safari', country: 'TW', county: '台北市', carrier: '凱擘大寬頻', network: '家用寬頻' },
      { t: '2026-11-17T11:02:00Z', entry: 'class-pass', pass: '20261117', device: 'Android 手機', os: 'Android', osVersion: '15', browser: 'Chrome', model: 'SM-A5360', country: 'TW' },
      { t: '2026-11-17T11:03:00Z', entry: 'code-refused', device: 'iPhone', os: 'iOS', browser: 'Safari' },
    ]) + 'not json\n');
    writeFileSync(join(runtime, 'data', 'visits', '2026-11-10.jsonl'), lines([{ t: '2026-11-10T11:00:00Z', entry: 'code', device: 'iPhone', os: 'iOS', browser: 'Safari' }]));
    writeFileSync(join(runtime, 'data', 'client-errors', '2026-11-17.jsonl'), lines([
      { kind: 'error', message: 'TypeError: x', where: 'a.js:1:2', device: 'iPhone', browser: 'Safari', path: '/morning' },
      { kind: 'error', message: 'TypeError: x', where: 'a.js:1:2', device: 'iPhone', browser: 'Safari', path: '/morning' },
    ]));
    const report = visitReport(runtime, { from: '2026-11-17' });
    assert.equal(report.entries, 3);
    assert.equal(report.entered, 2);
    assert.deepEqual(report.byEntry, [['課程連結（QR）進入', 2], ['入場碼錯誤', 1]]);
    assert.deepEqual(report.androidModel, [['SM-A5360', 1]]);
    assert.deepEqual(report.county, [['（查不到）', 1], ['台北市', 1]]);
    assert.deepEqual(report.hourTaipei, [['19時', 2]]);
    assert.deepEqual(report.errors.byMessage, [['error · TypeError: x @ a.js:1:2', 2]]);
    assert.equal(visitReport(runtime).entries, 4);
    assert.equal(visitReport(join(runtime, 'none')).entries, 0);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
});
