// Totals from the anonymous visit and error logs (2026-11-15): how learners came in, on what, from where. Reads
// <runtime>/data/visits/*.jsonl and client-errors/*.jsonl (written by src/lib/visits/visit-log.server.ts); prints
// counts only. Places come from DB-IP Lite: credit "IP Geolocation by DB-IP" wherever they are shown.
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

const ENTRY = {
  code: '入場碼進入',
  'class-pass': '課程連結（QR）進入',
  'code-refused': '入場碼錯誤',
  'pass-closed': '課程連結已關閉',
  'pass-invalid': '課程連結無效',
};

export function visitReport(runtime, { from, to } = {}) {
  const data = join(resolve(runtime), 'data');
  const visits = readLines(join(data, 'visits'), from, to);
  const errors = readLines(join(data, 'client-errors'), from, to);
  const entered = visits.filter((visit) => visit.entry === 'code' || visit.entry === 'class-pass');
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
  block('課程連結', report.byPass);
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
