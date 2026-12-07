import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { loadMorningClassRows } from "./morning-teacher.server.ts";
import { summarizeMorningClass } from "./morning-class-summary.ts";
import type { Sql } from "./db.ts";

// The teacher account's 本課總結 query, run for real (2026-12-07: a missing quote in it would only show on the card).
function sqlFor(db: PGlite): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

test("本課總結: the class's completed rounds count; a 真波 member's partner rounds, other classes and the rest do not", async () => {
  const root = await mkdtemp(join(tmpdir(), "morning-teacher-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    for (const id of ["student", "member", "other-class"])
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$1,$2,FALSE,FALSE)', [id, `${id}@example.test`]);
    await db.exec(`INSERT INTO classroom_profiles(user_id,display_name,role,class_code) VALUES
      ('student','小安','student','GWVGZ'), ('member','真波會員','student','GWVGZ'), ('other-class','別班','student','OTHER')`);
    let serial = 0;
    const insert = async (user: string, lesson: string, state: Record<string, unknown>, completed = true) => {
      serial += 1;
      await db.query(
        "INSERT INTO morning_sessions(id,user_id,lesson_id,state_json,completed) VALUES($1::uuid,$2,$3,$4::jsonb,$5)",
        [`00000000-0000-4000-8000-${String(serial).padStart(12, "0")}`, user, lesson, JSON.stringify(state), completed],
      );
    };
    const round = (pnl: number, extra: Record<string, unknown> = {}) => ({
      startingCash: 10_000_000, equity: 10_000_000 + pnl, orders: [{ id: "o1" }], fills: [{ id: "o1", side: "buy" }], positions: [], ...extra,
    });
    await insert("student", "fubon-20261201-am", round(1_500));
    await insert("member", "fubon-20261201-am", round(-200, { via: "code" }), true);
    await insert("member", "fubon-20261201-am", round(9_999, { via: "partner" }));
    await insert("member", "fubon-20261127-am", round(5_555, { via: "partner" }));
    await insert("student", "fubon-20261201-am", round(7, { abandoned: true }));
    await insert("student", "fubon-20261201-am", round(8), false);
    await insert("other-class", "fubon-20261201-am", round(3));

    const rows = await loadMorningClassRows(sqlFor(db), "GWVGZ");
    assert.deepEqual(rows.map((row) => [row.userId, row.equity - row.startingCash]), [["student", 1_500], ["member", -200]]);
    assert.equal(rows[0].name, "小安");
    assert.equal(rows[0].date, "2026-12-01");
    assert.deepEqual(rows[0].fills, [{ id: "o1", side: "buy" }]);
    const lessons = summarizeMorningClass(rows);
    assert.deepEqual(lessons.map((lesson) => lesson.date), ["2026-12-01"], "the 11/27 day had only a partner round");
    assert.ok(!JSON.stringify(lessons).includes("9999") && !JSON.stringify(lessons).includes("5555"));
    assert.deepEqual(await loadMorningClassRows(sqlFor(db), "NOBODY"), []);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
