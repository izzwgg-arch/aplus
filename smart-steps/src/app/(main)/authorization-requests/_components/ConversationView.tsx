"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download, Paperclip, Send } from "lucide-react";
import { FilePicker, REQUESTS_API, callApi, fmtSize, fmtWhen, sendForm, type Conversation } from "./shared";

export function ConversationView({ id, blocked, onBack }: { id: string; blocked: string | null; onBack: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sendKey, setSendKey] = useState(() => crypto.randomUUID());
  const [opening, setOpening] = useState<string | null>(null);

  const { data, error, isLoading } = useQuery<Conversation>({
    queryKey: ["authorization-requests", "one", id],
    queryFn: () => callApi(`${REQUESTS_API}/${id}`),
  });
  // Opening it cleared its "new reply" mark.
  const loaded = Boolean(data);
  useEffect(() => { if (loaded) qc.invalidateQueries({ queryKey: ["authorization-requests", "list"] }); }, [loaded, qc]);

  const answer = useMutation({
    mutationFn: () => callApi(`${REQUESTS_API}/${id}`, sendForm({ to: data!.answerTo, subject: /^re:/i.test(data!.subject) ? data!.subject : `Re: ${data!.subject}`, text, sendKey }, files)),
    onSuccess: () => { toast.success("Answer sent"); setText(""); setFiles([]); },
    onError: (e) => toast.error(e.message, { duration: 12000 }),
    onSettled: () => { setSendKey(crypto.randomUUID()); qc.invalidateQueries({ queryKey: ["authorization-requests"] }); },
  });

  async function openFile(fileId: string, name: string) {
    setOpening(fileId);
    try {
      const res = await fetch(`${REQUESTS_API}/${id}/files/${fileId}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The file could not be opened.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOpening(null);
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="btn-ghost inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" /> All requests</button>
      {isLoading && <div className="skeleton h-40 rounded-xl" />}
      {error && <p role="alert" className="text-sm text-red-500">{error.message}</p>}
      {data && (
        <>
          <div className="glass-card p-5">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">{data.client.name}</h2>
            <p className="break-words text-sm text-zinc-500">{data.insurerName} · {data.insurerEmail} · {data.subject}</p>
          </div>
          {data.messages.map((m) => (
            <div key={m.id} className={`glass-card p-5 ${m.direction === "IN" ? "border-l-4 border-l-emerald-500/60" : ""}`}>
              <div className="flex flex-wrap justify-between gap-2 text-xs text-zinc-500">
                <span className="break-all"><b className="text-[var(--foreground)]">{m.from}</b>{m.direction === "OUT" && <> to {m.to}</>}</span>
                <span>{fmtWhen(m.sentAt)}</span>
              </div>
              {m.status === "FAILED" && <p className="mt-2 text-sm font-semibold text-red-500">This email was not sent.</p>}
              {m.status === "SENDING" && <p className="mt-2 text-sm font-semibold text-amber-500">Not confirmed. Ask an admin to look in the Sent folder before sending it again.</p>}
              {!m.knownSender && <p className="mt-2 text-sm font-semibold text-amber-500">This did not come from {data.insurerName}&apos;s address. Be careful with what it asks and with its files.</p>}
              <p className="mt-3 whitespace-pre-wrap break-words text-sm text-[var(--foreground)]">{m.text}</p>
              {m.files.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {m.files.map((f) => f.canOpen ? (
                    <button key={f.id} type="button" disabled={opening !== null} onClick={() => openFile(f.id, f.filename)} className="btn-secondary inline-flex items-center gap-1.5 break-all text-left text-xs">
                      <Download className="h-3.5 w-3.5 shrink-0" /> {opening === f.id ? "Opening…" : f.filename}
                    </button>
                  ) : (
                    <span key={f.id} className="inline-flex items-center gap-1.5 break-all rounded-lg border border-[var(--glass-border)] px-2.5 py-1 text-xs text-zinc-400">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" /> {f.filename} {fmtSize(f.size)}{m.direction === "IN" && " (ask an admin to open it in the mailbox)"}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div className="glass-card space-y-3 p-5">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">Answer</h3>
            <p className="break-all text-xs text-zinc-500">Goes to {data.answerTo}</p>
            <textarea aria-label="Your answer" className="field-input w-full text-sm" rows={5} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
            <FilePicker files={files} onChange={setFiles} />
            <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={!text.trim() || answer.isPending || Boolean(blocked)} onClick={() => answer.mutate()}>
              <Send className="h-4 w-4" /> {answer.isPending ? "Sending…" : "Send answer"}
            </button>
            {blocked && <p className="text-xs text-amber-500">{blocked}</p>}
          </div>
        </>
      )}
    </div>
  );
}
