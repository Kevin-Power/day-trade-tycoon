import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { buildVisitGeo, countyOf, ipKey } from './visit-geo-build.mjs';

test('keeps only Taiwan ranges with their county, and only known carriers, merging neighbours', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'visit-geo-build-'));
  try {
    const city = join(dir, 'city.csv.gz');
    const asn = join(dir, 'asn.csv.gz');
    writeFileSync(city, gzipSync([
      '1.0.0.0,1.0.0.255,OC,AU,Queensland,"South Brisbane",-27.4767,153.017',
      '1.160.0.0,1.160.0.255,AS,TW,Taiwan,Taichung,24.1,120.6',
      '1.160.1.0,1.160.1.255,AS,TW,Taiwan,Fengyuan,24.2,120.7',
      '1.161.0.0,1.161.0.255,AS,TW,Taipei,"Banqiao District",25.0,121.4',
      '2001:b000::,2001:b000:ffff:ffff:ffff:ffff:ffff:ffff,AS,TW,Taiwan,Somewhere,0,0',
    ].join('\n') + '\n'));
    writeFileSync(asn, gzipSync([
      '1.0.0.0,1.0.0.255,13335,"Cloudflare, Inc."',
      '1.160.0.0,1.175.255.255,3462,"Data Communication Business Group"',
      '1.200.0.0,1.200.255.255,9924,"Taiwan Fixed Network CO., LTD."',
      '5.0.0.0,5.0.0.255,64500,"Some Other Net"',
      '6.0.0.0,6.0.0.255,10214,"PENTANET LIMITED"',
    ].join('\n') + '\n'));
    const doc = await buildVisitGeo(city, asn);
    assert.deepEqual(doc.counties, ['台中市', '新北市', '台灣（其他）']);
    // Taichung and Fengyuan are both 台中市 and adjacent: one range.
    assert.deepEqual(doc.v4.county, [[ipKey('1.160.0.0').key, ipKey('1.160.1.255').key, 0], [ipKey('1.161.0.0').key, ipKey('1.161.0.255').key, 1]]);
    assert.equal(doc.v6.county.length, 1);
    assert.deepEqual(doc.carriers, [['Cloudflare（多半是 iCloud 私密轉送）', '看不出來'], ['中華電信', '寬頻或手機'], ['台灣大哥大', '家用寬頻']]);
    assert.equal(doc.v4.carrier.length, 3);
    assert.match(doc.credit, /DB-IP/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('county names', () => {
  assert.equal(countyOf('Taipei', 'Xindian District'), '新北市');
  assert.equal(countyOf('Taiwan', 'Neihu District'), '台北市');
  assert.equal(countyOf('Taiwan', 'Zhubei'), '新竹縣');
  assert.equal(countyOf('Taiwan', 'Nowhere'), '台灣（其他）');
  assert.equal(ipKey('2001:b00::1').key, '20010b00000000000000000000000001');
});
