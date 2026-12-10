/**
 * Server-side helpers for the client Authorizations API
 * (src/app/api/clients/[clientId]/authorizations/**).
 *
 * Access rules are in authorizationAccess.ts: BCBA, Supervisor and Admin edit
 * every child's, Read Only views, and other staff see none unless the
 * "Can edit authorizations" switch is on for them, which covers the clients
 * assigned to them.
 */
import { NextResponse } from "next/server";
import type { ClientAuthorization, ClientAuthorizationCode, ClientAuthorizationUsage } from "@prisma/client";
import { requireSession, type SessionUser } from "@/lib/session";
import { accessibleClientIds, can, requirePermissionResponse } from "@/lib/permissions";
import { AUTHORIZATIONS_PERSONAL_KEY, EDIT_PERMISSION, VIEW_PERMISSION } from "@/lib/authorizationAccess";
import {
  dateOnlyToStored,
  isDateOnly,
  normalizeMinutesPerUnit,
  normalizeUnit,
  parseMoney,
  storedToDateOnly,
  toHours,
  round2,
  usageTotals,
  type AmountUnit,
} from "@/lib/authorizations";
import {
  assignServices,
  normalizeServiceChoice,
  resolveLink,
  timesheetTotals,
  type TimesheetServiceKey,
  type TimesheetTotals,
} from "@/lib/timesheetUsage";
import { getTimesheetFeed } from "@/lib/timesheetFeed";

type GuardResult =
  | { user: SessionUser; denied: null; clientIds: "ALL" | string[] }
  | { user: null; denied: NextResponse; clientIds: null };

/**
 * `scope` says what the route touches, so a person-level grant can never reach
 * past the staff member's own clients:
 * - `{ clientId }`: one child's authorizations.
 * - `"list"`: several children — the route MUST filter by `clientIds`.
 * - `"clinic"`: clinic-wide setup; the role permission only.
 */
export async function guard(
  mode: "view" | "edit",
  scope: { clientId: string } | "list" | "clinic",
): Promise<GuardResult> {
  const user = await requireSession();
  if (!user) return { user: null, denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), clientIds: null };

  const rolePermission = mode === "edit" ? EDIT_PERMISSION : VIEW_PERMISSION;
  if (await can(user.id, rolePermission)) return { user, denied: null, clientIds: "ALL" };

  if (scope !== "clinic" && (await can(user.id, AUTHORIZATIONS_PERSONAL_KEY))) {
    const clientIds = await accessibleClientIds(user.id, "smartsteps.clients.view");
    if (scope === "list" || clientIds === "ALL" || clientIds.includes(scope.clientId)) {
      return { user, denied: null, clientIds };
    }
  }

  // Not allowed: the shared helper writes the audit entry and the 403.
  const denied =
    (await requirePermissionResponse(user.id, rolePermission)) ?? NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return { user: null, denied, clientIds: null };
}

export function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function optionalText(value: unknown, max = 2000): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

function positiveAmount(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}

/** At most this many codes on one authorization. */
export const MAX_CODES = 20;

export type CodeInput = {
  /** Set when editing an existing code; absent for a new one. */
  id: string | null;
  cptCode: string | null;
  serviceType: string | null;
  authorizedHours: number;
  enteredAs: AmountUnit;
  minutesPerUnit: number;
  ratePerUnit: number | null;
  timesheetServices: string | null;
  /** Weekly limit in hours; null = the insurer gave only a total. */
  weeklyHours: number | null;
  sortOrder: number;
};

export type AuthorizationInput = {
  startDate: Date;
  endDate: Date;
  authNumber: string | null;
  notes: string | null;
  isActive: boolean;
  codes: CodeInput[];
};

function parseCode(raw: unknown, index: number): CodeInput | string {
  if (!raw || typeof raw !== "object") return "Invalid code line.";
  const c = raw as Record<string, unknown>;
  const cptCode = optionalText(c.cptCode, 40);
  const serviceType = optionalText(c.serviceType, 120);
  const name = cptCode ?? serviceType ?? `line ${index + 1}`;
  if (!cptCode && !serviceType) return `Line ${index + 1}: enter a CPT code or a service.`;
  const amount = positiveAmount(c.amount);
  if (amount === null) return `${name}: enter how many hours or units were authorized.`;
  const enteredAs = normalizeUnit(c.enteredAs);
  const minutesPerUnit = normalizeMinutesPerUnit(c.minutesPerUnit);
  const weeklyBlank = c.weeklyHours === undefined || c.weeklyHours === null || String(c.weeklyHours).trim() === "";
  const weeklyHours = weeklyBlank ? null : positiveAmount(c.weeklyHours);
  if (!weeklyBlank && (weeklyHours === null || weeklyHours > 168)) return `${name}: the weekly limit must be a number of hours (at most 168).`;
  return {
    id: typeof c.id === "string" && c.id ? c.id : null,
    cptCode,
    serviceType,
    authorizedHours: toHours(amount, enteredAs, minutesPerUnit),
    enteredAs,
    minutesPerUnit,
    ratePerUnit: parseMoney(c.ratePerUnit) || null,
    timesheetServices: normalizeServiceChoice(c.timesheetServices),
    weeklyHours: weeklyHours === null ? null : round2(weeklyHours),
    sortOrder: index,
  };
}

/** Validates a full authorization form (create, or edit with every field). */
export function parseAuthorizationBody(body: Record<string, unknown>): AuthorizationInput | string {
  if (!isDateOnly(body.startDate)) return "Start date is required.";
  if (!isDateOnly(body.endDate)) return "End date is required.";
  if (body.endDate < body.startDate) return "End date must be on or after the start date.";
  if (!Array.isArray(body.codes) || body.codes.length === 0) return "Add at least one CPT code.";
  if (body.codes.length > MAX_CODES) return `At most ${MAX_CODES} codes on one authorization.`;

  const codes: CodeInput[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < body.codes.length; i++) {
    const c = parseCode(body.codes[i], i);
    if (typeof c === "string") return c;
    if (c.cptCode) {
      const key = c.cptCode.toUpperCase();
      if (seen.has(key)) return `${c.cptCode} is listed twice. Put all of its hours on one line.`;
      seen.add(key);
    }
    codes.push(c);
  }
  return {
    startDate: dateOnlyToStored(body.startDate),
    endDate: dateOnlyToStored(body.endDate),
    authNumber: optionalText(body.authNumber, 80),
    notes: optionalText(body.notes),
    isActive: body.isActive === undefined ? true : body.isActive !== false,
    codes,
  };
}

export type UsageInput = {
  date: Date;
  hours: number;
  enteredAs: AmountUnit;
  note: string | null;
  billed: boolean;
  billedDate: Date | null;
  billedAmount: number | null;
};

export function parseUsageBody(body: Record<string, unknown>, minutesPerUnit: number): UsageInput | string {
  if (!isDateOnly(body.date)) return "Date is required.";
  const amount = positiveAmount(body.amount);
  if (amount === null) return "Enter how many hours or units were used.";
  const enteredAs = normalizeUnit(body.enteredAs);
  const billed = body.billed === true;
  let billedDate: Date | null = null;
  let billedAmount: number | null = null;
  if (billed) {
    if (body.billedDate !== undefined && body.billedDate !== null && body.billedDate !== "") {
      if (!isDateOnly(body.billedDate)) return "Billed date is not a valid date.";
      billedDate = dateOnlyToStored(body.billedDate);
    }
    const blank = body.billedAmount === undefined || body.billedAmount === null || String(body.billedAmount).trim() === "";
    if (!blank) {
      billedAmount = parseMoney(body.billedAmount);
      if (billedAmount === null) return "Billed amount must be a dollar amount.";
    }
  }
  return {
    date: dateOnlyToStored(body.date),
    hours: toHours(amount, enteredAs, minutesPerUnit),
    enteredAs,
    note: optionalText(body.note, 500),
    billed,
    billedDate,
    billedAmount,
  };
}

/**
 * Which code a usage line goes on: the one named in the body, or the only
 * code when the authorization has exactly one. Null when it cannot be told.
 */
export function pickUsageCode<T extends { id: string }>(codes: T[], requested: unknown): T | null {
  if (typeof requested === "string" && requested) return codes.find((c) => c.id === requested) ?? null;
  return codes.length === 1 ? codes[0] : null;
}

/** Prisma include that loads everything serializeAuthorization needs. */
export const AUTH_INCLUDE = {
  codes: { orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }] },
  usage: true,
};

type AuthWithCodes = ClientAuthorization & { codes: ClientAuthorizationCode[]; usage: ClientAuthorizationUsage[] };

export type TimesheetState = "ok" | "not_linked" | "off" | "no_services" | "shared" | "unavailable" | "not_configured";

export type CodeTimesheet = {
  state: TimesheetState;
  /** Services counted under THIS code. */
  services: TimesheetServiceKey[];
  automatic: boolean;
  /** Services this code lists that another code on the same authorization already counts. */
  shared: { service: TimesheetServiceKey; countedUnder: string }[];
  linkedName: string | null;
  linkedHow: "manual" | "name" | null;
  totals: TimesheetTotals | null;
};

type Totals = {
  usedHours: number;
  billedHours: number;
  unbilledHours: number;
  billedAmount: number;
  paidHours: number;
  paidAmount: number;
};

function sumTotals(items: Totals[]): Totals {
  const t = { usedHours: 0, billedHours: 0, unbilledHours: 0, billedAmount: 0, paidHours: 0, paidAmount: 0 };
  for (const i of items) {
    t.usedHours += i.usedHours;
    t.billedHours += i.billedHours;
    t.unbilledHours += i.unbilledHours;
    t.billedAmount += i.billedAmount;
    t.paidHours += i.paidHours;
    t.paidAmount += i.paidAmount;
  }
  return {
    usedHours: round2(t.usedHours),
    billedHours: round2(t.billedHours),
    unbilledHours: round2(t.unbilledHours),
    billedAmount: round2(t.billedAmount),
    paidHours: round2(t.paidHours),
    paidAmount: round2(t.paidAmount),
  };
}

/**
 * One authorization for the API: its period, its codes (each with its own
 * authorized / used / billed / paid numbers) and the authorization's totals
 * across codes. Numbers start as the hand-entered lines only;
 * attachTimesheetUsage() adds the timesheet app's hours on top.
 */
export function serializeAuthorization(a: AuthWithCodes) {
  const assigned = assignServices(a.codes);
  const codes = a.codes.map((c, i) => {
    const lines = a.usage.filter((u) => u.codeId === c.id);
    const manual = usageTotals(lines);
    return {
      id: c.id,
      cptCode: c.cptCode,
      serviceType: c.serviceType,
      authorizedHours: c.authorizedHours,
      enteredAs: normalizeUnit(c.enteredAs),
      minutesPerUnit: c.minutesPerUnit,
      ratePerUnit: c.ratePerUnit,
      timesheetServices: c.timesheetServices,
      weeklyHours: c.weeklyHours,
      usedHours: manual.usedHours,
      billedHours: manual.billedHours,
      unbilledHours: manual.unbilledHours,
      billedAmount: manual.billedAmount,
      paidHours: 0,
      paidAmount: 0,
      manual,
      timesheet: {
        state: "not_configured",
        services: assigned[i].services,
        automatic: assigned[i].automatic,
        shared: assigned[i].shared,
        linkedName: null,
        linkedHow: null,
        totals: null,
      } as CodeTimesheet,
    };
  });
  return {
    id: a.id,
    clientId: a.clientId,
    startDate: storedToDateOnly(a.startDate),
    endDate: storedToDateOnly(a.endDate),
    authNumber: a.authNumber,
    notes: a.notes,
    isActive: a.isActive,
    authorizedHours: round2(codes.reduce((n, c) => n + c.authorizedHours, 0)),
    ...sumTotals(codes),
    codes,
    usage: [...a.usage]
      .sort((x, y) => y.date.getTime() - x.date.getTime() || y.createdAt.getTime() - x.createdAt.getTime())
      .map((u) => ({
        id: u.id,
        codeId: u.codeId,
        date: storedToDateOnly(u.date),
        hours: u.hours,
        enteredAs: normalizeUnit(u.enteredAs),
        note: u.note,
        billed: u.billed,
        billedDate: u.billedDate ? storedToDateOnly(u.billedDate) : null,
        billedAmount: u.billedAmount,
      })),
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export type SerializedAuthorization = ReturnType<typeof serializeAuthorization>;
type SerializedCode = SerializedAuthorization["codes"][number];

type ChildForLink = { id: string; name: string; timesheetClientId: string | null };

/**
 * Adds hours from the Management platform's timesheets to each code of each
 * authorization: used (every timesheet line in the period for the code's
 * services), billed (lines on a live invoice) and paid (what the uploaded
 * insurance files paid; for days they do not cover, lines on a PAID invoice). Combined = hand-entered lines + timesheet lines, then summed up
 * to the authorization. Never throws: if the timesheet app cannot be reached,
 * each code says so and keeps its hand-entered totals.
 */
export async function attachTimesheetUsage<T extends SerializedAuthorization>(
  list: T[],
  children: ChildForLink[],
): Promise<T[]> {
  if (list.length === 0) return list;
  const from = list.reduce((m, a) => (a.startDate < m ? a.startDate : m), list[0].startDate);
  const to = list.reduce((m, a) => (a.endDate > m ? a.endDate : m), list[0].endDate);

  // The window with every child (cached), so links can be resolved against
  // the timesheet app's own client list.
  const result = await getTimesheetFeed(from, to);
  const feed = result.ok ? result.feed : null;
  const byChild = feed ? new Map(children.map((c) => [c.id, resolveLink(c, feed.clients)])) : new Map();

  return list.map((a) => {
    const link = byChild.get(a.clientId) ?? { client: null, how: null };
    const codes: SerializedCode[] = a.codes.map((c) => {
      const base = c.timesheet;
      const withState = (state: TimesheetState) => ({ ...c, timesheet: { ...base, state } });
      if (!result.ok) return withState(result.reason);
      if (base.services.length === 0) {
        return withState(base.shared.length > 0 ? "shared" : base.automatic ? "no_services" : "off");
      }
      if (!link.client || !feed) return withState("not_linked");
      const ts = timesheetTotals(
        feed.rows,
        feed.invoices,
        {
          timesheetClientId: link.client.id,
          services: base.services,
          startDate: a.startDate,
          endDate: a.endDate,
          cptCode: c.cptCode,
        },
        feed.paidDays,
      );
      const usedHours = round2(c.manual.usedHours + ts.usedHours);
      // Hours the insurance paid were billed, even if no invoice was made here.
      const paidWithoutInvoice = ts.groups.reduce((n, g) => n + (g.invoiceId ? 0 : g.insurancePaidHours), 0);
      const billedHours = round2(c.manual.billedHours + ts.invoicedHours + paidWithoutInvoice);
      return {
        ...c,
        usedHours,
        billedHours,
        unbilledHours: round2(usedHours - billedHours),
        billedAmount: round2(c.manual.billedAmount + ts.invoicedAmount),
        paidHours: ts.paidHours,
        paidAmount: ts.paidAmount,
        timesheet: {
          ...base,
          state: "ok" as const,
          linkedName: link.client.name,
          linkedHow: link.how === "manual" || link.how === "name" ? link.how : null,
          totals: ts,
        },
      };
    });
    return { ...a, ...sumTotals(codes), codes };
  });
}
