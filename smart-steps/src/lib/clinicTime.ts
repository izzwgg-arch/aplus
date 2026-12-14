/**
 * The clinic's own clock.
 *
 * The production server runs on Europe/Berlin time, six hours ahead of the
 * clinic in New York. Any date the SERVER formats with a bare
 * `toLocaleDateString()` therefore rolls over to the next day for every
 * session that starts at 6 PM or later in New York — which is how generated
 * note titles came to read one day after their session. Server-side code that
 * turns an instant into a calendar day must go through this module.
 */
export const CLINIC_TIME_ZONE = "America/New_York";

/** An instant formatted as a date on the clinic's calendar. */
export function formatClinicDate(
  d: Date,
  opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" },
): string {
  return d.toLocaleDateString("en-US", { ...opts, timeZone: CLINIC_TIME_ZONE });
}

/** "YYYY-MM-DD" of the clinic day an instant falls on. */
export function clinicDayKey(d: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return d.toLocaleDateString("en-CA", { timeZone: CLINIC_TIME_ZONE });
}

/**
 * The clinic day an instant falls on, stored as noon UTC of that day — the
 * date-only form a note's `serviceDate` should carry. Noon UTC is the same
 * calendar day in every US timezone and in UTC, so neither a browser's local
 * getters nor a `YYYY-MM-DD` slice of the ISO string can shift it.
 */
export function clinicServiceDate(d: Date): Date {
  return new Date(`${clinicDayKey(d)}T12:00:00Z`);
}

/**
 * The instant the clinic day "YYYY-MM-DD" begins (midnight in New York),
 * DST-correct. Use it to turn a date picked in the browser into a query
 * bound: `new Date("2026-12-14")` is midnight UTC, which is 7 PM the evening
 * BEFORE in New York, so a range ending there drops that day's sessions.
 */
export function clinicDayStart(dayKey: string): Date {
  const guess = new Date(`${dayKey}T00:00:00Z`);
  if (Number.isNaN(guess.getTime())) return guess;
  // Twice, so a guess that lands across a DST change settles on the right offset.
  let at = guess;
  for (let i = 0; i < 2; i++) at = new Date(guess.getTime() - clinicOffsetMs(at));
  return at;
}

/** The clinic day after "YYYY-MM-DD", as "YYYY-MM-DD". */
export function nextDayKey(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** How far New York wall-clock time is ahead of UTC at an instant (negative). */
function clinicOffsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CLINIC_TIME_ZONE, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}
