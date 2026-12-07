// Class passes for a teacher's QR link (2026-11-14): open the classroom without the 入場碼 until a set time.
// The runtime keeps only each pass's hash and closing time in <runtime>/data/class-passes.json; the app reads the file
// on each check, so creating or closing a pass needs no restart. The link (with the token) is printed once.
//
//   node scripts/hosting/class-pass.mjs create --runtime <dir> --id 20261117 --label "11/17 週二課程" --until 2026-11-18T00:00:00+08:00
//   node scripts/hosting/class-pass.mjs list   --runtime <dir>
//   node scripts/hosting/class-pass.mjs close  --runtime <dir> --id 20261117
//
// A partner pass (2026-12-07, 真波股研's one-tap entry) is the same thing for a partner's members: `--kind partner`
// allows a closing time up to 120 days ahead (a class pass: 7), is stored with `"kind": "partner"`, and its screens
// name its label instead of the teacher and the class day. Its link is printed without a query: the partner's button
// appends its own (`?from=truewave&watch=…`).
//
//   node scripts/hosting/class-pass.mjs create --runtime <dir> --id truewave --kind partner --label "真波股研會員" --until 2027-03-01T00:00:00+08:00
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The same hash the app checks (src/lib/gate/class-pass.server.ts). */
export function classPassTokenHash(token) {
  return createHash('sha256').update('classroom-class-pass-v1:' + token).digest('base64url');
}

export function classPassPath(runtime) {
  return join(resolve(runtime), 'data', 'class-passes.json');
}

function readDoc(file) {
  if (!existsSync(file)) return { passes: [] };
  const doc = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(doc.passes)) throw new Error(`${file} has no passes list`);
  return doc;
}

function writeDoc(file, doc) {
  mkdirSync(resolve(file, '..'), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
  renameSync(temporary, file);
}

/** How far ahead each kind of pass may close: a class's link for one class day, a partner's for a season. */
export const PASS_MAX_DAYS = { class: 7, partner: 120 };

/** Adds a pass; returns its token, shown once and never stored. Ids are never reused, closed or not. */
export function createClassPass(runtime, { id, label, until, kind = 'class', now = Date.now() }) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id ?? '')) throw new Error('--id: 1–40 letters, digits, - or _');
  if (kind !== 'class' && kind !== 'partner') throw new Error('--kind: class (the default) or partner');
  const expiresAt = Date.parse(until ?? '');
  if (!Number.isFinite(expiresAt)) throw new Error('--until: a date and time, e.g. 2026-11-18T00:00:00+08:00');
  if (expiresAt <= now) throw new Error('--until is already past');
  const maxDays = PASS_MAX_DAYS[kind];
  if (expiresAt - now > maxDays * 24 * 60 * 60 * 1000) throw new Error(`--until: at most ${maxDays} days ahead for a ${kind} pass`);
  const file = classPassPath(runtime);
  const doc = readDoc(file);
  if (doc.passes.some((pass) => pass.id === id)) throw new Error(`a pass ${id} already exists (close it or pick another id)`);
  const token = randomBytes(18).toString('base64url');
  // A class pass is written as before (no kind): what an app without partner passes reads stays the same.
  doc.passes.push({ id, label: label || id, ...(kind === 'partner' ? { kind } : {}), tokenHash: classPassTokenHash(token),
    expiresAt: new Date(expiresAt).toISOString(), createdAt: new Date(now).toISOString() });
  writeDoc(file, doc);
  return { token, expiresAt, file, kind };
}

/** The link to hand out: a class's for LINE's QR (opens outside LINE), a partner's bare for its button to extend. */
export function passLink(base, token, kind = 'class') {
  const root = `${base.replace(/\/$/, '')}/join/${token}`;
  return kind === 'partner' ? root : `${root}?openExternalBrowser=1`;
}

/** Closes a pass now (its link stops working at once; entries made with it end at their own capped time). */
export function closeClassPass(runtime, id, now = Date.now()) {
  const file = classPassPath(runtime);
  const doc = readDoc(file);
  const pass = doc.passes.find((item) => item.id === id);
  if (!pass) throw new Error(`no pass ${id}`);
  pass.expiresAt = new Date(Math.min(Date.parse(pass.expiresAt), now)).toISOString();
  writeDoc(file, doc);
  return pass;
}

export function listClassPasses(runtime, now = Date.now()) {
  return readDoc(classPassPath(runtime)).passes.map(({ id, label, kind, expiresAt }) => ({
    id, label, kind: kind === 'partner' ? 'partner' : 'class',
    closes: new Date(expiresAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
    open: Date.parse(expiresAt) > now,
  }));
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  return out;
}

function publicUrl(runtime) {
  try {
    return JSON.parse(readFileSync(join(resolve(runtime), 'hosting.json'), 'utf8').replace(/^\uFEFF/, '')).publicUrl || null;
  } catch {
    return null;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const options = args(rest);
  if (!options.runtime) throw new Error('--runtime <dir> is required');
  if (command === 'create') {
    const { token, expiresAt, file, kind } = createClassPass(options.runtime, options);
    const base = options['public-url'] || publicUrl(options.runtime) || 'http://127.0.0.1';
    console.log(JSON.stringify({ id: options.id, kind, file, closes: new Date(expiresAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
      link: passLink(base, token, kind) }, null, 2));
  } else if (command === 'list') {
    console.table(listClassPasses(options.runtime));
  } else if (command === 'close') {
    const pass = closeClassPass(options.runtime, options.id);
    console.log(JSON.stringify({ id: pass.id, closed: pass.expiresAt }));
  } else {
    throw new Error('usage: class-pass.mjs create|list|close --runtime <dir> ...');
  }
}
