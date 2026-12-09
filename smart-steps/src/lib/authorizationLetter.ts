/**
 * Reads an insurance authorization letter's TEXT (see letterText.ts for how
 * the text is obtained) into the fields of a Tracker authorization: period,
 * auth/cert number, and one line per approved CPT code with its units, total
 * hours and weekly limit. Pure — no I/O — so it is unit-tested directly.
 *
 * Written against the letters this clinic actually receives:
 *  - MVP's approval e-mail and adverse-determination letter:
 *      "Direct 1:1 Treatment for 32 hours per week (97153 - 3328 units)."
 *      "ABA Assessment for 8 hours (32 units 97151)"
 *  - MVP's provider-portal printout, a table of rows
 *      "05/29/2026 11/25/2026 97153" … "2080 0 Approved …"
 *      (authorized units, units consumed, status);
 *  - Fidelis letters, which give hours, not units:
 *      "97153 treatment by a Technician (21 hours per week)";
 * with a looser fallback for other payers ("97153 ... 3328 units").
 *
 * A denial letter lists the REQUESTED services first and the APPROVED ones
 * after "the plan approval is only for:" — only lines after an approval
 * marker are taken when the letter has one; codes requested but not approved
 * are reported separately. Every result is a suggestion: the person reviews
 * the filled form before anything is saved.
 */
import { DEFAULT_MINUTES_PER_UNIT, round2 } from "@/lib/authorizations";

export type LetterCode = {
  cptCode: string;
  serviceType: string | null;
  /** Total units for the period, as printed. Null when the letter gives none. */
  units: number | null;
  /** Hours as printed ("for 32 hours"); per week when `perWeek`. */
  statedHours: number | null;
  perWeek: boolean;
  /** Weekly limit in hours, when the letter gives one. */
  weeklyHours: number | null;
  /** Total hours for the period (from units when printed). */
  totalHours: number | null;
  minutesPerUnit: number;
  /** A number on this line that does not add up — check it against the letter. */
  warning: string | null;
};

export type ParsedLetter = {
  payer: string | null;
  coverage: string | null;
  memberName: string | null;
  memberDob: string | null; // YYYY-MM-DD
  authNumber: string | null;
  startDate: string | null; // YYYY-MM-DD
  endDate: string | null; // YYYY-MM-DD
  /** True when the approved list was told apart from the requested one. */
  approvedSection: boolean;
  codes: LetterCode[];
  /** Codes the letter lists as requested but not among the approved ones. */
  notApproved: { cptCode: string; serviceType: string | null }[];
  warnings: string[];
};

/* ── Text clean-up ── */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "February 01, 2024" / "Feb 14 2014" → "2/01/2024", so one date pattern reads every letter. */
const MONTH_DATE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi;

function normalize(text: string): string[] {
  return text
    .replace(MONTH_DATE, (_, mon: string, d: string, y: string) => `${MONTHS.indexOf(mon.slice(0, 3).toLowerCase()) + 1}/${d}/${y}`)
    .replace(/[‐-―−]/g, "-")
    .replace(/[   ]/g, " ")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const num = (s: string) => Number(s.replace(/,/g, ""));

function toDateOnly(m: string, d: string, y: string): string | null {
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const month = Number(m);
  const day = Number(d);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const check = new Date(`${iso}T12:00:00Z`);
  return check.toISOString().slice(0, 10) === iso ? iso : null;
}

const DAY = 86_400_000;
const spanDays = (from: string, to: string) =>
  Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / DAY);

/* ── Patterns ── */

/**
 * "Supervision of Technician for 6.4 hours per week (97155 - 665 units)" or,
 * in other MVP letters, units BEFORE the code: "... for 8 hours (32 units 97151)".
 */
const CPT = String.raw`[0-9]{5}|[0-9]{4}[A-Z]|[A-Z][0-9]{4}`;
const CODE_LINE = new RegExp(
  String.raw`^(.*?)\bfor\s+(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\.?\s*(per\s+week|a\s+week|\/\s*(?:wk|week)|weekly)?[^()]*?\(\s*` +
    String.raw`(?:(?<code1>${CPT})\s*[-:]?\s*(?<units1>\d[\d,]*)\s*units?|(?<units2>\d[\d,]*)\s*units?\s*(?:of|for|[-:,])?\s*(?<code2>${CPT}))\s*\)`,
  "i",
);
/** Fallback: a CPT/HCPCS code with a unit count shortly after it… */
const LOOSE_CODE = /\b(97\d{3}|0\d{3}T|H\d{4})\b(\D{0,60}?)(\d[\d,]*)\s*units?\b/i;
/** …or a unit count with the code right after it ("32 units 97151"). */
const LOOSE_UNITS_FIRST = /(\d[\d,]*)\s*units?\s*(?:of|for|[-:,(])?\s*\b(97\d{3}|0\d{3}T|H\d{4})\b/i;
/** Fidelis: "97153 treatment by a Technician (21 hours per week)", "97151 … (0 assessment, 2 treatment hours)". */
const CODE_HOURS = new RegExp(
  String.raw`^\s*(${CPT})\s+([^()]+?)\s*\(([^()]*?)\bhours?\s*(per\s+week|a\s+week|\/\s*(?:wk|week)|weekly)?\s*\)`,
  "i",
);
/** Portal table: a row opens with "05/29/2026 11/25/2026 97153 [description]"… */
const TABLE_ROW = new RegExp(String.raw`^\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}\/\d{1,2}\/\d{2,4}\s+(${CPT})\b`, "i");
/** …and a few lines on gives "<authorized units> <consumed> <status> [reason]". */
const TABLE_STATUS = /^(\d[\d,]*)\s+(\d[\d,]*)\s+([A-Za-z][A-Za-z -]*)/;

/** The ABA codes, for catching a misprint ("91755" on a supervision line). */
const ABA_CODES = new Set(["97151", "97152", "97153", "97154", "97155", "97156", "97157", "97158", "0362T", "0373T"]);
const SERVICE_CODES: [RegExp, string][] = [
  [/supervis|protocol modification/i, "97155"],
  [/family|parent|caregiver/i, "97156"],
  [/group/i, "97154"],
  [/direct|1:1|one[- ]to[- ]one|by protocol|technician|rbt/i, "97153"],
  [/assess|identification/i, "97151"],
];

/** Where the approved list starts. NOT "requested approval for:". */
const APPROVED_MARKER =
  /(approval is only for|approved as requested|will however authorize|approved the services? listed below|approved the following|(?:service|services|request)\s+(?:is|are|has been|have been|was|were)\s+(?:partially\s+)?approved|has been (?:partially\s+)?approved|have been (?:partially\s+)?approved|approved services|authorized services|(?:approved|authorized) as follows|(?:were|are|have been) (?:approved|authorized)(?: as follows)?\s*:)/i;

const DATE = String.raw`(\d{1,2})\/(\d{1,2})\/(\d{2,4})`;
const DATE_RANGE = new RegExp(`${DATE}\\s*(?:-|to|through|thru|until)\\s*${DATE}`, "i");
const START_DATE = new RegExp(`(?:start|from|begin(?:ning)?|effective)\\s*date\\s*:?\\s*${DATE}`, "i");
const END_DATE = new RegExp(`(?:end|to|through|thru|expir(?:ation|es)?)\\s*date\\s*:?\\s*${DATE}`, "i");

const AUTH_NUMBER =
  /\b(?:cert(?:ification)?|reference|ref|auth(?:orization)?(?:\s+reference)?|approval|case|tracking)\s*(?:#|no\.?|number|id)\s*:?\s*([A-Z0-9][A-Z0-9-]{4,})/i;
const MEMBER_NAME = /\b(?:member\s+name|authorization\s+for)\s*:\s*([A-Za-z][A-Za-z' .,-]{1,60}?)\.?$/i;
const DEAR = /^dear\s+([A-Za-z][A-Za-z' .-]{1,60}?)\s*[:,]/i;
const DOB = new RegExp(`\\b(?:member\\s+)?(?:dob|d\\.o\\.b\\.|date of birth)\\s*:?\\s*${DATE}`, "i");
const COVERAGE = /\bcoverage\s+type\s*:\s*([A-Za-z][A-Za-z ]{1,40}?)\.?$/i;

const PAYERS: [RegExp, string][] = [
  [/\bMVP\b/, "MVP Health Care"],
  [/\bFidelis\b/i, "Fidelis Care"],
  [/\bHealthfirst\b/i, "Healthfirst"],
  [/\bUnited\s*Health\s*care\b|\bOptum\b/i, "UnitedHealthcare / Optum"],
  [/\bEmpire\b|\bAnthem\b|\bElevance\b/i, "Anthem / Empire"],
  [/\bAetna\b/i, "Aetna"],
  [/\bCigna\b|\bEvernorth\b/i, "Cigna"],
  [/\bEmblem\s*Health\b|\bGHI\b/i, "EmblemHealth"],
  [/\bMolina\b/i, "Molina"],
  [/\bWellcare\b/i, "Wellcare"],
  [/\bHumana\b/i, "Humana"],
  [/\bCarelon\b|\bBeacon Health\b/i, "Carelon"],
  [/\bMagellan\b/i, "Magellan"],
  [/\bOxford\b/i, "Oxford"],
  [/\bCDPHP\b/, "CDPHP"],
  [/\bExcellus\b/i, "Excellus"],
  [/\bMetro\s*Plus\b/i, "MetroPlus"],
  [/\bAffinity\b/i, "Affinity"],
];

/* ── Service lines ── */

function cleanService(raw: string): string | null {
  const s = raw
    .replace(/^(?:[•·*>-]+|[eo]\s(?=[A-Z]))\s*/, "")
    .replace(/^(?:approved\s+)?services?\s*:\s*/i, "")
    .replace(/[\s,;:-]+$/, "")
    .trim();
  return s.length >= 2 ? s.slice(0, 120) : null;
}

/** Most payers count 15-minute units; a line that states both hours and units can say otherwise. */
function unitMinutes(statedHours: number | null, perWeek: boolean, units: number | null): number {
  if (!perWeek && statedHours && units) {
    const m = Math.round((statedHours * 60) / units);
    if ([15, 30, 60].includes(m) && Math.abs((statedHours * 60) / units - m) < 0.01) return m;
  }
  return DEFAULT_MINUTES_PER_UNIT;
}

type RawLine = {
  index: number;
  cptCode: string;
  serviceType: string | null;
  statedHours: number | null;
  perWeek: boolean;
  units: number | null;
  /** Portal table rows only: true when the row's status is Approved. */
  approved?: boolean;
  /** The code as printed, when it was a misprint corrected from the service. */
  printedAs?: string;
};

function readCodeLine(line: string, index: number): RawLine | null {
  const m = line.match(CODE_LINE);
  if (m) {
    return {
      index,
      cptCode: (m.groups?.code1 ?? m.groups?.code2 ?? "").toUpperCase(),
      serviceType: cleanService(m[1]),
      statedHours: Number(m[2]),
      perWeek: Boolean(m[3]),
      units: num(m.groups?.units1 ?? m.groups?.units2 ?? "0"),
    };
  }
  const l = line.match(LOOSE_CODE);
  if (l) {
    const before = cleanService(line.slice(0, l.index ?? 0).replace(/\(\s*$/, ""));
    return { index, cptCode: l[1].toUpperCase(), serviceType: before ?? cleanService(l[2]), statedHours: null, perWeek: false, units: num(l[3]) };
  }
  const u = line.match(LOOSE_UNITS_FIRST);
  if (u) {
    const before = cleanService(line.slice(0, u.index ?? 0).replace(/\(\s*$/, ""));
    return { index, cptCode: u[2].toUpperCase(), serviceType: before, statedHours: null, perWeek: false, units: num(u[1]) };
  }
  const h = line.match(CODE_HOURS);
  if (h) {
    // "(0 assessment, 2 treatment hours)" → 2: add up the numbers in the brackets.
    const hours = (h[3].match(/\d+(?:\.\d+)?/g) ?? []).reduce((a, n) => a + Number(n), 0);
    if (hours > 0) {
      return { index, cptCode: h[1].toUpperCase(), serviceType: cleanService(h[2]), statedHours: hours, perWeek: Boolean(h[4]), units: null };
    }
  }
  return null;
}

/** Portal-table rows: the code on the date line, units + status a few lines below. */
function readTableRows(lines: string[]): RawLine[] {
  const rows: RawLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(TABLE_ROW);
    if (!m) continue;
    let units: number | null = null;
    let approved = false;
    for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
      if (TABLE_ROW.test(lines[j])) break;
      const st = lines[j].match(TABLE_STATUS);
      if (st) {
        units = num(st[1]);
        approved = /^approv/i.test(st[3].trim());
        break;
      }
    }
    // The description is long and cut off mid-word; the form uses the standard name.
    rows.push({ index: i, cptCode: m[1].toUpperCase(), serviceType: null, statedHours: null, perWeek: false, units, approved });
  }
  return rows;
}

/** "Supervision of Technician … (91755 - 208 units)": not an ABA code — read it from the service. */
function fixMisprint(r: RawLine): RawLine {
  if (ABA_CODES.has(r.cptCode) || !/^9\d{4}$/.test(r.cptCode) || !r.serviceType) return r;
  const guess = SERVICE_CODES.find(([re]) => re.test(r.serviceType ?? ""))?.[1];
  return guess ? { ...r, cptCode: guess, printedAs: r.cptCode } : r;
}

function finishCode(r: RawLine, startDate: string | null, endDate: string | null): LetterCode {
  const minutesPerUnit = unitMinutes(r.statedHours, r.perWeek, r.units);
  const weeklyHours = r.perWeek ? r.statedHours : null;
  let totalHours: number | null = null;
  if (r.units !== null) totalHours = round2((r.units * minutesPerUnit) / 60);
  else if (r.statedHours !== null && !r.perWeek) totalHours = r.statedHours;
  else if (weeklyHours !== null && startDate && endDate) totalHours = round2((weeklyHours * spanDays(startDate, endDate)) / 7);

  let warning: string | null = null;
  if (r.units === null && weeklyHours !== null && totalHours !== null) {
    warning = `The letter gives ${weeklyHours} hrs a week, not units; ${totalHours} hrs is that weekly amount over the whole period. Check the total.`;
  }
  if (r.units !== null && r.statedHours !== null) {
    if (r.perWeek && startDate && endDate) {
      const weeks = spanDays(startDate, endDate) / 7;
      const expected = (r.statedHours * 60 * weeks) / minutesPerUnit;
      if (expected > 0 && Math.abs(r.units - expected) / expected > 0.06) {
        warning = `${r.statedHours} hrs a week for ${round2(weeks)} weeks is about ${Math.round(expected).toLocaleString("en-US")} units, but the letter says ${r.units.toLocaleString("en-US")}. Check this number against the letter.`;
      }
    } else if (!r.perWeek) {
      const expected = (r.statedHours * 60) / minutesPerUnit;
      if (Math.abs(r.units - expected) > 1) {
        warning = `${r.statedHours} hrs is ${round2(expected)} units, but the letter says ${r.units}. Check this number against the letter.`;
      }
    }
  }
  if (r.printedAs) {
    const note = `The letter prints this code as ${r.printedAs}, which is not an ABA code; from "${r.serviceType}" it was read as ${r.cptCode}. Check it.`;
    warning = warning ? `${note} ${warning}` : note;
  }
  return {
    cptCode: r.cptCode,
    serviceType: r.serviceType,
    units: r.units,
    statedHours: r.statedHours,
    perWeek: r.perWeek,
    weeklyHours,
    totalHours,
    minutesPerUnit,
    warning,
  };
}

/* ── The letter ── */

function firstMatch<T>(lines: string[], from: number, read: (line: string) => T | null): T | null {
  for (let i = from; i < lines.length; i++) {
    const v = read(lines[i]);
    if (v !== null) return v;
  }
  return null;
}

function readRange(line: string): { start: string; end: string } | null {
  const m = line.match(DATE_RANGE);
  if (!m) return null;
  const start = toDateOnly(m[1], m[2], m[3]);
  const end = toDateOnly(m[4], m[5], m[6]);
  if (!start || !end) return null;
  const days = spanDays(start, end);
  return days >= 7 && days <= 400 ? { start, end } : null;
}

export function parseAuthorizationLetter(text: string): ParsedLetter {
  const lines = normalize(text);
  const warnings: string[] = [];
  const tableRows = readTableRows(lines);
  const table = tableRows.length > 0;
  const raw = (table ? tableRows : lines.map((l, i) => readCodeLine(l, i)).filter((r): r is RawLine => r !== null)).map(fixMisprint);

  // The approved list: lines after an approval marker. Prefer the LAST
  // marker the codes follow DIRECTLY — a Fidelis letter says "the plan
  // approval is only for: 3016 units" and "your service is approved for:"
  // before listing the REQUESTED codes, and only then "we have approved the
  // service listed below:" — the decision always comes after the request.
  // Else the first marker with any codes after it. Without a marker every
  // code line counts. A portal table says it per row.
  let marker = -1;
  if (!table) {
    const markers = lines.map((l, i) => (APPROVED_MARKER.test(l) ? i : -1)).filter((i) => i >= 0);
    marker =
      markers.filter((i) => raw.some((r) => r.index > i && r.index <= i + 4)).pop() ??
      markers.find((i) => raw.some((r) => r.index > i)) ??
      -1;
  }
  const approvedRaw = table ? raw.filter((r) => r.approved && r.units) : marker >= 0 ? raw.filter((r) => r.index > marker) : raw;
  const requestedRaw = table ? raw.filter((r) => !(r.approved && r.units)) : marker >= 0 ? raw.filter((r) => r.index < marker) : [];

  // One line per code: the first after the marker (a denial letter repeats
  // the approved list); without a marker the LAST, since a letter states the
  // request before the decision.
  const byCode = new Map<string, RawLine>();
  for (const r of marker >= 0 || table ? approvedRaw : [...approvedRaw].reverse()) {
    const seen = byCode.get(r.cptCode);
    if (!seen) byCode.set(r.cptCode, r);
    else if (marker < 0 && !table && (seen.units !== r.units || seen.statedHours !== r.statedHours)) {
      warnings.push(
        `${r.cptCode} is listed more than once with different numbers, and the letter does not say which were approved. The last one was used — check it.`,
      );
    }
  }
  const chosen = Array.from(byCode.values()).sort((a, b) => a.index - b.index);

  // Period: the first date range after the marker, else the first anywhere,
  // else separate start/end dates.
  let period = (marker >= 0 ? firstMatch(lines, marker, readRange) : null) ?? firstMatch(lines, 0, readRange);
  if (!period) {
    const s = firstMatch(lines, 0, (l) => {
      const m = l.match(START_DATE);
      return m ? toDateOnly(m[1], m[2], m[3]) : null;
    });
    const e = firstMatch(lines, 0, (l) => {
      const m = l.match(END_DATE);
      return m ? toDateOnly(m[1], m[2], m[3]) : null;
    });
    if (s && e && e > s) period = { start: s, end: e };
  }
  const startDate = period?.start ?? null;
  const endDate = period?.end ?? null;

  const codes = chosen.map((r) => finishCode(r, startDate, endDate));
  const approvedCodes = new Set(codes.map((c) => c.cptCode));
  const notApproved: ParsedLetter["notApproved"] = [];
  for (const r of requestedRaw) {
    if (!approvedCodes.has(r.cptCode) && !notApproved.some((n) => n.cptCode === r.cptCode)) {
      notApproved.push({ cptCode: r.cptCode, serviceType: r.serviceType });
    }
  }

  const authNumber = firstMatch(lines, 0, (l) => l.match(AUTH_NUMBER)?.[1] ?? null);
  const memberName =
    firstMatch(lines, 0, (l) => l.match(MEMBER_NAME)?.[1]?.trim() ?? null) ??
    firstMatch(lines, 0, (l) => l.match(DEAR)?.[1]?.trim() ?? null);
  const memberDob = firstMatch(lines, 0, (l) => {
    const m = l.match(DOB);
    return m ? toDateOnly(m[1], m[2], m[3]) : null;
  });
  const coverage = firstMatch(lines, 0, (l) => l.match(COVERAGE)?.[1]?.trim() ?? null);
  const joined = lines.join("\n");
  const payer = PAYERS.find(([re]) => re.test(joined))?.[1] ?? null;

  if (codes.length === 0) warnings.push("No approved CPT codes were found in this letter. Enter them from the letter.");
  if (!startDate || !endDate) warnings.push("The authorization dates were not found. Enter them from the letter.");
  if (codes.length > 0 && marker < 0 && !table && raw.length > 0) {
    warnings.push("The letter does not clearly mark which services were approved — check the codes against it.");
  }

  return {
    payer,
    coverage,
    memberName,
    memberDob,
    authNumber,
    startDate,
    endDate,
    approvedSection: marker >= 0 || table,
    codes,
    notApproved,
    warnings,
  };
}

/** Enough has been read to stop OCR'ing further pages. */
export function letterIsComplete(p: ParsedLetter): boolean {
  return p.approvedSection && p.codes.length > 0 && Boolean(p.startDate && p.endDate);
}

/** Notes line for the saved authorization: where the numbers came from. */
export function letterNotes(p: ParsedLetter, fileName: string | null): string {
  const source = [p.payer, p.coverage].filter(Boolean).join(" · ");
  const denied = p.notApproved.length ? ` Requested but not approved: ${p.notApproved.map((n) => n.cptCode).join(", ")}.` : "";
  return `Filled from insurance letter${fileName ? ` "${fileName}"` : ""}${source ? ` (${source})` : ""}.${denied}`;
}
