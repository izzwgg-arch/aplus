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
