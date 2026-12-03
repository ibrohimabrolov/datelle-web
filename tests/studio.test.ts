import { test } from "node:test";
import assert from "node:assert/strict";
import { itemSubtitle, itemsTotal, OFFER_COPY, OFFER_TOKEN_RE, offerDay, offerMessage, offerPath } from "../src/lib/studio/offer";
import { holdState, leadStage, sourceLabel } from "../src/lib/studio/leads";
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

/* ── client offer (taklif) ── */

test("offer: totals, paths, day labels in both languages", () => {
  assert.equal(itemsTotal([{ qty: 25, unitPrice: 180_000 }, { qty: 1, unitPrice: 4_500_000 }]), 9_000_000);
  assert.equal(itemsTotal([]), 0);
  assert.equal(offerPath("uz", "x".repeat(22)), `/taklif/${"x".repeat(22)}`);
  assert.equal(offerPath("ru", "x".repeat(22)), `/kp/${"x".repeat(22)}`);
  assert.ok(OFFER_TOKEN_RE.test("_EDsbsBdI0yX9mKLtnLyTQ"));
  assert.ok(!OFFER_TOKEN_RE.test("../../etc/passwd/xxxxx"));
  assert.equal(offerDay("2027-05-23", "uz"), "23-may, yakshanba");
  assert.equal(offerDay("2027-05-23", "ru"), "23 мая, воскресенье");
});

test("offer: line subtitle prefers the studio's detail, shows the count only when it matters", () => {
  const base = { title: "Stol", detail: null, qty: 1, unitPrice: 4_500_000 };
  assert.equal(itemSubtitle(base, "uz"), "1 dona");
  assert.equal(itemSubtitle(base, "ru"), "1 шт.");
  assert.equal(itemSubtitle({ ...base, qty: 25, unitPrice: 180_000 }, "uz"), "25 × 180 000");
  assert.equal(itemSubtitle({ ...base, detail: "Oq va shaftoli" }, "uz"), "Oq va shaftoli");
  assert.equal(itemSubtitle({ ...base, detail: "25 ta stol", qty: 25, unitPrice: 180_000 }, "uz"), "25 ta stol · 25 × 180 000");
});

test("offer: copy reads like the studio wrote it", () => {
  assert.equal(OFFER_COPY.uz.title("toy"), "Toʻyingiz uchun taklif");
  assert.equal(OFFER_COPY.uz.title("nomalum"), "Tadbiringiz uchun taklif");
  assert.match(OFFER_COPY.uz.lead("Dilnoza Rahimova"), /^Dilnoza, /);
  assert.match(OFFER_COPY.ru.deposit(5_000_000), /аванс 5 000 000 сум/);
  const uz = offerMessage({ client: "Dilnoza Rahimova", date: "2027-05-23", eventType: "toy", studio: "Gulzor Decor", url: "https://floreal.uz/taklif/abc" }, "uz");
  assert.match(uz, /^Assalomu alaykum, Dilnoza!\n23-may kungi/);
  assert.match(uz, /https:\/\/floreal\.uz\/taklif\/abc/);
  assert.match(uz, /Hurmat bilan, Gulzor Decor$/);
  const ru = offerMessage({ client: "Камола", date: "2027-01-05", eventType: "toy", studio: "Gulzor", url: "u" }, "ru");
  assert.match(ru, /^Здравствуйте, Камола!\nНаше предложение на 5 января/);
});

/* ── Soʻrovlar ── */
test("lead stage is derived: new → offer → seen → accepted; stale ones turn amber", () => {
  const now = Date.parse("2026-12-10T12:00:00+05:00");
  const base = { createdAt: "2026-12-10T09:00:00+05:00", offerAt: null, viewedAt: null, acceptedAt: null, holdUntil: null };
  assert.deepEqual(leadStage(base, now), { label: "Yangi", tone: "brand" });
  assert.equal(leadStage({ ...base, createdAt: "2026-12-07T09:00:00+05:00" }, now).tone, "warning");
  assert.deepEqual(leadStage({ ...base, offerAt: "2026-12-08T20:00:00+05:00" }, now), { label: "Taklif · 2 kun", tone: "brand" });
  assert.equal(leadStage({ ...base, offerAt: "2026-12-06T20:00:00+05:00" }, now).tone, "warning");
  assert.deepEqual(leadStage({ ...base, offerAt: "2026-12-08T20:00:00+05:00", viewedAt: "2026-12-10T08:00:00+05:00" }, now), { label: "Koʻrdi · bugun", tone: "brand" });
  assert.equal(leadStage({ ...base, offerAt: "x", viewedAt: "2026-12-09T23:00:00+05:00" }, now).label, "Koʻrdi · kecha");
  assert.deepEqual(leadStage({ ...base, acceptedAt: "2026-12-10T10:00:00+05:00" }, now), { label: "Avans kutilmoqda", tone: "brand" });
});

test("hold: days left, last-day warning, expired", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(holdState(null, now), null);
  assert.deepEqual(holdState("2026-12-13T12:00:00Z", now), { label: "Ushlangan · 3 kun", tone: "brand", active: true });
  assert.equal(holdState("2026-12-12T18:00:00Z", now)!.label, "Ushlangan · 2 kun"); // 54 h
  assert.equal(holdState("2026-12-11T12:30:00Z", now)!.label, "Ushlangan · 1 kun"); // 24½ h
  assert.deepEqual(holdState("2026-12-11T06:00:00Z", now), { label: "Ushlangan · 18 soat", tone: "warning", active: true });
  assert.deepEqual(holdState("2026-12-10T11:59:00Z", now), { label: "Ushlash tugadi", tone: "neutral", active: false });
  assert.equal(sourceLabel("tavsiya"), "Tavsiya");
  assert.equal(sourceLabel("x"), null);
  // a lead never moves through the status machine — only convert / lost
  assert.equal(canTransition("inquiry", "active"), false);
  assert.equal(canTransition("active", "inquiry" as never), false);
});
