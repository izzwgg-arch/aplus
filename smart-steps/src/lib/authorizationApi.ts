/**
 * Server-side helpers for the client Authorizations API
 * (src/app/api/clients/[clientId]/authorizations/**).
 *
 * Access: viewing needs `smartsteps.clients.view.all`, changing anything
 * needs `smartsteps.clients.edit.all` — i.e. BCBA, Supervisor and Admin edit,
 * Read Only views, and RBTs (assigned-only) do not see authorizations at all.
 * No new permission keys, so nothing has to be seeded.
 */
import { NextResponse } from "next/server";
import type { ClientAuthorization, ClientAuthorizationUsage } from "@prisma/client";
import { requireSession, type SessionUser } from "@/lib/session";
import { requirePermissionResponse } from "@/lib/permissions";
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
import { normalizeServiceChoice, resolveLink, servicesFor, timesheetTotals, type TimesheetTotals } from "@/lib/timesheetUsage";
import { getTimesheetFeed } from "@/lib/timesheetFeed";

export const VIEW_PERMISSION = "smartsteps.clients.view.all";
export const EDIT_PERMISSION = "smartsteps.clients.edit.all";

type GuardResult = { user: SessionUser; denied: null } | { user: null; denied: NextResponse };

export async function guard(mode: "view" | "edit"): Promise<GuardResult> {
  const user = await requireSession();
  if (!user) return { user: null, denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const denied = await requirePermissionResponse(user.id, mode === "edit" ? EDIT_PERMISSION : VIEW_PERMISSION);
  if (denied) return { user: null, denied };
  return { user, denied: null };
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

export type AuthorizationInput = {
  startDate: Date;
  endDate: Date;
  cptCode: string | null;
  serviceType: string | null;
  authorizedHours: number;
  enteredAs: AmountUnit;
  minutesPerUnit: number;
  ratePerUnit: number | null;
  authNumber: string | null;
  notes: string | null;
  isActive: boolean;
  timesheetServices: string | null;
};

/** Validates a full authorization form (create, or edit with every field). */
export function parseAuthorizationBody(body: Record<string, unknown>): AuthorizationInput | string {
  if (!isDateOnly(body.startDate)) return "Start date is required.";
  if (!isDateOnly(body.endDate)) return "End date is required.";
  if (body.endDate < body.startDate) return "End date must be on or after the start date.";
  const amount = positiveAmount(body.amount);
  if (amount === null) return "Enter how many hours or units were authorized.";
  const enteredAs = normalizeUnit(body.enteredAs);
  const minutesPerUnit = normalizeMinutesPerUnit(body.minutesPerUnit);
  return {
    startDate: dateOnlyToStored(body.startDate),
    endDate: dateOnlyToStored(body.endDate),
    cptCode: optionalText(body.cptCode, 40),
    serviceType: optionalText(body.serviceType, 120),
    authorizedHours: toHours(amount, enteredAs, minutesPerUnit),
    enteredAs,
    minutesPerUnit,
    ratePerUnit: parseMoney(body.ratePerUnit) || null,
    authNumber: optionalText(body.authNumber, 80),
    notes: optionalText(body.notes),
    isActive: body.isActive === undefined ? true : body.isActive !== false,
    timesheetServices: normalizeServiceChoice(body.timesheetServices),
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

type AuthWithUsage = ClientAuthorization & { usage: ClientAuthorizationUsage[] };

export type TimesheetState = "ok" | "not_linked" | "off" | "no_services" | "unavailable" | "not_configured";

export type AuthorizationTimesheet = {
  state: TimesheetState;
  services: string[];
  automatic: boolean;
  linkedName: string | null;
  linkedHow: "manual" | "name" | null;
  totals: TimesheetTotals | null;
};

/**
 * One authorization for the API. Totals start as the hand-entered lines only;
 * attachTimesheetUsage() adds the timesheet app's hours on top.
 */
export function serializeAuthorization(a: AuthWithUsage) {
  const totals = usageTotals(a.usage);
  const { services, automatic } = servicesFor(a);
  return {
    id: a.id,
    clientId: a.clientId,
    startDate: storedToDateOnly(a.startDate),
    endDate: storedToDateOnly(a.endDate),
    cptCode: a.cptCode,
    serviceType: a.serviceType,
    authorizedHours: a.authorizedHours,
    enteredAs: normalizeUnit(a.enteredAs),
    minutesPerUnit: a.minutesPerUnit,
    ratePerUnit: a.ratePerUnit,
    authNumber: a.authNumber,
    notes: a.notes,
    isActive: a.isActive,
    timesheetServices: a.timesheetServices,
    ...totals,
    paidHours: 0,
    paidAmount: 0,
    manual: totals,
    timesheet: {
      state: "not_configured",
      services,
      automatic,
      linkedName: null,
      linkedHow: null,
      totals: null,
    } as AuthorizationTimesheet,
    usage: [...a.usage]
      .sort((x, y) => y.date.getTime() - x.date.getTime() || y.createdAt.getTime() - x.createdAt.getTime())
      .map((u) => ({
        id: u.id,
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

type ChildForLink = { id: string; name: string; timesheetClientId: string | null };

/**
 * Adds hours from the Management platform's timesheets to each authorization:
 * used (every timesheet line in the period for the authorization's services),
 * billed (lines on a live invoice) and paid (lines on a PAID invoice). Combined
 * totals = hand-entered lines + timesheet lines. Never throws: if the
 * timesheet app cannot be reached, each authorization says so and keeps its
 * hand-entered totals.
 */
export async function attachTimesheetUsage<T extends SerializedAuthorization>(
  list: T[],
  children: ChildForLink[],
): Promise<T[]> {
  if (list.length === 0) return list;
  const from = list.reduce((m, a) => (a.startDate < m ? a.startDate : m), list[0].startDate);
  const to = list.reduce((m, a) => (a.endDate > m ? a.endDate : m), list[0].endDate);

  // First call: the window with every child (cached), so links can be
  // resolved against the timesheet app's own client list.
  const result = await getTimesheetFeed(from, to);
  if (!result.ok) {
    return list.map((a) => ({ ...a, timesheet: { ...a.timesheet, state: result.reason } }));
  }
  const { feed } = result;
  const byChild = new Map(children.map((c) => [c.id, resolveLink(c, feed.clients)]));

  return list.map((a) => {
    const link = byChild.get(a.clientId) ?? { client: null, how: null };
    const base = a.timesheet;
    if (base.services.length === 0) {
      return { ...a, timesheet: { ...base, state: base.automatic ? "no_services" : "off" } as AuthorizationTimesheet };
    }
    if (!link.client) {
      return { ...a, timesheet: { ...base, state: "not_linked" } as AuthorizationTimesheet };
    }
    const ts = timesheetTotals(feed.rows, feed.invoices, {
      timesheetClientId: link.client.id,
      services: base.services,
      startDate: a.startDate,
      endDate: a.endDate,
    });
    const usedHours = round2(a.manual.usedHours + ts.usedHours);
    const billedHours = round2(a.manual.billedHours + ts.invoicedHours);
    return {
      ...a,
      usedHours,
      billedHours,
      unbilledHours: round2(usedHours - billedHours),
      billedAmount: round2(a.manual.billedAmount + ts.invoicedAmount),
      paidHours: ts.paidHours,
      paidAmount: ts.paidAmount,
      timesheet: {
        ...base,
        state: "ok",
        linkedName: link.client.name,
        linkedHow: link.how === "manual" || link.how === "name" ? link.how : null,
        totals: ts,
      } as AuthorizationTimesheet,
    };
  });
}
