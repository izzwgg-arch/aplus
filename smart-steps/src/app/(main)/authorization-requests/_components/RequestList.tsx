"use client";

import { StatusChip, fmtWhen, type RequestsResponse } from "./shared";

export function RequestList({ requests, onOpen, hideChild }: { requests: RequestsResponse["requests"]; onOpen: (id: string) => void; hideChild?: boolean }) {
  return (
    <div className="glass-card divide-y divide-[var(--glass-border)]">
      {requests.map((r) => (
        <button key={r.id} type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-wrap items-center justify-between gap-2 p-4 text-left hover:bg-white/5">
          <span className="min-w-0 flex-1">
            <span className={`block text-sm text-[var(--foreground)] ${r.unread ? "font-bold" : "font-medium"}`}>{hideChild ? r.insurerName : `${r.client.name} · ${r.insurerName}`}</span>
            <span className="block break-words text-xs text-zinc-500">Sent {fmtWhen(r.createdAt)} by {r.sentBy} to {r.insurerEmail}</span>
            <span className="block break-words text-xs text-zinc-500">{r.files.join(", ")}</span>
          </span>
          <StatusChip r={r} />
        </button>
      ))}
    </div>
  );
}
