"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { AUTH_REQUESTS_KEY } from "@/lib/authorizationAccess";
import { AdminPanel, ReviewList } from "./_components/AdminPanel";
import { Compose } from "./_components/Compose";
import { ConversationView } from "./_components/ConversationView";
import { RequestList } from "./_components/RequestList";
import { REQUESTS_API, callApi, fmtWhen, type RequestsResponse } from "./_components/shared";

function Requests() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("id");
  const qc = useQueryClient();
  const { can, isLoading: permsLoading } = usePermissions();
  const allowed = can(AUTH_REQUESTS_KEY);
  const [composing, setComposing] = useState(params.get("new") === "1");
  const [setup, setSetup] = useState(false);
  const [search, setSearch] = useState("");
  const [checking, setChecking] = useState(false);

  const { data, error, isLoading } = useQuery<RequestsResponse>({
    queryKey: ["authorization-requests", "list"],
    queryFn: () => callApi(REQUESTS_API),
    enabled: allowed,
    refetchInterval: 120_000,
  });

  if (!allowed) {
    return permsLoading ? null : <div className="p-6 md:p-8"><div className="glass-card p-8 text-center text-sm text-zinc-400">You don&apos;t have permission to send authorization requests.</div></div>;
  }

  const open = (id: string | null) => router.push(id ? `/authorization-requests?id=${id}` : "/authorization-requests");
  const refresh = () => qc.invalidateQueries({ queryKey: ["authorization-requests", "list"] });
  async function checkNow() {
    setChecking(true);
    try { qc.setQueryData(["authorization-requests", "list"], await callApi(`${REQUESTS_API}?check=1`)); } catch { await refresh(); } finally { setChecking(false); }
  }

  const q = search.trim().toLowerCase();
  const shown = (data?.requests ?? []).filter((r) => !q || `${r.client.name} ${r.insurerName} ${r.insurerEmail}`.toLowerCase().includes(q));

  return (
    <div className="max-w-4xl space-y-5 p-4 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--foreground)]"><Mail className="h-6 w-6 text-[var(--accent-cyan)]" /> Authorization requests</h1>
          <p className="text-sm text-zinc-500">Send requests to insurance companies by email and read their replies here.</p>
        </div>
        {!openId && data && (
          <div className="flex flex-wrap gap-2">
            {data.isAdmin && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => setSetup((s) => !s)}><Settings2 className="h-4 w-4" /> Setup</button>}
            {!composing && <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={Boolean(data.blocked)} onClick={() => setComposing(true)}><Plus className="h-4 w-4" /> New request</button>}
          </div>
        )}
      </div>

      {isLoading && <div className="skeleton h-40 rounded-xl" />}
      {error && <p role="alert" className="text-sm text-red-500">{error.message}</p>}
      {data?.blocked && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-500">{data.blocked}{data.isAdmin ? " Open Setup to finish." : " Ask an admin."}</p>}
      {data?.lastSyncError && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">New replies could not be collected. {data.lastSyncError}</p>}

      {openId ? <ConversationView key={openId} id={openId} blocked={data?.blocked ?? null} onBack={() => open(null)} /> : data && (
        <>
          {setup && data.isAdmin && <AdminPanel />}
          {composing && !data.blocked && (
            <Compose data={data} initialClientId={params.get("clientId")} onClose={() => setComposing(false)} onSent={(id) => { setComposing(false); refresh(); open(id); }} onFailed={refresh} />
          )}
          {data.isAdmin && data.toReview > 0 && <ReviewList requests={data.requests} />}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input className="field-input w-full text-sm" style={{ paddingLeft: "2.25rem" }} placeholder="Search child or insurance company" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={checking} onClick={checkNow}><RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} /> Check for replies</button>
            {data.lastSyncAt && <span className="text-xs text-zinc-500">Last checked {fmtWhen(data.lastSyncAt)}</span>}
          </div>
          {shown.length ? <RequestList requests={shown} onOpen={open} /> : <div className="glass-card p-8 text-center text-sm text-zinc-400">{q ? "Nothing matches." : "No requests yet."}</div>}
        </>
      )}
    </div>
  );
}

export default function AuthorizationRequestsPage() {
  return <Suspense><Requests /></Suspense>;
}
