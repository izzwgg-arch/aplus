"use client";

import { Fragment, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Check, ChevronDown, ChevronRight, FileSpreadsheet, Link2, Plus, Search, Send, ShieldCheck, Upload, X } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { AUTH_REQUESTS_KEY, AUTHORIZATIONS_EDIT_KEYS, AUTHORIZATIONS_VIEW_KEYS, EDIT_PERMISSION, VIEW_PERMISSION } from "@/lib/authorizationAccess";
import { clinicDayKey } from "@/lib/clinicTime";
import {
  dateOnlyToStored,
  formatHours,
  formatMoney,
  formatUnits,
  hoursToUnits,
  round2,
  type AuthStatusTone,
} from "@/lib/authorizations";
import {
  API,
  AuthorizationCard,
  AuthorizationForm,
  authPayload,
  codeStatus,
  emptyAuthForm,
  formFromAuth,
  send,
  type AuthForm,
  type Authorization,
} from "../clients/[clientId]/_components/AuthorizationsTab";

type LinkChild = {
  id: string;
  name: string;
  linkedTo: { id: string; name: string } | null;
  how: "manual" | "name" | "off" | null;
  suggestion: { id: string; name: string } | null;
};
type LinksResponse = {
  state: "ok" | "unavailable" | "not_configured";
  children: LinkChild[];
  timesheetClients: { id: string; name: string; active: boolean }[];
};

/**
 * Which child in the Tracker is which child in the timesheet app. Exact name
 * matches link themselves; different spellings are linked here, once.
 */
function TimesheetLinksPanel({ canEdit, startOpen, onChanged }: { canEdit: boolean; startOpen: boolean; onChanged: () => void }) {
  const [openChoice, setOpen] = useState<boolean | null>(null);
  const open = openChoice ?? startOpen;
  const [picks, setPicks] = useState<Record<string, string>>({});

  const { data, isLoading, refetch } = useQuery<LinksResponse>({
    queryKey: ["authorizations", "timesheet-links"],
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/authorizations/timesheet-links");
      if (!res.ok) throw new Error("Could not load timesheet links.");
      return res.json();
    },
  });

  const save = useMutation({
    mutationFn: async ({ clientId, timesheetClientId }: { clientId: string; timesheetClientId: string | null }) => {
      const res = await fetch("/smart-steps/api/authorizations/timesheet-links", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, timesheetClientId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error === "Forbidden" ? "You don't have permission to change links." : body.error || "Could not save");
    },
    onSuccess: (_d, vars) => {
      toast.success(vars.timesheetClientId === "NONE" ? "Marked as not in the timesheet app" : vars.timesheetClientId ? "Linked" : "Link removed");
      setPicks((p) => {
        const next = { ...p };
        delete next[vars.clientId];
        return next;
      });
      refetch();
      onChanged();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  if (isLoading || !data) return null;
  if (data.state !== "ok") {
    return (
      <div className="glass-card flex items-center gap-2 p-3 text-xs text-amber-500">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {data.state === "not_configured"
          ? "The connection to the timesheet app is not set up on this server, so only hours added by hand are counted."
          : "The timesheet app couldn't be reached just now, so only hours added by hand are shown. Try again in a minute."}
      </div>
    );
  }

  const unlinked = data.children.filter((c) => !c.linkedTo && c.how !== "off");
  const needsLook = unlinked.length;

  return (
    <div className="glass-card p-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
          <FileSpreadsheet className="h-4 w-4 text-[var(--accent-cyan)]" />
          Timesheet app link
          <span className="text-xs font-normal text-zinc-500">
            {data.children.length - needsLook} of {data.children.length} children linked
          </span>
          {needsLook > 0 && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-500">
              {needsLook} to check
            </span>
          )}
        </span>
        {open ? <ChevronDown className="h-4 w-4 text-zinc-500" /> : <ChevronRight className="h-4 w-4 text-zinc-500" />}
      </button>
      {open && (
        <div className="border-t border-[var(--glass-border)] px-4 pb-4 pt-3">
          <p className="mb-3 text-xs text-zinc-500">
            Hours, invoices and payments are read from the timesheet app (smartstepsabapc.org). Children with the same name
            in both apps are linked automatically. Pick the right child for any spelled differently.
          </p>
          <ul className="divide-y divide-[var(--glass-border)]">
            {[...unlinked, ...data.children.filter((c) => c.linkedTo || c.how === "off")].map((c) => {
              const current = c.linkedTo?.id ?? (c.how === "off" ? "NONE" : "");
              const pick = picks[c.id] ?? (c.linkedTo ? c.linkedTo.id : c.how === "off" ? "NONE" : c.suggestion?.id ?? "");
              const changed = pick !== current;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
                  <span className="w-48 shrink-0 font-medium text-zinc-200">{c.name}</span>
                  <span className="w-44 shrink-0 text-xs">
                    {c.linkedTo ? (
                      <span className="inline-flex items-center gap-1 text-emerald-500">
                        <Check className="h-3.5 w-3.5" /> {c.how === "name" ? "Linked by name" : "Linked"}
                      </span>
                    ) : c.how === "off" ? (
                      <span className="text-zinc-500">Not in the timesheet app</span>
                    ) : c.suggestion ? (
                      <span className="text-amber-500">Different spelling — check</span>
                    ) : (
                      <span className="text-amber-500">No match found</span>
                    )}
                  </span>
                  {canEdit ? (
                    <>
                      <select
                        className="field-input min-w-[14rem] flex-1 text-sm"
                        value={pick}
                        onChange={(e) => setPicks((p) => ({ ...p, [c.id]: e.target.value }))}
                      >
                        <option value="">— Not linked —</option>
                        {data.timesheetClients.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.id === c.suggestion?.id && !c.linkedTo ? " (suggested)" : ""}
                            {!t.active ? " (inactive)" : ""}
                          </option>
                        ))}
                        <option value="NONE">Not in the timesheet app</option>
                      </select>
                      <button
                        type="button"
                        disabled={!changed || save.isPending}
                        onClick={() => save.mutate({ clientId: c.id, timesheetClientId: pick || null })}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-cyan)] px-3 py-1.5 text-xs font-medium text-black hover:opacity-90 disabled:opacity-30"
                      >
                        <Link2 className="h-3.5 w-3.5" /> {pick ? (pick === "NONE" ? "Save" : "Link") : "Unlink"}
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-zinc-400">{c.linkedTo?.name ?? "—"}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Clinic-wide list of every child's insurance authorizations: which codes
 * were approved for which child, how much was used, what was billed and what
 * is left. Same data and access as each client's Authorizations tab
 * (src/lib/authorizationAccess.ts).
 */

/** The table shows one line per approved code; expanding one shows its whole authorization. */
type Row = Authorization & { clientName: string; clientArchived: boolean };

type StatusFilter = "active" | "attention" | "unbilled" | "all";

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "active", label: "Active & expired" },
  { id: "attention", label: "Needs attention" },
  { id: "unbilled", label: "Used, not billed" },
  { id: "all", label: "All (incl. inactive)" },
];

const ATTENTION_KEYS = new Set(["over", "used_up", "low", "ending", "expired_over"]);

const TONE_TEXT: Record<AuthStatusTone, string> = {
  green: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
  amber: "bg-amber-500/15 text-amber-500 border-amber-500/30",
  red: "bg-red-500/15 text-red-500 border-red-500/30",
  blue: "bg-sky-500/15 text-sky-500 border-sky-500/30",
  gray: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
};

function fmtDay(dateOnly: string) {
  return dateOnlyToStored(dateOnly).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "2-digit",
    timeZone: "UTC",
  });
}

function HoursCell({ hours, minutesPerUnit, tone }: { hours: number; minutesPerUnit: number; tone?: string }) {
  return (
    <td className={`whitespace-nowrap px-3 py-2.5 text-right ${tone ?? "text-zinc-200"}`}>
      {formatHours(hours)}
      <span className="block text-[11px] text-zinc-500">{formatUnits(hoursToUnits(hours, minutesPerUnit))}</span>
    </td>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="glass-card px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`mt-0.5 text-xl font-bold ${tone ?? "text-[var(--foreground)]"}`}>{value}</p>
      {sub && <p className="text-[11px] text-zinc-500">{sub}</p>}
    </div>
  );
}

const noopSubscribe = () => () => {};

/** Insurance files are uploaded once, in the timesheet app; both apps then show them as paid. */
const INSURANCE_PAYMENTS_URL = "https://app.smartstepsabapc.org/invoices/insurance-payments";

export default function AuthorizationsPage() {
  const qc = useQueryClient();
  const { canAny, isLoading: permsLoading } = usePermissions();
  const canView = canAny(AUTHORIZATIONS_VIEW_KEYS);
  const canEdit = canAny(AUTHORIZATIONS_EDIT_KEYS);
  // Linking children to the timesheet app is clinic-wide setup: by role only.
  const canViewLinks = canAny([VIEW_PERMISSION]);
  const canEditLinks = canAny([EDIT_PERMISSION]);
  const canSendRequests = canAny([AUTH_REQUESTS_KEY]);

  const [search, setSearch] = useState("");
  const [code, setCode] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [newClientId, setNewClientId] = useState("");
  // ?links=1 (from a card's "Link children") opens the timesheet link panel.
  const linksOpen = useSyncExternalStore(
    noopSubscribe,
    () => new URLSearchParams(window.location.search).get("links") === "1",
    () => false,
  );

  const { data = [], isLoading, error, refetch } = useQuery<Row[]>({
    queryKey: ["authorizations", "all"],
    enabled: canView,
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/authorizations");
      if (!res.ok) throw new Error(res.status === 403 ? "You don't have permission to view authorizations." : "Could not load authorizations.");
      return res.json();
    },
  });

  const { data: clients = [] } = useQuery<{ id: string; name: string; isArchived?: boolean }[]>({
    queryKey: ["clients"],
    enabled: canEdit && adding,
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/clients");
      if (!res.ok) throw new Error("Could not load clients.");
      return res.json();
    },
  });

  // Every write here also refreshes the per-client tab (prefix match).
  const refresh = () => qc.invalidateQueries({ queryKey: ["authorizations"] });

  const save = useMutation({
    mutationFn: ({ clientId, id, form }: { clientId: string; id?: string; form: AuthForm }) =>
      id ? send(`${API(clientId)}/${id}`, "PATCH", authPayload(form)) : send(API(clientId), "POST", authPayload(form)),
    onSuccess: (saved, vars) => {
      toast.success(vars.id ? "Authorization updated" : "Authorization added");
      setEditing(null);
      setAdding(false);
      setNewClientId("");
      setExpanded(saved.codes[0] ? `${saved.id}:${saved.codes[0].id}` : null);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  const today = clinicDayKey(new Date());

  const withStatus = useMemo(
    () =>
      data.flatMap((a) =>
        a.codes.map((c) => ({ auth: a, code: c, key: `${a.id}:${c.id}`, status: codeStatus(a, c, today) })),
      ),
    [data, today],
  );

  const codes = useMemo(
    () =>
      Array.from(new Set(data.flatMap((a) => a.codes.map((c) => c.cptCode)).filter((c): c is string => !!c))).sort(),
    [data],
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withStatus
      .filter(({ auth: a, code: c, status }) => {
        // An expired authorization stays visible (its chip says "Expired") —
        // hiding it made freshly entered historical auths look unsaved, so
        // staff entered them again. Only deactivated ones leave this view.
        if (statusFilter === "active" && !a.isActive) return false;
        if (statusFilter === "attention" && !(a.isActive && ATTENTION_KEYS.has(status.key))) return false;
        if (statusFilter === "unbilled" && !(c.unbilledHours > 0)) return false;
        if (code && c.cptCode !== code) return false;
        if (q) {
          const hay = [a.clientName, c.cptCode, c.serviceType, a.authNumber].filter(Boolean).join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (x, y) =>
          x.auth.clientName.localeCompare(y.auth.clientName, undefined, { sensitivity: "base" }) ||
          y.auth.endDate.localeCompare(x.auth.endDate) ||
          x.auth.id.localeCompare(y.auth.id) ||
          x.auth.codes.indexOf(x.code) - y.auth.codes.indexOf(y.code),
      );
  }, [withStatus, statusFilter, code, search]);

  const totals = useMemo(() => {
    let authorized = 0;
    let used = 0;
    let billedAmount = 0;
    let paidAmount = 0;
    let unbilled = 0;
    for (const { code: c } of rows) {
      authorized += c.authorizedHours;
      used += c.usedHours;
      billedAmount += c.billedAmount;
      paidAmount += c.paidAmount;
      unbilled += c.unbilledHours;
    }
    return {
      children: new Set(rows.map((r) => r.auth.clientId)).size,
      authorizations: new Set(rows.map((r) => r.auth.id)).size,
      authorized: round2(authorized),
      used: round2(used),
      billedAmount: round2(billedAmount),
      paidAmount: round2(paidAmount),
      unbilled: round2(unbilled),
    };
  }, [rows]);

  if (!permsLoading && !canView) {
    return (
      <div className="p-6 md:p-8">
        <div className="glass-card p-8 text-center text-sm text-zinc-400">You don&apos;t have permission to view authorizations.</div>
      </div>
    );
  }

  const activeClients = clients.filter((c) => !c.isArchived).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  return (
    <div className="max-w-6xl space-y-5 p-4 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--foreground)]">
            <ShieldCheck className="h-6 w-6 text-[var(--accent-cyan)]" /> Authorizations
          </h1>
          <p className="text-sm text-zinc-500">
            Which codes were approved for each child, how much was used, billed and paid, and what is left. Hours come
            from the timesheet app automatically.
          </p>
        </div>
        {(canEdit || canSendRequests) && !adding && (
          <div className="flex flex-wrap gap-2">
            {canSendRequests && (
              <Link
                href="/authorization-requests?new=1"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--glass-border)] px-3.5 py-2 text-sm font-medium text-[var(--foreground)] hover:border-[var(--accent-cyan)]"
              >
                <Send className="h-4 w-4" /> Send request
              </Link>
            )}
            {canEdit && (<>
            <a
              href={INSURANCE_PAYMENTS_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="Opens the timesheet app. What is saved there shows here as paid."
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--glass-border)] px-3.5 py-2 text-sm font-medium text-[var(--foreground)] hover:border-[var(--accent-cyan)]"
            >
              <Upload className="h-4 w-4" /> Upload insurance payments
            </a>
            <button
              type="button"
              onClick={() => { setAdding(true); setEditing(null); }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-cyan)] px-3.5 py-2 text-sm font-medium text-black hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> Add authorization
            </button>
            </>)}
          </div>
        )}
      </div>

      {adding && (
        <div className="space-y-3">
          <div className="glass-card flex flex-wrap items-end gap-3 p-4">
            <label className="block min-w-[16rem] flex-1">
              <span className="mb-1 block text-xs font-medium text-zinc-400">Child *</span>
              <select className="field-input w-full text-sm" value={newClientId} onChange={(e) => setNewClientId(e.target.value)}>
                <option value="">Choose a child…</option>
                {activeClients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => { setAdding(false); setNewClientId(""); }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--glass-border)] px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
            >
              <X className="h-4 w-4" /> Cancel
            </button>
          </div>
          {newClientId && (
            <AuthorizationForm
              key={newClientId}
              initial={emptyAuthForm()}
              isEdit={false}
              saving={save.isPending}
              onSave={(form) => save.mutate({ clientId: newClientId, form })}
              onCancel={() => { setAdding(false); setNewClientId(""); }}
              clientName={activeClients.find((c) => c.id === newClientId)?.name ?? null}
            />
          )}
        </div>
      )}

      {canViewLinks && <TimesheetLinksPanel canEdit={canEditLinks} startOpen={linksOpen} onChanged={refresh} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Tile label="Children" value={String(totals.children)} sub={`${totals.authorizations} authorization${totals.authorizations === 1 ? "" : "s"} · ${rows.length} code${rows.length === 1 ? "" : "s"}`} />
        <Tile label="Authorized" value={formatHours(totals.authorized)} />
        <Tile label="Used" value={formatHours(totals.used)} />
        <Tile label="Billed" value={formatMoney(totals.billedAmount)} />
        <Tile label="Paid" value={formatMoney(totals.paidAmount)} tone={totals.paidAmount > 0 ? "text-emerald-500" : undefined} />
        <Tile
          label="Used, not billed"
          value={formatHours(totals.unbilled)}
          tone={totals.unbilled > 0 ? "text-amber-500" : undefined}
        />
      </div>

      <div className="glass-card flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            className="field-input w-full text-sm"
            style={{ paddingLeft: "2.25rem" }}
            placeholder="Search child, code, service or auth #"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field-input text-sm" value={code} onChange={(e) => setCode(e.target.value)} aria-label="CPT code">
          <option value="">All codes</option>
          {codes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select
          className="field-input text-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="Status"
        >
          {STATUS_FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      </div>

      {editing && (
        <AuthorizationForm
          key={editing.id}
          initial={formFromAuth(editing)}
          isEdit
          saving={save.isPending}
          onSave={(form) => save.mutate({ clientId: editing.clientId, id: editing.id, form })}
          onCancel={() => setEditing(null)}
        />
      )}

      {isLoading || permsLoading ? (
        <div className="glass-card p-8 text-center text-sm text-zinc-500">Loading authorizations…</div>
      ) : error ? (
        <div className="glass-card p-8 text-center text-sm text-red-500">
          {(error as Error).message}{" "}
          <button type="button" onClick={() => refetch()} className="underline">Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <div className="glass-card p-10 text-center text-sm text-zinc-400">
          {data.length === 0
            ? "No authorizations entered yet. Use “Add authorization”, or open a child and go to their Authorizations tab."
            : "No authorizations match these filters."}
        </div>
      ) : (
        <div className="glass-card overflow-x-auto p-0">
          <table className="w-full min-w-[62rem] text-sm">
            <thead>
              <tr className="border-b border-[var(--glass-border)] text-left text-[11px] uppercase tracking-wide text-zinc-500">
                <th className="px-3 py-2.5 font-medium">Child</th>
                <th className="px-3 py-2.5 font-medium">Code · Service</th>
                <th className="px-3 py-2.5 font-medium">Period</th>
                <th className="px-3 py-2.5 text-right font-medium">Authorized</th>
                <th className="px-3 py-2.5 text-right font-medium">Used</th>
                <th className="px-3 py-2.5 text-right font-medium">Billed</th>
                <th className="px-3 py-2.5 text-right font-medium">Paid</th>
                <th className="px-3 py-2.5 text-right font-medium">Remaining</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ auth: a, code: c, key, status }) => {
                const remaining = round2(c.authorizedHours - c.usedHours);
                const open = expanded === key;
                const mpu = c.minutesPerUnit;
                return (
                  <Fragment key={key}>
                    <tr
                      onClick={() => setExpanded(open ? null : key)}
                      className={`cursor-pointer border-b border-[var(--glass-border)] hover:bg-white/5 ${a.isActive ? "" : "opacity-60"}`}
                    >
                      <td className="px-3 py-2.5">
                        <span className="flex items-center gap-1.5">
                          {open ? <ChevronDown className="h-4 w-4 text-zinc-500" /> : <ChevronRight className="h-4 w-4 text-zinc-500" />}
                          <Link
                            href={`/clients/${a.clientId}?tab=authorizations`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-medium text-zinc-100 hover:underline"
                          >
                            {a.clientName}
                          </Link>
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-medium text-zinc-200">{c.cptCode || "—"}</span>
                        {c.serviceType && <span className="block text-xs text-zinc-500">{c.serviceType}</span>}
                        {a.authNumber && <span className="block text-[11px] text-zinc-500">Auth # {a.authNumber}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-zinc-400">
                        {fmtDay(a.startDate)} – {fmtDay(a.endDate)}
                      </td>
                      <HoursCell hours={c.authorizedHours} minutesPerUnit={mpu} />
                      <HoursCell hours={c.usedHours} minutesPerUnit={mpu} />
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200">
                        {formatHours(c.billedHours)}
                        <span className="block text-[11px] text-zinc-500">
                          {c.billedAmount > 0 ? formatMoney(c.billedAmount) : "—"}
                        </span>
                        {c.unbilledHours > 0 && (
                          <span className="block text-[11px] text-amber-500">{formatHours(c.unbilledHours)} not billed</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200">
                        {formatHours(c.paidHours)}
                        <span className="block text-[11px] text-zinc-500">{c.paidAmount > 0 ? formatMoney(c.paidAmount) : "—"}</span>
                      </td>
                      <HoursCell
                        hours={remaining}
                        minutesPerUnit={mpu}
                        tone={remaining <= 0 ? "text-red-500" : status.key === "low" ? "text-amber-500" : undefined}
                      />
                      <td className="px-3 py-2.5">
                        <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_TEXT[status.tone]}`}>
                          {status.label}
                        </span>
                        {c.timesheet.state === "not_linked" && (
                          <span className="mt-1 block whitespace-nowrap text-[11px] text-amber-500">Not linked to timesheets</span>
                        )}
                      </td>
                    </tr>
                    {open && (
                      <tr className="border-b border-[var(--glass-border)]">
                        <td colSpan={9} className="p-3">
                          <AuthorizationCard
                            clientId={a.clientId}
                            auth={a}
                            canEdit={canEdit}
                            onEdit={() => { setEditing(a); setAdding(false); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                            onChanged={refresh}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
