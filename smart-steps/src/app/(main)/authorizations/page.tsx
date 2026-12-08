"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Plus, Search, ShieldCheck, X } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { clinicDayKey } from "@/lib/clinicTime";
import {
  authorizationStatus,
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
  emptyAuthForm,
  formFromAuth,
  send,
  type AuthForm,
  type Authorization,
} from "../clients/[clientId]/_components/AuthorizationsTab";

/**
 * Clinic-wide list of every child's insurance authorizations: which codes
 * were approved for which child, how much was used, what was billed and what
 * is left. Same data and permissions as each client's Authorizations tab
 * (view: smartsteps.clients.view.all, change: smartsteps.clients.edit.all).
 */

type Row = Authorization & { clientName: string; clientArchived: boolean };

type StatusFilter = "active" | "attention" | "unbilled" | "all";

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "attention", label: "Needs attention" },
  { id: "unbilled", label: "Used, not billed" },
  { id: "all", label: "All (incl. inactive & expired)" },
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

export default function AuthorizationsPage() {
  const qc = useQueryClient();
  const { canAny, isLoading: permsLoading } = usePermissions();
  const canView = canAny(["smartsteps.clients.view.all"]);
  const canEdit = canAny(["smartsteps.clients.edit.all"]);

  const [search, setSearch] = useState("");
  const [code, setCode] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [newClientId, setNewClientId] = useState("");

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
      id ? send(`${API(clientId)}/${id}`, "PATCH", form) : send(API(clientId), "POST", form),
    onSuccess: (saved, vars) => {
      toast.success(vars.id ? "Authorization updated" : "Authorization added");
      setEditing(null);
      setAdding(false);
      setNewClientId("");
      setExpanded(saved.id);
      refresh();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  const today = clinicDayKey(new Date());

  const withStatus = useMemo(
    () => data.map((a) => ({ ...a, status: authorizationStatus(a, today) })),
    [data, today],
  );

  const codes = useMemo(
    () => Array.from(new Set(data.map((a) => a.cptCode).filter((c): c is string => !!c))).sort(),
    [data],
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withStatus
      .filter((a) => {
        const live = a.isActive && !["expired", "expired_over"].includes(a.status.key);
        if (statusFilter === "active" && !live) return false;
        if (statusFilter === "attention" && !(a.isActive && ATTENTION_KEYS.has(a.status.key))) return false;
        if (statusFilter === "unbilled" && !(a.unbilledHours > 0)) return false;
        if (code && a.cptCode !== code) return false;
        if (q) {
          const hay = [a.clientName, a.cptCode, a.serviceType, a.authNumber].filter(Boolean).join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((x, y) => x.clientName.localeCompare(y.clientName, undefined, { sensitivity: "base" }) || y.endDate.localeCompare(x.endDate));
  }, [withStatus, statusFilter, code, search]);

  const totals = useMemo(() => {
    let authorized = 0;
    let used = 0;
    let billedAmount = 0;
    let unbilled = 0;
    for (const a of rows) {
      authorized += a.authorizedHours;
      used += a.usedHours;
      billedAmount += a.billedAmount;
      unbilled += a.unbilledHours;
    }
    return {
      children: new Set(rows.map((a) => a.clientId)).size,
      authorized: round2(authorized),
      used: round2(used),
      billedAmount: round2(billedAmount),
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
            Which codes were approved for each child, how much was used, what was billed and what is left.
          </p>
        </div>
        {canEdit && !adding && (
          <button
            type="button"
            onClick={() => { setAdding(true); setEditing(null); }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-cyan)] px-3.5 py-2 text-sm font-medium text-black hover:opacity-90"
          >
            <Plus className="h-4 w-4" /> Add authorization
          </button>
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
            />
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Children" value={String(totals.children)} sub={`${rows.length} authorization${rows.length === 1 ? "" : "s"}`} />
        <Tile label="Authorized" value={formatHours(totals.authorized)} />
        <Tile label="Used" value={formatHours(totals.used)} />
        <Tile label="Billed" value={formatMoney(totals.billedAmount)} />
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
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-[var(--glass-border)] text-left text-[11px] uppercase tracking-wide text-zinc-500">
                <th className="px-3 py-2.5 font-medium">Child</th>
                <th className="px-3 py-2.5 font-medium">Code · Service</th>
                <th className="px-3 py-2.5 font-medium">Period</th>
                <th className="px-3 py-2.5 text-right font-medium">Authorized</th>
                <th className="px-3 py-2.5 text-right font-medium">Used</th>
                <th className="px-3 py-2.5 text-right font-medium">Billed</th>
                <th className="px-3 py-2.5 text-right font-medium">Remaining</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const remaining = round2(a.authorizedHours - a.usedHours);
                const open = expanded === a.id;
                return (
                  <Fragment key={a.id}>
                    <tr
                      onClick={() => setExpanded(open ? null : a.id)}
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
                        <span className="font-medium text-zinc-200">{a.cptCode || "—"}</span>
                        {a.serviceType && <span className="block text-xs text-zinc-500">{a.serviceType}</span>}
                        {a.authNumber && <span className="block text-[11px] text-zinc-500">Auth # {a.authNumber}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-zinc-400">
                        {fmtDay(a.startDate)} – {fmtDay(a.endDate)}
                      </td>
                      <HoursCell hours={a.authorizedHours} minutesPerUnit={a.minutesPerUnit} />
                      <HoursCell hours={a.usedHours} minutesPerUnit={a.minutesPerUnit} />
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-200">
                        {formatHours(a.billedHours)}
                        <span className="block text-[11px] text-zinc-500">
                          {a.billedAmount > 0 ? formatMoney(a.billedAmount) : "—"}
                        </span>
                        {a.unbilledHours > 0 && (
                          <span className="block text-[11px] text-amber-500">{formatHours(a.unbilledHours)} not billed</span>
                        )}
                      </td>
                      <HoursCell
                        hours={remaining}
                        minutesPerUnit={a.minutesPerUnit}
                        tone={remaining <= 0 ? "text-red-500" : a.status.key === "low" ? "text-amber-500" : undefined}
                      />
                      <td className="px-3 py-2.5">
                        <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_TEXT[a.status.tone]}`}>
                          {a.status.label}
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr className="border-b border-[var(--glass-border)]">
                        <td colSpan={8} className="p-3">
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
