"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { REQUESTS_API, callApi, fmtWhen, jsonInit, type RequestsResponse } from "./shared";

type Settings = { address: string; senderName: string; hasPassword: boolean; enabled: boolean; baaConfirmed: boolean };
type Insurer = { id: string; name: string; email: string; isActive: boolean };
type Review = { id: string; fromAddress: string; subject: string; receivedAt: string };

const label = "mb-1 block text-xs font-medium text-zinc-400";
const onError = (e: Error) => { toast.error(e.message, { duration: 10000 }); };

function MailboxForm({ initial }: { initial: Settings }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ ...initial, appPassword: "" });
  const save = useMutation({
    mutationFn: () => callApi<Settings>(`${REQUESTS_API}/settings`, jsonInit("PUT", f)),
    onSuccess: (s) => { setF({ ...s, appPassword: "" }); toast.success("Saved"); qc.invalidateQueries({ queryKey: ["authorization-requests"] }); },
    onError,
  });
  const test = useMutation({
    mutationFn: () => callApi(`${REQUESTS_API}/settings`, { method: "POST" }),
    onSuccess: () => toast.success("Connected. Sending and reading both work."),
    onError,
  });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h3 className="text-sm font-semibold text-[var(--foreground)]">Email account</h3>
      <div className="grid gap-3 md:grid-cols-3">
        <label><span className={label}>Email address</span><input type="email" required className="field-input w-full text-sm" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} autoComplete="off" /></label>
        <label><span className={label}>Name insurers see</span><input className="field-input w-full text-sm" value={f.senderName} onChange={(e) => setF({ ...f, senderName: e.target.value })} /></label>
        <label><span className={label}>Google app password</span><input type="password" className="field-input w-full text-sm" value={f.appPassword} onChange={(e) => setF({ ...f, appPassword: e.target.value })} placeholder={f.hasPassword ? "Saved. Leave empty to keep it" : "16 letters"} autoComplete="new-password" /></label>
      </div>
      <p className="text-xs text-zinc-500">This is a password made for the Tracker at myaccount.google.com/apppasswords, not the normal one. Staff never see it, or any email that is not about a request.</p>
      <label className="flex items-start gap-2 text-sm text-[var(--foreground)]"><input type="checkbox" className="mt-1" checked={f.baaConfirmed} onChange={(e) => setF({ ...f, baaConfirmed: e.target.checked })} /><span>The HIPAA agreement (BAA) was accepted in Google Admin for this account. <span className="text-zinc-500">Nothing can be sent until this is checked.</span></span></label>
      <label className="flex items-start gap-2 text-sm text-[var(--foreground)]"><input type="checkbox" className="mt-1" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /><span>Turn on sending and collecting replies</span></label>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
        <button type="button" className="btn-secondary" disabled={!initial.hasPassword || test.isPending} onClick={() => test.mutate()}>{test.isPending ? "Testing…" : "Test connection"}</button>
      </div>
    </form>
  );
}

const EMPTY = { id: "", name: "", email: "", isActive: true };

function Insurers() {
  const qc = useQueryClient();
  const [f, setF] = useState<Insurer>(EMPTY);
  const { data = [] } = useQuery<Insurer[]>({ queryKey: ["authorization-requests", "insurers"], queryFn: () => callApi(`${REQUESTS_API}/insurers`) });
  const save = useMutation({
    mutationFn: (i: Insurer) => callApi(`${REQUESTS_API}/insurers`, jsonInit("PUT", i)),
    onSuccess: () => { setF(EMPTY); toast.success("Saved"); qc.invalidateQueries({ queryKey: ["authorization-requests"] }); },
    onError,
  });
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-[var(--foreground)]">Insurance companies</h3>
      <p className="text-xs text-zinc-500">Requests can be sent only to these addresses.</p>
      {data.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--glass-border)] pb-2 text-sm">
          <span className={`break-all ${i.isActive ? "text-[var(--foreground)]" : "text-zinc-500 line-through"}`}><b>{i.name}</b> · {i.email}</span>
          <span className="flex gap-3 text-xs">
            <button type="button" className="text-[var(--accent-cyan)] hover:underline" onClick={() => setF(i)}>Edit</button>
            <button type="button" className="text-zinc-400 hover:underline" onClick={() => save.mutate({ ...i, isActive: !i.isActive })}>{i.isActive ? "Turn off" : "Turn on"}</button>
          </span>
        </div>
      ))}
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(f); }}>
        <label className="min-w-[12rem] flex-1"><span className={label}>Company</span><input required className="field-input w-full text-sm" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="min-w-[14rem] flex-1"><span className={label}>Email for authorization requests</span><input type="email" required className="field-input w-full text-sm" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <button className="btn-primary" disabled={save.isPending}>{f.id ? "Save" : "Add"}</button>
        {f.id && <button type="button" className="btn-secondary" onClick={() => setF(EMPTY)}>Cancel</button>}
      </form>
    </div>
  );
}

export function ReviewList({ requests }: { requests: RequestsResponse["requests"] }) {
  const qc = useQueryClient();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const { data = [] } = useQuery<Review[]>({ queryKey: ["authorization-requests", "review"], queryFn: () => callApi(`${REQUESTS_API}/review`) });
  const decide = useMutation({
    mutationFn: (v: { id: string; requestId: string | null }) => callApi(`${REQUESTS_API}/review`, jsonInit("POST", v)),
    onSettled: () => qc.invalidateQueries({ queryKey: ["authorization-requests"] }),
    onError,
  });
  if (!data.length) return null;
  return (
    <div className="glass-card space-y-3 border-amber-500/40 p-5">
      <h2 className="text-sm font-semibold text-[var(--foreground)]">Emails from insurers that are not replies to a request</h2>
      <p className="text-xs text-zinc-500">Only admins see this. Add an email to a request to let the staff read it, or leave it out.</p>
      {data.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 border-t border-[var(--glass-border)] pt-3 text-sm">
          <span className="min-w-[14rem] flex-1 break-words text-[var(--foreground)]"><b>{r.subject || "(no subject)"}</b><br /><span className="text-xs text-zinc-500">{r.fromAddress} · {fmtWhen(r.receivedAt)}</span></span>
          <select aria-label="Request" className="field-input text-sm" value={picks[r.id] ?? ""} onChange={(e) => setPicks({ ...picks, [r.id]: e.target.value })}>
            <option value="">Choose a request…</option>
            {requests.map((q) => <option key={q.id} value={q.id}>{q.client.name} · {q.insurerName} · {fmtWhen(q.createdAt)}</option>)}
          </select>
          <button type="button" className="btn-primary" disabled={!picks[r.id] || decide.isPending} onClick={() => decide.mutate({ id: r.id, requestId: picks[r.id] })}>Add</button>
          <button type="button" className="btn-secondary" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, requestId: null })}>Leave out</button>
        </div>
      ))}
    </div>
  );
}

export function AdminPanel() {
  const { data, error } = useQuery<Settings>({ queryKey: ["authorization-requests", "settings"], queryFn: () => callApi(`${REQUESTS_API}/settings`) });
  return (
    <div className="glass-card space-y-6 p-5">
      {error && <p className="text-sm text-red-500">{error.message}</p>}
      {data && <MailboxForm initial={data} />}
      <Insurers />
    </div>
  );
}
