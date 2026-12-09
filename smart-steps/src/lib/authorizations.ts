/**
 * Insurance authorizations — hours/units math and status, shared by the API
 * routes and the client Authorizations tab.
 *
 * Every amount is stored in HOURS. A unit is `minutesPerUnit` minutes (15 by
 * default, the usual ABA CPT unit); units are only a way of typing and
 * reading the same number.
 *
 * Dates are date-only. They travel as "YYYY-MM-DD" and are stored as noon UTC
 * (the same convention as a note's serviceDate, see clinicTime.ts), so a
 * `.slice(0, 10)` of the stored ISO string is always the intended day.
 */

export type AmountUnit = "HOURS" | "UNITS";

export const DEFAULT_MINUTES_PER_UNIT = 15;
/** "Running low" when less than this share of the authorized hours is left. */
export const LOW_BALANCE_FRACTION = 0.2;
/** "Ends in N days" when the end date is this close. */
export const ENDING_SOON_DAYS = 14;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** "YYYY-MM-DD" → the noon-UTC instant stored in the database. */
export function dateOnlyToStored(value: string): Date {
  return new Date(`${value}T12:00:00Z`);
}

/** Stored instant (or ISO string) → "YYYY-MM-DD". */
export function storedToDateOnly(value: Date | string): string {
  return (typeof value === "string" ? value : value.toISOString()).slice(0, 10);
}

export function normalizeUnit(value: unknown): AmountUnit {
  return value === "UNITS" ? "UNITS" : "HOURS";
}

export function normalizeMinutesPerUnit(value: unknown): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 240 ? n : DEFAULT_MINUTES_PER_UNIT;
}

export function toHours(amount: number, unit: AmountUnit, minutesPerUnit: number): number {
  return unit === "UNITS" ? (amount * minutesPerUnit) / 60 : amount;
}

export function hoursToUnits(hours: number, minutesPerUnit: number): number {
  return (hours * 60) / minutesPerUnit;
}

/** Two decimals, trailing zeros trimmed: 2.5, 10, 0.25. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatHours(hours: number): string {
  const h = round2(hours);
  return `${h} ${Math.abs(h) === 1 ? "hr" : "hrs"}`;
}

export function formatUnits(units: number): string {
  const u = round2(units);
  return `${u} ${Math.abs(u) === 1 ? "unit" : "units"}`;
}

/** Whole days from `from` to `to` (both "YYYY-MM-DD"). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dateOnlyToStored(to).getTime() - dateOnlyToStored(from).getTime()) / 86_400_000);
}

export type AuthStatusTone = "green" | "amber" | "red" | "blue" | "gray";
export type AuthStatus = { key: string; label: string; tone: AuthStatusTone };

export type AuthorizationNumbers = {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  authorizedHours: number;
  usedHours: number;
  isActive: boolean;
};

/**
 * One status per authorization, most urgent first: inactive, expired, over,
 * used up, not started, running low, ending soon, active.
 */
export function authorizationStatus(a: AuthorizationNumbers, today: string): AuthStatus {
  const remaining = round2(a.authorizedHours - a.usedHours);

  if (!a.isActive) return { key: "inactive", label: "Inactive", tone: "gray" };
  if (a.endDate < today) {
    return remaining < 0
      ? { key: "expired_over", label: `Expired · over by ${formatHours(-remaining)}`, tone: "red" }
      : { key: "expired", label: "Expired", tone: "gray" };
  }
  if (remaining < 0) return { key: "over", label: `Over by ${formatHours(-remaining)}`, tone: "red" };
  if (remaining === 0) return { key: "used_up", label: "Used up", tone: "red" };
  if (a.startDate > today) return { key: "not_started", label: "Not started", tone: "blue" };
  if (a.authorizedHours > 0 && remaining / a.authorizedHours < LOW_BALANCE_FRACTION) {
    return { key: "low", label: "Running low", tone: "amber" };
  }
  const daysLeft = daysBetween(today, a.endDate);
  if (daysLeft <= ENDING_SOON_DAYS) {
    return {
      key: "ending",
      label: daysLeft === 0 ? "Ends today" : `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      tone: "amber",
    };
  }
  return { key: "active", label: "Active", tone: "green" };
}

/* ── Billing ── */

/** "$1,234.50" */
export function formatMoney(dollars: number): string {
  return dollars.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Non-negative dollar amount (two decimals) or null when blank/invalid. */
export function parseMoney(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "number" ? null : String(value).replace(/[$,\s]/g, "");
  if (text === "") return null;
  const raw = typeof value === "number" ? value : Number(text);
  return Number.isFinite(raw) && raw >= 0 && raw < 10_000_000 ? round2(raw) : null;
}

export type UsageForTotals = { hours: number; billed: boolean; billedAmount: number | null };

/**
 * Totals across an authorization's usage lines. "Used" is every line;
 * "billed" is the lines marked billed; "not billed" is used minus billed.
 */
export function usageTotals(usage: UsageForTotals[]) {
  let usedHours = 0;
  let billedHours = 0;
  let billedAmount = 0;
  let unbilledCount = 0;
  for (const u of usage) {
    usedHours += u.hours;
    if (u.billed) {
      billedHours += u.hours;
      billedAmount += u.billedAmount ?? 0;
    } else {
      unbilledCount += 1;
    }
  }
  return {
    usedHours: round2(usedHours),
    billedHours: round2(billedHours),
    unbilledHours: round2(usedHours - billedHours),
    billedAmount: round2(billedAmount),
    unbilledCount,
  };
}

/** Suggested billed amount for a line: units × rate. Null without a rate. */
export function suggestedBilledAmount(hours: number, minutesPerUnit: number, ratePerUnit: number | null): number | null {
  if (ratePerUnit === null || !(ratePerUnit > 0)) return null;
  return round2(hoursToUnits(hours, minutesPerUnit) * ratePerUnit);
}

/* ── Several codes on one authorization ── */

/** Most urgent first; the authorization's own status is its most urgent code's. */
const STATUS_RANK = ["expired_over", "over", "used_up", "low", "ending", "active", "not_started", "expired", "inactive"];

export function mostUrgentStatus(statuses: AuthStatus[]): AuthStatus {
  if (statuses.length === 0) return { key: "active", label: "Active", tone: "green" };
  const rank = (s: AuthStatus) => {
    const i = STATUS_RANK.indexOf(s.key);
    return i === -1 ? STATUS_RANK.length : i;
  };
  return [...statuses].sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * Typing hours fills units and the other way round. Returns the other field's
 * text, or "" while the typed value is blank or not a positive number.
 */
export function counterpartAmount(typed: string, typedAs: AmountUnit, minutesPerUnit: number): string {
  const n = Number(typed);
  if (typed.trim() === "" || !Number.isFinite(n) || n <= 0) return "";
  const mpu = minutesPerUnit > 0 ? minutesPerUnit : DEFAULT_MINUTES_PER_UNIT;
  return String(round2(typedAs === "HOURS" ? hoursToUnits(n, mpu) : (n * mpu) / 60));
}

/* ── Week / month breakdown ── */

/** "YYYY-MM-DD" shifted by n days. */
export function addDays(day: string, n: number): string {
  return new Date(dateOnlyToStored(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
function weekday(day: string): number {
  return dateOnlyToStored(day).getUTCDay();
}

export type BreakdownSlice = {
  key: string;
  /** First and last day of the slice INSIDE the period. */
  from: string;
  to: string;
  /** Days of the slice inside the period (a week at either end can be short). */
  days: number;
  /** What the weekly limit allows in this slice (prorated by days); null without a weekly limit. */
  allowedHours: number | null;
  usedHours: number;
  /** Used from the start of the period through the end of this slice. */
  cumulativeHours: number;
  /** Over the weekly limit in this slice, or the running total is past the period's total. */
  over: boolean;
};

/**
 * Splits an authorization code's period into weeks (Sunday–Saturday, the
 * first and last clipped to the period) or calendar months, with what was
 * allowed and what was used in each. `daily` is hours used per day
 * ("YYYY-MM-DD" → hours); days outside the period are ignored.
 */
export function periodBreakdown(opts: {
  startDate: string;
  endDate: string;
  authorizedHours: number;
  weeklyHours: number | null;
  daily: Record<string, number>;
  by: "week" | "month";
}): BreakdownSlice[] {
  const { startDate, endDate, authorizedHours, by } = opts;
  if (endDate < startDate) return [];
  const weekly = opts.weeklyHours && opts.weeklyHours > 0 ? opts.weeklyHours : null;
  const slices: BreakdownSlice[] = [];
  let cumulative = 0;
  let from = startDate;
  while (from <= endDate) {
    let to: string;
    if (by === "week") to = addDays(from, 6 - weekday(from));
    else {
      const d = dateOnlyToStored(from);
      to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
    }
    if (to > endDate) to = endDate;
    const days = daysBetween(from, to) + 1;
    let used = 0;
    for (let day = from; day <= to; day = addDays(day, 1)) used += opts.daily[day] ?? 0;
    cumulative += used;
    const allowed = weekly === null ? null : round2((weekly * days) / 7);
    const usedHours = round2(used);
    const cumulativeHours = round2(cumulative);
    slices.push({
      key: by === "week" ? from : from.slice(0, 7),
      from,
      to,
      days,
      allowedHours: allowed,
      usedHours,
      cumulativeHours,
      over: (allowed !== null && usedHours > allowed) || cumulativeHours > round2(authorizedHours),
    });
    from = addDays(to, 1);
  }
  return slices;
}
