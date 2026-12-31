"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Send, X } from "lucide-react";
import { FilePicker, REQUESTS_API, callApi, fmtSize, sendForm, type RequestsResponse } from "./shared";

/** Write a request, look it over, send it. */
export function Compose({ data, initialClientId, onClose, onSent, onFailed }: {
  data: RequestsResponse;
  initialClientId?: string | null;
  onClose: () => void;
  onSent: (id: string) => void;
  onFailed: () => void;
}) {
  const first = data.clients.find((c) => c.id === initialClientId);
  const [clientId, setClientId] = useState(first?.id ?? "");
  const [insurerId, setInsurerId] = useState("");
  const [subject, setSubject] = useState(first?.subject ?? "");
  const [text, setText] = useState(first?.text ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [review, setReview] = useState(false);
  // One key per reviewed email: pressing Send twice cannot send it twice.
  const [sendKey, setSendKey] = useState("");

  const client = data.clients.find((c) => c.id === clientId);
  const insurer = data.insurers.find((i) => i.id === insurerId);

  function pickClient(id: string) {
    const next = data.clients.find((c) => c.id === id);
    // The wording names the child. Never leave the previous child's name in it.
    setClientId(id);
    setSubject(next?.subject ?? "");
    setText(next?.text ?? "");
    setFiles([]);
  }

  const send = useMutation({
    mutationFn: () => callApi<{ id: string }>(REQUESTS_API, sendForm({ clientId, insurerId, subject, text, sendKey }, files)),
    onSuccess: (r) => { toast.success("Request sent"); onSent(r.id); },
    onError: () => onFailed(),
  });

  const missing = !client ? "Choose a child." : !insurer ? "Choose an insurance company." : !subject.trim() ? "Enter a subject." : !text.trim() ? "Enter a message." : !files.length ? "Attach at least one file." : null;

  if (review && client && insurer) {
    return (
      <div className="glass-card space-y-4 p-5">
        <h2 className="text-lg font-semibold text-[var(--foreground)]">Check before sending</h2>
        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-zinc-500">Child</dt><dd className="font-semibold text-[var(--foreground)]">{client.name}</dd>
          <dt className="text-zinc-500">To</dt><dd className="break-all text-[var(--foreground)]"><b>{insurer.name}</b> · {insurer.email}</dd>
          <dt className="text-zinc-500">From</dt><dd className="break-all text-[var(--foreground)]">{data.from}</dd>
          <dt className="text-zinc-500">Subject</dt><dd className="break-words text-[var(--foreground)]">{subject}</dd>
          <dt className="text-zinc-500">Files</dt>
          <dd className="break-all text-[var(--foreground)]">{files.map((f, i) => <div key={i}>{f.name} <span className="text-xs text-zinc-500">{fmtSize(f.size)}</span></div>)}</dd>
          <dt className="text-zinc-500">Message</dt><dd className="whitespace-pre-wrap break-words text-[var(--foreground)]">{text}</dd>
        </dl>
        <p className="text-xs text-amber-500">Make sure every file belongs to {client.name}. An email cannot be taken back.</p>
        {send.error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{send.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={send.isPending || send.isError} onClick={() => send.mutate()}>
            <Send className="h-4 w-4" /> {send.isPending ? "Sending…" : "Send"}
          </button>
          <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={send.isPending} onClick={() => { send.reset(); setReview(false); }}>
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="glass-card space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[var(--foreground)]">New authorization request</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="btn-ghost"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-zinc-400">Child *</span>
          <select className="field-input w-full text-sm" value={clientId} onChange={(e) => pickClient(e.target.value)}>
            <option value="">Choose a child…</option>
            {data.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-zinc-400">Insurance company *</span>
          <select className="field-input w-full text-sm" value={insurerId} onChange={(e) => setInsurerId(e.target.value)}>
            <option value="">Choose from the list…</option>
            {data.insurers.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.email})</option>)}
          </select>
          {data.insurers.length === 0 && <span className="mt-1 block text-[11px] text-amber-500">The list is empty. An admin adds the companies.</span>}
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-zinc-400">Subject *</span>
        <input className="field-input w-full text-sm" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <span className="mt-1 block text-[11px] text-zinc-500">Initials only: do not put the child&apos;s full name in the subject.</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-zinc-400">Message *</span>
        <textarea className="field-input w-full text-sm" rows={9} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <FilePicker files={files} onChange={setFiles} required />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={Boolean(missing)} onClick={() => { setSendKey(crypto.randomUUID()); setReview(true); }}>Review</button>
        {missing && <span className="text-xs text-zinc-500">{missing}</span>}
      </div>
    </div>
  );
}
