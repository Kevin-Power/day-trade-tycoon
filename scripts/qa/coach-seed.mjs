// QA_COACH_SEED=1 for desk-server.mjs (2026-12-04, 講師平台 部位風險 and 出席紀錄): a class the coach pages can show,
// written into the disposable QA database while the app is stopped. The last two Tuesdays before today are class days
// (ten guests each, so 歷次上課 lists them), with three students who have accounts:
//   小安   both classes: 5 張 台積電 out by the 停損 the first time, 1 張 鴻海 out by the 停利 the second, a practice day
//          between, 復盤 both times (the 停損 money comes down: a 做得好 note);
//   阿明   only the first class (missed the second), then a practice day with 自動出場 off and stock left held;
//   新同學 only the second class, 3 張 at 1010 (偏大).
// One guest on the second class holds 6 張 台積電 at the end (部位很大, 結束還抱著). The fixture's 10/27 lesson.
import { randomUUID } from "node:crypto";

const FEE_RATE = 0.000855;
const TAX = 0.0015;
const LESSON = "fubon-20261027-am";
const DAY_MS = 86_400_000;

const fee = (notional) => Math.max(20, Math.round(notional * FEE_RATE));
function fill(order, code, side, lots, price, t) {
  const notional = Math.round(price * lots * 1000 * 100) / 100;
  return { id: order, code, side, shares: lots * 1000, price, fee: fee(notional), tax: side === "sell" ? Math.round(notional * TAX) : 0, t };
}

/** The last two Tuesdays strictly before today (Taipei) and the Monday between them and today. */
export function coachSeedDays(now = Date.now()) {
  const taipei = (ms) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
  let day = Date.parse(`${taipei(now)}T00:00:00Z`) - DAY_MS;
  while (new Date(day).getUTCDay() !== 2) day -= DAY_MS;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  return { first: iso(day - 7 * DAY_MS), second: iso(day), practice: iso(day - DAY_MS) };
}

/** A round: buys and sells in order; `held` stays open at the end. */
function round({ code, lots, buy, sell, how, exit = { takeProfitTicks: 0, stopLossTicks: 10 }, reflection = "", held = false }) {
  const buyId = randomUUID();
  const sellId = randomUUID();
  const fills = [fill(buyId, code, "buy", lots, buy, 300)];
  const orders = [{ id: buyId, code, side: "buy", shares: lots * 1000, status: "filled", submittedCursor: 5 }];
  if (!held) {
    fills.push(fill(sellId, code, "sell", lots, sell, 900));
    orders.push({ id: sellId, code, side: "sell", shares: lots * 1000, status: "filled", submittedCursor: 15, auto: how === "own" ? undefined : how });
  }
  const paid = fills.reduce((sum, item) => sum + item.fee + item.tax, 0);
  const pnl = held ? -fills[0].fee : (sell - buy) * lots * 1000 - paid;
  return {
    cursor: 90,
    revision: 40,
    plan: { exerciseId: "first-order", bias: "bullish", focusCode: code, reason: "r", entry: "突破前高再買", stop: "跌破前高就賣", ...(exit ? { exit } : {}) },
    startingCash: 10_000_000,
    cash: 10_000_000 + pnl - (held ? buy * lots * 1000 : 0),
    equity: 10_000_000 + pnl,
    positions: held ? [{ code, shares: lots * 1000, averageCost: buy }] : [],
    orders,
    fills,
    completed: true,
    reflection,
    nextAdvanceAt: 0,
  };
}

/** Writes the seed into an open PGlite of the QA runtime. */
export async function seedCoachRounds(db, { classCode, now = Date.now() }) {
  const days = coachSeedDays(now);
  const user = async (id, name, guest) => {
    await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$2,$3,FALSE,$4)', [
      id,
      guest ? "Guest" : name,
      guest ? `temp-${id}@guest.invalid` : `${id}@example.invalid`,
      guest,
    ]);
    if (!guest)
      await db.query(`INSERT INTO classroom_profiles(user_id,display_name,role,class_code,tos_accepted_at) VALUES($1,$2,'student',$3,NOW())`, [
        id,
        name,
        classCode,
      ]);
  };
  const session = async (userId, date, time, state) => {
    const created = new Date(`${date}T${time}:00+08:00`);
    await db.query(
      `INSERT INTO morning_sessions (id, user_id, lesson_id, state_json, completed, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, TRUE, $5::timestamptz, $6::timestamptz)`,
      [randomUUID(), userId, LESSON, JSON.stringify({ id: randomUUID(), lessonId: LESSON, ...state }), created.toISOString(), new Date(created.getTime() + 25 * 60_000).toISOString()],
    );
  };
  await user("qa-an", "小安", false);
  await user("qa-ming", "阿明", false);
  await user("qa-new", "新同學", false);
  await session("qa-an", days.first, "20:00", round({ code: "2330", lots: 5, buy: 1465, sell: 1415, how: "stopLoss", reflection: "買太多張，停損很痛。" }));
  await session("qa-an", days.practice, "21:00", round({ code: "2317", lots: 1, buy: 226, sell: 227, how: "takeProfit" }));
  await session("qa-an", days.second, "20:00", round({ code: "2317", lots: 1, buy: 226, sell: 227, how: "takeProfit", reflection: "改成 1 張，照計畫出場。" }));
  await session("qa-ming", days.first, "20:05", round({ code: "2317", lots: 1, buy: 226, sell: 227, how: "takeProfit" }));
  await session("qa-ming", days.practice, "20:30", round({ code: "2317", lots: 3, buy: 226, sell: 0, how: "own", exit: null, held: true }));
  await session("qa-new", days.second, "20:10", round({ code: "2308", lots: 3, buy: 1010, sell: 1015, how: "takeProfit" }));
  for (const [index, date] of [days.first, days.second].entries())
    for (let guest = 1; guest <= 10; guest++) {
      const id = `qa-guest-${index}-${guest}`;
      await user(id, "", true);
      const big = index === 1 && guest === 3;
      await session(
        id,
        date,
        `20:${String(10 + guest).padStart(2, "0")}`,
        big
          ? round({ code: "2330", lots: 6, buy: 1465, sell: 0, how: "own", held: true })
          : round({ code: "2317", lots: 1, buy: 226, sell: guest % 3 ? 227 : 221, how: guest % 3 ? "takeProfit" : "stopLoss" }),
      );
    }
  return days;
}
