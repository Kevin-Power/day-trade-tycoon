// Totals from the anonymous visit and error logs (2026-11-15): how learners came in, on what, from where. Reads
// <runtime>/data/visits/*.jsonl and client-errors/*.jsonl (written by src/lib/visits/visit-log.server.ts); prints
// counts only. Places come from DB-IP Lite: credit "IP Geolocation by DB-IP" wherever they are shown. Since
// 2026-11-29 also client-perf/*.jsonl, how the replay ran on each kind of device (src/lib/use-replay-perf.ts): frame
// gaps while the page was on screen (a stuck screen) against time the page was hidden (another app, a locked phone).
//
//   node scripts/hosting/visit-report.mjs --runtime <dir> [--from 2026-11-17] [--to 2026-11-17] [--json]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function readLines(dir, from, to) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
    .filter((name) => (!from || name.slice(0, 10) >= from) && (!to || name.slice(0, 10) <= to))
    .sort()
    .flatMap((name) =>
      readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [{ day: name.slice(0, 10), ...JSON.parse(line) }];
          } catch {
            return [];
          }
        }),
    );
}

const tally = (list, pick) =>
  Object.entries(list.reduce((map, item) => {
    const key = pick(item) ?? '（沒有）';
    map[key] = (map[key] ?? 0) + 1;
    return map;
  }, {})).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));

/** The frame-gap buckets of a replay summary (src/lib/replay-perf.ts), as the report names them. */
export const PERF_BUCKETS = [
  ['gap250', '0.25–1 秒'],
  ['gap1s', '1–5 秒'],
  ['gap5s', '5–60 秒'],
  ['gap60s', '60 秒以上'],
];

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const total = (list, key) => list.reduce((sum, item) => sum + num(item[key]), 0);
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The replay summaries by device: how many, minutes played, each gap bucket's total and median a summary (and its
 * seconds), the longest gap, gaps of a second or more a minute played, hidden stretches (count, minutes, median
 * seconds a summary), and the share of replay steps the fallback timer took (frames that did not come in time).
 */
export function perfByDevice(records) {
  const groups = new Map();
  for (const record of records) {
    const device = record.device ?? '其他';
    groups.set(device, [...(groups.get(device) ?? []), record]);
  }
  return [...groups]
    .map(([device, list]) => {
      const playMinutes = total(list, 'playMs') / 60_000;
      const longGaps = total(list, 'gap1s') + total(list, 'gap5s') + total(list, 'gap60s');
      const steps = total(list, 'steps');
      return {
        device,
        records: list.length,
        playMinutes: round(playMinutes),
        gaps: Object.fromEntries(
          PERF_BUCKETS.map(([key]) => [
            key,
            {
              total: total(list, key),
              median: median(list.map((item) => num(item[key]))),
              seconds: round(total(list, `${key}Ms`) / 1000),
            },
          ]),
        ),
        maxGapSeconds: round(Math.max(0, ...list.map((item) => num(item.maxGap))) / 1000),
        longGapsPerPlayMinute: playMinutes > 0 ? round(longGaps / playMinutes, 2) : null,
        hidden: {
          total: total(list, 'hidden'),
          minutes: round(total(list, 'hiddenMs') / 60_000),
          medianSeconds: round(median(list.map((item) => num(item.hiddenMs) / 1000))),
        },
        fallbackShare: steps > 0 ? round(total(list, 'timerSteps') / steps, 3) : null,
        byReason: tally(list, (item) => item.reason),
      };
    })
    .sort((a, b) => b.records - a.records || a.device.localeCompare(b.device));
}

const ENTRY = {
  code: '入場碼進入',
  'class-pass': '課程連結（QR）進入',
  'code-refused': '入場碼錯誤',
  'pass-closed': '課程連結已關閉',
  'pass-invalid': '課程連結無效',
  // A partner's link (2026-12-07; today only 真波股研 has one): its own lines, never counted with the teacher's class links.
  'partner-pass': '真波專用連結進入',
  'partner-closed': '真波專用連結已關閉',
};
/** Entries that opened the classroom. */
const ENTERED = new Set(['code', 'class-pass', 'partner-pass']);

export function visitReport(runtime, { from, to } = {}) {
  const data = join(resolve(runtime), 'data');
  const visits = readLines(join(data, 'visits'), from, to);
  const errors = readLines(join(data, 'client-errors'), from, to);
  const perf = readLines(join(data, 'client-perf'), from, to);
  const entered = visits.filter((visit) => ENTERED.has(visit.entry));
  return {
    range: { from: from ?? visits[0]?.day ?? null, to: to ?? visits.at(-1)?.day ?? null },
    entries: visits.length,
    entered: entered.length,
    byDay: tally(visits, (visit) => visit.day),
    byEntry: tally(visits, (visit) => ENTRY[visit.entry] ?? visit.entry),
    byPass: tally(entered.filter((visit) => visit.pass), (visit) => visit.pass),
    device: tally(entered, (visit) => visit.device),
    system: tally(entered, (visit) => (visit.osVersion ? `${visit.os} ${visit.osVersion}` : visit.os)),
    browser: tally(entered, (visit) => visit.browser),
    androidModel: tally(entered.filter((visit) => visit.os === 'Android'), (visit) => visit.model ?? '（瀏覽器未提供）'),
    country: tally(entered, (visit) => visit.country ?? '（不明）'),
    county: tally(entered, (visit) => visit.county ?? '（查不到）'),
    carrier: tally(entered, (visit) => visit.carrier ?? '（其他或查不到）'),
    network: tally(entered, (visit) => visit.network ?? '看不出來'),
    from: tally(entered.filter((visit) => visit.from), (visit) => visit.from),
    hourTaipei: tally(entered, (visit) => String((Number(visit.t?.slice(11, 13)) + 8) % 24).padStart(2, '0') + '時'),
    errors: {
      count: errors.length,
      byMessage: tally(errors, (error) => `${error.kind} · ${error.message}${error.where ? ` @ ${error.where}` : ''}`).slice(0, 20),
      byDevice: tally(errors, (error) => `${error.device} · ${error.browser}`),
      byPath: tally(errors, (error) => error.path),
    },
    perf: {
      count: perf.length,
      byDevice: perfByDevice(perf),
    },
    credit: 'IP Geolocation by DB-IP',
  };
}

function print(report) {
  const block = (title, rows) => {
    if (!rows.length) return;
    console.log(`\n${title}`);
    for (const [key, count] of rows) console.log(`  ${String(count).padStart(5)}  ${key}`);
  };
  console.log(`進站紀錄 ${report.range.from ?? '—'} ～ ${report.range.to ?? '—'}：${report.entries} 筆（進入 ${report.entered}）`);
  block('每天', report.byDay);
  block('怎麼進來', report.byEntry);
  block('課程連結／專用連結', report.byPass);
  block('裝置', report.device);
  block('系統', report.system);
  block('瀏覽器', report.browser);
  block('Android 型號', report.androidModel);
  block('國家', report.country);
  block('縣市（手機網路多半顯示台北）', report.county);
  block('電信', report.carrier);
  block('網路', report.network);
  block('從哪個網站來', report.from);
  block('進站時段（台北）', report.hourTaipei);
  console.log(`\n瀏覽器錯誤：${report.errors.count} 筆`);
  block('錯誤訊息（前 20）', report.errors.byMessage);
  block('錯誤的裝置', report.errors.byDevice);
  block('錯誤的頁面', report.errors.byPath);
  console.log(`\n重播順暢度：${report.perf.count} 筆（畫面停頓＝播放中、畫面開著卻沒有更新；離開畫面＝切到別的 App 或鎖螢幕）`);
  for (const item of report.perf.byDevice) {
    console.log(`  ${item.device}：${item.records} 筆，播放 ${item.playMinutes} 分鐘`);
    for (const [key, name] of PERF_BUCKETS) {
      const gap = item.gaps[key];
      console.log(`    畫面停頓 ${name}：共 ${gap.total} 次（每筆中位 ${gap.median}），合計 ${gap.seconds} 秒`);
    }
    console.log(`    最長停頓 ${item.maxGapSeconds} 秒；每播放一分鐘停頓 1 秒以上 ${item.longGapsPerPlayMinute ?? '—'} 次`);
    console.log(`    離開畫面：共 ${item.hidden.total} 次，合計 ${item.hidden.minutes} 分鐘（每筆中位 ${item.hidden.medianSeconds} 秒）`);
    console.log(`    備援計時器補的步數：${item.fallbackShare === null ? '—' : `${round(item.fallbackShare * 100)}%`}`);
  }
  console.log(`\n地區資料：${report.credit}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const runtime = value('--runtime');
  if (!runtime) {
    console.error('usage: node scripts/hosting/visit-report.mjs --runtime <dir> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--json]');
    process.exit(2);
  }
  const report = visitReport(runtime, { from: value('--from'), to: value('--to') });
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 1));
  else print(report);
}
