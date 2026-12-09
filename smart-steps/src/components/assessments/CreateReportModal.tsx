"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { toast } from "sonner";

// ── Create Client Report modal ───────────────────────────────────────────────
// Shared by the sidebar Assessments page (template fixed, client picked) and a
// client's own Assessments tab (client fixed, template picked).
export type ReportTemplateOption = { id: string; name: string };
export type ReportClientOption = { id: string; name: string };
type BcbaOption = { userId: string; userName: string };

export function CreateReportModal({
  template, templates, clients, fixedClient, onClose, onCreated,
}: {
  /** A fixed template (sidebar page). When absent, `templates` is offered as a dropdown. */
  template?: ReportTemplateOption;
  templates?: ReportTemplateOption[];
  clients?: ReportClientOption[];
  /** A fixed client (client Assessments tab) — hides the client picker. */
  fixedClient?: ReportClientOption;
  onClose: () => void; onCreated: (id: string) => void;
}) {
  const [templateId, setTemplateId]                 = useState(template?.id ?? (templates?.length === 1 ? templates[0].id : ""));
  const chosenTemplate = template ?? templates?.find((t) => t.id === templateId) ?? null;
  const [clientId, setClientId]                     = useState(fixedClient?.id ?? "");
  const [title, setTitle]                           = useState(chosenTemplate?.name ?? "");
  const [titleTouched, setTitleTouched]             = useState(false);
  const [servicePeriodStart, setServicePeriodStart] = useState("");
  const [servicePeriodEnd,   setServicePeriodEnd]   = useState("");
  const [assessmentType, setAssessmentType]         = useState<"initial" | "reassessment">("reassessment");
  const [bcbaUserId, setBcbaUserId]                 = useState("");
  const [bcbaOptions, setBcbaOptions]               = useState<BcbaOption[]>([]);
  const [loadingBcba, setLoadingBcba]               = useState(true);
  const [showManualProvider, setShowManualProvider] = useState(false);
  const [bcbaManualName, setBcbaManualName]         = useState("");
  const [bcbaManualEmail, setBcbaManualEmail]       = useState("");
  const [bcbaManualCreds, setBcbaManualCreds]       = useState("");
  const [saving, setSaving]                         = useState(false);

  // The dropdown lists EVERY active BCBA in the clinic, not just the ones
  // assigned to the selected client (changed 2026-11-02 at the user's request).
  useEffect(() => {
    let cancelled = false;
    fetch(`/smart-steps/api/users?forDropdown=1`)
      .then((r) => r.ok ? r.json() : [])
      .then((data: { id: string; name: string | null; role: string }[]) => {
        if (cancelled) return;
        const bcbas = data
          .filter((u) => u.role === "BCBA")
          .map((u) => ({ userId: u.id, userName: u.name ?? u.id }));
        setBcbaOptions(bcbas);
        if (bcbas.length === 1) setBcbaUserId(bcbas[0].userId);
      })
      .catch(() => { if (!cancelled) setBcbaOptions([]); })
      .finally(() => { if (!cancelled) setLoadingBcba(false); });
    return () => { cancelled = true; };
  }, []);

  // Picking a client preselects that client's assigned BCBA as a convenience —
  // the dropdown itself stays unfiltered, so any BCBA can still be chosen.
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    fetch(`/smart-steps/api/clients/${clientId}/assignments`)
      .then((r) => r.ok ? r.json() : [])
      .then((data: { role: string; userId: string }[]) => {
        if (cancelled) return;
        const assigned = data.find((a) => a.role === "BCBA");
        if (assigned) setBcbaUserId(assigned.userId);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [clientId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!chosenTemplate) { toast.error("Select a template"); return; }
    if (!clientId) { toast.error("Select a client"); return; }
    setSaving(true);
    try {
      const res = await fetch(`/smart-steps/api/report-templates/${chosenTemplate.id}/generate-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          title: title.trim() || chosenTemplate.name,
          assessmentType,
          ...(bcbaUserId                  && { bcbaUserId }),
          ...(bcbaManualName.trim()       && { bcbaManualName: bcbaManualName.trim() }),
          ...(bcbaManualEmail.trim()      && { bcbaManualEmail: bcbaManualEmail.trim() }),
          ...(bcbaManualCreds.trim()      && { bcbaManualCredentials: bcbaManualCreds.trim() }),
          ...(servicePeriodStart          && { servicePeriodStart }),
          ...(servicePeriodEnd            && { servicePeriodEnd }),
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const report = await res.json();
      toast.success("Report created!");
      onCreated(report.id);
    } catch {
      toast.error("Could not create report.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.15 }}
        className="glass-card w-full max-w-md rounded-2xl p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--foreground)]">Create Client Report</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {fixedClient ? <>For: <span className="text-[var(--accent-cyan)]">{fixedClient.name}</span></> : null}
              {fixedClient && template ? " · " : null}
              {template ? <>From template: <span className="text-[var(--accent-cyan)]">{template.name}</span></> : null}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-500 hover:text-[var(--foreground)] hover:bg-white/10 transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">

          {/* Template (only when not fixed) */}
          {!template && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Template *</label>
              {templates && templates.length > 0 ? (
                <select
                  className="field-input w-full"
                  value={templateId}
                  onChange={(e) => {
                    setTemplateId(e.target.value);
                    const t = templates.find((x) => x.id === e.target.value);
                    if (t && !titleTouched) setTitle(t.name);
                  }}
                >
                  <option value="">Select template…</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              ) : (
                <p className="text-xs text-zinc-500 italic">Loading templates…</p>
              )}
            </div>
          )}

          {/* Client (only when not fixed) */}
          {!fixedClient && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Client *</label>
              <select className="field-input w-full" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">Select client…</option>
                {(clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}

          {/* Assessment type */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Assessment Type *</label>
            <div className="flex gap-2">
              {(["initial", "reassessment"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setAssessmentType(t)}
                  className={`flex-1 rounded-xl border py-2 text-sm font-medium transition-all ${
                    assessmentType === t
                      ? "border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/15 text-[var(--accent-cyan)]"
                      : "border-[var(--glass-border)] bg-[var(--glass-bg)] text-zinc-400 hover:text-[var(--foreground)]"
                  }`}
                >
                  {t === "initial" ? "Initial" : "Reassessment"}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-zinc-600">
              {assessmentType === "initial"
                ? "No mastered goals — paragraph summaries focus on current & future treatment."
                : "Includes mastered goals, progress summaries, and in-treatment targets."}
            </p>
          </div>

          {/* BCBA selector */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">BCBA / Provider</label>
            {loadingBcba ? (
              <p className="text-xs text-zinc-500">Loading BCBAs…</p>
            ) : bcbaOptions.length === 0 ? (
              <p className="text-xs text-zinc-600 italic">No BCBA accounts found — enter manually below or leave blank for placeholders</p>
            ) : (
              <select className="field-input w-full" value={bcbaUserId} onChange={(e) => setBcbaUserId(e.target.value)}>
                <option value="">Select BCBA…</option>
                {bcbaOptions.map((b) => (
                  <option key={b.userId} value={b.userId}>{b.userName}</option>
                ))}
              </select>
            )}
          </div>

          {/* Manual provider entry */}
          <div className="rounded-xl border border-[var(--glass-border)] bg-[var(--glass-bg)] p-3">
            <button
              type="button"
              onClick={() => setShowManualProvider((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-semibold text-zinc-400 uppercase tracking-wide"
            >
              <span>Manual Provider Entry {bcbaManualName.trim() ? `— ${bcbaManualName.trim()}` : "(optional)"}</span>
              <span className="text-zinc-600">{showManualProvider ? "▲" : "▼"}</span>
            </button>
            {showManualProvider && (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] text-zinc-500">
                  For external BCBAs, contractors, or non-system providers.
                  {bcbaUserId ? " A selected BCBA above takes priority." : " Leave blank to use placeholders."}
                </p>
                <input
                  className="field-input w-full"
                  placeholder="Provider name"
                  value={bcbaManualName}
                  onChange={(e) => setBcbaManualName(e.target.value)}
                />
                <input
                  className="field-input w-full"
                  placeholder="Provider email (optional)"
                  value={bcbaManualEmail}
                  onChange={(e) => setBcbaManualEmail(e.target.value)}
                />
                <input
                  className="field-input w-full"
                  placeholder="Credentials e.g. BCBA, LBA, MS (optional)"
                  value={bcbaManualCreds}
                  onChange={(e) => setBcbaManualCreds(e.target.value)}
                />
              </div>
            )}
          </div>

          {/* Title */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Report Title</label>
            <input
              className="field-input w-full"
              value={title}
              onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }}
              placeholder="Report title"
            />
          </div>

          {/* Service period */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Service Period Start</label>
              <input type="date" className="field-input w-full" value={servicePeriodStart} onChange={(e) => setServicePeriodStart(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400 uppercase tracking-wide">Service Period End</label>
              <input type="date" className="field-input w-full" value={servicePeriodEnd} onChange={(e) => setServicePeriodEnd(e.target.value)} />
            </div>
          </div>

          <p className="text-[11px] text-zinc-500 -mt-1">
            Client info, BCBA details, category summaries, and goal tables are auto-populated. Everything remains editable after generation.
          </p>

          <div className="flex gap-2 pt-1">
            <button type="button" className="btn-secondary flex-1 rounded-xl py-2.5 text-sm" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary flex-1 rounded-xl py-2.5 text-sm" disabled={saving || !clientId || !chosenTemplate}>
              {saving ? "Generating…" : "Generate Report"}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

