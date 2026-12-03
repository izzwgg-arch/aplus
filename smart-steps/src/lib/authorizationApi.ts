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
  round2,
  storedToDateOnly,
  toHours,
  type AmountUnit,
} from "@/lib/authorizations";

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
  authNumber: string | null;
  notes: string | null;
  isActive: boolean;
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
    authNumber: optionalText(body.authNumber, 80),
    notes: optionalText(body.notes),
    isActive: body.isActive === undefined ? true : body.isActive !== false,
  };
}

export type UsageInput = { date: Date; hours: number; enteredAs: AmountUnit; note: string | null };

export function parseUsageBody(body: Record<string, unknown>, minutesPerUnit: number): UsageInput | string {
  if (!isDateOnly(body.date)) return "Date is required.";
  const amount = positiveAmount(body.amount);
  if (amount === null) return "Enter how many hours or units were used.";
  const enteredAs = normalizeUnit(body.enteredAs);
  return {
    date: dateOnlyToStored(body.date),
    hours: toHours(amount, enteredAs, minutesPerUnit),
    enteredAs,
    note: optionalText(body.note, 500),
  };
}

type AuthWithUsage = ClientAuthorization & { usage: ClientAuthorizationUsage[] };

export function serializeAuthorization(a: AuthWithUsage) {
  const usedHours = round2(a.usage.reduce((sum, u) => sum + u.hours, 0));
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
    authNumber: a.authNumber,
    notes: a.notes,
    isActive: a.isActive,
    usedHours,
    usage: [...a.usage]
      .sort((x, y) => y.date.getTime() - x.date.getTime() || y.createdAt.getTime() - x.createdAt.getTime())
      .map((u) => ({
        id: u.id,
        date: storedToDateOnly(u.date),
        hours: u.hours,
        enteredAs: normalizeUnit(u.enteredAs),
        note: u.note,
      })),
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export type SerializedAuthorization = ReturnType<typeof serializeAuthorization>;
