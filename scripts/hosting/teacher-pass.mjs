// Teacher links for 石大哥's 講師平台 (2026-11-29): `/coach/<token>` opens the teacher's pages without a password,
// until the link is closed. The runtime keeps only each link's hash and closing time in <runtime>/data/teacher-passes.json
// (src/lib/gate/teacher-pass.server.ts reads it on each check, so creating or closing a link needs no restart). The
// link (with its token) is printed once, by `create`, and is never stored or printed again.
//
//   node scripts/hosting/teacher-pass.mjs create --runtime <dir> --id shi-2026 --label "石大哥 講師平台" --until 2027-03-01T00:00:00+08:00
//   node scripts/hosting/teacher-pass.mjs list   --runtime <dir>
//   node scripts/hosting/teacher-pass.mjs close  --runtime <dir> --id shi-2026
//
// Closing a link ends every device's access at once (each /coach request checks the link again).
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The same hash the app checks (src/lib/gate/teacher-pass.server.ts); its own prefix, apart from class passes. */
export function teacherPassTokenHash(token) {
  return createHash('sha256').update('classroom-teacher-pass-v1:' + token).digest('base64url');
}

export function teacherPassPath(runtime) {
  return join(resolve(runtime), 'data', 'teacher-passes.json');
}

/** A teacher link may stay open for a school year at most; close it any time with `close`. */
export const TEACHER_PASS_MAX_DAYS = 366;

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

/** Adds a link; returns its token, shown once and never stored. */
export function createTeacherPass(runtime, { id, label, until, now = Date.now() }) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id ?? '')) throw new Error('--id: 1–40 letters, digits, - or _');
  const expiresAt = Date.parse(until ?? '');
  if (!Number.isFinite(expiresAt)) throw new Error('--until: a date and time, e.g. 2027-03-01T00:00:00+08:00');
  if (expiresAt <= now) throw new Error('--until is already past');
  if (expiresAt - now > TEACHER_PASS_MAX_DAYS * 24 * 60 * 60 * 1000) throw new Error(`--until: at most ${TEACHER_PASS_MAX_DAYS} days ahead`);
  const name = typeof label === 'string' && label.trim() ? label.trim() : id;
  if ([...name].length > 40) throw new Error('--label: at most 40 characters');
  const file = teacherPassPath(runtime);
  const doc = readDoc(file);
  if (doc.passes.some((pass) => pass.id === id)) throw new Error(`a teacher link ${id} already exists (close it and pick another id)`);
  const token = randomBytes(24).toString('base64url');
  doc.passes.push({ id, label: name, tokenHash: teacherPassTokenHash(token), expiresAt: new Date(expiresAt).toISOString(),
    createdAt: new Date(now).toISOString() });
  writeDoc(file, doc);
  return { token, expiresAt, file };
}

/** Closes a link now: the link stops opening and every device signed in with it loses access on its next request. */
export function closeTeacherPass(runtime, id, now = Date.now()) {
  const file = teacherPassPath(runtime);
  const doc = readDoc(file);
  const pass = doc.passes.find((item) => item.id === id);
  if (!pass) throw new Error(`no teacher link ${id}`);
  pass.expiresAt = new Date(Math.min(Date.parse(pass.expiresAt), now)).toISOString();
  writeDoc(file, doc);
  return pass;
}

export function listTeacherPasses(runtime, now = Date.now()) {
  return readDoc(teacherPassPath(runtime)).passes.map(({ id, label, expiresAt }) => ({
    id, label, closes: new Date(expiresAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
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
    const { token, expiresAt, file } = createTeacherPass(options.runtime, options);
    const base = (options['public-url'] || publicUrl(options.runtime) || 'http://127.0.0.1').replace(/\/$/, '');
    // The only time the token is ever shown: copy the link now and send it to the teacher only.
    console.log(JSON.stringify({ id: options.id, file, closes: new Date(expiresAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
      link: `${base}/coach/${token}?openExternalBrowser=1` }, null, 2));
  } else if (command === 'list') {
    console.table(listTeacherPasses(options.runtime));
  } else if (command === 'close') {
    const pass = closeTeacherPass(options.runtime, options.id);
    console.log(JSON.stringify({ id: pass.id, closed: pass.expiresAt }));
  } else {
    throw new Error('usage: teacher-pass.mjs create|list|close --runtime <dir> ...');
  }
}
