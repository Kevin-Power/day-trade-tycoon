import { readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, isAbsolute, join } from "node:path";

/**
 * The visit log's place lookup (2026-11-15): Taiwan's county or city and the carrier of an IP, from the table that
 * scripts/hosting/visit-geo-build.mjs makes out of DB-IP Lite (CC BY 4.0, "IP Geolocation by DB-IP") in
 * `<runtime>/data/visit-geo.json`. Only the names it returns are kept; the IP is never written. No table, no places.
 */
type Ranges<K> = [K, K, number][];
type GeoTable = {
  counties: string[];
  carriers: [string, string][];
  v4: { county: Ranges<number>; carrier: Ranges<number> };
  v6: { county: Ranges<string>; carrier: Ranges<string> };
};
export type GeoPlace = { county?: string; carrier?: string; network?: string };

/** `CLASSROOM_VISIT_GEO_FILE`, or `visit-geo.json` beside the PGlite folder (the runtime's `data/`). */
export function visitGeoFile(): string | null {
  const explicit = process.env.CLASSROOM_VISIT_GEO_FILE?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? join(dirname(data), "visit-geo.json") : null;
}

/** An IPv4 address's number, or an IPv6 address's 32 hex digits (ranges compare as strings); null otherwise. */
export function ipKey(ip: string): { v6: false; key: number } | { v6: true; key: string } | null {
  const kind = isIP(ip);
  if (kind === 4) return { v6: false, key: ip.split(".").reduce((acc, part) => acc * 256 + Number(part), 0) };
  if (kind !== 6) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return ipKey(mapped[1]);
  const zone = ip.split("%")[0];
  const [head, tail] = zone.includes("::") ? zone.split("::") : [zone, null];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === null ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return { v6: true, key: groups.map((group) => group.padStart(4, "0").toLowerCase()).join("") };
}

function find<K extends number | string>(ranges: Ranges<K>, key: K): number | undefined {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end, index] = ranges[mid];
    if (key < start) hi = mid - 1;
    else if (key > end) lo = mid + 1;
    else return index;
  }
  return undefined;
}

let cache: { file: string; mtimeMs: number; size: number; table: GeoTable | null } | null = null;

function readTable(file: string | null): GeoTable | null {
  if (!file) return null;
  try {
    const stat = statSync(file);
    if (cache && cache.file === file && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.table;
    const table = stat.size > 16 * 1024 * 1024 ? null : (JSON.parse(readFileSync(file, "utf8")) as GeoTable);
    const valid = table && Array.isArray(table.counties) && Array.isArray(table.v4?.county) && Array.isArray(table.v6?.county);
    cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, table: valid ? table : null };
    return cache.table;
  } catch {
    return null;
  }
}

export function lookupPlace(ip: string, file = visitGeoFile()): GeoPlace {
  const table = readTable(file);
  const parsed = ipKey(ip);
  if (!table || !parsed) return {};
  const county = parsed.v6 ? find(table.v6.county, parsed.key) : find(table.v4.county, parsed.key);
  const carrier = parsed.v6 ? find(table.v6.carrier, parsed.key) : find(table.v4.carrier, parsed.key);
  const named = carrier === undefined ? undefined : table.carriers[carrier];
  return {
    ...(county === undefined ? {} : { county: table.counties[county] }),
    ...(named ? { carrier: named[0], network: named[1] } : {}),
  };
}
