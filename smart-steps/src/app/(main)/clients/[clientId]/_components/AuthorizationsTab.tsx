"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Link from "next/link";
import { Edit2, Plus, Power, ShieldCheck, Trash2, X, Clock, ChevronDown, ChevronUp, Info, Receipt, FileSpreadsheet, AlertTriangle, FileUp, Loader2, CalendarRange } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { EDIT_PERMISSION } from "@/lib/authorizationAccess";
import { clinicDayKey } from "@/lib/clinicTime";
import {
  authorizationStatus,
  counterpartAmount,
  dateOnlyToStored,
  DEFAULT_MINUTES_PER_UNIT,
  formatHours,
  formatMoney,
  formatUnits,
  hoursToUnits,
  mostUrgentStatus,
  periodBreakdown,
  round2,
  suggestedBilledAmount,
  type AmountUnit,
  type AuthStatus,
  type AuthStatusTone,
} from "@/lib/authorizations";
import type { ParsedLetter } from "@/lib/authorizationLetter";
import {
  defaultServicesFor,
  isPaidStatus,
  nameSimilarity,
  parseServiceChoice,
  serviceLabel,
  TIMESHEET_OFF,
  TIMESHEET_SERVICES,
  type TimesheetGroup,
  type TimesheetTotals,
} from "@/lib/timesheetUsage";

/* ── Types (mirror serializeAuthorization in src/lib/authorizationApi.ts) ── */

export type UsageEntry = {
  id: string;
  codeId: string;
  date: string;
  hours: number;
  enteredAs: AmountUnit;
  note: string | null;
  billed: boolean;
  billedDate: string | null;
  billedAmount: number | null;
};

type Numbers = {
  /** Combined: hand-entered lines + timesheet app. */
  usedHours: number;
  billedHours: number;
  unbilledHours: number;
  billedAmount: number;
  paidHours: number;
  paidAmount: number;
};

export type CodeTimesheet = {
  state: "ok" | "not_linked" | "off" | "no_services" | "shared" | "unavailable" | "not_configured";
  services: string[];
  automatic: boolean;
  shared: { service: string; countedUnder: string }[];
  linkedName: string | null;
  linkedHow: "manual" | "name" | null;
  totals: TimesheetTotals | null;
};

export type AuthCode = Numbers & {
  id: string;
  cptCode: string | null;
  serviceType: string | null;
  authorizedHours: number;
  enteredAs: AmountUnit;
  minutesPerUnit: number;
  ratePerUnit: number | null;
  timesheetServices: string | null;
  /** Weekly limit in hours from the insurer; null = only a total. */
  weeklyHours: number | null;
  /** Hand-entered lines only. */
  manual: { usedHours: number; billedHours: number; unbilledHours: number; billedAmount: number; unbilledCount: number };
  timesheet: CodeTimesheet;
};

export type Authorization = Numbers & {
  id: string;
  clientId: string;
  startDate: string;
  endDate: string;
  authNumber: string | null;
  notes: string | null;
  isActive: boolean;
  /** Sum over codes. */
  authorizedHours: number;
  codes: AuthCode[];
  usage: UsageEntry[];
};

export type CodeForm = {
  /** React key only. */
  key: string;
  /** Existing code's id when editing; null for a new line. */
  id: string | null;
  cptCode: string;
  serviceType: string;
  hours: string;
  units: string;
  /** Which of hours/units was typed last — that one is sent. */
  enteredAs: AmountUnit;
  minutesPerUnit: string;
  ratePerUnit: string;
  /** "" = automatic from the CPT code, "NONE" = off, else comma list. */
  timesheetServices: string;
  /** Hours per week; "" = no weekly limit. */
  weeklyHours: string;
  /** Shown under the line when it was filled from a letter and a number does not add up. */
  letterWarning?: string | null;
};

export type AuthForm = {
  startDate: string;
  endDate: string;
  authNumber: string;
  notes: string;
  isActive: boolean;
  codes: CodeForm[];
};

type UsageForm = {
  codeId: string;
  date: string;
  hours: string;
  units: string;
  enteredAs: AmountUnit;
  note: string;
  billed: boolean;
  billedDate: string;
  billedAmount: string;
};

const SERVICE_TYPE_SUGGESTIONS = [
  "Direct therapy (RBT)",
  "Supervision (BCBA)",
  "Assessment",
  "Parent training",
  "Group therapy",
];

/** The ABA CPT codes, with the service wording a new line is filled with. */
export const CPT_SUGGESTIONS = [
  { code: "97151", label: "Behavior identification assessment", service: "Assessment" },
  { code: "97152", label: "Supporting assessment", service: "Supporting assessment" },
  { code: "97153", label: "Adaptive behavior treatment by protocol (RBT)", service: "Direct therapy (RBT)" },
  { code: "97154", label: "Group treatment by protocol", service: "Group therapy" },
  { code: "97155", label: "Treatment with protocol modification (BCBA)", service: "Supervision (BCBA)" },
  { code: "97156", label: "Family / caregiver guidance", service: "Parent training" },
  { code: "97157", label: "Multiple-family group guidance", service: "Group parent training" },
  { code: "97158", label: "Group treatment with protocol modification", service: "Group therapy (BCBA)" },
];

const TONE_BADGE: Record<AuthStatusTone, string> = {
  green: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
  amber: "bg-amber-500/15 text-amber-500 border-amber-500/30",
  red: "bg-red-500/15 text-red-500 border-red-500/30",
  blue: "bg-sky-500/15 text-sky-500 border-sky-500/30",
  gray: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
};

const TONE_BAR: Record<AuthStatusTone, string> = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  blue: "bg-sky-500",
  gray: "bg-zinc-500",
};

export const API = (clientId: string) => `/smart-steps/api/clients/${clientId}/authorizations`;

/* ── Helpers ── */

function fmtDay(dateOnly: string) {
  return dateOnlyToStored(dateOnly).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "97153 · Direct therapy (RBT)", or whichever half exists. */
export function codeTitle(c: { cptCode: string | null; serviceType: string | null }) {
  return [c.cptCode, c.serviceType].filter(Boolean).join(" · ") || "Code";
}

/** Status of one code: the authorization's dates with this code's hours. */
export function codeStatus(a: Authorization, c: AuthCode, today: string) {
  return authorizationStatus(
    { startDate: a.startDate, endDate: a.endDate, isActive: a.isActive, authorizedHours: c.authorizedHours, usedHours: c.usedHours },
    today,
  );
}

/** The authorization's status: its most urgent code's, named when there are several. */
export function authStatus(a: Authorization, today: string): AuthStatus {
  const per = a.codes.map((c) => ({ c, s: codeStatus(a, c, today) }));
  const worst = mostUrgentStatus(per.map((p) => p.s));
  const owner = per.find((p) => p.s === worst);
  const codeSpecific = ["over", "used_up", "low", "expired_over"].includes(worst.key);
  if (a.codes.length > 1 && owner && codeSpecific) {
    return { ...worst, label: `${owner.c.cptCode || owner.c.serviceType || "A code"}: ${worst.label}` };
  }
  return worst;
}

let keySeq = 0;
const nextKey = () => `code-${++keySeq}`;

export function emptyCodeForm(cpt?: (typeof CPT_SUGGESTIONS)[number]): CodeForm {
  return {
    key: nextKey(),
    id: null,
    cptCode: cpt?.code ?? "",
    serviceType: cpt?.service ?? "",
    hours: "",
    units: "",
    enteredAs: "UNITS",
    minutesPerUnit: String(DEFAULT_MINUTES_PER_UNIT),
    ratePerUnit: "",
    timesheetServices: "",
    weeklyHours: "",
  };
}

export function emptyAuthForm(): AuthForm {
  return { startDate: "", endDate: "", authNumber: "", notes: "", isActive: true, codes: [emptyCodeForm()] };
}

export function formFromAuth(a: Authorization): AuthForm {
  return {
    startDate: a.startDate,
    endDate: a.endDate,
    authNumber: a.authNumber ?? "",
    notes: a.notes ?? "",
    isActive: a.isActive,
    codes: a.codes.map((c) => ({
      key: nextKey(),
      id: c.id,
      cptCode: c.cptCode ?? "",
      serviceType: c.serviceType ?? "",
      hours: String(round2(c.authorizedHours)),
      units: String(round2(hoursToUnits(c.authorizedHours, c.minutesPerUnit))),
      enteredAs: c.enteredAs,
      minutesPerUnit: String(c.minutesPerUnit),
      ratePerUnit: c.ratePerUnit != null ? String(c.ratePerUnit) : "",
      timesheetServices: c.timesheetServices ?? "",
      weeklyHours: c.weeklyHours != null ? String(c.weeklyHours) : "",
    })),
  };
}

/** The request body for POST / PATCH of an authorization. */
export function authPayload(f: AuthForm) {
  return {
    startDate: f.startDate,
    endDate: f.endDate,
    authNumber: f.authNumber,
    notes: f.notes,
    isActive: f.isActive,
    codes: f.codes.map((c) => ({
      id: c.id,
      cptCode: c.cptCode,
      serviceType: c.serviceType,
      amount: c.enteredAs === "UNITS" ? c.units : c.hours,
      enteredAs: c.enteredAs,
      minutesPerUnit: c.minutesPerUnit,
      ratePerUnit: c.ratePerUnit,
      timesheetServices: c.timesheetServices,
      weeklyHours: c.weeklyHours,
    })),
  };
}

/* ── Filling the form from an insurance letter ── */

export type LetterResult = ParsedLetter & { method: "text" | "ocr"; pages: number; ocrPages: number; notes: string };

/** The form with everything the letter gave; anything it did not give is kept. */
export function formFromLetter(prev: AuthForm, p: LetterResult): AuthForm {
  const codes: CodeForm[] = p.codes.map((c) => {
    const mpu = c.minutesPerUnit || DEFAULT_MINUTES_PER_UNIT;
    const known = CPT_SUGGESTIONS.find((x) => x.code === c.cptCode);
    const byUnits = c.units !== null;
    const amount = byUnits ? String(c.units) : c.totalHours !== null ? String(c.totalHours) : "";
    return {
      ...emptyCodeForm(),
      cptCode: c.cptCode,
      serviceType: c.serviceType || known?.service || "",
      units: byUnits ? amount : counterpartAmount(amount, "HOURS", mpu),
      hours: byUnits ? counterpartAmount(amount, "UNITS", mpu) : amount,
      enteredAs: byUnits ? "UNITS" : "HOURS",
      minutesPerUnit: String(mpu),
      weeklyHours: c.weeklyHours !== null ? String(c.weeklyHours) : "",
      letterWarning: c.warning,
    };
  });
  return {
    ...prev,
    startDate: p.startDate ?? prev.startDate,
    endDate: p.endDate ?? prev.endDate,
    authNumber: p.authNumber ?? prev.authNumber,
    notes: prev.notes.trim() ? `${prev.notes.trim()}
${p.notes}` : p.notes,
    codes: codes.length > 0 ? codes : prev.codes,
  };
}

export async function send(url: string, method: string, body?: unknown): Promise<Authorization> {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error === "Forbidden" ? "You don't have permission to change authorizations." : data.error || "Request failed");
  return data as Authorization;
}

/* ── Small pieces ── */

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-zinc-500">{hint}</span>}
    </label>
  );
}

/**
 * Hours and Units side by side. Typing in either fills the other; whichever
 * was typed last is what gets saved (`enteredAs`).
 */
function HoursUnitsInputs({
  hours,
  units,
  minutesPerUnit,
  onChange,
  size = "w-full",
}: {
  hours: string;
  units: string;
  minutesPerUnit: number;
  onChange: (v: { hours: string; units: string; enteredAs: AmountUnit }) => void;
  size?: string;
}) {
  return (
    <>
      <Field label="Hours">
        <input
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          className={`field-input text-sm ${size}`}
          value={hours}
          onChange={(e) =>
            onChange({ hours: e.target.value, units: counterpartAmount(e.target.value, "HOURS", minutesPerUnit), enteredAs: "HOURS" })
          }
        />
      </Field>
      <Field label="Units">
        <input
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          className={`field-input text-sm ${size}`}
          value={units}
          onChange={(e) =>
            onChange({ units: e.target.value, hours: counterpartAmount(e.target.value, "UNITS", minutesPerUnit), enteredAs: "UNITS" })
          }
        />
      </Field>
    </>
  );
}

function HoursAndUnits({ hours, minutesPerUnit, className }: { hours: number; minutesPerUnit: number; className?: string }) {
  return (
    <span className={className}>
      {formatHours(hours)}
      <span className="block text-[11px] font-normal text-zinc-500">{formatUnits(hoursToUnits(hours, minutesPerUnit))}</span>
    </span>
  );
}

/** Which timesheet-app services count toward one code. */
function TimesheetServicesField({
  value,
  cptCode,
  serviceType,
  onChange,
}: {
  value: string;
  cptCode: string;
  serviceType: string;
  onChange: (v: string) => void;
}) {
  const choice = parseServiceChoice(value);
  const mode = choice === "auto" ? "auto" : choice === "off" ? "off" : "custom";
  const auto = defaultServicesFor(cptCode || null, serviceType || null);
  const picked = Array.isArray(choice) ? choice : auto;
  const autoText = auto.length
    ? auto.map(serviceLabel).join(" + ")
    : cptCode.trim() || serviceType.trim()
      ? "nothing for this code"
      : "enter a CPT code";

  return (
    <div>
      <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
        <FileSpreadsheet className="h-3.5 w-3.5" /> Hours from the timesheet app
      </p>
      <select
        className="field-input w-full text-sm"
        value={mode}
        onChange={(e) => {
          const m = e.target.value;
          onChange(m === "auto" ? "" : m === "off" ? TIMESHEET_OFF : (auto.length ? auto : ["DirectCare"]).join(","));
        }}
      >
        <option value="auto">Automatic from the code: {autoText}</option>
        <option value="custom">Choose which services count…</option>
        <option value="off">Don&apos;t pull from timesheets</option>
      </select>
      {mode === "custom" && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {TIMESHEET_SERVICES.map((svc) => (
            <label key={svc.key} className="flex items-center gap-1.5 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={picked.includes(svc.key)}
                onChange={(e) => {
                  const next = e.target.checked ? [...picked, svc.key] : picked.filter((k) => k !== svc.key);
                  onChange(next.length ? next.join(",") : TIMESHEET_OFF);
                }}
              />
              {svc.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Authorization form ── */

function CodeLine({
  line,
  index,
  canRemove,
  onChange,
  onRemove,
}: {
  line: CodeForm;
  index: number;
  canRemove: boolean;
  onChange: (next: CodeForm) => void;
  onRemove: () => void;
}) {
  const mpu = Number(line.minutesPerUnit) || DEFAULT_MINUTES_PER_UNIT;
  const set = <K extends keyof CodeForm>(k: K, v: CodeForm[K]) => onChange({ ...line, [k]: v });
  return (
    <div className="space-y-3 rounded-xl border border-[var(--glass-border)] p-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[7rem_minmax(0,1fr)_6.5rem_6.5rem_auto] sm:items-end">
        <Field label={`CPT code ${index + 1}`}>
          <input
            className="field-input w-full text-sm"
            list="auth-cpt-codes"
            placeholder="e.g. 97153"
            value={line.cptCode}
            onChange={(e) => {
              const code = e.target.value;
              const known = CPT_SUGGESTIONS.find((c) => c.code === code.trim());
              onChange({ ...line, cptCode: code, serviceType: line.serviceType || known?.service || "" });
            }}
          />
        </Field>
        <Field label="Service">
          <input
            className="field-input w-full text-sm"
            list="auth-service-types"
            placeholder="e.g. Direct therapy (RBT)"
            value={line.serviceType}
            onChange={(e) => set("serviceType", e.target.value)}
          />
        </Field>
        <HoursUnitsInputs
          hours={line.hours}
          units={line.units}
          minutesPerUnit={mpu}
          onChange={(v) => onChange({ ...line, ...v, letterWarning: null })}
        />
        <div className="flex items-end justify-end pb-1 sm:pb-1.5">
          {canRemove && (
            <button type="button" onClick={onRemove} title="Remove this code" className="rounded-lg p-1.5 text-zinc-500 hover:text-red-500">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {line.letterWarning && (
        <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-600 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {line.letterWarning}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[7rem_8rem_8rem_minmax(0,1fr)] sm:items-start">
        <Field label="Minutes per unit">
          <input
            type="number"
            min="1"
            max="240"
            className="field-input w-full text-sm"
            value={line.minutesPerUnit}
            onChange={(e) => {
              const next = e.target.value;
              const m = Number(next) || DEFAULT_MINUTES_PER_UNIT;
              // Keep what was typed; recompute the other one.
              onChange(
                line.enteredAs === "UNITS"
                  ? { ...line, minutesPerUnit: next, hours: counterpartAmount(line.units, "UNITS", m) }
                  : { ...line, minutesPerUnit: next, units: counterpartAmount(line.hours, "HOURS", m) },
              );
            }}
          />
        </Field>
        <Field label="Rate per unit ($)">
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            className="field-input w-full text-sm"
            placeholder="Optional"
            value={line.ratePerUnit}
            onChange={(e) => set("ratePerUnit", e.target.value)}
          />
        </Field>
        <Field label="Weekly limit (hrs)" hint={line.weeklyHours ? `${counterpartAmount(line.weeklyHours, "HOURS", mpu) || "—"} units a week` : "If the insurer gives one"}>
          <input
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            className="field-input w-full text-sm"
            placeholder="e.g. 32"
            value={line.weeklyHours}
            onChange={(e) => set("weeklyHours", e.target.value)}
          />
        </Field>
        <div className="col-span-2 sm:col-span-1">
          <TimesheetServicesField
            value={line.timesheetServices}
            cptCode={line.cptCode}
            serviceType={line.serviceType}
            onChange={(v) => set("timesheetServices", v)}
          />
        </div>
      </div>
    </div>
  );
}

const LETTER_API = "/smart-steps/api/authorizations/read-letter";

function fmtDob(dateOnly: string) {
  const [y, m, d] = dateOnly.split("-");
  return `${m}/${d}/${y}`;
}

/**
 * "Fill from insurance letter": uploads the letter, which the server reads
 * (OCR for a scan) and returns as form values. Nothing is saved here — the
 * form is filled and the person checks it before pressing Add.
 */
function LetterReader({ clientName, onRead }: { clientName?: string | null; onRead: (r: LetterResult) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(LetterResult & { fileName: string }) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function read(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(LETTER_API, { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error === "Forbidden" ? "You don't have permission to add authorizations." : data.error || "The letter could not be read.",
        );
      }
      const r = data as LetterResult;
      setResult({ ...r, fileName: file.name });
      onRead(r);
      if (r.codes.length > 0) toast.success(`Filled in ${r.codes.length} code${r.codes.length === 1 ? "" : "s"} from the letter. Check them before saving.`);
      else toast.warning("The letter was read, but no codes were found in it.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The letter could not be read.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const similarity = result?.memberName && clientName ? nameSimilarity(result.memberName, clientName) : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-[var(--accent-cyan)]/40 px-3 py-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-cyan)]/50 px-3 py-1.5 text-sm font-medium text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)]/10 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
          {busy ? "Reading the letter…" : result ? "Read another letter" : "Fill from insurance letter"}
        </button>
        <span className="text-[11px] text-zinc-500">
          {busy
            ? "A scanned letter can take up to a minute."
            : "PDF or photo of the approval. It is read on our server and not kept."}
        </span>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void read(file);
          }}
        />
      </div>
      {error && (
        <p className="flex items-start gap-1.5 text-xs text-red-500">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {result && (
        <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/5 px-3 py-2.5 text-xs text-zinc-300">
          <p>
            <span className="font-medium text-zinc-100">Read from “{result.fileName}”</span>
            {[result.payer, result.coverage].filter(Boolean).length > 0 && <> · {[result.payer, result.coverage].filter(Boolean).join(" · ")}</>}
            <span className="text-zinc-500">
              {" "}· {result.method === "ocr" ? `scanned, read by text recognition (${result.ocrPages} of ${result.pages} pages)` : "text letter"}
            </span>
          </p>
          {result.memberName && (
            <p
              className={
                similarity === null || similarity === 1
                  ? "text-zinc-400"
                  : similarity >= 0.75
                    ? "text-amber-500"
                    : "font-medium text-red-500"
              }
            >
              Letter is for {result.memberName}
              {result.memberDob && <> (DOB {fmtDob(result.memberDob)})</>}
              {similarity !== null && similarity < 1 && clientName && (
                <>
                  {" "}— {similarity >= 0.75 ? "check this is" : "this is NOT"} {clientName}.
                  {similarity < 0.75 && " Make sure you are adding it to the right child."}
                </>
              )}
            </p>
          )}
          {result.notApproved.length > 0 && (
            <p className="text-zinc-400">
              Requested but not approved (left out):{" "}
              {result.notApproved.map((n) => [n.cptCode, n.serviceType].filter(Boolean).join(" ")).join(", ")}
            </p>
          )}
          {result.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-amber-500">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w}
            </p>
          ))}
          <p className="text-zinc-500">Check every date and number against the letter. Nothing is saved until you press “Add authorization”.</p>
        </div>
      )}
    </div>
  );
}

export function AuthorizationForm({
  initial,
  isEdit,
  saving,
  onSave,
  onCancel,
  clientName,
}: {
  initial: AuthForm;
  isEdit: boolean;
  saving: boolean;
  onSave: (f: AuthForm) => void;
  onCancel: () => void;
  /** The child the authorization is for — checked against the name on an uploaded letter. */
  clientName?: string | null;
}) {
  const [f, setF] = useState<AuthForm>(initial);
  const set = <K extends keyof AuthForm>(k: K, v: AuthForm[K]) => setF((prev) => ({ ...prev, [k]: v }));
  const setLine = (key: string, next: CodeForm) =>
    setF((prev) => ({ ...prev, codes: prev.codes.map((c) => (c.key === key ? next : c)) }));
  const addLine = (cpt?: (typeof CPT_SUGGESTIONS)[number]) =>
    setF((prev) => {
      // Fill an untouched blank line before adding another.
      const blank = prev.codes.findIndex((c) => !c.id && !c.cptCode.trim() && !c.serviceType.trim() && !c.hours && !c.units);
      if (cpt && blank !== -1) {
        const codes = [...prev.codes];
        codes[blank] = { ...emptyCodeForm(cpt), key: codes[blank].key };
        return { ...prev, codes };
      }
      return { ...prev, codes: [...prev.codes, emptyCodeForm(cpt)] };
    });

  const used = new Set(f.codes.map((c) => c.cptCode.trim()));
  const notYetAdded = CPT_SUGGESTIONS.filter((c) => !used.has(c.code));

  return (
    <div className="glass-card space-y-4 border-[var(--accent-cyan)]/30 p-5">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-zinc-100">{isEdit ? "Edit authorization" : "New authorization"}</h4>
        <button type="button" onClick={onCancel} className="rounded-lg p-1.5 text-zinc-500 hover:text-zinc-300" title="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      {!isEdit && <LetterReader clientName={clientName} onRead={(r) => setF((prev) => formFromLetter(prev, r))} />}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Start date *">
          <input type="date" className="field-input w-full text-sm" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </Field>
        <Field label="End date *">
          <input type="date" className="field-input w-full text-sm" value={f.endDate} onChange={(e) => set("endDate", e.target.value)} />
        </Field>
        <Field label="Authorization #">
          <input className="field-input w-full text-sm" placeholder="Optional" value={f.authNumber} onChange={(e) => set("authNumber", e.target.value)} />
        </Field>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Approved codes</p>
          <p className="text-[11px] text-zinc-500">Type hours or units — the other fills in. 1 unit is usually 15 minutes.</p>
        </div>
        {f.codes.map((line, i) => (
          <CodeLine
            key={line.key}
            line={line}
            index={i}
            canRemove={f.codes.length > 1}
            onChange={(next) => setLine(line.key, next)}
            onRemove={() => setF((prev) => ({ ...prev, codes: prev.codes.filter((c) => c.key !== line.key) }))}
          />
        ))}
        <datalist id="auth-cpt-codes">
          {CPT_SUGGESTIONS.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
        </datalist>
        <datalist id="auth-service-types">
          {SERVICE_TYPE_SUGGESTIONS.map((x) => <option key={x} value={x} />)}
        </datalist>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-xs text-zinc-500">Add a code:</span>
          {notYetAdded.map((c) => (
            <button
              key={c.code}
              type="button"
              title={c.label}
              onClick={() => addLine(c)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--glass-border)] px-2.5 py-1 text-xs text-zinc-300 hover:border-[var(--accent-cyan)]/50 hover:text-[var(--accent-cyan)]"
            >
              <Plus className="h-3 w-3" /> {c.code} <span className="text-zinc-500">{c.service}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => addLine()}
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--glass-border)] px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <Plus className="h-3 w-3" /> Other
          </button>
        </div>
      </div>

      <Field label="Notes">
        <textarea className="field-input w-full text-sm" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
      </Field>
      {isEdit && (
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input type="checkbox" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
          Active
        </label>
      )}
      <p className="text-[11px] text-zinc-500">
        Timesheet hours for this child inside the authorization dates count as used; hours on an invoice count as billed,
        and hours the insurance paid (from the files uploaded in the timesheet app), or on a paid invoice, as paid.
      </p>

      <div className="flex gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => onSave(f)}
          className="rounded-lg bg-[var(--accent-cyan)] px-4 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Saving…" : isEdit ? "Save changes" : "Add authorization"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-[var(--glass-border)] px-4 py-2 text-sm text-zinc-300 hover:bg-white/5">
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ── Hours added by hand ── */

function UsageSection({
  clientId,
  auth,
  canEdit,
  onChanged,
}: {
  clientId: string;
  auth: Authorization;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const today = clinicDayKey(new Date());
  const codeById = new Map(auth.codes.map((c) => [c.id, c]));
  const blank = (): UsageForm => ({
    codeId: auth.codes[0]?.id ?? "",
    date: today,
    hours: "",
    units: "",
    enteredAs: "UNITS",
    note: "",
    billed: false,
    billedDate: today,
    billedAmount: "",
  });
  const codeOf = (f: UsageForm) => codeById.get(f.codeId) ?? auth.codes[0];
  /** Hours the form stands for, or null while it is blank/invalid. */
  const formHours = (f: UsageForm): number | null => {
    const n = Number(f.hours);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const suggestion = (f: UsageForm): number | null => {
    const h = formHours(f);
    const c = codeOf(f);
    return h === null || !c ? null : suggestedBilledAmount(h, c.minutesPerUnit, c.ratePerUnit);
  };
  const [form, setForm] = useState<UsageForm | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const base = `${API(clientId)}/${auth.id}/usage`;
  const save = useMutation({
    mutationFn: (f: UsageForm) => {
      const body = {
        codeId: f.codeId,
        date: f.date,
        amount: f.enteredAs === "UNITS" ? f.units : f.hours,
        enteredAs: f.enteredAs,
        note: f.note,
        billed: f.billed,
        billedDate: f.billedDate,
        billedAmount: f.billedAmount,
      };
      return editingId ? send(`${base}/${editingId}`, "PATCH", body) : send(base, "POST", body);
    },
    onSuccess: () => {
      toast.success(editingId ? "Entry updated" : "Hours added");
      setForm(null);
      setEditingId(null);
      onChanged();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => send(`${base}/${id}`, "DELETE"),
    onSuccess: () => {
      toast.success("Entry removed");
      onChanged();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove"),
  });

  const formCode = form ? codeOf(form) : undefined;
  const formMpu = formCode?.minutesPerUnit ?? DEFAULT_MINUTES_PER_UNIT;

  return (
    <div className="mt-4 border-t border-[var(--glass-border)] pt-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Added by hand</p>
        {canEdit && !form && (
          <button
            type="button"
            onClick={() => { setEditingId(null); setForm(blank()); }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)]/10"
          >
            <Plus className="h-3.5 w-3.5" /> Add hours used
          </button>
        )}
      </div>

      {form && (
        <div className="mb-3 space-y-3 rounded-xl border border-[var(--accent-cyan)]/30 p-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,12rem)_auto_6.5rem_6.5rem] sm:items-end">
            <Field label="Code">
              <select
                className="field-input w-full text-sm"
                value={form.codeId}
                onChange={(e) => {
                  const next = codeById.get(e.target.value);
                  const mpu = next?.minutesPerUnit ?? DEFAULT_MINUTES_PER_UNIT;
                  // Units mean different hours under a different unit length.
                  setForm(
                    form.enteredAs === "UNITS"
                      ? { ...form, codeId: e.target.value, hours: counterpartAmount(form.units, "UNITS", mpu) }
                      : { ...form, codeId: e.target.value, units: counterpartAmount(form.hours, "HOURS", mpu) },
                  );
                }}
              >
                {auth.codes.map((c) => <option key={c.id} value={c.id}>{codeTitle(c)}</option>)}
              </select>
            </Field>
            <Field label="Date">
              <input type="date" className="field-input w-full text-sm" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </Field>
            <HoursUnitsInputs
              hours={form.hours}
              units={form.units}
              minutesPerUnit={formMpu}
              onChange={(v) => setForm({ ...form, ...v })}
            />
          </div>
          <Field label="Note">
            <input className="field-input w-full text-sm" placeholder="Optional, e.g. week of Nov 3" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={form.billed}
                onChange={(e) => {
                  const billed = e.target.checked;
                  const sug = suggestion(form);
                  setForm({
                    ...form,
                    billed,
                    billedDate: form.billedDate || today,
                    billedAmount: billed && !form.billedAmount && sug !== null ? sug.toFixed(2) : form.billedAmount,
                  });
                }}
              />
              Billed to insurance
            </label>
            {form.billed && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[auto_auto_1fr] sm:items-end">
                <Field label="Billed on">
                  <input
                    type="date"
                    className="field-input w-full text-sm"
                    value={form.billedDate}
                    onChange={(e) => setForm({ ...form, billedDate: e.target.value })}
                  />
                </Field>
                <Field label="Billed amount ($)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    className="field-input w-32 text-sm"
                    placeholder="Optional"
                    value={form.billedAmount}
                    onChange={(e) => setForm({ ...form, billedAmount: e.target.value })}
                  />
                </Field>
                {(() => {
                  const sug = suggestion(form);
                  return sug !== null && formCode?.ratePerUnit != null ? (
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, billedAmount: sug.toFixed(2) })}
                      className="justify-self-start pb-2 text-xs text-[var(--accent-cyan)] hover:underline"
                    >
                      Use {formatMoney(sug)} ({formatUnits(hoursToUnits(formHours(form) ?? 0, formMpu))} × {formatMoney(formCode.ratePerUnit)})
                    </button>
                  ) : null;
                })()}
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate(form)}
              className="rounded-lg bg-[var(--accent-cyan)] px-3 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
            >
              {editingId ? "Save" : "Add"}
            </button>
            <button type="button" onClick={() => { setForm(null); setEditingId(null); }} className="rounded-lg border border-[var(--glass-border)] px-3 py-2 text-sm text-zinc-300">
              Cancel
            </button>
          </div>
        </div>
      )}

      {auth.usage.length === 0 ? (
        <p className="text-xs text-zinc-500">None. Use this only for hours that are not on a timesheet.</p>
      ) : (
        <ul className="divide-y divide-[var(--glass-border)]">
          {auth.usage.map((u) => {
            const code = codeById.get(u.codeId);
            const mpu = code?.minutesPerUnit ?? DEFAULT_MINUTES_PER_UNIT;
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-28 shrink-0 text-zinc-400">{fmtDay(u.date)}</span>
                <span className="w-20 shrink-0 text-xs font-medium text-zinc-300">{code?.cptCode || code?.serviceType || "—"}</span>
                <span className="w-36 shrink-0 font-medium text-zinc-200">
                  {formatHours(u.hours)}
                  <span className="ml-1 text-xs font-normal text-zinc-500">({formatUnits(hoursToUnits(u.hours, mpu))})</span>
                </span>
                <span className="w-44 shrink-0">
                  {u.billed ? (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-500"
                      title={u.billedDate ? `Billed ${fmtDay(u.billedDate)}` : "Billed"}
                    >
                      <Receipt className="h-3 w-3" />
                      Billed{u.billedDate ? ` ${fmtDay(u.billedDate).replace(/, \d{4}$/, "")}` : ""}
                      {u.billedAmount != null && <> · {formatMoney(u.billedAmount)}</>}
                    </span>
                  ) : (
                    <span className="inline-flex rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-500">
                      Not billed
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-zinc-500">{u.note}</span>
                {canEdit && (
                  <span className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      title="Edit entry"
                      onClick={() => {
                        setEditingId(u.id);
                        setForm({
                          codeId: u.codeId,
                          date: u.date,
                          hours: String(round2(u.hours)),
                          units: String(round2(hoursToUnits(u.hours, mpu))),
                          enteredAs: u.enteredAs,
                          note: u.note ?? "",
                          billed: u.billed,
                          billedDate: u.billedDate ?? today,
                          billedAmount: u.billedAmount != null ? u.billedAmount.toFixed(2) : "",
                        });
                      }}
                      className="rounded p-1 text-zinc-500 hover:text-zinc-300"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Remove entry"
                      onClick={() => {
                        if (confirm(`Remove ${formatHours(u.hours)} on ${fmtDay(u.date)}?`)) remove.mutate(u.id);
                      }}
                      className="rounded p-1 text-zinc-500 hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ── Hours from the timesheet app ── */

function invoiceChip(g: TimesheetGroup) {
  // What the insurance really paid says more than the invoice's own status.
  if (g.insurancePaidHours > 0) {
    return g.insurancePaidHours >= g.hours - 0.01
      ? { text: "Paid by insurance", cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-500" }
      : { text: `${formatHours(g.insurancePaidHours)} paid`, cls: "border-sky-500/30 bg-sky-500/15 text-sky-500" };
  }
  if (!g.invoiceId) {
    return { text: "Not invoiced yet", cls: "border-amber-500/30 bg-amber-500/15 text-amber-500" };
  }
  if (isPaidStatus(g.invoiceStatus)) {
    return {
      text: `Paid${g.lastPaymentDate ? ` ${fmtDay(g.lastPaymentDate).replace(/, \d{4}$/, "")}` : ""}`,
      cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-500",
    };
  }
  if (g.invoiceStatus === "PARTIALLY_PAID") {
    return { text: "Partly paid", cls: "border-sky-500/30 bg-sky-500/15 text-sky-500" };
  }
  return { text: "Invoiced, not paid", cls: "border-sky-500/30 bg-sky-500/15 text-sky-500" };
}

/** Where each code's timesheet hours come from, or why there are none. */
export function TimesheetSourceNote({ auth }: { auth: Authorization }) {
  const { can } = usePermissions();
  const states = new Set(auth.codes.map((c) => c.timesheet.state));
  const label = (c: AuthCode) => c.cptCode || c.serviceType || "Code";
  const ok = auth.codes.filter((c) => c.timesheet.state === "ok");
  const lines: React.ReactNode[] = [];

  if (states.has("not_linked")) {
    lines.push(
      <p key="nl" className="flex items-center gap-1.5 text-[11px] text-amber-500">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        This child isn&apos;t linked to the timesheet app yet, so only hours added by hand are counted.{" "}
        {can(EDIT_PERMISSION) ? (
          <Link href="/authorizations?links=1" className="underline">Link children</Link>
        ) : (
          "Ask an admin to link them."
        )}
      </p>,
    );
  }
  if (states.has("unavailable")) {
    lines.push(
      <p key="un" className="flex items-center gap-1.5 text-[11px] text-amber-500">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        The timesheet app couldn&apos;t be reached just now. Showing hours added by hand only; try again in a minute.
      </p>,
    );
  }
  if (ok.length > 0) {
    lines.push(
      <p key="ok" className="flex items-start gap-1.5 text-[11px] text-zinc-500">
        <FileSpreadsheet className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>
          Includes timesheet hours ({ok[0].timesheet.linkedName}):{" "}
          {ok.map((c) => `${label(c)} = ${c.timesheet.services.map(serviceLabel).join(" + ")}`).join("; ")}.
        </span>
      </p>,
    );
  }
  for (const c of auth.codes) {
    const t = c.timesheet;
    const text =
      t.state === "shared" && t.shared.length > 0
        ? `${label(c)}: ${t.shared.map((x) => serviceLabel(x.service)).join(" + ")} hours are counted under ${t.shared[0].countedUnder} on this authorization.`
        : t.state === "no_services"
          ? `${label(c)}: no timesheet service matches this code. Edit the authorization to choose which hours count.`
          : t.state === "off"
            ? `${label(c)}: not pulling from timesheets (hours added by hand only).`
            : null;
    if (text) {
      lines.push(
        <p key={c.id} className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Info className="h-3.5 w-3.5 shrink-0" />
          {text}
        </p>,
      );
    }
  }
  return lines.length ? <div className="space-y-0.5">{lines}</div> : null;
}

function TimesheetSection({ code }: { code: AuthCode }) {
  const t = code.timesheet.totals;
  if (!t) return null;
  return (
    <div className="mt-4 border-t border-[var(--glass-border)] pt-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {codeTitle(code)} · from the timesheet app ({code.timesheet.services.map(serviceLabel).join(" + ")})
      </p>
      {t.insurancePaidHours > 0 && (
        <p className="mb-2 text-xs text-emerald-500">
          Insurance paid {formatHours(t.insurancePaidHours)} · {formatMoney(t.insurancePaidAmount)}, from the files uploaded in
          the timesheet app.
        </p>
      )}
      {t.groups.length === 0 ? (
        <p className="text-xs text-zinc-500">No timesheet hours for this child in these dates yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--glass-border)]">
          {t.groups.map((g) => {
            const chip = invoiceChip(g);
            return (
              <li key={g.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-40 shrink-0 text-zinc-400">
                  {g.from === g.to ? fmtDay(g.from) : `${fmtDay(g.from).replace(/, \d{4}$/, "")} – ${fmtDay(g.to)}`}
                </span>
                <span className="w-32 shrink-0 font-medium text-zinc-200">
                  {formatHours(g.hours)}
                  <span className="ml-1 text-xs font-normal text-zinc-500">({formatUnits(hoursToUnits(g.hours, code.minutesPerUnit))})</span>
                </span>
                <span className="w-40 shrink-0">
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${chip.cls}`}>
                    {g.invoiceId && <Receipt className="h-3 w-3" />}
                    {chip.text}
                  </span>
                </span>
                <span className="min-w-[10rem] flex-1 text-zinc-500">
                  {g.invoiceNumber ? `Invoice ${g.invoiceNumber}` : `${g.days} day${g.days === 1 ? "" : "s"}`}
                  {g.amount !== null && g.amount > 0 && <> · {formatMoney(g.amount)}</>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ── One authorization card ── */

function CodeRow({ auth, code, today }: { auth: Authorization; code: AuthCode; today: string }) {
  const status = codeStatus(auth, code, today);
  const remaining = round2(code.authorizedHours - code.usedHours);
  const pct = code.authorizedHours > 0 ? Math.min(100, (code.usedHours / code.authorizedHours) * 100) : 0;
  const barTone: AuthStatusTone =
    remaining <= 0 ? "red" : status.tone === "gray" ? "gray" : remaining / code.authorizedHours < 0.2 ? "amber" : "green";
  const mpu = code.minutesPerUnit;
  return (
    <tr className="border-b border-[var(--glass-border)] align-top last:border-0">
      <td className="py-2.5 pr-3">
        <span className="font-medium text-zinc-100">{code.cptCode || "—"}</span>
        {code.serviceType && <span className="block text-xs text-zinc-500">{code.serviceType}</span>}
        <span className="block text-[11px] text-zinc-500">
          1 unit = {mpu} min{code.ratePerUnit != null && <> · {formatMoney(code.ratePerUnit)}/unit</>}
        </span>
        <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-zinc-500/20" title={`${Math.round(pct)}% used`}>
          <div className={`h-full rounded-full ${TONE_BAR[barTone]}`} style={{ width: `${pct}%` }} />
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200">
        <HoursAndUnits hours={code.authorizedHours} minutesPerUnit={mpu} />
        {code.weeklyHours != null && <span className="block text-[11px] text-zinc-500">{formatHours(code.weeklyHours)} a week</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200"><HoursAndUnits hours={code.usedHours} minutesPerUnit={mpu} /></td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200">
        <HoursAndUnits hours={code.billedHours} minutesPerUnit={mpu} />
        {code.billedAmount > 0 && <span className="block text-[11px] text-zinc-500">{formatMoney(code.billedAmount)}</span>}
      </td>
      <td className={`whitespace-nowrap px-3 py-2.5 text-right ${code.paidHours > 0 ? "text-emerald-500" : "text-zinc-200"}`}>
        <HoursAndUnits hours={code.paidHours} minutesPerUnit={mpu} />
        {code.paidAmount > 0 && <span className="block text-[11px] text-zinc-500">{formatMoney(code.paidAmount)}</span>}
      </td>
      <td
        className={`whitespace-nowrap px-3 py-2.5 text-right ${
          remaining <= 0 ? "text-red-500" : status.key === "low" ? "text-amber-500" : "text-zinc-200"
        }`}
      >
        {remaining < 0 && <span className="block text-[11px]">over by</span>}
        <HoursAndUnits hours={Math.abs(remaining)} minutesPerUnit={mpu} />
      </td>
      <td className="py-2.5 pl-3">
        <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_BADGE[status.tone]}`}>{status.label}</span>
      </td>
    </tr>
  );
}

/* ── Week / month breakdown ── */

/** Hours used per day on one code: timesheet days plus hand-entered lines. */
function dailyFor(auth: Authorization, code: AuthCode): Record<string, number> {
  const daily: Record<string, number> = { ...(code.timesheet.state === "ok" ? code.timesheet.totals?.daily ?? {} : {}) };
  for (const u of auth.usage) {
    if (u.codeId === code.id) daily[u.date] = round2((daily[u.date] ?? 0) + u.hours);
  }
  return daily;
}

const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthName = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function BreakdownSection({ auth }: { auth: Authorization }) {
  // Open on the first code with a weekly limit — that is what a week view is for.
  const [codeId, setCodeId] = useState((auth.codes.find((c) => c.weeklyHours != null) ?? auth.codes[0])?.id ?? "");
  const [by, setBy] = useState<"week" | "month">("week");
  const code = auth.codes.find((c) => c.id === codeId) ?? auth.codes[0];
  const today = clinicDayKey(new Date());
  const slices = useMemo(
    () =>
      code
        ? periodBreakdown({
            startDate: auth.startDate,
            endDate: auth.endDate,
            authorizedHours: code.authorizedHours,
            weeklyHours: code.weeklyHours,
            daily: dailyFor(auth, code),
            by,
          })
        : [],
    [auth, code, by],
  );
  if (!code) return null;
  const mpu = code.minutesPerUnit;
  const weekly = code.weeklyHours;
  const pastOver = slices.filter((x) => x.over && x.from <= today).length;
  const periodUsed = slices.length ? slices[slices.length - 1].cumulativeHours : 0;
  const unit = by === "week" ? "week" : "month";

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-[var(--glass-border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {auth.codes.length > 1 &&
            auth.codes.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCodeId(c.id)}
                className={`rounded-full border px-2.5 py-1 text-xs ${
                  c.id === code.id
                    ? "border-[var(--accent-cyan)]/60 bg-[var(--accent-cyan)]/10 text-[var(--accent-cyan)]"
                    : "border-[var(--glass-border)] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {c.cptCode || c.serviceType || "Code"}
              </button>
            ))}
        </div>
        <div className="inline-flex overflow-hidden rounded-lg border border-[var(--glass-border)] text-xs">
          {(["week", "month"] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBy(b)}
              className={`px-3 py-1 ${by === b ? "bg-[var(--accent-cyan)]/15 text-[var(--accent-cyan)]" : "text-zinc-400 hover:text-zinc-200"}`}
            >
              By {b}
            </button>
          ))}
        </div>
      </div>

      <p className="text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">{codeTitle(code)}</span> ·{" "}
        {weekly != null ? (
          <>
            weekly limit {formatHours(weekly)} ({formatUnits(hoursToUnits(weekly, mpu))}); {formatHours(code.authorizedHours)} for the whole
            period. A short first or last {unit} gets its share by days.
          </>
        ) : (
          <>no weekly limit — {formatHours(code.authorizedHours)} ({formatUnits(hoursToUnits(code.authorizedHours, mpu))}) for the whole period.</>
        )}
        {pastOver > 0 && (
          <span className="font-medium text-red-500">
            {" "}
            {pastOver} {unit}
            {pastOver === 1 ? "" : "s"} over.
          </span>
        )}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead>
            <tr className="border-b border-[var(--glass-border)] text-left text-[11px] uppercase tracking-wide text-zinc-500">
              <th className="pb-2 pr-3 font-medium">{by === "week" ? "Week (Sun–Sat)" : "Month"}</th>
              {weekly != null && <th className="px-3 pb-2 text-right font-medium">Allowed</th>}
              <th className="px-3 pb-2 text-right font-medium">Used</th>
              {weekly != null && <th className="px-3 pb-2 text-right font-medium">Left / over</th>}
              <th className="pb-2 pl-3 text-right font-medium">Used so far</th>
            </tr>
          </thead>
          <tbody>
            {slices.map((x) => {
              const current = x.from <= today && today <= x.to;
              const future = x.from > today;
              const left = x.allowedHours !== null ? round2(x.allowedHours - x.usedHours) : null;
              const full = by === "week" ? x.days === 7 : x.from.endsWith("-01") && x.to === addMonthEnd(x.from);
              return (
                <tr
                  key={x.key}
                  className={`border-b border-[var(--glass-border)] last:border-0 ${current ? "bg-[var(--accent-cyan)]/5" : ""} ${
                    future ? "text-zinc-500" : "text-zinc-200"
                  }`}
                >
                  <td className="whitespace-nowrap py-1.5 pr-3">
                    {by === "week" ? `${shortDay(x.from)} – ${shortDay(x.to)}` : monthName(x.from)}
                    {!full && (
                      <span className="text-[11px] text-zinc-500">
                        {" "}
                        ({by === "week" ? `${x.days} day${x.days === 1 ? "" : "s"}` : `${shortDay(x.from)}–${shortDay(x.to)}`})
                      </span>
                    )}
                    {current && <span className="ml-1.5 text-[11px] font-medium text-[var(--accent-cyan)]">this {unit}</span>}
                  </td>
                  {x.allowedHours !== null && (
                    <td className="whitespace-nowrap px-3 py-1.5 text-right">
                      <HoursAndUnits hours={x.allowedHours} minutesPerUnit={mpu} />
                    </td>
                  )}
                  <td className={`whitespace-nowrap px-3 py-1.5 text-right ${x.over ? "font-medium text-red-500" : ""}`}>
                    {future && x.usedHours === 0 ? "—" : <HoursAndUnits hours={x.usedHours} minutesPerUnit={mpu} />}
                  </td>
                  {left !== null && (
                    <td className={`whitespace-nowrap px-3 py-1.5 text-right ${left < 0 ? "font-medium text-red-500" : ""}`}>
                      {future && x.usedHours === 0 ? "" : left < 0 ? `over by ${formatHours(-left)}` : `${formatHours(left)} left`}
                    </td>
                  )}
                  <td
                    className={`whitespace-nowrap py-1.5 pl-3 text-right ${
                      x.cumulativeHours > code.authorizedHours ? "font-medium text-red-500" : "text-zinc-400"
                    }`}
                  >
                    {future && x.usedHours === 0 ? "" : `${formatHours(x.cumulativeHours)} of ${formatHours(code.authorizedHours)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-[var(--glass-border)] text-zinc-300">
              <td className="py-2 pr-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Whole period</td>
              {weekly != null && <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatHours(code.authorizedHours)}</td>}
              <td className={`whitespace-nowrap px-3 py-2 text-right font-medium ${periodUsed > code.authorizedHours ? "text-red-500" : ""}`}>
                {formatHours(periodUsed)}
              </td>
              {weekly != null && <td />}
              <td className={`whitespace-nowrap py-2 pl-3 text-right font-medium ${periodUsed > code.authorizedHours ? "text-red-500" : ""}`}>
                {periodUsed > code.authorizedHours
                  ? `over by ${formatHours(round2(periodUsed - code.authorizedHours))}`
                  : `${formatHours(round2(code.authorizedHours - periodUsed))} of ${formatHours(code.authorizedHours)} left`}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {code.timesheet.state !== "ok" && (
        <p className="text-[11px] text-zinc-500">Only hours added by hand are counted here — this code is not getting hours from the timesheet app.</p>
      )}
    </div>
  );
}

/** Last day of the month that `day` is in. */
function addMonthEnd(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
}

export function AuthorizationCard({
  clientId,
  auth,
  canEdit,
  onEdit,
  onChanged,
}: {
  clientId: string;
  auth: Authorization;
  canEdit: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const today = clinicDayKey(new Date());
  const status = authStatus(auth, today);
  const remaining = round2(auth.authorizedHours - auth.usedHours);

  const toggleActive = useMutation({
    mutationFn: () => send(`${API(clientId)}/${auth.id}`, "PATCH", { isActive: !auth.isActive }),
    onSuccess: () => {
      toast.success(auth.isActive ? "Authorization deactivated" : "Authorization reactivated");
      onChanged();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update"),
  });

  const codeList = auth.codes.map((c) => c.cptCode || c.serviceType).filter(Boolean).join(", ");
  const title = auth.authNumber ? `Auth # ${auth.authNumber}` : "Authorization";
  const showPaidLine = auth.codes.some((c) => c.timesheet.state === "ok") && auth.billedHours - auth.paidHours > 0.004;

  return (
    <div className={`glass-card p-5 ${auth.isActive ? "" : "opacity-70"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-zinc-100">{title}</h4>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_BADGE[status.tone]}`}>{status.label}</span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {fmtDay(auth.startDate)} – {fmtDay(auth.endDate)}
            {codeList && <> · {auth.codes.length === 1 ? "Code" : `${auth.codes.length} codes`}: {codeList}</>}
          </p>
        </div>
        {canEdit && (
          <div className="flex shrink-0 gap-1">
            <button type="button" onClick={onEdit} title="Edit" className="rounded-lg p-2 text-zinc-500 hover:bg-white/5 hover:text-zinc-300">
              <Edit2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!auth.isActive || confirm("Deactivate this authorization? It stays on record and can be reactivated.")) toggleActive.mutate();
              }}
              title={auth.isActive ? "Deactivate" : "Reactivate"}
              className="rounded-lg p-2 text-zinc-500 hover:bg-white/5 hover:text-zinc-300"
            >
              <Power className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-[var(--glass-border)] text-left text-[11px] uppercase tracking-wide text-zinc-500">
              <th className="pb-2 pr-3 font-medium">Code · Service</th>
              <th className="px-3 pb-2 text-right font-medium">Authorized</th>
              <th className="px-3 pb-2 text-right font-medium">Used</th>
              <th className="px-3 pb-2 text-right font-medium">Billed</th>
              <th className="px-3 pb-2 text-right font-medium">Paid</th>
              <th className="px-3 pb-2 text-right font-medium">Remaining</th>
              <th className="pb-2 pl-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {auth.codes.map((c) => <CodeRow key={c.id} auth={auth} code={c} today={today} />)}
          </tbody>
          {auth.codes.length > 1 && (
            <tfoot>
              <tr className="border-t border-[var(--glass-border)] text-zinc-300">
                <td className="py-2 pr-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">All codes</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatHours(auth.authorizedHours)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatHours(auth.usedHours)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  {formatHours(auth.billedHours)}
                  {auth.billedAmount > 0 && <span className="block text-[11px] font-normal text-zinc-500">{formatMoney(auth.billedAmount)}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  {formatHours(auth.paidHours)}
                  {auth.paidAmount > 0 && <span className="block text-[11px] font-normal text-zinc-500">{formatMoney(auth.paidAmount)}</span>}
                </td>
                <td className={`whitespace-nowrap px-3 py-2 text-right font-medium ${remaining < 0 ? "text-red-500" : ""}`}>
                  {remaining < 0 ? `over by ${formatHours(-remaining)}` : formatHours(remaining)}
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {(auth.unbilledHours > 0 || showPaidLine) && (
        <p className="mt-2 text-[11px]">
          {auth.unbilledHours > 0 && <span className="text-amber-500">{formatHours(auth.unbilledHours)} used but not billed yet</span>}
          {auth.unbilledHours > 0 && showPaidLine && <span className="text-zinc-500"> · </span>}
          {showPaidLine && <span className="text-sky-500">{formatHours(round2(auth.billedHours - auth.paidHours))} billed, not paid yet</span>}
        </p>
      )}
      <div className="mt-1">
        <TimesheetSourceNote auth={auth} />
      </div>

      {auth.notes && <p className="mt-3 whitespace-pre-wrap text-xs text-zinc-400">{auth.notes}</p>}

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        <button
          type="button"
          onClick={() => setBreakdownOpen((o) => !o)}
          className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
        >
          <CalendarRange className="h-3.5 w-3.5" />
          {breakdownOpen ? "Hide week & month breakdown" : "By week & month"}
          {breakdownOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
        >
          <Clock className="h-3.5 w-3.5" />
          {open ? "Hide hours used & billed" : "Hours used & billed"}
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>
      {breakdownOpen && <BreakdownSection auth={auth} />}
      {open && auth.codes.map((c) => <TimesheetSection key={c.id} code={c} />)}
      {open && <UsageSection clientId={clientId} auth={auth} canEdit={canEdit} onChanged={onChanged} />}
    </div>
  );
}

/* ── Tab ── */

export function AuthorizationsTab({ clientId, canEdit, clientName }: { clientId: string; canEdit: boolean; clientName?: string | null }) {
  const qc = useQueryClient();
  const [formFor, setFormFor] = useState<"new" | Authorization | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const { data = [], isLoading, error, refetch } = useQuery<Authorization[]>({
    queryKey: ["authorizations", clientId],
    queryFn: async () => {
      const res = await fetch(API(clientId));
      if (!res.ok) throw new Error(res.status === 403 ? "You don't have permission to view authorizations." : "Could not load authorizations.");
      return res.json();
    },
  });

  // Prefix match: also refreshes the clinic-wide list.
  const refresh = () => qc.invalidateQueries({ queryKey: ["authorizations"] });

  const save = useMutation({
    mutationFn: (f: AuthForm) =>
      formFor && formFor !== "new"
        ? send(`${API(clientId)}/${formFor.id}`, "PATCH", authPayload(f))
        : send(API(clientId), "POST", authPayload(f)),
    onSuccess: () => {
      toast.success(formFor && formFor !== "new" ? "Authorization updated" : "Authorization added");
      setFormFor(null);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  const inactiveCount = data.filter((a) => !a.isActive).length;
  const visible = useMemo(() => (showInactive ? data : data.filter((a) => a.isActive)), [data, showInactive]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
            <ShieldCheck className="h-4 w-4 text-[var(--accent-cyan)]" /> Authorizations
          </h3>
          <p className="mt-1 flex items-center gap-1 text-xs text-zinc-500">
            <Info className="h-3.5 w-3.5" />
            Each authorization lists its approved codes in hours and units. Hours used, billed and paid come from the
            timesheet app automatically.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {inactiveCount > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-zinc-400">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show inactive ({inactiveCount})
            </label>
          )}
          {canEdit && formFor === null && (
            <button
              type="button"
              onClick={() => setFormFor("new")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-cyan)] px-3.5 py-2 text-sm font-medium text-black hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> Add authorization
            </button>
          )}
        </div>
      </div>

      {formFor !== null && (
        <AuthorizationForm
          key={formFor === "new" ? "new" : formFor.id}
          initial={formFor === "new" ? emptyAuthForm() : formFromAuth(formFor)}
          isEdit={formFor !== "new"}
          saving={save.isPending}
          onSave={(f) => save.mutate(f)}
          onCancel={() => setFormFor(null)}
          clientName={clientName}
        />
      )}

      {isLoading ? (
        <div className="glass-card p-8 text-center text-sm text-zinc-500">Loading authorizations…</div>
      ) : error ? (
        <div className="glass-card p-8 text-center text-sm text-red-500">
          {(error as Error).message}{" "}
          <button type="button" onClick={() => refetch()} className="underline">Try again</button>
        </div>
      ) : visible.length === 0 ? (
        <div className="glass-card p-10 text-center">
          <p className="text-sm text-zinc-400">No {data.length > 0 ? "active " : ""}authorizations yet.</p>
          {canEdit && <p className="mt-1 text-xs text-zinc-500">Use “Add authorization” to record an approval period and its codes.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((a) => (
            <AuthorizationCard
              key={a.id}
              clientId={clientId}
              auth={a}
              canEdit={canEdit}
              onEdit={() => setFormFor(a)}
              onChanged={refresh}
            />
          ))}
        </div>
      )}
    </div>
  );
}
