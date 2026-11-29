import { test } from "node:test";
import assert from "node:assert/strict";
import { canBlock, dayStatus, eventTone, freeSlots, monthWeeks, reasonLabel } from "../src/lib/studio/calendar";

test("day status: capacity 1 — any order books the day", () => {
  assert.equal(dayStatus(0, 1, false), "free");
  assert.equal(dayStatus(1, 1, false), "booked");
  assert.equal(dayStatus(2, 1, false), "booked"); // over capacity is allowed, still booked
});
test("day status: capacity 3 — has / limited (1 joy) / booked", () => {
  assert.equal(dayStatus(0, 3, false), "free");
  assert.equal(dayStatus(1, 3, false), "has");
  assert.equal(dayStatus(2, 3, false), "limited");
  assert.equal(dayStatus(3, 3, false), "booked");
  assert.equal(dayStatus(5, 3, false), "booked");
});
test("day status: blocked wins over everything", () => {
  assert.equal(dayStatus(0, 3, true), "blocked");
  assert.equal(dayStatus(3, 3, true), "blocked");
  assert.equal(freeSlots(1, 3), 2);
  assert.equal(freeSlots(5, 3), 0);
});
test("month weeks are Monday-first and padded", () => {
  const may = monthWeeks("2026-05"); // 1 May 2026 = Friday
  assert.deepEqual(may[0], [null, null, null, null, "2026-05-01", "2026-05-02", "2026-05-03"]);
  assert.equal(may.length, 5);
  assert.equal(may[4][6], "2026-05-31");
  assert.equal(monthWeeks("2027-02").length, 4); // Feb 2027 starts Monday, 28 days
  assert.equal(monthWeeks("2026-02").length, 5);
  assert.equal(monthWeeks("2026-03").length, 6); // starts Sunday
});
test("block window, reasons, event tones", () => {
  assert.ok(canBlock("2026-11-14", "2026-11-14"));
  assert.ok(!canBlock("2026-11-13", "2026-11-14"));
  assert.ok(!canBlock("2028-11-14", "2026-11-14"));
  assert.equal(reasonLabel("tamir"), "Taʼmir");
  assert.equal(reasonLabel("x"), null);
  assert.equal(eventTone("toy"), "wedding");
  assert.equal(eventTone("qiz-uzatar"), "engagement");
  assert.equal(eventTone("beshik-toy"), "birthday");
  assert.equal(eventTone("korporativ"), "other");
});

import { canTransition, isOverdue, parseMoney, weekGroup } from "../src/lib/studio/orders";

test("order status transitions", () => {
  assert.ok(canTransition("active", "done"));
  assert.ok(canTransition("active", "cancelled"));
  assert.ok(canTransition("cancelled", "active"));
  assert.ok(canTransition("done", "active"));
  assert.ok(!canTransition("done", "cancelled"));
  assert.ok(!canTransition("cancelled", "done"));
});
test("money input parsing", () => {
  assert.equal(parseMoney("9 000 000"), 9_000_000);
  assert.equal(parseMoney("9000000 soʻm"), 9_000_000);
  assert.equal(parseMoney("9.000.000"), 9_000_000);
  assert.equal(parseMoney("9,5 mln"), 9_500_000);
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney("abc"), null);
});
test("overdue and week groups", () => {
  assert.ok(isOverdue("2026-11-10", 1, "2026-11-14"));
  assert.ok(!isOverdue("2026-11-10", 0, "2026-11-14"));
  assert.ok(!isOverdue("2026-11-20", 5, "2026-11-14"));
  const m = () => "dekabr";
  assert.equal(weekGroup("2026-11-15", "2026-11-14", m), "Shu hafta"); // Sun of the same week
  assert.equal(weekGroup("2026-11-16", "2026-11-14", m), "Keyingi hafta");
  assert.equal(weekGroup("2026-12-10", "2026-11-14", m), "dekabr");
});

import { compactSum, greeting, niceMax, periodWindow } from "../src/lib/studio/dashboard";

test("dashboard: same-period comparison window", () => {
  assert.deepEqual(periodWindow("2026-11-14"), { from: "2026-10-01", to: "2026-10-14" });
  assert.deepEqual(periodWindow("2026-03-31"), { from: "2026-02-01", to: "2026-02-28" }); // Feb is shorter
  assert.deepEqual(periodWindow("2026-01-05"), { from: "2025-12-01", to: "2025-12-05" });
});
test("dashboard: compact sums, greeting, nice axis", () => {
  assert.equal(compactSum(48_600_000), "48,6 mln");
  assert.equal(compactSum(9_000_000), "9 mln");
  assert.equal(compactSum(950_000), "950 ming");
  assert.equal(compactSum(1_250_000_000), "1,3 mlrd");
  assert.equal(greeting(8), "Xayrli tong");
  assert.equal(greeting(14), "Xayrli kun");
  assert.equal(greeting(22), "Xayrli kech");
  assert.equal(niceMax(48_600_000), 60_000_000);
  assert.equal(niceMax(0), 3);
});

/* ── subscription (manual billing) ── */
import { addMonthsISO, deriveSubscription, nextPeriod } from "../src/lib/studio/subscription";

test("subscription: trial, paid, expired, comp — coverage is the later of trial and paid", () => {
  const t = "2026-11-29";
  assert.deepEqual(deriveSubscription("2026-12-10", null, t), { state: "trial", trialEndsAt: "2026-12-10", paidUntil: null, endsOn: "2026-12-10", daysLeft: 11, everPaid: false });
  assert.equal(deriveSubscription("2026-11-29", null, t).state, "trial"); // last free day still covered
  assert.equal(deriveSubscription("2026-11-28", null, t).state, "expired");
  assert.equal(deriveSubscription("2026-11-28", null, t).daysLeft, -1);
  const paid = deriveSubscription("2026-11-01", "2027-01-15", t);
  assert.equal(paid.state, "paid");
  assert.equal(paid.endsOn, "2027-01-15");
  assert.equal(deriveSubscription("2026-12-10", "2026-11-20", t).state, "trial"); // old payment, extended trial
  const lapsed = deriveSubscription("2026-10-01", "2026-11-20", t);
  assert.equal(lapsed.state, "expired");
  assert.equal(lapsed.everPaid, true);
  assert.equal(deriveSubscription(null, null, t).state, "comp");
});

test("subscription: months clamp to month end; a new period starts after current coverage", () => {
  assert.equal(addMonthsISO("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsISO("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsISO("2026-11-15", 12), "2027-11-15");
  const t = "2026-11-29";
  // still in trial until 10-dek → paid month starts 11-dek, ends 10-yan
  assert.deepEqual(nextPeriod({ endsOn: "2026-12-10" }, { months: 1 }, t), { from: "2026-12-11", to: "2027-01-10" });
  // lapsed → starts today
  assert.deepEqual(nextPeriod({ endsOn: "2026-11-01" }, { months: 1 }, t), { from: "2026-11-29", to: "2026-12-28" });
  assert.deepEqual(nextPeriod({ endsOn: null }, { days: 7 }, t), { from: "2026-11-29", to: "2026-12-05" });
  assert.deepEqual(nextPeriod({ endsOn: "2026-11-29" }, { months: 12 }, t), { from: "2026-11-30", to: "2027-11-29" });
});
