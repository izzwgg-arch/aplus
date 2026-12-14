"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { FileText, Download, FileSpreadsheet, BarChart2, ClipboardList, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { toast } from "sonner";
import { RequirePermission } from "@/components/common/RequirePermission";
import type { GoalProgressRow } from "@/lib/goalProgressReport";

type ReportType = "progress" | "session_summary" | "behavior" | "assessment_summary";

const REPORT_TYPES: { id: ReportType; label: string; desc: string; icon: typeof FileText }[] = [
  { id: "progress", label: "Progress report", desc: "Each goal: trials, % correct, and where it is up to", icon: BarChart2 },
  { id: "session_summary", label: "Session summary", desc: "Per-session trial counts and results", icon: FileSpreadsheet },
  { id: "behavior", label: "Behavior report", desc: "Frequency, ABC events, intensity", icon: FileText },
  { id: "assessment_summary", label: "Assessment history", desc: "Completed assessments and scores", icon: ClipboardList },
];

const REPORT_TO_TYPE: Record<string, string> = {
  progress: "progress",
  session_summary: "trials",
  behavior: "behaviors",
  assessment_summary: "assessments",
};

type ClientOption = { id: string; name: string };

function ReportsInner() {
  const searchParams = useSearchParams();
  const [selectedClientId, setSelectedClientId] = useState<string>(searchParams.get("clientId") ?? "");
  const [selectedReport, setSelectedReport] = useState<ReportType>("progress");
  const [dateRange, setDateRange] = useState({
    start: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
    end: new Date().toISOString().slice(0, 10),
  });
  const [exporting, setExporting] = useState(false);
  const [previewData, setPreviewData] = useState<Record<string, unknown> | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const { data: clients = [] } = useQuery<ClientOption[]>({
    queryKey: ["clients"],
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/clients");
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })) : [];
    },
  });

  async function loadPreview() {
    setPreviewLoading(true);
    setPreviewData(null);
    const type = REPORT_TO_TYPE[selectedReport] ?? "progress";
    const params = new URLSearchParams({ format: "json", type });
    if (selectedClientId) params.set("clientId", selectedClientId);
    if (dateRange.start) params.set("start", dateRange.start);
    if (dateRange.end) params.set("end", dateRange.end);

    try {
      const res = await fetch(`/smart-steps/api/reports?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load report");
      const data = await res.json();
      setPreviewData(data);
    } catch {
      toast.error("Failed to load report preview");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleExport() {
    if (!selectedClientId) return toast.error("Please select a client");
    setExporting(true);
    const type = REPORT_TO_TYPE[selectedReport] ?? "progress";
    const params = new URLSearchParams({ format: "csv", type });
    params.set("clientId", selectedClientId);
    if (dateRange.start) params.set("start", dateRange.start);
    if (dateRange.end) params.set("end", dateRange.end);

    try {
      const res = await fetch(`/smart-steps/api/reports?${params.toString()}`);
      if (!res.ok) throw new Error("Export failed");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `smart-steps-${type}-${dateRange.start}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success("CSV downloaded");
    } catch {
      toast.error("Export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="p-6 md:p-8 max-w-6xl">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Reports</h1>
        <p className="text-zinc-500 text-sm">Export real data from DB — trial records, behavior events, assessments</p>
      </motion.div>

      <div className="space-y-6">
        {/* Report type */}
        <div className="glass-card rounded-2xl p-5">
          <h2 className="font-semibold text-[var(--foreground)] mb-4">Report type</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {REPORT_TYPES.map((r) => {
              const Icon = r.icon;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => { setSelectedReport(r.id); setPreviewData(null); }}
                  className={`text-left rounded-2xl p-4 border transition-all ${
                    selectedReport === r.id
                      ? "border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10"
                      : "border-[var(--glass-border)] glass-card hover:border-[var(--accent-cyan)]/30"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className={`h-5 w-5 shrink-0 ${selectedReport === r.id ? "text-[var(--accent-cyan)]" : "text-zinc-500"}`} />
                    <div>
                      <p className="font-semibold text-[var(--foreground)] text-sm">{r.label}</p>
                      <p className="text-xs text-zinc-500 mt-0.5">{r.desc}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Filters */}
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <h2 className="font-semibold text-[var(--foreground)]">Filters</h2>

          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">Client</label>
            <select
              value={selectedClientId}
              onChange={(e) => { setSelectedClientId(e.target.value); setPreviewData(null); }}
              className="field-input w-full"
            >
              <option value="">All clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {clients.length === 0 && (
              <p className="text-xs text-zinc-600 mt-1">No clients found — create a client first</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Start date</label>
              <input
                type="date"
                value={dateRange.start}
                onChange={(e) => { setDateRange((d) => ({ ...d, start: e.target.value })); setPreviewData(null); }}
                className="field-input w-full"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">End date</label>
              <input
                type="date"
                value={dateRange.end}
                onChange={(e) => { setDateRange((d) => ({ ...d, end: e.target.value })); setPreviewData(null); }}
                className="field-input w-full"
              />
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={loadPreview}
            disabled={previewLoading}
            className="btn-secondary flex-1 tap-target rounded-xl py-3 text-sm font-semibold disabled:opacity-60"
          >
            {previewLoading ? "Loading…" : "Preview report"}
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || !selectedClientId}
            className="btn-primary tap-target inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {exporting ? "Exporting…" : "Export CSV"}
          </button>
        </div>

        {!selectedClientId && (
          <p className="text-xs text-zinc-600 text-center">Select a client to enable CSV export</p>
        )}

        {/* Preview */}
        {previewData && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card rounded-2xl p-5 space-y-3"
          >
            <h2 className="font-semibold text-[var(--foreground)]">Report preview</h2>

            {selectedReport === "progress" && (
              <ProgressPreview
                data={previewData as ProgressData}
                hasClient={!!selectedClientId}
              />
            )}

            {selectedReport === "behavior" && (
              <div>
                <p className="text-sm text-zinc-400">
                  {(previewData as { count?: number }).count ?? 0} behavior event{((previewData as { count?: number }).count ?? 0) !== 1 ? "s" : ""} in selected range
                </p>
                {((previewData as { count?: number }).count ?? 0) === 0 && (
                  <p className="text-xs text-zinc-600 mt-1">No behavior events recorded in this period</p>
                )}
              </div>
            )}

            {selectedReport === "session_summary" && (
              <div>
                <p className="text-sm text-zinc-400">
                  {(previewData as { total?: number }).total ?? 0} trial record{((previewData as { total?: number }).total ?? 0) !== 1 ? "s" : ""} found
                </p>
              </div>
            )}

            {selectedReport === "assessment_summary" && (
              <div>
                <p className="text-sm text-zinc-400">Assessment report not yet available via CSV — view individual assessments in the client profile.</p>
              </div>
            )}

            {((previewData as { total?: number; count?: number }).total ?? (previewData as { count?: number }).count ?? 0) > 0 && (
              <p className="text-xs text-zinc-600">Click &ldquo;Export CSV&rdquo; to download the full dataset.</p>
            )}
          </motion.div>
        )}
      </div>
    </div>
  );
}

type ProgressData = {
  total?: number;
  correct?: number;
  pct?: number;
  totals?: { trials: number; correct: number; pct: number; goals: number; goalsWithData: number; mastered: number; nearMastery: number } | null;
  goals?: GoalProgressRow[];
};

const PHASE_CHIP: Record<string, string> = {
  MASTERED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  ACQUISITION: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  BASELINE: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  NEW: "bg-zinc-500/15 text-zinc-300 border-zinc-500/30",
  MAINTENANCE: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  GENERALIZATION: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
};

function pctTone(pct: number | null, goal: number): string {
  if (pct == null) return "text-zinc-500";
  if (pct >= goal) return "text-emerald-400";
  if (pct >= goal - 20) return "text-[var(--accent-cyan)]";
  return "text-rose-400";
}

function fmtDay(day: string | null): string {
  if (!day) return "—";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function TrendIcon({ trend }: { trend: GoalProgressRow["trend"] }) {
  if (trend === "up") return <TrendingUp className="h-4 w-4 text-emerald-400" aria-label="Going up" />;
  if (trend === "down") return <TrendingDown className="h-4 w-4 text-rose-400" aria-label="Going down" />;
  if (trend === "steady") return <Minus className="h-4 w-4 text-zinc-500" aria-label="Steady" />;
  return <span className="text-zinc-600">—</span>;
}

function ProgressPreview({ data, hasClient }: { data: ProgressData; hasClient: boolean }) {
  const goals = data.goals ?? [];
  const totals = data.totals;
  if (!hasClient) {
    return <p className="text-sm text-zinc-500 text-center py-4">Select a client to see each goal&apos;s progress.</p>;
  }

  // Group by category, then skill area, keeping the API's order.
  const groups: { category: string; skillAreas: { skillArea: string; rows: GoalProgressRow[] }[] }[] = [];
  for (const g of goals) {
    let cat = groups.find((x) => x.category === g.category);
    if (!cat) { cat = { category: g.category, skillAreas: [] }; groups.push(cat); }
    let sa = cat.skillAreas.find((x) => x.skillArea === g.skillArea);
    if (!sa) { sa = { skillArea: g.skillArea, rows: [] }; cat.skillAreas.push(sa); }
    sa.rows.push(g);
  }

  const stats = [
    { label: "Total trials", value: totals?.trials ?? data.total ?? 0 },
    { label: "Correct %", value: `${totals?.pct ?? data.pct ?? 0}%` },
    { label: "Goals worked on", value: `${totals?.goalsWithData ?? 0} of ${totals?.goals ?? 0}` },
    { label: "Close to / at mastery", value: totals?.nearMastery ?? 0 },
    { label: "Mastered", value: totals?.mastered ?? 0 },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl bg-[var(--glass-bg)] border border-[var(--glass-border)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent-cyan)]">{s.value}</p>
            <p className="text-xs text-zinc-500">{s.label}</p>
          </div>
        ))}
      </div>

      {goals.length === 0 ? (
        <p className="text-sm text-zinc-500 text-center py-4">This client has no goals yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--glass-border)]">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-zinc-500 border-b border-[var(--glass-border)]">
                <th className="px-3 py-2 font-medium">Goal</th>
                <th className="px-3 py-2 font-medium">Stage</th>
                <th className="px-3 py-2 font-medium text-right">Trials</th>
                <th className="px-3 py-2 font-medium text-right" title="Correct ÷ trials in this period">Correct %</th>
                <th className="px-3 py-2 font-medium text-right" title="Last session's % correct">Last session</th>
                <th className="px-3 py-2 font-medium text-center" title="Last sessions compared with the first ones in this period">Trend</th>
                <th className="px-3 py-2 font-medium">Where it&apos;s up to</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((cat) => (
                <CategoryRows key={cat.category} category={cat.category} skillAreas={cat.skillAreas} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-zinc-600">
        Correct % counts independent correct answers only; prompted trials are shown separately in the CSV.
        Mastery uses each goal&apos;s own criterion (80% for 3 sessions when none is set).
      </p>
    </div>
  );
}

function CategoryRows({ category, skillAreas }: { category: string; skillAreas: { skillArea: string; rows: GoalProgressRow[] }[] }) {
  return (
    <>
      <tr className="bg-[var(--glass-bg)]">
        <td colSpan={7} className="px-3 py-2 text-xs font-bold uppercase tracking-wide text-[var(--foreground)]">{category}</td>
      </tr>
      {skillAreas.map((sa) => (
        <SkillAreaRows key={sa.skillArea} skillArea={sa.skillArea} rows={sa.rows} />
      ))}
    </>
  );
}

function SkillAreaRows({ skillArea, rows }: { skillArea: string; rows: GoalProgressRow[] }) {
  return (
    <>
      {skillArea !== "—" && (
        <tr>
          <td colSpan={7} className="px-3 pt-3 pb-1 text-xs font-semibold text-zinc-400">{skillArea}</td>
        </tr>
      )}
      {rows.map((r) => (
        <tr key={r.targetId} className={`border-t border-[var(--glass-border)]/50 align-top ${r.trials === 0 ? "opacity-70" : ""}`}>
          <td className="px-3 py-2 text-[var(--foreground)] max-w-md">{r.goal}</td>
          <td className="px-3 py-2">
            <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${PHASE_CHIP[r.phase] ?? PHASE_CHIP.NEW}`}>
              {r.phaseLabel}
            </span>
          </td>
          <td className="px-3 py-2 text-right tabular-nums">
            <span className="font-semibold text-[var(--foreground)]">{r.trials}</span>
            {r.sessions > 0 && (
              <span className="block text-[11px] text-zinc-500">{r.sessions} session{r.sessions !== 1 ? "s" : ""}</span>
            )}
          </td>
          <td className={`px-3 py-2 text-right tabular-nums font-semibold ${pctTone(r.pctCorrect, r.masteryPct)}`}>
            {r.pctCorrect == null ? "—" : `${r.pctCorrect}%`}
            {r.trials > 0 && <span className="block text-[11px] font-normal text-zinc-500">{r.correct}/{r.trials}</span>}
          </td>
          <td className={`px-3 py-2 text-right tabular-nums ${pctTone(r.lastSessionPct, r.masteryPct)}`}>
            {r.lastSessionPct == null ? "—" : `${r.lastSessionPct}%`}
            {r.lastDate && <span className="block text-[11px] text-zinc-500">{fmtDay(r.lastDate)}</span>}
          </td>
          <td className="px-3 py-2"><div className="flex justify-center"><TrendIcon trend={r.trend} /></div></td>
          <td className="px-3 py-2 text-xs text-zinc-300">{r.status}</td>
        </tr>
      ))}
    </>
  );
}

export default function ReportsPage() {
  return (
    <RequirePermission anyOf={["smartsteps.reports.view.all", "smartsteps.reports.export"]}>
      <Suspense fallback={<div className="p-8"><div className="glass-card skeleton h-64 rounded-2xl" /></div>}>
        <ReportsInner />
      </Suspense>
    </RequirePermission>
  );
}
