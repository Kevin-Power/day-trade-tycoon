import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { median, visitReport } from './visit-report.mjs';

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

test('a partner link (真波) is counted on its own line, as entered, never as a class link (2026-12-07)', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'visit-report-'));
  try {
    mkdirSync(join(runtime, 'data', 'visits'), { recursive: true });
    const lines = (list) => list.map((item) => JSON.stringify(item)).join('\n') + '\n';
    writeFileSync(join(runtime, 'data', 'visits', '2026-12-08.jsonl'), lines([
      { t: '2026-12-08T11:01:00Z', entry: 'class-pass', pass: '20261208', device: 'iPhone', os: 'iOS', browser: 'Safari' },
      { t: '2026-12-08T11:02:00Z', entry: 'partner-pass', pass: 'truewave', device: 'iPhone', os: 'iOS', browser: 'Safari' },
      { t: '2026-12-08T11:03:00Z', entry: 'partner-pass', pass: 'truewave', device: 'Android 手機', os: 'Android', browser: 'Chrome' },
      { t: '2026-12-08T11:04:00Z', entry: 'partner-closed', device: 'iPhone', os: 'iOS', browser: 'Safari' },
    ]));
    const report = visitReport(runtime);
    assert.equal(report.entered, 3);
    assert.deepEqual(report.byEntry, [['真波專用連結進入', 2], ['真波專用連結已關閉', 1], ['課程連結（QR）進入', 1]]);
    assert.deepEqual(report.byPass, [['truewave', 2], ['20261208', 1]]);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
});

test('sums the replay summaries by device: gap buckets, hidden time and the fallback share (2026-11-29)', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'visit-report-'));
  try {
    mkdirSync(join(runtime, 'data', 'client-perf'), { recursive: true });
    const lines = (list) => list.map((item) => JSON.stringify(item)).join('\n') + '\n';
    const base = { gap250: 0, gap1s: 0, gap5s: 0, gap60s: 0, gap250Ms: 0, gap1sMs: 0, gap5sMs: 0, gap60sMs: 0, maxGap: 0, hidden: 0, hiddenMs: 0 };
    writeFileSync(join(runtime, 'data', 'client-perf', '2026-12-01.jsonl'), lines([
      { ...base, reason: 'hide', device: 'iPhone', frames: 3000, steps: 100, timerSteps: 10, playMs: 60_000, gap1s: 2, gap1sMs: 3000, gap5s: 1, gap5sMs: 8000, maxGap: 8000, hidden: 1 },
      { ...base, reason: '10:00', device: 'iPhone', frames: 3000, steps: 100, timerSteps: 0, playMs: 60_000, hiddenMs: 40_000 },
      { ...base, reason: 'hide', device: 'iPhone', frames: 10, steps: 0, timerSteps: 0, playMs: 0, hidden: 1 },
      { ...base, reason: 'end', device: 'Android 手機', frames: 6000, steps: 200, timerSteps: 0, playMs: 120_000, gap250: 4, gap250Ms: 1600, maxGap: 500 },
    ]));
    const report = visitReport(runtime);
    assert.equal(report.perf.count, 4);
    const [iphone, android] = report.perf.byDevice;
    assert.equal(iphone.device, 'iPhone');
    assert.equal(iphone.records, 3);
    assert.equal(iphone.playMinutes, 2);
    assert.deepEqual(iphone.gaps.gap1s, { total: 2, median: 0, seconds: 3 });
    assert.deepEqual(iphone.gaps.gap5s, { total: 1, median: 0, seconds: 8 });
    assert.equal(iphone.maxGapSeconds, 8);
    assert.equal(iphone.longGapsPerPlayMinute, 1.5);
    assert.deepEqual(iphone.hidden, { total: 2, minutes: 0.7, medianSeconds: 0 });
    assert.equal(iphone.fallbackShare, 0.05);
    assert.deepEqual(iphone.byReason, [['hide', 2], ['10:00', 1]]);
    assert.equal(android.device, 'Android 手機');
    assert.deepEqual(android.gaps.gap250, { total: 4, median: 4, seconds: 1.6 });
    assert.equal(android.longGapsPerPlayMinute, 0);
    assert.equal(android.fallbackShare, 0);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.equal(median([]), 0);
    assert.equal(visitReport(join(runtime, 'none')).perf.count, 0);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
});
