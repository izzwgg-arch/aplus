import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authorizationStatus,
  dateOnlyToStored,
  hoursToUnits,
  isDateOnly,
  normalizeMinutesPerUnit,
  storedToDateOnly,
  toHours,
  usageTotals,
  parseMoney,
  suggestedBilledAmount,
  formatMoney,
  mostUrgentStatus,
  counterpartAmount,
  periodBreakdown,
} from "./authorizations";

const base = { startDate: "2026-01-01", endDate: "2026-06-30", authorizedHours: 100, usedHours: 10, isActive: true };
const status = (over: Partial<typeof base>, today = "2026-03-01") => authorizationStatus({ ...base, ...over }, today).label;

test("units convert to hours with minutes per unit", () => {
  assert.equal(toHours(40, "UNITS", 15), 10);
  assert.equal(toHours(40, "UNITS", 30), 20);
  assert.equal(toHours(7.5, "HOURS", 15), 7.5);
  assert.equal(hoursToUnits(10, 15), 40);
});

test("minutes per unit falls back to 15 on junk", () => {
  assert.equal(normalizeMinutesPerUnit("abc"), 15);
  assert.equal(normalizeMinutesPerUnit(0), 15);
  assert.equal(normalizeMinutesPerUnit("30"), 30);
});

test("date-only values round-trip through noon UTC", () => {
  assert.equal(storedToDateOnly(dateOnlyToStored("2026-11-30")), "2026-11-30");
  assert.ok(isDateOnly("2026-02-28"));
  assert.ok(!isDateOnly("2026-02-30"));
  assert.ok(!isDateOnly("11/30/2026"));
});

test("statuses", () => {
  assert.equal(status({}), "Active");
  assert.equal(status({ isActive: false }), "Inactive");
  assert.equal(status({ usedHours: 85 }), "Running low");
  assert.equal(status({ usedHours: 100 }), "Used up");
  assert.equal(status({ usedHours: 112.5 }), "Over by 12.5 hrs");
  assert.equal(status({}, "2025-12-31"), "Not started");
  assert.equal(status({}, "2026-07-01"), "Expired");
  assert.equal(status({ usedHours: 101 }, "2026-07-01"), "Expired · over by 1 hr");
  assert.equal(status({}, "2026-06-20"), "Ends in 10 days");
  assert.equal(status({}, "2026-06-29"), "Ends in 1 day");
  assert.equal(status({}, "2026-06-30"), "Ends today");
});

test("usage totals split used into billed and not billed", () => {
  const t = usageTotals([
    { hours: 2, billed: true, billedAmount: 120 },
    { hours: 1.5, billed: false, billedAmount: null },
    { hours: 0.25, billed: true, billedAmount: null },
  ]);
  assert.equal(t.usedHours, 3.75);
  assert.equal(t.billedHours, 2.25);
  assert.equal(t.unbilledHours, 1.5);
  assert.equal(t.billedAmount, 120);
  assert.equal(t.unbilledCount, 1);
  assert.deepEqual(usageTotals([]), { usedHours: 0, billedHours: 0, unbilledHours: 0, billedAmount: 0, unbilledCount: 0 });
});

test("money parsing and suggested billed amount", () => {
  assert.equal(parseMoney("$1,234.567"), 1234.57);
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney("abc"), null);
  assert.equal(parseMoney(-5), null);
  assert.equal(parseMoney(0), 0);
  // 2 hours at 15-minute units = 8 units × $15
  assert.equal(suggestedBilledAmount(2, 15, 15), 120);
  assert.equal(suggestedBilledAmount(2, 15, null), null);
  assert.equal(formatMoney(1234.5), "$1,234.50");
});

test("several codes: the most urgent status wins", () => {
  const s = (key: string) => ({ key, label: key, tone: "green" as const });
  assert.equal(mostUrgentStatus([s("active"), s("low"), s("not_started")]).key, "low");
  assert.equal(mostUrgentStatus([s("active"), s("over")]).key, "over");
  assert.equal(mostUrgentStatus([s("expired"), s("inactive")]).key, "expired");
});

test("hours and units fill each other in", () => {
  assert.equal(counterpartAmount("10", "HOURS", 15), "40");
  assert.equal(counterpartAmount("40", "UNITS", 15), "10");
  assert.equal(counterpartAmount("5", "UNITS", 30), "2.5");
  assert.equal(counterpartAmount("", "HOURS", 15), "");
  assert.equal(counterpartAmount("abc", "UNITS", 15), "");
});

test("breakdown by week: Sunday–Saturday, ends clipped, weekly limit prorated", () => {
  const weeks = periodBreakdown({
    startDate: "2026-07-22", // a Wednesday
    endDate: "2026-08-08", // a Saturday
    authorizedHours: 80,
    weeklyHours: 28,
    daily: { "2026-07-22": 5, "2026-07-24": 6, "2026-07-27": 30, "2026-08-08": 2, "2026-09-01": 99 },
    by: "week",
  });
  assert.deepEqual(
    weeks.map((w) => [w.from, w.to, w.days, w.allowedHours, w.usedHours, w.over]),
    [
      ["2026-07-22", "2026-07-25", 4, 16, 11, false],
      ["2026-07-26", "2026-08-01", 7, 28, 30, true],
      ["2026-08-02", "2026-08-08", 7, 28, 2, false],
    ],
  );
  assert.equal(weeks[2].cumulativeHours, 43, "a day outside the period is ignored");
});

test("breakdown by month: no weekly limit flags only when the running total passes the period's", () => {
  const months = periodBreakdown({
    startDate: "2026-01-19",
    endDate: "2026-03-18",
    authorizedHours: 8,
    weeklyHours: null,
    daily: { "2026-01-20": 6, "2026-02-03": 1, "2026-03-02": 2 },
    by: "month",
  });
  assert.deepEqual(
    months.map((m) => [m.key, m.from, m.to, m.allowedHours, m.usedHours, m.cumulativeHours, m.over]),
    [
      ["2026-01", "2026-01-19", "2026-01-31", null, 6, 6, false],
      ["2026-02", "2026-02-01", "2026-02-28", null, 1, 7, false],
      ["2026-03", "2026-03-01", "2026-03-18", null, 2, 9, true],
    ],
  );
});
