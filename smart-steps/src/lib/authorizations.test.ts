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
