"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowLeft, Plus, ClipboardList, CheckCircle, Clock, FileText, ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RequirePermission } from "@/components/common/RequirePermission";
import { usePermissions } from "@/hooks/usePermissions";
import { CreateReportModal, type ReportTemplateOption } from "@/components/assessments/CreateReportModal";

type ClientAssessmentSummary = {
  id: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  totalScore?: number | null;
  notes?: string | null;
  template: {
    id: string;
    name: string;
    category?: string | null;
    scoringMethod?: string | null;
  };
  completedBy?: { name: string | null } | null;
  _count: { responses: number };
};

type ClientReport = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  // Nullable: ClientReport.template is SetNull when its template is deleted.
  template: { id: string; name: string; type: string } | null;
  _count: { sections: number };
};

const REPORT_STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  DRAFT:     { bg: "bg-zinc-500/20",    text: "text-zinc-400",    label: "Draft" },
  FINAL:     { bg: "bg-emerald-500/20", text: "text-emerald-400", label: "Final" },
  ARCHIVED:  { bg: "bg-amber-500/20",   text: "text-amber-400",   label: "Archived" },
};

export default function ClientAssessmentsPage() {
  return (
    <RequirePermission anyOf={["smartsteps.assessments.view.all", "smartsteps.reports.view.all"]}>
      <ClientAssessmentsPageInner />
    </RequirePermission>
  );
}

function ClientAssessmentsPageInner() {
  const params = useParams();
  const clientId = String(params.clientId ?? "");
  const qc = useQueryClient();
  const { can } = usePermissions();
  const canDeleteAssessment = can("smartsteps.assessments.delete");
  const canDeleteReport = can("smartsteps.reports.delete");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const router = useRouter();
  // "New assessment report" here = the same Create Client Report form as the
  // sidebar Assessments page, with this client filled in and a template picker.
  const canCreateReport = can("smartsteps.reports.create");
  const [showCreateReport, setShowCreateReport] = useState(false);

  const { data: clientInfo } = useQuery<{ id: string; name: string }>({
    queryKey: ["client-name", clientId],
    queryFn: async () => {
      const res = await fetch(`/smart-steps/api/clients/${clientId}`);
      if (!res.ok) throw new Error("Failed");
      const c = await res.json();
      return { id: c.id, name: c.name };
    },
    enabled: !!clientId && showCreateReport,
  });

  const { data: reportTemplates } = useQuery<ReportTemplateOption[]>({
    queryKey: ["report-templates"],
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/report-templates");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    enabled: showCreateReport,
  });

  async function deleteAssessment(a: ClientAssessmentSummary) {
    const ok = window.confirm(
      `Delete the "${a.template.name}" assessment started ${new Date(a.startedAt).toLocaleDateString()}?

` +
      `${a._count.responses} saved response${a._count.responses !== 1 ? "s" : ""} will be permanently removed. This cannot be undone.`
    );
    if (!ok) return;
    setDeletingId(a.id);
    try {
      const res = await fetch(`/smart-steps/api/clients/${clientId}/assessments/${a.id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? "Failed to delete assessment");
      }
      toast.success("Assessment deleted");
      qc.invalidateQueries({ queryKey: ["client-assessments", clientId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingId(null);
    }
  }

  async function deleteReport(r: ClientReport) {
    const ok = window.confirm(
      `Delete the clinical report "${r.title}"?

` +
      `Its ${r._count.sections} section${r._count.sections !== 1 ? "s" : ""} will be permanently removed. This cannot be undone.`
    );
    if (!ok) return;
    setDeletingId(r.id);
    try {
      const res = await fetch(`/smart-steps/api/client-reports/${r.id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? "Failed to delete report");
      }
      toast.success("Report deleted");
      qc.invalidateQueries({ queryKey: ["client-reports", clientId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingId(null);
    }
  }

  const { data: assessments = [], isLoading, error } = useQuery<ClientAssessmentSummary[]>({
    queryKey: ["client-assessments", clientId],
    queryFn: async () => {
      const res = await fetch(`/smart-steps/api/clients/${clientId}/assessments`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    enabled: !!clientId,
  });

  const {
    data: reports = [],
    isLoading: loadingReports,
    error: reportsError,
  } = useQuery<ClientReport[]>({
    queryKey: ["client-reports", clientId],
    queryFn: async () => {
      const res = await fetch(`/smart-steps/api/clients/${clientId}/reports`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    enabled: !!clientId,
  });

  const completed  = assessments.filter((a) => a.status === "COMPLETED");
  const inProgress = assessments.filter((a) => a.status === "IN_PROGRESS");

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mb-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href={`/clients/${clientId}`} className="tap-target rounded-xl p-2 text-zinc-400 hover:bg-[var(--glass-bg)] hover:text-[var(--foreground)]">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-[var(--foreground)]">Assessments</h1>
            <p className="text-zinc-500 text-sm">
              {completed.length} scoring completed · {inProgress.length} in progress · {reports.length} clinical report{reports.length !== 1 ? "s" : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {canCreateReport && (
            <button
              type="button"
              onClick={() => setShowCreateReport(true)}
              className="btn-primary tap-target inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
            >
              <FileText className="h-4 w-4" />
              New assessment report
            </button>
          )}
          <Link
            href={`/clients/${clientId}/assessments/new`}
            className="btn-secondary tap-target inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
          >
            <Plus className="h-4 w-4" />
            New scoring assessment
          </Link>
        </div>
      </motion.div>

      {showCreateReport && clientInfo && (
        <CreateReportModal
          fixedClient={clientInfo}
          templates={reportTemplates}
          onClose={() => setShowCreateReport(false)}
          onCreated={(reportId) => {
            setShowCreateReport(false);
            qc.invalidateQueries({ queryKey: ["client-reports", clientId] });
            router.push(`/assessments/reports/${reportId}`);
          }}
        />
      )}

      {error && (
        <div className="mb-4 rounded-2xl border border-[var(--accent-pink)]/30 bg-[var(--accent-pink)]/10 p-4 text-sm text-[var(--accent-pink)]">
          Failed to load assessments.
        </div>
      )}

      {/* ── Scoring assessments ──────────────────────────────────────────────── */}
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-2">
        <ClipboardList className="h-4 w-4" /> Scoring Assessments
      </h2>

      {isLoading ? (
        <div className="space-y-3 mb-10">
          {[1, 2].map((i) => <div key={i} className="glass-card skeleton h-24 rounded-2xl" />)}
        </div>
      ) : assessments.length === 0 ? (
        <div className="mb-10 rounded-2xl border border-dashed border-[var(--glass-border)] py-12 text-center">
          <ClipboardList className="h-10 w-10 text-zinc-600 mx-auto mb-3" />
          <p className="text-zinc-400 font-medium mb-1">No assessments yet</p>
          <p className="text-zinc-600 text-sm mb-4">Assign an assessment template to start evaluating this client</p>
          <Link href={`/clients/${clientId}/assessments/new`} className="btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold">
            <Plus className="h-4 w-4" /> Start assessment
          </Link>
        </div>
      ) : (
        <motion.div
          className="space-y-3 mb-10"
          initial="hidden"
          animate="visible"
          variants={{ visible: { transition: { staggerChildren: 0.05 } }, hidden: {} }}
        >
          {assessments.map((a) => (
            <motion.div key={a.id} variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}>
              <div className="glass-card rounded-2xl p-4 flex items-center gap-4 hover:shadow-[var(--glow-cyan)] transition-shadow">
                <Link href={`/clients/${clientId}/assessments/${a.id}`} className="flex flex-1 items-center gap-4 min-w-0">
                  <div className={`rounded-xl p-3 shrink-0 ${a.status === "COMPLETED" ? "bg-emerald-500/20" : "bg-amber-500/20"}`}>
                    {a.status === "COMPLETED"
                      ? <CheckCircle className="h-5 w-5 text-emerald-400" />
                      : <Clock className="h-5 w-5 text-amber-400" />
                    }
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-[var(--foreground)] truncate">{a.template.name}</p>
                      <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
                        a.status === "COMPLETED" ? "bg-emerald-500/20 text-emerald-400"
                        : "bg-amber-500/20 text-amber-400"
                      }`}>
                        {a.status === "COMPLETED" ? "Completed" : "In progress"}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {a.template.category && `${a.template.category} · `}
                      Started {new Date(a.startedAt).toLocaleDateString()}
                      {a.completedAt && ` · Completed ${new Date(a.completedAt).toLocaleDateString()}`}
                    </p>
                    <p className="text-xs text-zinc-600 mt-0.5">
                      {a._count.responses} response{a._count.responses !== 1 ? "s" : ""} saved
                      {a.completedBy?.name && ` · by ${a.completedBy.name}`}
                    </p>
                  </div>
                  {a.totalScore !== null && a.totalScore !== undefined && (
                    <div className="text-right shrink-0">
                      <p className="text-xl font-bold text-[var(--accent-cyan)]">{a.totalScore.toFixed(0)}</p>
                      <p className="text-xs text-zinc-500">total score</p>
                    </div>
                  )}
                </Link>
                {canDeleteAssessment && (
                  <button
                    type="button"
                    onClick={() => void deleteAssessment(a)}
                    disabled={deletingId === a.id}
                    aria-label="Delete assessment"
                    title="Delete assessment"
                    className="shrink-0 rounded-lg p-2 text-zinc-600 hover:bg-[var(--accent-pink)]/10 hover:text-[var(--accent-pink)] transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </motion.div>
          ))}
        </motion.div>
      )}

      {/* ── Clinical Reports ─────────────────────────────────────────────────── */}
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-2">
        <FileText className="h-4 w-4" /> Clinical Reports
      </h2>

      {reportsError && (
        <div className="mb-4 rounded-2xl border border-[var(--accent-pink)]/30 bg-[var(--accent-pink)]/10 p-4 text-sm text-[var(--accent-pink)]">
          Failed to load clinical reports.
        </div>
      )}

      {loadingReports ? (
        <div className="space-y-3">
          {[1, 2].map((i) => <div key={i} className="glass-card skeleton h-20 rounded-2xl" />)}
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--glass-border)] py-12 text-center">
          <FileText className="h-10 w-10 text-zinc-600 mx-auto mb-3" />
          <p className="text-zinc-400 font-medium mb-1">No clinical reports yet</p>
          {canCreateReport ? (
            <button
              type="button"
              onClick={() => setShowCreateReport(true)}
              className="btn-primary mt-2 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
            >
              <FileText className="h-4 w-4" /> New assessment report
            </button>
          ) : (
            <p className="text-zinc-600 text-sm">No clinical report has been created for this client.</p>
          )}
        </div>
      ) : (
        <motion.div
          className="space-y-3"
          initial="hidden"
          animate="visible"
          variants={{ visible: { transition: { staggerChildren: 0.05 } }, hidden: {} }}
        >
          {reports.map((r) => {
            const statusStyle = REPORT_STATUS_STYLES[r.status] ?? REPORT_STATUS_STYLES.DRAFT;
            return (
              <motion.div key={r.id} variants={{ hidden: { opacity: 0, y: 8 }, visible: { opacity: 1, y: 0 } }}>
                <div className="glass-card rounded-2xl p-4 flex items-center gap-4 hover:shadow-[var(--glow-cyan)] transition-shadow">
                  <Link href={`/assessments/reports/${r.id}`} target="_blank" rel="noopener noreferrer" className="flex flex-1 items-center gap-4 min-w-0">
                    <div className="rounded-xl p-3 shrink-0 bg-[var(--accent-cyan)]/15">
                      <FileText className="h-5 w-5 text-[var(--accent-cyan)]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-[var(--foreground)] truncate">{r.title}</p>
                        <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${statusStyle.bg} ${statusStyle.text}`}>
                          {statusStyle.label}
                        </span>
                        {r.template && (
                          <span className="text-xs px-2 py-0.5 rounded-full shrink-0 bg-[var(--accent-cyan)]/15 text-[var(--accent-cyan)]">
                            {r.template.type.replace(/_/g, " ")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {r.template ? `Template: ${r.template.name} · ` : ""}{r._count.sections} section{r._count.sections !== 1 ? "s" : ""}
                      </p>
                      <p className="text-xs text-zinc-600 mt-0.5">
                        Created {new Date(r.createdAt).toLocaleDateString()}
                        {r.updatedAt !== r.createdAt && ` · Updated ${new Date(r.updatedAt).toLocaleDateString()}`}
                      </p>
                    </div>
                    <ExternalLink className="h-4 w-4 text-zinc-600 shrink-0" />
                  </Link>
                  {canDeleteReport && (
                    <button
                      type="button"
                      onClick={() => void deleteReport(r)}
                      disabled={deletingId === r.id}
                      aria-label="Delete report"
                      title="Delete report"
                      className="shrink-0 rounded-lg p-2 text-zinc-600 hover:bg-[var(--accent-pink)]/10 hover:text-[var(--accent-pink)] transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}
