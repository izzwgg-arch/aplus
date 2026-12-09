/**
 * Reads an insurance authorization letter's TEXT (see letterText.ts for how
 * the text is obtained) into the fields of a Tracker authorization: period,
 * auth/cert number, and one line per approved CPT code with its units, total
 * hours and weekly limit. Pure — no I/O — so it is unit-tested directly.
 *
 * Written against MVP Health Care's two formats (the approval e-mail and the
 * adverse-determination letter), whose service lines read
 *   "Direct 1:1 Treatment for 32 hours per week (97153 - 3328 units)."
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

function normalize(text: string): string[] {
  return text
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

/** "Supervision of Technician for 6.4 hours per week (97155 - 665 units)" */
const CODE_LINE =
  /^(.*?)\bfor\s+(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\.?\s*(per\s+week|a\s+week|\/\s*(?:wk|week)|weekly)?[^()]*?\(\s*([0-9]{5}|[0-9]{4}[A-Z]|[A-Z][0-9]{4})\s*[-:]?\s*(\d[\d,]*)\s*units?\s*\)/i;
/** Fallback: a CPT/HCPCS code with a unit count shortly after it. */
const LOOSE_CODE = /\b(97\d{3}|0\d{3}T|H\d{4})\b(\D{0,60}?)(\d[\d,]*)\s*units?\b/i;

/** Where the approved list starts. NOT "requested approval for:". */
const APPROVED_MARKER =
  /(approval is only for|(?:service|services|request)\s+(?:is|are|has been|have been|was|were)\s+(?:partially\s+)?approved|has been (?:partially\s+)?approved|have been (?:partially\s+)?approved|approved services|authorized services|(?:approved|authorized) as follows|(?:were|are|have been) (?:approved|authorized)(?: as follows)?\s*:)/i;

const DATE = String.raw`(\d{1,2})\/(\d{1,2})\/(\d{2,4})`;
const DATE_RANGE = new RegExp(`${DATE}\\s*(?:-|to|through|thru|until)\\s*${DATE}`, "i");
const START_DATE = new RegExp(`(?:start|from|begin(?:ning)?|effective)\\s*date\\s*:?\\s*${DATE}`, "i");
const END_DATE = new RegExp(`(?:end|through|thru|expir(?:ation|es)?)\\s*date\\s*:?\\s*${DATE}`, "i");

const AUTH_NUMBER =
  /\b(?:cert(?:ification)?|reference|ref|auth(?:orization)?|approval|case|tracking)\s*(?:#|no\.?|number)\s*:?\s*([A-Z0-9][A-Z0-9-]{4,})/i;
const MEMBER_NAME = /\bmember\s+name\s*:\s*([A-Za-z][A-Za-z' .-]{1,60}?)\.?$/i;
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

type RawLine = { index: number; cptCode: string; serviceType: string | null; statedHours: number | null; perWeek: boolean; units: number | null };

function readCodeLine(line: string, index: number): RawLine | null {
  const m = line.match(CODE_LINE);
  if (m) {
    return {
      index,
      cptCode: m[4].toUpperCase(),
      serviceType: cleanService(m[1]),
      statedHours: Number(m[2]),
      perWeek: Boolean(m[3]),
      units: num(m[5]),
    };
  }
  const l = line.match(LOOSE_CODE);
  if (l) {
    const before = cleanService(line.slice(0, l.index ?? 0).replace(/\(\s*$/, ""));
    return { index, cptCode: l[1].toUpperCase(), serviceType: before ?? cleanService(l[2]), statedHours: null, perWeek: false, units: num(l[3]) };
  }
  return null;
}

function finishCode(r: RawLine, startDate: string | null, endDate: string | null): LetterCode {
  const minutesPerUnit = unitMinutes(r.statedHours, r.perWeek, r.units);
  const weeklyHours = r.perWeek ? r.statedHours : null;
  let totalHours: number | null = null;
  if (r.units !== null) totalHours = round2((r.units * minutesPerUnit) / 60);
  else if (r.statedHours !== null && !r.perWeek) totalHours = r.statedHours;
  else if (weeklyHours !== null && startDate && endDate) totalHours = round2((weeklyHours * spanDays(startDate, endDate)) / 7);

  let warning: string | null = null;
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
  const raw = lines.map((l, i) => readCodeLine(l, i)).filter((r): r is RawLine => r !== null);

  // The approved list: lines after the first approval marker that has code
  // lines after it. Without one, every code line counts.
  let marker = -1;
  for (let i = 0; i < lines.length; i++) {
    if (APPROVED_MARKER.test(lines[i]) && raw.some((r) => r.index > i)) {
      marker = i;
      break;
    }
  }
  const approvedRaw = marker >= 0 ? raw.filter((r) => r.index > marker) : raw;
  const requestedRaw = marker >= 0 ? raw.filter((r) => r.index < marker) : [];

  // One line per code: the first after the marker (a denial letter repeats
  // the approved list); without a marker the LAST, since a letter states the
  // request before the decision.
  const byCode = new Map<string, RawLine>();
  for (const r of marker >= 0 ? approvedRaw : [...approvedRaw].reverse()) {
    const seen = byCode.get(r.cptCode);
    if (!seen) byCode.set(r.cptCode, r);
    else if (marker < 0 && (seen.units !== r.units || seen.statedHours !== r.statedHours)) {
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

  if (codes.length === 0) warnings.push("No CPT codes with units were found in this letter.");
  if (!startDate || !endDate) warnings.push("The authorization dates were not found. Enter them from the letter.");
  if (codes.length > 0 && marker < 0 && raw.length > 0) {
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
    approvedSection: marker >= 0,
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
