"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Link from "next/link";
import { Edit2, Plus, Power, ShieldCheck, Trash2, X, Clock, ChevronDown, ChevronUp, Info, Receipt, FileSpreadsheet, AlertTriangle } from "lucide-react";
import { clinicDayKey } from "@/lib/clinicTime";
import {
  authorizationStatus,
  dateOnlyToStored,
  DEFAULT_MINUTES_PER_UNIT,
  formatHours,
  formatMoney,
  formatUnits,
  hoursToUnits,
  round2,
  suggestedBilledAmount,
  type AmountUnit,
  type AuthStatusTone,
} from "@/lib/authorizations";
import {
  defaultServicesFor,
  isPaidStatus,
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
  date: string;
  hours: number;
  enteredAs: AmountUnit;
  note: string | null;
  billed: boolean;
  billedDate: string | null;
  billedAmount: number | null;
};

export type Authorization = {
  id: string;
  clientId: string;
  startDate: string;
  endDate: string;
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
  /** Combined: hand-entered lines + timesheet app. */
  usedHours: number;
  billedHours: number;
  unbilledHours: number;
  billedAmount: number;
  paidHours: number;
  paidAmount: number;
  unbilledCount: number;
  /** Hand-entered lines only. */
  manual: { usedHours: number; billedHours: number; unbilledHours: number; billedAmount: number; unbilledCount: number };
  timesheet: {
    state: "ok" | "not_linked" | "off" | "no_services" | "unavailable" | "not_configured";
    services: string[];
    automatic: boolean;
    linkedName: string | null;
    linkedHow: "manual" | "name" | null;
    totals: TimesheetTotals | null;
  };
  usage: UsageEntry[];
};

export type AuthForm = {
  startDate: string;
  endDate: string;
  serviceType: string;
  cptCode: string;
  amount: string;
  enteredAs: AmountUnit;
  minutesPerUnit: string;
  ratePerUnit: string;
  authNumber: string;
  notes: string;
  isActive: boolean;
  /** "" = automatic from the CPT code, "NONE" = off, else comma list. */
  timesheetServices: string;
};

type UsageForm = {
  date: string;
  amount: string;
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

const CPT_SUGGESTIONS = [
  { code: "97151", label: "Behavior identification assessment" },
  { code: "97152", label: "Supporting assessment" },
  { code: "97153", label: "Adaptive behavior treatment by protocol (RBT)" },
  { code: "97154", label: "Group treatment by protocol" },
  { code: "97155", label: "Treatment with protocol modification (BCBA)" },
  { code: "97156", label: "Family / caregiver guidance" },
  { code: "97157", label: "Multiple-family group guidance" },
  { code: "97158", label: "Group treatment with protocol modification" },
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

export function emptyAuthForm(): AuthForm {
  return {
    startDate: "",
    endDate: "",
    serviceType: "",
    cptCode: "",
    amount: "",
    enteredAs: "HOURS",
    minutesPerUnit: String(DEFAULT_MINUTES_PER_UNIT),
    ratePerUnit: "",
    authNumber: "",
    notes: "",
    isActive: true,
    timesheetServices: "",
  };
}

export function formFromAuth(a: Authorization): AuthForm {
  const amount = a.enteredAs === "UNITS" ? hoursToUnits(a.authorizedHours, a.minutesPerUnit) : a.authorizedHours;
  return {
    startDate: a.startDate,
    endDate: a.endDate,
    serviceType: a.serviceType ?? "",
    cptCode: a.cptCode ?? "",
    amount: String(round2(amount)),
    enteredAs: a.enteredAs,
    minutesPerUnit: String(a.minutesPerUnit),
    ratePerUnit: a.ratePerUnit != null ? String(a.ratePerUnit) : "",
    authNumber: a.authNumber ?? "",
    notes: a.notes ?? "",
    isActive: a.isActive,
    timesheetServices: a.timesheetServices ?? "",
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

function UnitToggle({ value, onChange }: { value: AmountUnit; onChange: (v: AmountUnit) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-[var(--glass-border)] p-0.5 text-xs">
      {(["HOURS", "UNITS"] as const).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => onChange(u)}
          className={`rounded-md px-2.5 py-1 font-medium transition ${
            value === u ? "bg-[var(--accent-cyan)]/20 text-[var(--accent-cyan)]" : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          {u === "HOURS" ? "Hours" : "Units"}
        </button>
      ))}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-zinc-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-zinc-500">{hint}</span>}
    </label>
  );
}

function Stat({
  label,
  hours,
  minutesPerUnit,
  tone,
  extra,
}: {
  label: string;
  hours: number;
  minutesPerUnit: number;
  tone?: string;
  extra?: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--glass-border)] px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`mt-0.5 text-lg font-bold ${tone ?? "text-zinc-100"}`}>{formatHours(hours)}</p>
      <p className="text-[11px] text-zinc-500">
        {formatUnits(hoursToUnits(hours, minutesPerUnit))}
        {extra && <> · {extra}</>}
      </p>
    </div>
  );
}

/** Which timesheet-app services count toward this authorization. */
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
      : "enter a CPT code above";

  return (
    <div className="rounded-xl border border-[var(--glass-border)] p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
        <FileSpreadsheet className="h-3.5 w-3.5" /> Hours from the timesheet app
      </p>
      <select
        className="field-input w-full text-sm sm:w-auto"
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
      <p className="mt-1.5 text-[11px] text-zinc-500">
        Timesheet hours for this child inside the authorization dates are counted as used; hours on an invoice count as
        billed, and hours on a paid invoice as paid.
      </p>
    </div>
  );
}

/* ── Authorization form ── */

export function AuthorizationForm({
  initial,
  isEdit,
  saving,
  onSave,
  onCancel,
}: {
  initial: AuthForm;
  isEdit: boolean;
  saving: boolean;
  onSave: (f: AuthForm) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<AuthForm>(initial);
  const set = <K extends keyof AuthForm>(k: K, v: AuthForm[K]) => setF((prev) => ({ ...prev, [k]: v }));

  const mpu = Number(f.minutesPerUnit) || DEFAULT_MINUTES_PER_UNIT;
  const amount = Number(f.amount);
  const preview =
    Number.isFinite(amount) && amount > 0
      ? f.enteredAs === "UNITS"
        ? `= ${formatHours((amount * mpu) / 60)}`
        : `= ${formatUnits(hoursToUnits(amount, mpu))}`
      : null;

  return (
    <div className="glass-card space-y-4 border-[var(--accent-cyan)]/30 p-5">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-zinc-100">{isEdit ? "Edit authorization" : "New authorization"}</h4>
        <button type="button" onClick={onCancel} className="rounded-lg p-1.5 text-zinc-500 hover:text-zinc-300" title="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Start date *">
          <input type="date" className="field-input w-full text-sm" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
        </Field>
        <Field label="End date *">
          <input type="date" className="field-input w-full text-sm" value={f.endDate} onChange={(e) => set("endDate", e.target.value)} />
        </Field>
        <Field label="Service type">
          <input
            className="field-input w-full text-sm"
            list="auth-service-types"
            placeholder="e.g. Direct therapy (RBT)"
            value={f.serviceType}
            onChange={(e) => set("serviceType", e.target.value)}
          />
          <datalist id="auth-service-types">
            {SERVICE_TYPE_SUGGESTIONS.map((s) => <option key={s} value={s} />)}
          </datalist>
        </Field>
        <Field label="CPT code">
          <input
            className="field-input w-full text-sm"
            list="auth-cpt-codes"
            placeholder="e.g. 97153"
            value={f.cptCode}
            onChange={(e) => set("cptCode", e.target.value)}
          />
          <datalist id="auth-cpt-codes">
            {CPT_SUGGESTIONS.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </datalist>
        </Field>
        <Field label="Authorized amount *" hint={preview ?? undefined}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              className="field-input w-full text-sm"
              placeholder={f.enteredAs === "UNITS" ? "e.g. 480" : "e.g. 120"}
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
            <UnitToggle value={f.enteredAs} onChange={(v) => set("enteredAs", v)} />
          </div>
        </Field>
        <Field label="Minutes per unit" hint="Usually 15 minutes for ABA CPT codes.">
          <input
            type="number"
            min="1"
            max="240"
            className="field-input w-full text-sm"
            value={f.minutesPerUnit}
            onChange={(e) => set("minutesPerUnit", e.target.value)}
          />
        </Field>
        <Field label="Rate per unit ($)" hint="Optional. Fills in the billed amount when hours are marked billed.">
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            className="field-input w-full text-sm"
            placeholder="e.g. 15.00"
            value={f.ratePerUnit}
            onChange={(e) => set("ratePerUnit", e.target.value)}
          />
        </Field>
        <Field label="Authorization #">
          <input className="field-input w-full text-sm" placeholder="Optional" value={f.authNumber} onChange={(e) => set("authNumber", e.target.value)} />
        </Field>
        {isEdit && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-zinc-300">
            <input type="checkbox" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            Active
          </label>
        )}
      </div>
      <TimesheetServicesField
        value={f.timesheetServices}
        cptCode={f.cptCode}
        serviceType={f.serviceType}
        onChange={(v) => set("timesheetServices", v)}
      />
      <Field label="Notes">
        <textarea className="field-input w-full text-sm" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
      </Field>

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

/* ── Usage (hours used) section ── */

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
  const blank = (): UsageForm => ({
    date: today,
    amount: "",
    enteredAs: auth.enteredAs,
    note: "",
    billed: false,
    billedDate: today,
    billedAmount: "",
  });
  /** Hours the form's amount stands for, or null while it is blank/invalid. */
  const formHours = (f: UsageForm): number | null => {
    const n = Number(f.amount);
    if (!Number.isFinite(n) || n <= 0) return null;
    return f.enteredAs === "UNITS" ? (n * auth.minutesPerUnit) / 60 : n;
  };
  const suggestion = (f: UsageForm): number | null => {
    const h = formHours(f);
    return h === null ? null : suggestedBilledAmount(h, auth.minutesPerUnit, auth.ratePerUnit);
  };
  const [form, setForm] = useState<UsageForm | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const base = `${API(clientId)}/${auth.id}/usage`;
  const save = useMutation({
    mutationFn: (f: UsageForm) => (editingId ? send(`${base}/${editingId}`, "PATCH", f) : send(base, "POST", f)),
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
        <div className="mb-3 grid grid-cols-1 gap-3 rounded-xl border border-[var(--accent-cyan)]/30 p-3 sm:grid-cols-[auto_1fr_2fr] sm:items-end">
          <Field label="Date">
            <input type="date" className="field-input w-full text-sm" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </Field>
          <Field label="Amount">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                className="field-input w-24 text-sm"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
              <UnitToggle value={form.enteredAs} onChange={(v) => setForm({ ...form, enteredAs: v })} />
            </div>
          </Field>
          <Field label="Note">
            <input className="field-input w-full text-sm" placeholder="Optional, e.g. week of Nov 3" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <div className="space-y-2 sm:col-span-3">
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
                  return sug !== null && auth.ratePerUnit !== null ? (
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, billedAmount: sug.toFixed(2) })}
                      className="justify-self-start pb-2 text-xs text-[var(--accent-cyan)] hover:underline"
                    >
                      Use {formatMoney(sug)} ({formatUnits(hoursToUnits(formHours(form) ?? 0, auth.minutesPerUnit))} × {formatMoney(auth.ratePerUnit)})
                    </button>
                  ) : null;
                })()}
              </div>
            )}
          </div>
          <div className="flex gap-2 sm:col-span-3">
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
        <p className="text-xs text-zinc-500">
          None. Use this only for hours that are not on a timesheet.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--glass-border)]">
          {auth.usage.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="w-28 shrink-0 text-zinc-400">{fmtDay(u.date)}</span>
              <span className="w-36 shrink-0 font-medium text-zinc-200">
                {formatHours(u.hours)}
                <span className="ml-1 text-xs font-normal text-zinc-500">({formatUnits(hoursToUnits(u.hours, auth.minutesPerUnit))})</span>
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
                      const amt = u.enteredAs === "UNITS" ? hoursToUnits(u.hours, auth.minutesPerUnit) : u.hours;
                      setForm({
                        date: u.date,
                        amount: String(round2(amt)),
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
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Hours from the timesheet app ── */

function invoiceChip(g: TimesheetGroup) {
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

/** One line under the stats saying where the timesheet hours come from, or why there are none. */
export function TimesheetSourceNote({ auth }: { auth: Authorization }) {
  const ts = auth.timesheet;
  const services = ts.services.map(serviceLabel).join(" + ");
  switch (ts.state) {
    case "ok":
      return (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
          Includes {services} hours from the timesheet app ({ts.linkedName}).
        </p>
      );
    case "not_linked":
      return (
        <p className="flex items-center gap-1.5 text-[11px] text-amber-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          This child isn&apos;t linked to the timesheet app yet, so only hours added by hand are counted.{" "}
          <Link href="/authorizations?links=1" className="underline">Link children</Link>
        </p>
      );
    case "unavailable":
      return (
        <p className="flex items-center gap-1.5 text-[11px] text-amber-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          The timesheet app couldn&apos;t be reached just now. Showing hours added by hand only; try again in a minute.
        </p>
      );
    case "no_services":
      return (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Info className="h-3.5 w-3.5 shrink-0" />
          No timesheet service matches this code. Edit the authorization to choose which timesheet hours count.
        </p>
      );
    case "off":
      return (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Info className="h-3.5 w-3.5 shrink-0" />
          Not pulling from timesheets for this authorization (hours added by hand only).
        </p>
      );
    default:
      return null;
  }
}

function TimesheetSection({ auth }: { auth: Authorization }) {
  const t = auth.timesheet.totals;
  if (!t) return null;
  return (
    <div className="mt-4 border-t border-[var(--glass-border)] pt-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        From the timesheet app · {auth.timesheet.services.map(serviceLabel).join(" + ")}
      </p>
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
                  <span className="ml-1 text-xs font-normal text-zinc-500">({formatUnits(hoursToUnits(g.hours, auth.minutesPerUnit))})</span>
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
  const today = clinicDayKey(new Date());
  const status = authorizationStatus(auth, today);
  const remaining = round2(auth.authorizedHours - auth.usedHours);
  const pct = auth.authorizedHours > 0 ? Math.min(100, (auth.usedHours / auth.authorizedHours) * 100) : 0;
  const barTone: AuthStatusTone =
    remaining <= 0 ? "red" : status.tone === "gray" ? "gray" : remaining / auth.authorizedHours < 0.2 ? "amber" : "green";

  const toggleActive = useMutation({
    mutationFn: () => send(`${API(clientId)}/${auth.id}`, "PATCH", { isActive: !auth.isActive }),
    onSuccess: () => {
      toast.success(auth.isActive ? "Authorization deactivated" : "Authorization reactivated");
      onChanged();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update"),
  });

  const title = [auth.serviceType, auth.cptCode && `CPT ${auth.cptCode}`].filter(Boolean).join(" · ") || "Authorization";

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
            {auth.authNumber && <> · Auth # {auth.authNumber}</>}
            {" · "}1 unit = {auth.minutesPerUnit} min
            {auth.ratePerUnit != null && <> · {formatMoney(auth.ratePerUnit)}/unit</>}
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

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Authorized" hours={auth.authorizedHours} minutesPerUnit={auth.minutesPerUnit} />
        <Stat label="Used" hours={auth.usedHours} minutesPerUnit={auth.minutesPerUnit} />
        <Stat
          label="Billed"
          hours={auth.billedHours}
          minutesPerUnit={auth.minutesPerUnit}
          extra={auth.billedAmount > 0 ? formatMoney(auth.billedAmount) : undefined}
        />
        <Stat
          label="Paid"
          hours={auth.paidHours}
          minutesPerUnit={auth.minutesPerUnit}
          tone={auth.paidHours > 0 ? "text-emerald-500" : undefined}
          extra={auth.paidAmount > 0 ? formatMoney(auth.paidAmount) : undefined}
        />
        <Stat
          label={remaining < 0 ? "Over by" : "Remaining"}
          hours={Math.abs(remaining)}
          minutesPerUnit={auth.minutesPerUnit}
          tone={remaining <= 0 ? "text-red-500" : status.key === "low" ? "text-amber-500" : undefined}
        />
      </div>

      <div className="mt-3">
        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-500/20">
          <div className={`h-full rounded-full ${TONE_BAR[barTone]}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">
          {Math.round(pct)}% used
          {auth.unbilledHours > 0 && (
            <span className="text-amber-500">
              {" · "}
              {formatHours(auth.unbilledHours)} used but not billed yet
            </span>
          )}
          {auth.billedHours - auth.paidHours > 0.004 && auth.timesheet.state === "ok" && (
            <span className="text-sky-500">
              {" · "}
              {formatHours(round2(auth.billedHours - auth.paidHours))} billed, not paid yet
            </span>
          )}
        </p>
        <div className="mt-1">
          <TimesheetSourceNote auth={auth} />
        </div>
      </div>

      {auth.notes && <p className="mt-3 whitespace-pre-wrap text-xs text-zinc-400">{auth.notes}</p>}

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-zinc-200"
      >
        <Clock className="h-3.5 w-3.5" />
        {open ? "Hide hours used & billed" : "Hours used & billed"}
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {open && <TimesheetSection auth={auth} />}
      {open && <UsageSection clientId={clientId} auth={auth} canEdit={canEdit} onChanged={onChanged} />}
    </div>
  );
}

/* ── Tab ── */

export function AuthorizationsTab({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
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

  const refresh = () => qc.invalidateQueries({ queryKey: ["authorizations", clientId] });

  const save = useMutation({
    mutationFn: (f: AuthForm) =>
      formFor && formFor !== "new" ? send(`${API(clientId)}/${formFor.id}`, "PATCH", f) : send(API(clientId), "POST", f),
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
            Approved codes and hours per period. Hours used, billed and paid come from the timesheet app automatically.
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
          {canEdit && <p className="mt-1 text-xs text-zinc-500">Use “Add authorization” to record an approval period and its hours.</p>}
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
