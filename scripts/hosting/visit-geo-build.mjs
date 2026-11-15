// The visit log's place table (2026-11-15, the owner: 「開始分析使用者來源…地區」, then 「沒問題」 to an anonymous visit
// log): from the DB-IP Lite city and ASN files (CC BY 4.0, credit "IP Geolocation by DB-IP" wherever results are
// shown), only Taiwan's ranges with their county or city, and the ranges of Taiwan's carriers (plus Cloudflare, which
// is mostly iCloud Private Relay). The app looks an entering learner's IP up in it and keeps only the county and
// carrier names; the IP itself is never written anywhere.
//
//   node scripts/hosting/visit-geo-build.mjs <dbip-city-lite.csv.gz> <dbip-asn-lite.csv.gz> <runtime>/data/visit-geo.json
import { createReadStream, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

/** [pattern on the AS name, carrier, network kind]. */
export const CARRIERS = [
  [/mobile business group/i, '中華電信', '手機網路'],
  [/chunghwa|hinet|^data communication business group$/i, '中華電信', '寬頻或手機'],
  [/taiwan mobile/i, '台灣大哥大', '手機網路'],
  [/taiwan fixed|\btfn\b/i, '台灣大哥大', '家用寬頻'],
  [/far ?east ?tone/i, '遠傳', '手機網路'],
  [/digital united|new century|seednet/i, '遠傳', '家用寬頻'],
  [/asia pacific telecom/i, '亞太電信', '手機網路'],
  [/kbro/i, '凱擘大寬頻', '家用寬頻'],
  [/^tbc$|taiwan broadband/i, '台灣寬頻', '家用寬頻'],
  [/union broadband/i, '有線寬頻（Union）', '家用寬頻'],
  [/peicity/i, '北視', '家用寬頻'],
  [/hoshin|homeplus|ho-shin/i, '豐盟／和信', '家用寬頻'],
  // Not a bare "tanet": PENTANET, Mutanet and UBTANET are other networks.
  [/taiwan academic network|\(tanet\)/i, '台灣學術網路', '學校'],
  [/cloudflare/i, 'Cloudflare（多半是 iCloud 私密轉送）', '看不出來'],
];

// DB-IP's region "Taipei" is the old Taipei County (新北市), "Fukien" is Kinmen and Matsu; region "Taiwan" is named
// by its city or district below. Mobile IPs mostly read as Taipei wherever the phone is.
const BY_REGION = { Taipei: '新北市', Kaohsiung: '高雄市', Fukien: '金門／連江' };
const BY_CITY = [
  ['台北市', ['Taipei', 'Taipei City', 'Neihu District', 'Daan', 'Muzha', 'Gongguan', 'Nanjing', 'Ximen']],
  ['桃園市', ['Taoyuan', 'Neili', 'Daxi', 'Bade District', 'Zhongli District', 'Longtan District', 'Yangmei District']],
  ['台中市', ['Taichung', 'Fengyuan', 'Wufeng District', 'Dali', 'Dongshi', 'Zhongshan (Dajia)']],
  ['台南市', ['Tainan', 'Tainan City', 'Yongkang District', 'Xinying District', 'Yujing']],
  ['新竹市', ['Hsinchu']],
  ['新竹縣', ['Zhubei', 'Zhudong', 'Emei']],
  ['苗栗縣', ['Miaoli', 'Toufen Township']],
  ['彰化縣', ['Changhua', 'Yuanlin', 'Erlin', 'Tianzhong', 'Shetou', 'Ershui', 'Xihu', 'Xizhou', 'Pitou', 'Beidou', 'Tianwei', 'Yongjing', 'Dacun']],
  ['南投縣', ['Puli', 'Nantou City', 'Caotun', 'Lugu', 'Zhongxing New Village', 'Zhongliao', 'Zhushan']],
  ['雲林縣', ['Douliu', 'Erlun', 'Beigang', 'Xiluo', 'Citong', 'Linnei', 'Dounan']],
  ['嘉義市', ['Chiayi City']],
  ['嘉義縣', ['Taibao', 'Minxiong', 'Puzi', 'Budai', 'Xingang', 'Fenjihu']],
  ['屏東縣', ['Pingtung City', 'Chaozhou', 'Donggang', 'Hengchun', 'Fangshan']],
  ['基隆市', ['Keelung']],
  ['宜蘭縣', ['Yilan', 'Luodong']],
  ['花蓮縣', ['Hualien City', 'Xiulin', 'Fengbin']],
  ['台東縣', ['Taitung', 'Chishang', 'Guanshan']],
  ['澎湖縣', ['Magong', 'Baisha']],
];
const CITY = new Map(BY_CITY.flatMap(([county, cities]) => cities.map((city) => [city, county])));
const OTHER = '台灣（其他）';

export function countyOf(region, city) {
  return BY_REGION[region] ?? CITY.get(city) ?? OTHER;
}

/** 32 hex digits for an IPv6 address (so ranges compare as strings), or the number of an IPv4 one. */
export function ipKey(ip) {
  const kind = isIP(ip);
  if (kind === 4) return { v6: false, key: ip.split('.').reduce((acc, part) => acc * 256 + Number(part), 0) };
  if (kind !== 6) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return ipKey(mapped[1]);
  const [head, tail] = ip.includes('::') ? ip.split('::') : [ip, null];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === null ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return { v6: true, key: groups.map((group) => group.padStart(4, '0').toLowerCase()).join('') };
}

function csvFields(line) {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(field); field = ''; }
    else field += ch;
  }
  out.push(field);
  return out;
}

/** Adds a range, merged into the previous one when it continues it with the same value. */
function push(list, start, end, index, v6) {
  const last = list.at(-1);
  const next = v6 ? (value) => BigInt('0x' + value) + 1n === BigInt('0x' + start) : (value) => value + 1 === start;
  if (last && last[2] === index && next(last[1])) last[1] = end;
  else list.push([start, end, index]);
}

async function* rows(file) {
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) yield line;
}

export async function buildVisitGeo(cityFile, asnFile) {
  const counties = [];
  const carriers = [];
  const table = { v4: { county: [], carrier: [] }, v6: { county: [], carrier: [] } };
  const indexOf = (list, value) => {
    const key = JSON.stringify(value);
    let index = list.findIndex((item) => JSON.stringify(item) === key);
    if (index < 0) index = list.push(value) - 1;
    return index;
  };
  for await (const line of rows(cityFile)) {
    if (!line.includes(',TW,')) continue;
    const fields = csvFields(line);
    if (fields[3] !== 'TW') continue;
    const start = ipKey(fields[0]);
    const end = ipKey(fields[1]);
    if (!start || !end) continue;
    push(table[start.v6 ? 'v6' : 'v4'].county, start.key, end.key, indexOf(counties, countyOf(fields[4], fields[5])), start.v6);
  }
  for await (const line of rows(asnFile)) {
    const fields = csvFields(line);
    const match = CARRIERS.find(([pattern]) => pattern.test(fields[3] ?? ''));
    if (!match) continue;
    const start = ipKey(fields[0]);
    const end = ipKey(fields[1]);
    if (!start || !end) continue;
    push(table[start.v6 ? 'v6' : 'v4'].carrier, start.key, end.key, indexOf(carriers, [match[1], match[2]]), start.v6);
  }
  return {
    source: `${basename(cityFile)} + ${basename(asnFile)}`,
    credit: 'IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0',
    builtAt: new Date().toISOString(),
    counties,
    carriers,
    ...table,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cityFile, asnFile, out] = process.argv.slice(2);
  if (!cityFile || !asnFile || !out) {
    console.error('usage: node scripts/hosting/visit-geo-build.mjs <dbip-city-lite.csv.gz> <dbip-asn-lite.csv.gz> <out.json>');
    process.exit(2);
  }
  const doc = await buildVisitGeo(cityFile, asnFile);
  mkdirSync(resolve(out, '..'), { recursive: true });
  const temporary = `${out}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(doc));
  renameSync(temporary, out);
  console.log(JSON.stringify({
    out,
    counties: doc.counties.length,
    carriers: doc.carriers.length,
    v4: { county: doc.v4.county.length, carrier: doc.v4.carrier.length },
    v6: { county: doc.v6.county.length, carrier: doc.v6.carrier.length },
  }));
}
