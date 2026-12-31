"use client";

import type { RequestDetails, RequestSummary } from "@/lib/authRequestApi";

export const REQUESTS_API = "/smart-steps/api/authorization-requests";

export type Conversation = RequestDetails & { answerTo: string };
export type RequestsResponse = {
  isAdmin: boolean;
  /** Why nothing can be sent now; null = ready. */
  blocked: string | null;
  from: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  toReview: number;
  clients: { id: string; name: string; subject: string; text: string }[];
  insurers: { id: string; name: string; email: string }[];
  requests: RequestSummary[];
};

export async function callApi<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? "Something went wrong. Please try again.");
  return data as T;
}
export const jsonInit = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function StatusChip({ r }: { r: Pick<RequestSummary, "status" | "replies" | "unread"> }) {
  const [label, tone] =
    r.status === "FAILED" ? ["Not sent", "border-red-500/30 bg-red-500/10 text-red-500"]
    : r.status === "SENDING" ? ["Not confirmed", "border-amber-500/30 bg-amber-500/10 text-amber-500"]
    : r.unread ? [r.unread === 1 ? "New reply" : `${r.unread} new replies`, "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"]
    : r.replies ? ["Replied", "border-sky-500/30 bg-sky-500/10 text-sky-500"]
    : ["Waiting for a reply", "border-zinc-500/30 bg-zinc-500/10 text-zinc-400"];
  return <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>;
}

export function FilePicker({ files, onChange, required }: { files: File[]; onChange: (f: File[]) => void; required?: boolean }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-zinc-400">Files{required ? " *" : " (optional)"}</span>
      <input
        type="file"
        multiple
        aria-label="Files"
        accept=".pdf,.docx,.png,.jpg,.jpeg,.tif,.tiff"
        className="block w-full text-sm text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-sm file:text-[var(--foreground)]"
        onChange={(e) => {
          onChange([...files, ...Array.from(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <p className="mt-1 text-[11px] text-zinc-500">PDF, Word (.docx) or pictures, up to 15 MB together.</p>
      {files.map((f, i) => (
        <div key={i} className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-[var(--glass-border)] px-3 py-1.5 text-sm">
          <span className="min-w-0 break-all text-[var(--foreground)]">{f.name} <span className="text-xs text-zinc-500">{fmtSize(f.size)}</span></span>
          <button type="button" className="text-xs text-red-500 hover:underline" onClick={() => onChange(files.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
    </div>
  );
}

export function sendForm(fields: Record<string, string>, files: File[]): RequestInit {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  files.forEach((f) => body.append("files", f));
  return { method: "POST", body };
}
