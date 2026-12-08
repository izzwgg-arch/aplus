import { useCallback, useEffect, useState } from "react";
import api from "../../lib/api";
import { usePermissions } from "../../context/PermissionsContext";

/*
 * Read-only view of what QuickBooks says a client owes / has in credit.
 * Backed by GET /api/clients/:id/quickbooks-balance (cached 5 min server-side).
 *
 * Several components on one screen can ask for the same client (header badge +
 * overview card), so requests are shared here: one fetch per client, and a
 * Refresh in any of them updates all of them.
 */

const VIEW_PERMISSION = "aplus.billing.view_invoices";
const SHARE_MS = 60 * 1000;
const shared = new Map();    // clientId -> { at, promise }
const listeners = new Map(); // clientId -> Set<fn>

function fetchBalance(clientId, refresh) {
  const hit = shared.get(clientId);
  if (!refresh && hit && Date.now() - hit.at < SHARE_MS) return hit.promise;
  const promise = api
    .get(`/clients/${clientId}/quickbooks-balance`, { params: refresh ? { refresh: 1 } : undefined })
    .then((r) => r.data)
    .catch((err) => {
      shared.delete(clientId);
      return { state: "error", message: err?.response?.data?.error || "Could not reach the server." };
    });
  shared.set(clientId, { at: Date.now(), promise });
  if (refresh) {
    promise.then((data) => listeners.get(clientId)?.forEach((fn) => fn(data)));
  }
  return promise;
}

export function useQuickbooksBalance(clientId) {
  const { can, isLoading: permsLoading } = usePermissions();
  const allowed = !permsLoading && can(VIEW_PERMISSION);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!clientId || !allowed) { setData(null); return undefined; }
    let alive = true;
    setLoading(true);
    fetchBalance(clientId, false).then((d) => {
      if (alive) { setData(d); setLoading(false); }
    });
    const fn = (d) => { if (alive) { setData(d); setLoading(false); } };
    if (!listeners.has(clientId)) listeners.set(clientId, new Set());
    listeners.get(clientId).add(fn);
    return () => { alive = false; listeners.get(clientId)?.delete(fn); };
  }, [clientId, allowed]);

  const refresh = useCallback(() => {
    if (!clientId || !allowed) return;
    setLoading(true);
    fetchBalance(clientId, true);
  }, [clientId, allowed]);

  return { allowed, data, loading, refresh };
}

function money(v) {
  return `$${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// QuickBooks dates are plain "YYYY-MM-DD"; format without a timezone shift.
function qbDate(s) {
  if (!s) return "—";
  const [y, m, d] = String(s).split("-").map(Number);
  if (!y || !m || !d) return s;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function timeAgo(iso) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins === 1) return "1 min ago";
  if (mins < 60) return `${mins} min ago`;
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** Small chips: "Owes $240" (amber) / "Credit $60" (green) / "Paid up". Renders nothing when not applicable. */
export function QuickBooksBalanceBadge({ clientId, showPaidUp = true }) {
  const { allowed, data, loading } = useQuickbooksBalance(clientId);
  if (!allowed) return null;
  if (loading && !data) {
    return <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-400">QuickBooks…</span>;
  }
  if (!data || data.state !== "ok") return null;
  const owes = data.openTotal > 0;
  const credit = data.creditTotal > 0;
  return (
    <span className="inline-flex flex-wrap items-center gap-1" title="From QuickBooks">
      {owes && (
        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">
          Owes {money(data.openTotal)}
        </span>
      )}
      {credit && (
        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
          Credit {money(data.creditTotal)}
        </span>
      )}
      {!owes && !credit && showPaidUp && (
        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-500">
          Paid up
        </span>
      )}
    </span>
  );
}

/**
 * Full card: QuickBooks balance, open invoices, credits, and (for comparison)
 * what the app's own invoices say is still due.
 */
export function QuickBooksBalanceCard({ clientId, appOpenTotal = null, appOpenCount = null }) {
  const { allowed, data, loading, refresh } = useQuickbooksBalance(clientId);
  const [showAll, setShowAll] = useState(false);
  if (!allowed) return null;

  const header = (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">QuickBooks balance</h2>
      <div className="flex items-center gap-3">
        {data?.fetchedAt && (
          <span className="text-xs text-slate-400">Checked {timeAgo(data.fetchedAt)}</span>
        )}
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading ? "Checking…" : "Refresh"}
        </button>
      </div>
    </div>
  );

  let body;
  if (loading && !data) {
    body = <p className="text-sm text-slate-400">Checking QuickBooks…</p>;
  } else if (!data) {
    body = null;
  } else if (data.state !== "ok") {
    const tone = data.state === "not_found" || data.state === "not_connected" ? "text-slate-500" : "text-red-600";
    body = <p className={`text-sm ${tone}`}>{data.message || "QuickBooks balance is not available."}</p>;
  } else {
    const invoices = showAll ? data.openInvoices : data.openInvoices.slice(0, 5);
    const credits = showAll ? data.credits : data.credits.slice(0, 5);
    const more = data.openInvoices.length > 5 || data.credits.length > 5;
    body = (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className={`rounded-xl border p-4 ${data.balance > 0 ? "border-amber-100 bg-amber-50" : data.balance < 0 ? "border-emerald-100 bg-emerald-50" : "border-slate-100 bg-slate-50"}`}>
            <p className={`text-2xl font-bold ${data.balance > 0 ? "text-amber-700" : data.balance < 0 ? "text-emerald-700" : "text-slate-700"}`}>
              {data.balance < 0 ? `${money(-data.balance)} credit` : money(data.balance)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">Balance in QuickBooks</p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-2xl font-bold text-slate-700">{money(data.openTotal)}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Open invoices ({data.openInvoices.length})
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
            <p className={`text-2xl font-bold ${data.creditTotal > 0 ? "text-emerald-700" : "text-slate-700"}`}>{money(data.creditTotal)}</p>
            <p className="mt-0.5 text-xs text-slate-500">Unused credit ({data.credits.length})</p>
          </div>
        </div>

        {data.openInvoices.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500">Open invoices</p>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-100">
              {invoices.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="text-slate-700">
                    {inv.docNumber ? `#${inv.docNumber}` : "Invoice"} · {qbDate(inv.date)}
                    {inv.dueDate && <span className="text-slate-400"> · due {qbDate(inv.dueDate)}</span>}
                  </span>
                  <span className="whitespace-nowrap text-slate-500">
                    <span className="font-semibold text-amber-700">{money(inv.balance)}</span>
                    {inv.balance !== inv.total && <span> of {money(inv.total)}</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {data.credits.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500">Credit available</p>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-100">
              {credits.map((cr) => (
                <div key={`${cr.kind}-${cr.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="text-slate-700">
                    {cr.kind === "credit_memo" ? "Credit memo" : "Unapplied payment"}
                    {cr.docNumber ? ` #${cr.docNumber}` : ""} · {qbDate(cr.date)}
                  </span>
                  <span className="whitespace-nowrap text-slate-500">
                    <span className="font-semibold text-emerald-700">{money(cr.remaining)}</span>
                    {cr.remaining !== cr.total && <span> of {money(cr.total)}</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {more && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
            {showAll ? "Show fewer" : "Show all"}
          </button>
        )}

        <p className="text-xs text-slate-400">
          QuickBooks customer: {data.customer?.name || "—"}
          {data.customer && !data.customer.active && " (inactive in QuickBooks)"}
          {data.linkedBy === "name" && " · matched by name"}
          {data.truncated && " · showing the latest 1,000 of each kind"}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      {header}
      {body}
      {appOpenTotal != null && (
        <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
          In this app: {money(appOpenTotal)} still due on {appOpenCount ?? 0} invoice{appOpenCount === 1 ? "" : "s"}.
          {" "}QuickBooks also counts invoices, payments and credits entered directly there.
        </p>
      )}
    </div>
  );
}
