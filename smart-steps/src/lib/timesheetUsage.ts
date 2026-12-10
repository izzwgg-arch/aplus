/**
 * Hours from the Smart Steps ABA Management platform's timesheets, counted
 * against Tracker authorizations. Pure functions, shared by the API (server)
 * and the Authorizations UI (client).
 *
 * The Management platform (app.smartstepsabapc.org, a separate app on a
 * separate server) exposes GET /api/public/tracker/timesheet-usage, which
 * returns timesheet hours aggregated per (child, service day, service type,
 * invoice). See src/lib/timesheetFeed.ts for the fetch.
 *
 * Service types are the Management platform's own normalized names: regular
 * timesheet lines "DR"/"DC" → DirectCare and "SV" → Supervision; BCBA lines by
 * their written type.
 */
import { round2 } from "@/lib/authorizations";

export const TIMESHEET_SERVICES = [
  { key: "DirectCare", label: "Direct therapy (RBT)" },
  { key: "Supervision", label: "Supervision" },
  { key: "ParentTraining", label: "Parent training" },
  { key: "Assessment", label: "Assessment" },
  { key: "TreatmentPlanning", label: "Treatment planning" },
] as const;

export type TimesheetServiceKey = (typeof TIMESHEET_SERVICES)[number]["key"];
const SERVICE_KEYS = new Set<string>(TIMESHEET_SERVICES.map((s) => s.key));

export function serviceLabel(key: string): string {
  return TIMESHEET_SERVICES.find((s) => s.key === key)?.label ?? key;
}

/** Stored value meaning "do not pull hours from timesheets". */
export const TIMESHEET_OFF = "NONE";

/**
 * Which timesheet services count toward an authorization when nobody chose
 * them by hand: by CPT code first, then by the service-type text.
 * Group codes (97154, 97157, 97158) have no timesheet service and get none.
 */
export function defaultServicesFor(cptCode: string | null, serviceType: string | null): TimesheetServiceKey[] {
  const code = (cptCode ?? "").replace(/\D/g, "");
  switch (code) {
    case "97153":
      return ["DirectCare"];
    case "97155":
      return ["Supervision"];
    case "97156":
      return ["ParentTraining"];
    case "97151":
      return ["Assessment", "TreatmentPlanning"];
    case "97152":
      return ["Assessment"];
  }
  if (code) return [];
  const text = (serviceType ?? "").toLowerCase();
  if (text.includes("supervis")) return ["Supervision"];
  if (text.includes("parent") || text.includes("caregiver") || text.includes("family")) return ["ParentTraining"];
  if (text.includes("treatment plan")) return ["TreatmentPlanning"];
  if (text.includes("assess")) return ["Assessment"];
  if (text.includes("direct") || text.includes("rbt") || text.includes("1:1")) return ["DirectCare"];
  return [];
}

/** Parses the stored `timesheetServices` value. null/"" = automatic. */
export function parseServiceChoice(stored: string | null | undefined): TimesheetServiceKey[] | "off" | "auto" {
  if (stored === null || stored === undefined || stored.trim() === "") return "auto";
  if (stored.trim().toUpperCase() === TIMESHEET_OFF) return "off";
  const keys = stored
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is TimesheetServiceKey => SERVICE_KEYS.has(s));
  return keys.length ? Array.from(new Set(keys)) : "off";
}

/** Normalizes a form value into what is stored. */
export function normalizeServiceChoice(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const choice = parseServiceChoice(value);
  if (choice === "auto") return null;
  if (choice === "off") return TIMESHEET_OFF;
  return choice.join(",");
}

export function servicesFor(a: { cptCode: string | null; serviceType: string | null; timesheetServices: string | null }) {
  const choice = parseServiceChoice(a.timesheetServices);
  if (choice === "off") return { services: [] as TimesheetServiceKey[], automatic: false };
  if (choice === "auto") return { services: defaultServicesFor(a.cptCode, a.serviceType), automatic: true };
  return { services: choice, automatic: false };
}

/**
 * Within one authorization each timesheet service is counted ONCE, by the
 * first code (in order) that lists it — e.g. 97151 and 97152 both map to
 * Assessment, and counting those hours under both would double them. A later
 * code that lists the same service skips it and says which code counts it.
 */
export function assignServices<
  T extends { id: string; cptCode: string | null; serviceType: string | null; timesheetServices: string | null },
>(codes: T[]) {
  const claimed = new Map<string, string>();
  return codes.map((c) => {
    const { services, automatic } = servicesFor(c);
    const own: TimesheetServiceKey[] = [];
    const shared: { service: TimesheetServiceKey; countedUnder: string }[] = [];
    for (const svc of services) {
      const by = claimed.get(svc);
      if (by) shared.push({ service: svc, countedUnder: by });
      else {
        claimed.set(svc, c.cptCode?.trim() || c.serviceType?.trim() || "another code");
        own.push(svc);
      }
    }
    return { id: c.id, services: own, automatic, shared };
  });
}

/* ── Feed shape (mirrors the Management route's response) ── */

export type FeedRow = {
  c: string; // Management client id
  d: string; // service day YYYY-MM-DD (clinic day)
  s: string; // service type key, or "Unknown"
  m: number; // minutes
  u: number; // units
  a: number | null; // dollars on the invoice; null when not invoiced
  i: string | null; // invoice id; null when not invoiced (or invoice deleted/void)
};

export type FeedInvoice = {
  number: string;
  status: "DRAFT" | "READY" | "SENT" | "PARTIALLY_PAID" | "PAID" | string;
  from: string;
  to: string;
  total: number;
  paid: number;
  lastPaymentDate: string | null;
};

/**
 * What the insurance paid for one service day and CPT code, from the Medicaid /
 * MVP files uploaded in the timesheet app (Invoices > Insurance payments), with
 * corrections applied. Zero units = denied.
 */
export type FeedPaidDay = {
  c: string; // Management client id
  d: string; // service day YYYY-MM-DD
  code: string; // CPT code
  u: number; // 15-minute units paid
  a: number; // dollars paid
};

export type FeedClient = { id: string; name: string; active: boolean };

export type TimesheetFeed = {
  generatedAt: string;
  from: string;
  to: string;
  clients: FeedClient[];
  invoices: Record<string, FeedInvoice>;
  rows: FeedRow[];
  paidDays?: FeedPaidDay[];
};

/* ── Matching Tracker children to timesheet children ── */

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** 0..1, word order ignored ("Levy Tova" = "Tova Levy"). */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a).split(" ").sort().join(" ");
  const y = normalizeName(b).split(" ").sort().join(" ");
  if (!x || !y) return 0;
  if (x === y) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

/** Exact name match (case, spacing, punctuation and word order ignored). */
export function exactNameMatch<T extends { name: string }>(name: string, list: T[]): T | null {
  const matches = list.filter((c) => nameSimilarity(name, c.name) === 1);
  return matches.length === 1 ? matches[0] : null;
}

/** Closest near-miss spelling, for the "did you mean" suggestion. */
export const SUGGEST_THRESHOLD = 0.75;
export function suggestMatch<T extends { name: string }>(name: string, list: T[]): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const c of list) {
    const score = nameSimilarity(name, c.name);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return bestScore >= SUGGEST_THRESHOLD ? best : null;
}

/**
 * Which timesheet child a Tracker child is linked to: the stored link if it
 * still exists, else an exact name match. "NONE" means never link.
 */
export function resolveLink(
  child: { name: string; timesheetClientId: string | null },
  list: FeedClient[],
): { client: FeedClient | null; how: "manual" | "name" | "off" | null } {
  if (child.timesheetClientId === TIMESHEET_OFF) return { client: null, how: "off" };
  if (child.timesheetClientId) {
    const linked = list.find((c) => c.id === child.timesheetClientId);
    if (linked) return { client: linked, how: "manual" };
  }
  const byName = exactNameMatch(child.name, list);
  return byName ? { client: byName, how: "name" } : { client: null, how: null };
}

/* ── Totals for one authorization ── */

export type TimesheetGroup = {
  key: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  lastPaymentDate: string | null;
  from: string; // first service day in this group
  to: string; // last service day in this group
  hours: number;
  amount: number | null;
  days: number;
  /** Of `hours`: how many the uploaded insurance files show as paid. */
  insurancePaidHours: number;
};

export type TimesheetTotals = {
  usedHours: number;
  invoicedHours: number;
  invoicedAmount: number;
  paidHours: number;
  paidAmount: number;
  /** The part of paidHours / paidAmount that comes from uploaded insurance files. */
  insurancePaidHours: number;
  insurancePaidAmount: number;
  notInvoicedHours: number;
  groups: TimesheetGroup[];
  /** Hours per service day ("YYYY-MM-DD" → hours), for the week / month breakdown. */
  daily: Record<string, number>;
};

export const isPaidStatus = (status: string | null | undefined) => status === "PAID";

/**
 * Sums the feed rows for one child that fall inside an authorization's
 * period and services. Invoiced rows are grouped by invoice; rows not yet
 * invoiced are grouped by month.
 *
 * Paid: a day the insurance's own files cover (`paidDays`) counts exactly what
 * they paid, even if that is nothing. Only days they do not cover fall back to
 * the invoice being marked paid, so no day is counted twice.
 */
export function timesheetTotals(
  rows: FeedRow[],
  invoices: Record<string, FeedInvoice>,
  opts: { timesheetClientId: string; services: string[]; startDate: string; endDate: string; cptCode?: string | null },
  paidDays: FeedPaidDay[] = [],
): TimesheetTotals {
  const wanted = new Set(opts.services);
  const groups = new Map<string, TimesheetGroup & { daySet: Set<string> }>();
  let used = 0;
  let invoicedHours = 0;
  let invoicedAmount = 0;
  let paidHours = 0;
  let paidAmount = 0;
  const daily: Record<string, number> = {};

  const cpt = (opts.cptCode ?? "").replace(/\D/g, "");
  const covered = new Map<string, number>(); // day → paid hours not yet matched to a timesheet row
  let insurancePaidHours = 0;
  let insurancePaidAmount = 0;
  for (const p of paidDays) {
    if (p.c !== opts.timesheetClientId || p.d < opts.startDate || p.d > opts.endDate) continue;
    if (cpt ? p.code !== cpt : !defaultServicesFor(p.code, null).some((s) => wanted.has(s))) continue;
    const hours = p.u / 4;
    covered.set(p.d, (covered.get(p.d) ?? 0) + hours);
    insurancePaidHours += hours;
    insurancePaidAmount += p.a;
  }

  for (const r of rows) {
    if (r.c !== opts.timesheetClientId || !wanted.has(r.s)) continue;
    if (r.d < opts.startDate || r.d > opts.endDate) continue;
    const hours = r.m / 60;
    used += hours;
    daily[r.d] = (daily[r.d] ?? 0) + hours;
    const inv = r.i ? invoices[r.i] : undefined;
    if (r.i && inv) {
      invoicedHours += hours;
      invoicedAmount += r.a ?? 0;
      if (isPaidStatus(inv.status) && !covered.has(r.d)) {
        paidHours += hours;
        paidAmount += r.a ?? 0;
      }
    }
    const key = r.i && inv ? `inv:${r.i}` : `month:${r.d.slice(0, 7)}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        invoiceId: r.i && inv ? r.i : null,
        invoiceNumber: inv?.number ?? null,
        invoiceStatus: inv?.status ?? null,
        lastPaymentDate: inv?.lastPaymentDate ?? null,
        from: r.d,
        to: r.d,
        hours: 0,
        amount: r.i && inv ? 0 : null,
        days: 0,
        insurancePaidHours: 0,
        daySet: new Set(),
      };
      groups.set(key, g);
    }
    g.hours += hours;
    const paidHere = Math.min(hours, covered.get(r.d) ?? 0);
    if (paidHere > 0) {
      g.insurancePaidHours += paidHere;
      covered.set(r.d, (covered.get(r.d) ?? 0) - paidHere);
    }
    if (g.amount !== null) g.amount += r.a ?? 0;
    if (r.d < g.from) g.from = r.d;
    if (r.d > g.to) g.to = r.d;
    g.daySet.add(r.d);
  }

  return {
    usedHours: round2(used),
    invoicedHours: round2(invoicedHours),
    invoicedAmount: round2(invoicedAmount),
    paidHours: round2(paidHours + insurancePaidHours),
    paidAmount: round2(paidAmount + insurancePaidAmount),
    insurancePaidHours: round2(insurancePaidHours),
    insurancePaidAmount: round2(insurancePaidAmount),
    notInvoicedHours: round2(used - invoicedHours),
    groups: Array.from(groups.values())
      .map(({ daySet, ...g }) => ({
        ...g,
        hours: round2(g.hours),
        insurancePaidHours: round2(g.insurancePaidHours),
        amount: g.amount === null ? null : round2(g.amount),
        days: daySet.size,
      }))
      .sort((a, b) => b.to.localeCompare(a.to) || b.from.localeCompare(a.from)),
    daily: Object.fromEntries(Object.entries(daily).map(([d, h]) => [d, round2(h)])),
  };
}
