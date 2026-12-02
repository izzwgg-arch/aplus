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
